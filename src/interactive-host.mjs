/**
 * Claude Code stays open until a pending wake-up hook finishes, so a wait would hold up scripts.
 * A `claude -p` started inside another session inherits that session's entrypoint; its own
 * command line gives it away.
 */
export function isInteractiveHost(entrypoint, command) {
  if (!entrypoint || entrypoint.startsWith('sdk-')) return false
  const oneShot = /\s(-p|--print)(\s|$)/.test(command)
  return !oneShot || /--input-format[ =]stream-json/.test(command)
}
