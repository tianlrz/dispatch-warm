import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  hasActivitySince,
  lastCachedRequest,
  REFRESH_MARKER,
  refreshesSinceLastPrompt
} from '../src/claude-transcript.mjs'
import { isInteractiveHost } from '../src/interactive-host.mjs'
import { canStillRefresh, planRefresh, wakesBeforeExpiry } from '../src/refresh-policy.mjs'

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
  const failedNoUsage = [prompt(0, 'hi'), reply(5, 'a', cached), wake(275)]
  assert.equal(lastCachedRequest(failedNoUsage), null)
  assert.equal(lastCachedRequest([...failedNoUsage, { type: 'assistant', timestamp: stamp(276), message: { id: 'e' } }]), null)
  assert.equal(lastCachedRequest([...failedNoUsage, reply(276, 'b', cached)]).requestedAt, T0 + 275_000)
})

const REFRESH = `${REFRESH_MARKER} Automatic prompt cache refresh, not a message from the user. Reply with exactly "ok".`
// The shape Claude Code records when an asyncRewake Stop hook starts a turn.
const envelope = `<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command "Stop": ${REFRESH}\n</system-reminder>`
const wake = (seconds) => ({
  ...prompt(seconds, envelope),
  origin: { kind: 'task-notification', producer: 'session-task' },
  promptSource: 'system'
})

test('refreshes count up until the user speaks again', () => {
  const toolResult = prompt(280, [{ type: 'tool_result', content: 'x' }])
  const rows = [prompt(0, 'hi'), wake(270), toolResult, wake(540)]
  assert.equal(refreshesSinceLastPrompt(rows), 2)
  assert.equal(refreshesSinceLastPrompt([...rows, prompt(600, [{ type: 'text', text: 'back' }])]), 0)
  const cache = lastCachedRequest([prompt(0, 'hi'), reply(5, 'a', cached)])
  assert.ok(planRefresh(cache, limits, 1).skip)
})

test('only the wake-up itself counts as a refresh, not a message that mentions or quotes it', () => {
  const count = (row) => refreshesSinceLastPrompt([prompt(0, 'hi'), row])
  const sent = (content) => ({ ...prompt(10, content), promptSource: 'sdk' })
  assert.equal(count(wake(10)), 1)
  const legacyWake = {
    ...wake(10),
    message: {
      content: envelope.replace(REFRESH_MARKER, '[cache-keepalive]')
    }
  }
  assert.equal(count(legacyWake), 1)
  assert.equal(count(sent(`A report.\n- ${REFRESH_MARKER} is a plugin`)), 0)
  assert.equal(count(sent(`A report.\n- [cache-keepalive] is a plugin`)), 0)
  assert.equal(count(sent([{ type: 'text', text: `- ${REFRESH_MARKER} notes` }, { type: 'text', text: 'done' }])), 0)
  assert.equal(count(prompt(10, `Why did I get this?\n${envelope}`)), 0)
  assert.equal(count(prompt(10, `${REFRESH_MARKER} is broken, please fix`)), 0)
  assert.equal(count(sent(envelope)), 0)
  assert.equal(count({ ...prompt(10, envelope), origin: { kind: 'human' } }), 0)
  const otherTask = `<task-notification>\n<task-id>a</task-id>\n<result>${envelope}</result>\n</task-notification>`
  assert.equal(count({ ...wake(10), message: { content: otherTask } }), 0)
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

// Cron expressions are read in local time, so these dates are built in local time too.
const local = (day, hour, minute, second = 0) => new Date(2026, 0, day, hour, minute, second).getTime()
const once = (schedule) => ({ id: 'a', schedule, recurring: false, prompt: 'x' })
const repeat = (schedule) => ({ ...once(schedule), recurring: true })
/** Whether a wake-up is certain within the five minutes after `now`. */
const wakes = (cron, now) => wakesBeforeExpiry([cron], now, now + 300_000)

test('only a wake-up that is certain before expiry replaces the refresh', () => {
  const now = local(1, 10, 0, 10)
  assert.equal(wakesBeforeExpiry([], now, now + 300_000), false)
  assert.equal(wakesBeforeExpiry(undefined, now, now + 300_000), false)
  assert.equal(wakes(once('0 15 1 1 *'), now), false)
  assert.equal(wakes(once('2 10 1 1 *'), now), true)
  assert.equal(wakes(repeat('* * * * *'), now), true)
  assert.equal(wakes(repeat('57 8 * * *'), now), false)
  assert.equal(wakesBeforeExpiry([once('0 15 1 1 *'), once('2 10 1 1 *')], now, now + 300_000), true)
})

test('wake-ups are found across the hour and across midnight', () => {
  assert.equal(wakes(once('1 11 * * *'), local(1, 10, 58)), true)
  assert.equal(wakes(once('2 0 2 1 *'), local(1, 23, 58)), true)
  assert.equal(wakes(once('2 0 3 1 *'), local(1, 23, 58)), false)
  // 2026-01-02 is a Friday; a date matches when either the day of month or the weekday does.
  assert.equal(wakes(once('2 0 9 * 5'), local(1, 23, 58)), true)
})

test('a recurring task may run late, unless it runs every five minutes', () => {
  // Hourly runs can be 30 minutes late, so 10:00 does not promise a wake-up by 10:03.
  assert.equal(wakes(repeat('0 * * * *'), local(1, 9, 58)), false)
  assert.equal(wakes(once('0 10 * * *'), local(1, 9, 58)), true)
  assert.equal(wakes(repeat('*/5 * * * *'), local(1, 10, 1)), true)
  // Every four minutes can be two minutes late: 10:04 may run at 10:06.
  assert.equal(wakes(repeat('*/4 * * * *'), local(1, 10, 0, 30)), false)
})

test('entries that cannot be read do not stop the refresh', () => {
  const now = local(1, 10, 0, 10)
  for (const schedule of ['soon', '* * *', '61 * * * *', '*/0 * * * *', '0 9 * * MON', '', undefined]) {
    assert.equal(wakes(once(schedule), now), false, String(schedule))
  }
  assert.equal(wakes(null, now), false)
})
