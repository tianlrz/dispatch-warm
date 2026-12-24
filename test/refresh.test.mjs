import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  hasActivitySince,
  lastCachedRequest,
  REFRESH_MARKER,
  refreshesSinceLastPrompt
} from '../src/claude-transcript.mjs'
import { isInteractiveHost } from '../src/interactive-host.mjs'
import { canStillRefresh, planRefresh } from '../src/refresh-policy.mjs'

const T0 = Date.parse('2026-01-01T00:00:00Z')
const stamp = (seconds) => new Date(T0 + seconds * 1000).toISOString()
const prompt = (seconds, content) => ({
  type: 'user',
  timestamp: stamp(seconds),
  message: { content }
})
const reply = (seconds, id, usage) => ({
  type: 'assistant',
  timestamp: stamp(seconds),
  message: { id, model: 'claude-opus-5-6', usage }
})
const cached = { cache_read_input_tokens: 90_000, cache_creation_input_tokens: 10_000 }
const limits = { renewals: 1, minContextTokens: 30_000 }

test('the lifetime runs from when the last request was sent, not from its reply', () => {
  const rows = [prompt(0, 'hi'), reply(60, 'a', cached), prompt(100, 'more'), reply(190, 'b', cached), reply(200, 'b', cached)]
  const cache = lastCachedRequest(rows)
  assert.equal(cache.requestedAt, T0 + 100_000)
  assert.deepEqual(planRefresh(cache, limits, 0), { dueAt: T0 + 370_000 })
})

test('a refresh is dropped once the machine slept past expiry', () => {
  const cache = lastCachedRequest([prompt(0, 'hi'), reply(5, 'a', cached)])
  assert.equal(canStillRefresh(cache, T0 + 271_000), true)
  assert.equal(canStillRefresh(cache, T0 + 299_000), false)
})

test('one-hour caches, small contexts and failed requests are left alone', () => {
  const hour = { ...cached, cache_creation: { ephemeral_1h_input_tokens: 10_000 } }
  assert.ok(planRefresh(lastCachedRequest([prompt(0, 'hi'), reply(5, 'a', hour)]), limits, 0).skip)
  const small = { cache_read_input_tokens: 20_000 }
  assert.ok(planRefresh(lastCachedRequest([prompt(0, 'hi'), reply(5, 'a', small)]), limits, 0).skip)
  const failed = { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  assert.equal(lastCachedRequest([prompt(0, 'hi'), reply(5, 'a', failed)]), null)
})

test('refreshes count up until the user speaks again', () => {
  const wake = (seconds) => prompt(seconds, `<system-reminder>${REFRESH_MARKER} refresh</system-reminder>`)
  const toolResult = prompt(280, [{ type: 'tool_result', content: 'x' }])
  const rows = [prompt(0, 'hi'), wake(270), toolResult, wake(540)]
  assert.equal(refreshesSinceLastPrompt(rows), 2)
  assert.equal(refreshesSinceLastPrompt([...rows, prompt(600, [{ type: 'text', text: 'back' }])]), 0)
  const cache = lastCachedRequest([prompt(0, 'hi'), reply(5, 'a', cached)])
  assert.ok(planRefresh(cache, limits, 1).skip)
})

test('a new message or a model switch cancels the refresh, bookkeeping rows do not', () => {
  const since = T0 + 10_000
  assert.equal(hasActivitySince([prompt(5, 'hi'), { type: 'system', subtype: 'stop_hook_summary', timestamp: stamp(11) }], since), false)
  assert.equal(hasActivitySince([prompt(20, 'more')], since), true)
  assert.equal(hasActivitySince([{ type: 'system', subtype: 'local_command', timestamp: stamp(20) }], since), true)
})

test('scripts are never held open, chats and terminals are kept warm', () => {
  assert.equal(isInteractiveHost('cli', 'claude --resume abc'), true)
  assert.equal(isInteractiveHost('orca', 'claude -p --input-format stream-json --verbose'), true)
  assert.equal(isInteractiveHost('sdk-cli', 'claude -p hello'), false)
  assert.equal(isInteractiveHost('orca', 'claude -p hello'), false)
  assert.equal(isInteractiveHost('sdk-ts', 'claude --input-format stream-json'), false)
})
