import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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
