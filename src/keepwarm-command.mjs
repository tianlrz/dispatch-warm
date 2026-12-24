import { KeepaliveState } from './keepalive-state.mjs'

const [directory, argument = ''] = process.argv.slice(2)
const state = new KeepaliveState(directory)
const action = argument.trim()
if (action === 'on' || action === 'off') state.setEnabled(action === 'on')

const refreshes = state.refreshes()
const hits = refreshes.filter(({ read, written }) => read > written).length
const tokens = refreshes.reduce((sum, { read }) => sum + read, 0)
console.log(
  `Cache Keepalive is ${state.enabled ? 'on' : 'off'}. ` +
    (refreshes.length
      ? `${hits} of ${refreshes.length} refreshes hit the cache, ${tokens.toLocaleString('en-US')} tokens read.`
      : 'No refreshes yet.')
)
