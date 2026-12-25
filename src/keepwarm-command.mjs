import { KeepaliveState } from './keepalive-state.mjs'

const [directory, argument = '', sessionId = ''] = process.argv.slice(2)
const state = new KeepaliveState(directory)
const [action, count] = argument.trim().split(/\s+/)
const knownSession = /^[\w-]+$/.test(sessionId)
if (action === 'on' || action === 'off') state.setEnabled(action === 'on')
if (action === 'pin' || action === 'unpin') {
  if (!knownSession || (count !== undefined && !/^[1-9]\d*$/.test(count))) {
    console.log(knownSession ? 'Usage: pin [count], or unpin.' : 'No session id, nothing changed.')
    process.exit(1)
  }
  if (action === 'unpin') state.unpin(sessionId)
  else state.pin(sessionId, count && Number(count))
}

function pinStatus() {
  const pin = state.pinned(sessionId)
  if (!pin) return 'This session is not pinned.'
  const limit = pin.renewals === Infinity ? 'no refresh limit' : `at most ${pin.renewals} refreshes per break`
  const until = new Date(pin.until).toTimeString().slice(0, 5)
  return `This session is pinned: ${limit}, until ${until}.`
}

const refreshes = state.refreshes()
const hits = refreshes.filter(({ read, written }) => read > written).length
const tokens = refreshes.reduce((sum, { read }) => sum + read, 0)
console.log(
  `Cache Keepalive is ${state.enabled ? 'on' : 'off'}. ` +
    (refreshes.length
      ? `${hits} of ${refreshes.length} refreshes hit the cache, ${tokens.toLocaleString('en-US')} tokens read.`
      : 'No refreshes yet.') +
    (knownSession ? ` ${pinStatus()}` : '')
)
