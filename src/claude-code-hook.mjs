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
import { canStillRefresh, planRefresh } from './refresh-policy.mjs'

const REFRESH_PROMPT = `${REFRESH_MARKER} Automatic prompt cache refresh, not a message from the user. Reply with exactly "ok". Do not use tools, continue earlier work, or mention this later.`
// Claude Code writes the transcript asynchronously and may still be flushing the last reply.
const TRANSCRIPT_SETTLE_MS = 2_000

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
  if (!state.enabled || input.session_crons?.length) return false

  const limits = {
    renewals: option('RENEWALS', 1),
    minContextTokens: option('MIN_CONTEXT_TOKENS', 30_000)
  }
  const plan = planRefresh(cache, limits, used)
  if (plan.skip) return false

  await sleep(Math.max(0, plan.dueAt - Date.now()))
  return (
    state.enabled &&
    state.isWaiting(sessionId) &&
    canStillRefresh(cache, Date.now()) &&
    !hasActivitySince(readTranscriptTail(transcript), stoppedAt)
  )
}

const input = JSON.parse(readFileSync(0, 'utf8'))
const state = new KeepaliveState(process.env.CLAUDE_PLUGIN_DATA)
if (process.argv[2] === 'end') {
  state.stopWaiting(input.session_id)
} else if (isInteractiveHost(process.env.CLAUDE_CODE_ENTRYPOINT, parentCommand())) {
  const refresh = await refreshWhenDue(input, state)
  if (state.isWaiting(input.session_id)) state.stopWaiting(input.session_id)
  if (refresh) {
    process.stderr.write(REFRESH_PROMPT)
    // Exit code 2 from an asyncRewake hook starts a turn in the idle session.
    process.exitCode = 2
  }
}
