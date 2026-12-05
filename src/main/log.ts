/**
 * The log: a small file on this computer that helps find out what went wrong. It's never sent
 * anywhere, and leaves out links, file names, folders and addresses (see logText.ts).
 */
import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { arch, release } from 'node:os'
import { dirname, join } from 'node:path'
import type { Download } from '../shared/download'
import { errorText, scrub } from './logText'

/** The log starts again at this size; the one before it is kept as mascot.old.log. */
const MAX_BYTES = 1024 * 1024
const CLOSED = 'Mascot closed'
const SESSION_END = 'The computer is shutting down or signing out'

export const logPath = (): string => join(app.getPath('userData'), 'logs', 'mascot.log')

/** Adds a line. `text` must not hold anything private: pass errors to `logProblem`. */
export function log(text: string): void {
  try {
    const path = logPath()
    mkdirSync(dirname(path), { recursive: true })
    if (existsSync(path) && statSync(path).size > MAX_BYTES)
      renameSync(path, join(dirname(path), 'mascot.old.log'))
    appendFileSync(path, `${new Date().toISOString()} ${text}\n`)
  } catch {
    // The log must never get in the way of the app.
  }
}

/** Adds a problem: `what` is Mascot's own words, and the error is scrubbed. */
export function logProblem(what: string, error: unknown): void {
  console.error(`[mascot] ${what}`, error)
  log(`PROBLEM ${what}: ${errorText(error)}`)
}

/** The first line of a session, after noting a last one that ended without closing normally
 * (a power cut, a crash or being ended by force). */
export function logStart(): void {
  try {
    const lines = readFileSync(logPath(), 'utf8').trimEnd().split('\n')
    // Other lines can come after these: from the torrent process, or (Windows may end Mascot at
    // any point once it's shutting down) from closing.
    const start = lines.findLastIndex((l) => / Mascot \S+ started on /.test(l))
    const ended = lines
      .slice(start + 1)
      .some((l) => l.includes(` ${CLOSED}`) || l.endsWith(SESSION_END))
    if (!ended) log('Mascot didn’t close normally last time')
  } catch {
    // The first log.
  }
  log(`Mascot ${app.getVersion()} started on ${process.platform} ${release()} ${arch()}`)
}

export function logClosed(how = ''): void {
  log(CLOSED + how)
}

export const logSessionEnd = (): void => log(SESSION_END)

let lastNetworks = ''

/** Notes the kinds of network in use (never their names), when they change. */
export function logNetworks(kinds: string[]): void {
  const now = kinds.join(', ') || 'none'
  if (now === lastNetworks) return
  lastNetworks = now
  log(`Networks in use: ${now}`)
}

let seen: Map<string, string> | null = null

/** Notes downloads that are added, change state or leave the list, by a short ID. */
export function logDownloads(list: Download[]): void {
  const now = new Map(list.map((d) => [d.id, d.status]))
  if (!seen) {
    log(`List loaded: ${list.length} downloads`)
  } else {
    for (const d of list) {
      const before = seen.get(d.id)
      if (before === d.status) continue
      const why = d.status === 'failed' && d.message ? `: ${scrub(d.message, privateIn(d))}` : ''
      const id = `${d.kind} download ${d.id.slice(0, 8)}`
      log(before ? `${id}: ${before} to ${d.status}${why}` : `${id} added: ${d.status}${why}`)
    }
    for (const id of seen.keys()) if (!now.has(id)) log(`Download ${id.slice(0, 8)} left the list`)
  }
  seen = now
}

/** A download's own private text, to hide wherever it turns up. */
function privateIn(d: Download): (string | undefined)[] {
  const links = [d.url, ...d.sources.map((s) => s.url)]
  const hosts = links.map((link) => {
    try {
      return new URL(link).hostname
    } catch {
      return undefined
    }
  })
  const files = (d.files ?? []).map((f) => f.name)
  return [d.name, d.path, d.folder, d.infoHash, d.group?.name, ...links, ...hosts, ...files]
}
