import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { REFRESH_OPENING } from '../src/claude-transcript.mjs'
import { KeepaliveState } from '../src/keepalive-state.mjs'

const src = (name) => fileURLToPath(new URL(`../src/${name}`, import.meta.url))
const HOUR = 60 * 60_000

test('a pin is per session, lapses after twelve hours and can be removed', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const state = new KeepaliveState(directory)
  state.pin('a', undefined, 0)
  assert.equal(state.pinned('a', 12 * HOUR - 1).renewals, Infinity)
  assert.equal(state.pinned('a', 12 * HOUR), null)
  assert.equal(state.pinned('b', 0), null)
  state.pin('a', 40, HOUR)
  assert.equal(state.pinned('a', 12 * HOUR).renewals, 40)
  state.unpin('a')
  assert.equal(state.pinned('a', HOUR), null)
})

test('the command pins the session it is given and refuses bad input', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const run = (...args) => spawnSync('node', [src('keepwarm-command.mjs'), directory, ...args], { encoding: 'utf8' })
  const state = new KeepaliveState(directory)
  assert.match(run('pin', 'a').stdout, /This session is pinned: no refresh limit/)
  assert.match(run('pin 20', 'a').stdout, /at most 20 refreshes/)
  assert.equal(run('pin many', 'a').status, 1)
  assert.equal(run('pin').status, 1)
  assert.equal(run('pin', '${CLAUDE_SESSION_ID}').status, 1)
  assert.equal(state.pinned('a').renewals, 20)
  assert.match(run('unpin', 'a').stdout, /This session is not pinned/)
  assert.equal(state.pinned('a'), null)
})

test('after one refresh the hook goes on for a pinned session only', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const transcript = join(directory, 'transcript.jsonl')
  new KeepaliveState(directory).pin('pinned')
  new KeepaliveState(directory).pin('two', 2)
  const stop = (sessionId) => {
    // The last request is old enough that the next refresh is due at once.
    const timestamp = new Date(Date.now() - 270_000).toISOString()
    const rows = [
      { type: 'user', timestamp, message: { content: 'hi' } },
      { type: 'user', timestamp, message: { content: REFRESH_OPENING } },
      { type: 'assistant', timestamp, message: { id: 'm', model: 'x', usage: { cache_read_input_tokens: 50_000 } } }
    ]
    writeFileSync(transcript, rows.map((row) => JSON.stringify(row)).join('\n'))
    return spawnSync('node', [src('claude-code-hook.mjs'), 'stop'], {
      input: JSON.stringify({ session_id: sessionId, transcript_path: transcript }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PLUGIN_DATA: directory, CLAUDE_PLUGIN_OPTION_RENEWALS: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' }
    })
  }
  assert.equal(stop('other').status, 0)
  const unlimited = stop('pinned')
  assert.equal(unlimited.status, 2)
  assert.match(unlimited.stderr, /Prompt cache refreshed, warm past/)
  assert.match(stop('two').stderr, /Prompt cache expires in 5 minutes/)
})

test('a failed refresh without usage does not retry or log a stale hit on a pinned session', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keepwarm-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const transcript = join(directory, 'transcript.jsonl')
  const state = new KeepaliveState(directory)
  state.pin('pinned')
  const older = new Date(Date.now() - 275_000).toISOString()
  const newer = new Date(Date.now() - 3_000).toISOString()
  const rows = [
    { type: 'user', timestamp: older, message: { content: 'hi' } },
    { type: 'assistant', timestamp: older, message: { id: 'm', model: 'x', usage: { cache_read_input_tokens: 50_000 } } },
    { type: 'user', timestamp: newer, message: { content: REFRESH_OPENING } }
  ]
  writeFileSync(transcript, rows.map((row) => JSON.stringify(row)).join('\n'))
  const result = spawnSync('node', [src('claude-code-hook.mjs'), 'stop'], {
    input: JSON.stringify({ session_id: 'pinned', transcript_path: transcript }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_DATA: directory, CLAUDE_CODE_ENTRYPOINT: 'cli' }
  })
  assert.equal(result.status, 0)
  assert.equal(state.refreshes().length, 0)
})
