/** Agent-neutral rules: when a refresh is due, and whether it is still worth sending. */

import { cronMatcher } from './cron-schedule.mjs'

export const FIVE_MINUTES_MS = 5 * 60_000
// Time for the wake-up and the request itself to reach the provider before expiry.
export const LEAD_MS = 30_000
const LATEST_SEND_BEFORE_EXPIRY_MS = 8_000
const MINUTE_MS = 60_000
// Claude Code starts a recurring task late by up to half its period, capped at this.
const MAX_LATE_MS = 30 * MINUTE_MS

/**
 * @param {{requestedAt: number, ttlMs: number, contextTokens: number} | null} cache
 * @param {{renewals: number, minContextTokens: number}} limits
 * @param {number} renewalsUsed refreshes already sent since the user's last message
 */
export function planRefresh(cache, limits, renewalsUsed) {
  if (!cache) return { skip: 'no cached request' }
  if (cache.ttlMs !== FIVE_MINUTES_MS) return { skip: 'not a five-minute cache' }
  if (cache.contextTokens < limits.minContextTokens) return { skip: 'small context' }
  if (renewalsUsed >= limits.renewals) return { skip: 'refresh limit reached' }
  return { dueAt: cache.requestedAt + cache.ttlMs - LEAD_MS }
}

/** A refresh sent after expiry pays for the full rebuild it was meant to avoid. */
export function canStillRefresh(cache, now) {
  return now <= cache.requestedAt + cache.ttlMs - LATEST_SEND_BEFORE_EXPIRY_MS
}

/** The first minute after `after`, up to `until`, in which the schedule fires. */
function nextFire(matches, after, until) {
  for (let at = (Math.floor(after / MINUTE_MS) + 1) * MINUTE_MS; at <= until; at += MINUTE_MS) {
    if (matches(new Date(at))) return at
  }
  return null
}

function latestDelay(matches, at) {
  const following = nextFire(matches, at, at + 2 * MAX_LATE_MS)
  const period = following === null ? 2 * MAX_LATE_MS : following - at
  // Five-minute schedules are exempt from the delay.
  return period === 5 * MINUTE_MS ? 0 : Math.min(period / 2, MAX_LATE_MS)
}

/**
 * Whether a scheduled wake-up is certain to read the cache before it expires, using its latest
 * possible start. One-shot tasks can only run early (up to 90 s, on :00 and :30), never late.
 *
 * When in doubt, including a schedule that cannot be read, the answer is no: an extra refresh costs
 * one cache read and is cancelled if a wake-up comes first, while a wrong skip rebuilds the cache.
 *
 * @param {{schedule: string, recurring: boolean}[] | undefined} wakeups
 */
export function wakesBeforeExpiry(wakeups, now, expiresAt) {
  return (wakeups ?? []).some((wakeup) => {
    const matches = cronMatcher(wakeup?.schedule)
    const at = matches && nextFire(matches, now, expiresAt)
    if (!at) return false
    return at + (wakeup.recurring === false ? 0 : latestDelay(matches, at)) <= expiresAt
  })
}
