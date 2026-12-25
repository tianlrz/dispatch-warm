import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { FIVE_MINUTES_MS } from './refresh-policy.mjs'

export const REFRESH_MARKER = '[dispatch-warm]'
// Recognize prompts left in the same session before the rename from cache-keepalive.
const LEGACY_REFRESH_MARKER = '[cache-keepalive]'
const REFRESH_BODY = ' Automatic prompt cache refresh, not a message from the user.'
export const REFRESH_OPENING = `${REFRESH_MARKER}${REFRESH_BODY}`
const escape = (text) => text.replace(/[[\]().]/g, '\\$&')
// A wake-up starts with Claude Code's hook envelope. A message that quotes one has other text first.
const WAKE_UP = new RegExp(
  '^(?:<task-notification>\\s*<summary>Stop hook feedback</summary>\\s*</task-notification>\\s*)?' +
    '(?:<system-reminder>\\s*)?(?:Stop hook blocking error from command "[^"\\n]*": )?' +
    `(?:${escape(REFRESH_MARKER)}|${escape(LEGACY_REFRESH_MARKER)})${escape(REFRESH_BODY)}`
)
const TAIL_BYTES = 4 * 1024 * 1024

/** Main-conversation rows from the end of the transcript, oldest first. */
export function readTranscriptTail(path) {
  const fd = openSync(path, 'r')
  try {
    const { size } = fstatSync(fd)
    const length = Math.min(size, TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, size - length)
    const lines = buffer.toString('utf8').split('\n')
    if (length < size) lines.shift()
    return lines.flatMap((line) => {
      try {
        const row = JSON.parse(line)
        return row && row.isSidechain !== true ? [row] : []
      } catch {
        return []
      }
    })
  } finally {
    closeSync(fd)
  }
}

const at = (row) => Date.parse(row.timestamp ?? '')

/** The cache as the last main-conversation response left it, or null when nothing is cached. */
export function lastCachedRequest(rows) {
  const last = rows.findLastIndex((row) => row.type === 'assistant' && row.message?.usage)
  if (last < 0) return null
  // A refresh prompt after the last usage-bearing reply means that refresh failed without usage.
  if (
    rows.slice(last + 1).some((row) => {
      const text = promptText(row)
      return text !== null && isRefresh(row, text)
    })
  ) {
    return null
  }
  const { message } = rows[last]
  const { usage } = message
  const read = usage.cache_read_input_tokens ?? 0
  const written = usage.cache_creation_input_tokens ?? 0
  if (read + written === 0) return null
  const first = rows.findIndex((row) => row.type === 'assistant' && row.message?.id === message.id)
  // The lifetime may run from the send, not the reply, so take the row that preceded the request.
  const sent = rows.slice(0, first).findLast((row) => Number.isFinite(at(row)))
  return {
    model: message.model,
    requestedAt: at(sent ?? rows[first]),
    ttlMs:
      usage.cache_creation?.ephemeral_1h_input_tokens > 0 ||
      rows[last].promptCacheRequested === '1h'
        ? 60 * 60_000
        : FIVE_MINUTES_MS,
    contextTokens: read + written + (usage.input_tokens ?? 0),
    read,
    written
  }
}

function promptText(row) {
  if (row.type !== 'user' || row.isMeta) return null
  const content = row.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.some((block) => block.type === 'tool_result')) return null
  return content.map((block) => block.text ?? '').join('')
}

/** Rows that do not record where they came from are judged by their text alone. */
function isRefresh(row, text) {
  const fromElsewhere =
    (row.origin && row.origin.kind !== 'task-notification') ||
    (row.promptSource && row.promptSource !== 'system')
  return !fromElsewhere && WAKE_UP.test(text)
}

/** Refreshes sent back to back since something other than this plugin last started a turn. */
export function refreshesSinceLastPrompt(rows) {
  let count = 0
  for (const row of rows.toReversed()) {
    if (row.subtype === 'compact_boundary') break
    const text = promptText(row)
    if (text === null) continue
    if (!isRefresh(row, text)) break
    count++
  }
  return count
}

/** A message, model switch or compaction after `since` moves or replaces the cache being kept. */
export function hasActivitySince(rows, since) {
  return rows.some(
    (row) =>
      at(row) > since &&
      (['user', 'assistant', 'api-request'].includes(row.type) ||
        ['local_command', 'compact_boundary'].includes(row.subtype))
  )
}
