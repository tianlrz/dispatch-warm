import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  hasActivitySince,
  lastCachedRequest,
  readTranscriptTail,
  REFRESH_MARKER,
  refreshesSinceLastPrompt
} from './claude-transcript.mjs'
import { isInteractiveHost } from './interactive-host.mjs'
import { KeepaliveState } from './keepalive-state.mjs'
import { canStillRefresh, FIVE_MINUTES_MS, planRefresh } from './refresh-policy.mjs'

// Claude Code writes the transcript asynchronously and may still be flushing the last reply.
const TRANSCRIPT_SETTLE_MS = 2_000

/** Hosts such as Orca show the reply as a notification, so it doubles as the expiry reminder. */
function refreshPrompt(isLast) {
  const expiry = new Date(Date.now() + FIVE_MINUTES_MS)
  const time = [expiry.getHours(), expiry.getMinutes()].map((n) => String(n).padStart(2, '0'))
  const reply = isLast
    ? `Prompt cache expires in 5 minutes, at ${time.join(':')}.`
    : `Prompt cache refreshed, warm past ${time.join(':')}.`
  return `${REFRESH_MARKER} Automatic prompt cache refresh, not a message from the user. Reply with only this sentence, translated into the language the user writes in: "${reply}" Do not use tools, continue earlier work, or mention this later.`
}

function option(name, fallback) {
  const value = Number.parseFloat(process.env[`CLAUDE_PLUGIN_OPTION_${name}`] ?? '')
  return Number.isFinite(value) ? value : fallback
}

function parentCommand() {
  if (process.platform === 'win32') return ''
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(process.ppid)], { encoding: 'utf8' })
  } catch {
    return ''
  }
}

async function refreshWhenDue(input, state) {
  const stoppedAt = Date.now()
  const { session_id: sessionId, transcript_path: transcript } = input
  state.startWaiting(sessionId)
  await sleep(TRANSCRIPT_SETTLE_MS)

  const rows = readTranscriptTail(transcript)
  const cache = lastCachedRequest(rows)
  const used = refreshesSinceLastPrompt(rows)
  if (cache && used > 0 && !hasActivitySince(rows, stoppedAt)) {
    const { model, read, written } = cache
    state.record({ at: new Date().toISOString(), sessionId, model, read, written })
  }
  // A scheduled wake-up means nobody is about to type, so there is no short break to cover.
  if (!state.enabled || input.session_crons?.length) return null

  const limits = {
    renewals: option('RENEWALS', 1),
    minContextTokens: option('MIN_CONTEXT_TOKENS', 30_000)
  }
  const plan = planRefresh(cache, limits, used)
  if (plan.skip) return null

  await sleep(Math.max(0, plan.dueAt - Date.now()))
  const stillIdle =
    state.enabled &&
    state.isWaiting(sessionId) &&
    canStillRefresh(cache, Date.now()) &&
    !hasActivitySince(readTranscriptTail(transcript), stoppedAt)
  return stillIdle ? refreshPrompt(used + 1 >= limits.renewals) : null
}

const input = JSON.parse(readFileSync(0, 'utf8'))
const state = new KeepaliveState(process.env.CLAUDE_PLUGIN_DATA)
if (process.argv[2] === 'end') {
  state.stopWaiting(input.session_id)
} else if (isInteractiveHost(process.env.CLAUDE_CODE_ENTRYPOINT, parentCommand())) {
  const prompt = await refreshWhenDue(input, state)
  if (state.isWaiting(input.session_id)) state.stopWaiting(input.session_id)
  if (prompt) {
    process.stderr.write(prompt)
    // Exit code 2 from an asyncRewake hook starts a turn in the idle session.
    process.exitCode = 2
  }
}
