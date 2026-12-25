import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'

const PIN_MS = 12 * 60 * 60_000

/** On/off switch, per-session pins, the one waiting process per session, and the refresh log. */
export class KeepaliveState {
  constructor(directory) {
    this.offFile = join(directory, 'off')
    this.logFile = join(directory, 'refreshes.jsonl')
    this.waitingDirectory = join(directory, 'waiting')
    this.pinDirectory = join(directory, 'pinned')
    mkdirSync(this.waitingDirectory, { recursive: true })
    mkdirSync(this.pinDirectory, { recursive: true })
  }

  get enabled() {
    return !existsSync(this.offFile)
  }

  setEnabled(enabled) {
    if (enabled) rmSync(this.offFile, { force: true })
    else writeFileSync(this.offFile, '')
  }

  #sessionFile(directory, sessionId) {
    return join(directory, sessionId.replace(/[^\w-]/g, '_'))
  }

  #waitingFile(sessionId) {
    return this.#sessionFile(this.waitingDirectory, sessionId)
  }

  /** Lifts the session's refresh limit for twelve hours. Without a count there is no limit. */
  pin(sessionId, renewals, now = Date.now()) {
    const file = this.#sessionFile(this.pinDirectory, sessionId)
    const tmp = `${file}.${process.pid}.${now}.tmp`
    const pin = { renewals, until: now + PIN_MS }
    writeFileSync(tmp, JSON.stringify(pin))
    try {
      renameSync(tmp, file)
    } catch (error) {
      rmSync(tmp, { force: true })
      throw error
    }
  }

  unpin(sessionId) {
    rmSync(this.#sessionFile(this.pinDirectory, sessionId), { force: true })
  }

  pinned(sessionId, now = Date.now()) {
    try {
      const file = this.#sessionFile(this.pinDirectory, sessionId)
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (!data || typeof data !== 'object' || !Number.isFinite(data.until) || now >= data.until) {
        return null
      }
      const renewals = data.renewals === undefined ? Infinity : data.renewals
      if (renewals !== Infinity && (!Number.isInteger(renewals) || renewals < 1)) return null
      return { renewals, until: data.until }
    } catch {
      return null
    }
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
    let text
    try {
      text = readFileSync(this.logFile, 'utf8')
    } catch {
      return []
    }
    return text.split('\n').flatMap((line) => {
      if (!line) return []
      try {
        const entry = JSON.parse(line)
        return entry &&
          typeof entry === 'object' &&
          Number.isFinite(entry.read) &&
          Number.isFinite(entry.written)
          ? [entry]
          : []
      } catch {
        return []
      }
    })
  }
}
