import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { KeepaliveState } from '../src/keepalive-state.mjs'

const src = (name) => fileURLToPath(new URL(`../src/${name}`, import.meta.url))

test('corrupted or malformed lines in refreshes.jsonl are skipped instead of crashing', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const state = new KeepaliveState(directory)
  writeFileSync(
    state.logFile,
    [
      JSON.stringify({ at: '2026-01-01T00:00:00Z', sessionId: 'a', model: 'x', read: 1000, written: 100 }),
      '{truncated',
      'null',
      JSON.stringify({ read: 'bad', written: 10 }),
      JSON.stringify({ at: '2026-01-01T00:05:00Z', sessionId: 'a', model: 'x', read: 2000, written: 0 })
    ].join('\n')
  )
  assert.equal(state.refreshes().length, 2)
  const status = spawnSync('node', [src('keepwarm-command.mjs'), directory, 'status', 'a'], { encoding: 'utf8' })
  assert.equal(status.status, 0)
  assert.match(status.stdout, /2 of 2 refreshes hit the cache, 3,000 tokens read\./)
})

test('invalid pin files are treated as unpinned and atomic writes leave no temp files', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const state = new KeepaliveState(directory)
  const future = Date.now() + 60_000
  for (const content of [
    '{broken',
    'null',
    JSON.stringify({ renewals: null, until: future }),
    JSON.stringify({ renewals: 0, until: future }),
    JSON.stringify({ renewals: 'many', until: future }),
    JSON.stringify({ renewals: 2, until: 'later' })
  ]) {
    writeFileSync(join(state.pinDirectory, 'bad'), content)
    assert.equal(state.pinned('bad'), null, content)
  }
  state.pin('good', 5)
  assert.equal(state.pinned('good').renewals, 5)
  assert.deepEqual(readdirSync(state.pinDirectory).sort(), ['bad', 'good'])
  const status = spawnSync('node', [src('keepwarm-command.mjs'), directory, 'status', 'bad'], { encoding: 'utf8' })
  assert.equal(status.status, 0)
  assert.match(status.stdout, /This session is not pinned\./)
})

test('a stop hook exits after settling when SessionEnd arrives during the settle wait', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const transcript = join(directory, 'transcript.jsonl')
  const timestamp = new Date().toISOString()
  const rows = [
    { type: 'user', timestamp, message: { content: 'hi' } },
    { type: 'assistant', timestamp, message: { id: 'm', model: 'x', usage: { cache_read_input_tokens: 50_000 } } }
  ]
  writeFileSync(transcript, rows.map((row) => JSON.stringify(row)).join('\n'))
  const child = spawn('node', [src('claude-code-hook.mjs'), 'stop'], {
    env: { ...process.env, CLAUDE_PLUGIN_DATA: directory, CLAUDE_CODE_ENTRYPOINT: 'cli' },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  child.stdin.end(JSON.stringify({ session_id: 'ending', transcript_path: transcript }))
  const endTimer = setTimeout(() => {
    spawnSync('node', [src('claude-code-hook.mjs'), 'end'], {
      input: JSON.stringify({ session_id: 'ending' }),
      env: { ...process.env, CLAUDE_PLUGIN_DATA: directory }
    })
  }, 300)
  const code = await new Promise((resolve, reject) => {
    const killTimer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('stop hook stayed alive after SessionEnd'))
    }, 5_000)
    child.on('exit', (exitCode) => {
      clearTimeout(killTimer)
      clearTimeout(endTimer)
      resolve(exitCode)
    })
    child.on('error', (error) => {
      clearTimeout(killTimer)
      clearTimeout(endTimer)
      reject(error)
    })
  })
  assert.equal(code, 0)
})
