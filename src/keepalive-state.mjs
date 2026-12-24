import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'

/** On/off switch, the one waiting process per session, and the refresh log. */
export class KeepaliveState {
  constructor(directory) {
    this.offFile = join(directory, 'off')
    this.logFile = join(directory, 'refreshes.jsonl')
    this.waitingDirectory = join(directory, 'waiting')
    mkdirSync(this.waitingDirectory, { recursive: true })
  }

  get enabled() {
    return !existsSync(this.offFile)
  }

  setEnabled(enabled) {
    if (enabled) rmSync(this.offFile, { force: true })
    else writeFileSync(this.offFile, '')
  }

  #waitingFile(sessionId) {
    return join(this.waitingDirectory, sessionId.replace(/[^\w-]/g, '_'))
  }

  /** The newest wait wins, so an older one finds another pid here and leaves. */
  startWaiting(sessionId) {
    writeFileSync(this.#waitingFile(sessionId), String(process.pid))
  }

  isWaiting(sessionId) {
    try {
      return readFileSync(this.#waitingFile(sessionId), 'utf8') === String(process.pid)
    } catch {
      return false
    }
  }

  stopWaiting(sessionId) {
    rmSync(this.#waitingFile(sessionId), { force: true })
  }

  record(refresh) {
    appendFileSync(this.logFile, `${JSON.stringify(refresh)}\n`)
  }

  refreshes() {
    if (!existsSync(this.logFile)) return []
    return readFileSync(this.logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  }
}
