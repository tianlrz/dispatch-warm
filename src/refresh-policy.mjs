/** Agent-neutral rules: when a refresh is due, and whether it is still worth sending. */

export const FIVE_MINUTES_MS = 5 * 60_000
// Time for the wake-up and the request itself to reach the provider before expiry.
export const LEAD_MS = 30_000
const LATEST_SEND_BEFORE_EXPIRY_MS = 8_000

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
