/**
 * The torrent process: runs WebTorrent apart from the app, so its peer connections can be
 * spread over the chosen networks (see peerSockets.ts) without touching anything else.
 * Talks to the main process with the messages in shared/torrent.ts.
 */
import { existsSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { FromWorker, ToWorker, TorrentInfo, TorrentSource } from '../../shared/torrent'
import { SpeedMeter } from '../engine/meter'
import { Limiter } from '../engine/throttle'
import { markFromWeb } from '../fromWeb'
import { trackerAllowed, unsafeNames } from './paths'
import {
  closeUnused,
  installPeerSockets,
  setNetworkLimits,
  setNetworks,
  takeUsage
} from './peerSockets'

installPeerSockets()

const port = process.parentPort
const send = (message: FromWorker): void => port.postMessage(message)
const testing = process.env['MASCOT_TEST_ADAPTERS'] !== undefined

/* eslint-disable @typescript-eslint/no-explicit-any */
type Client = any
type Torrent = any

let client: Client | null = null
/** How fast all torrents together may send pieces to others (rate 0: no limit). */
const uploads = new Limiter()
/** Bytes of blocks one peer may have waiting for the upload limit (16 blocks of 16 KB). */
const MAX_QUEUED_PER_PEER = 256 * 1024
/** Whether torrents send anything to others. */
let sharingOn = true
async function getClient(): Promise<Client> {
  if (client) return client
  const { default: WebTorrent } = await import('webtorrent')
  client = new WebTorrent({
    // These would all go around the chosen networks, their limits and switching them off: uTP
    // (UDP), web seeds, and WebRTC (from WebSocket trackers). Nothing is opened in the router,
    // and torrents aren't announced to others on the local network.
    utp: false,
    webSeeds: false,
    tracker: { wrtc: false },
    natUpnp: false,
    natPmp: false,
    lsd: false,
    ...(testing ? { dht: false } : {}),
    ...(testing && !process.env['MASCOT_TEST_TRACKERS'] ? { tracker: false } : {})
  })
  client.on('error', (error: Error) => send({ type: 'problem', message: error.message }))
  await storeCounting()
  return client
}

const sourceOf = (source: TorrentSource): string | Buffer =>
  'magnet' in source ? source.magnet : Buffer.from(source.file, 'base64')

const unsafe = (torrent: Torrent): string | undefined =>
  unsafeNames(
    torrent.name,
    torrent.files.map((f: any) => f.path)
  )

/** Bytes torrents wrote to and read from the drive since the last report. */
const disk = { written: 0, read: 0 }
let countedStore: unknown
/** WebTorrent's own file store, counting what goes to and comes from the drive. */
async function storeCounting(): Promise<unknown> {
  if (countedStore) return countedStore
  const { default: FSChunkStore } = await import('fs-chunk-store')
  countedStore = class extends (FSChunkStore as any) {
    put(index: number, buf: Uint8Array, cb?: (err: Error | null) => void): void {
      disk.written += buf.length
      super.put(index, buf, cb)
    }
    get(index: number, opts: any, cb?: (err: Error | null, buf?: Uint8Array) => void): void {
      if (typeof opts === 'function') [cb, opts] = [opts, null]
      super.get(index, opts, (err: Error | null, buf?: Uint8Array) => {
        if (buf) disk.read += buf.length
        cb?.(err, buf)
      })
    }
  }
  return countedStore
}

/** Adds a torrent without the links in it that Mascot doesn't follow (before any is used). */
function add(c: Client, source: TorrentSource | object, options: object): Torrent {
  const torrent = c.add('magnet' in source || 'file' in source ? sourceOf(source) : source, {
    store: countedStore,
    ...options
  })
  torrent.once('infoHash', () => {
    delete torrent.xs
    if (!testing) torrent.announce = (torrent.announce ?? []).filter(trackerAllowed)
  })
  return torrent
}

/** The upload limit holds back only the pieces sent to others. WebTorrent's own limit holds back
 * everything sent, the requests for what's downloaded too, so a low one slowed downloads. */
function limitUploads(torrent: any, wire: any): void {
  // WebTorrent's own upload count includes those requests too: only pieces count here.
  wire.on('upload', (bytes: number) => {
    const shared = sharedBy(torrent)
    shared.total += bytes
    shared.meter.add(bytes)
  })
  // Sharing off: no one is let in to ask (WebTorrent unchokes peers every few seconds).
  const unchoke = wire.unchoke.bind(wire)
  wire.unchoke = (): void => {
    if (sharingOn) unchoke()
  }
  const piece = wire.piece.bind(wire)
  // Not sent: peers that know "reject" are told, or they'd wait for it and ask for no more.
  const refuse = (index: number, offset: number, data: Uint8Array): void => {
    if (wire.hasFast && !wire.destroyed) wire.reject(index, offset, data.length)
  }
  // Blocks waiting for the upload limit: they're in memory, so each peer may only have a few.
  let queued = 0
  const send = (index: number, offset: number, data: Uint8Array): void => {
    if (wire.destroyed) return
    // Sharing was switched off, or the peer was choked, while it waited.
    if (sharingOn && !wire.amChoking) piece(index, offset, data)
    else refuse(index, offset, data)
  }
  wire.piece = (index: number, offset: number, data: Uint8Array): void => {
    if (!sharingOn || !(uploads.rate > 0)) return send(index, offset, data)
    if (queued + data.length > MAX_QUEUED_PER_PEER) return refuse(index, offset, data)
    queued += data.length
    void uploads.take(data.length).then(() => {
      queued -= data.length
      send(index, offset, data)
    })
  }
}

/** What a torrent has sent others of its files. */
const sharing = new WeakMap<object, { total: number; meter: SpeedMeter }>()
function sharedBy(torrent: object): { total: number; meter: SpeedMeter } {
  let shared = sharing.get(torrent)
  if (!shared) sharing.set(torrent, (shared = { total: 0, meter: new SpeedMeter() }))
  return shared
}

/** A finished torrent renamed since: its details with the new name, so its files are found
 * where they are now. The name isn't part of what identifies it, so others still match it. */
async function renamed(
  source: TorrentSource,
  name: string | undefined
): Promise<TorrentSource | object> {
  if (!name || !('file' in source)) return source
  // @ts-expect-error it has no types
  const { default: parseTorrent } = await import('parse-torrent')
  const parsed: any = await parseTorrent(Buffer.from(source.file, 'base64'))
  const was: string = parsed.name
  if (!was || was === name) return source
  parsed.name = name
  for (const file of parsed.files) {
    // One file: it is the name. More: they're in a folder of that name.
    if (file.path === was) file.path = file.name = name
    else if (file.path.startsWith(was + sep)) file.path = name + file.path.slice(was.length)
  }
  return parsed
}

/** Destroys a torrent, waiting (a little) until its files are closed. */
function close(torrent: Torrent): Promise<void> {
  if (torrent.destroyed) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 2000)
    torrent.destroy({ destroyStore: false }, () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function describe(torrent: Torrent): TorrentInfo {
  return {
    name: torrent.name,
    infoHash: torrent.infoHash,
    size: torrent.length,
    files: torrent.files.map((f: any) => ({ name: f.name, path: f.path, length: f.length }))
  }
}

interface Running {
  torrent: Torrent
  timer: NodeJS.Timeout
  files?: number[]
}
const running = new Map<string, Running>()

/** Every piece of the file is on disk and checked. */
function fileVerified(torrent: Torrent, file: any): boolean {
  if (!torrent.bitfield) return false
  if (file.length === 0) return true
  for (let i = file._startPiece; i <= file._endPiece; i++)
    if (!torrent.bitfield.get(i)) return false
  return true
}

/** Selected files only: bytes verified on disk, and the total. */
function progressOf(
  torrent: Torrent,
  files?: number[]
): { received: number; size: number; done: boolean } {
  const chosen = torrent.files.filter((_: unknown, i: number) => !files || files.includes(i))
  const size = chosen.reduce((sum: number, f: any) => sum + f.length, 0)
  const received = chosen.reduce((sum: number, f: any) => sum + Math.min(f.length, f.downloaded), 0)
  return { received, size, done: chosen.every((f: any) => fileVerified(torrent, f)) }
}

function piecesOf(torrent: Torrent): { total: number; done: number; active: number } {
  const total = torrent.pieces?.length ?? 0
  let done = 0
  for (let i = 0; i < total; i++) if (torrent.bitfield?.get(i)) done++
  const active = torrent.wires.reduce((sum: number, w: any) => sum + (w.requests?.length ?? 0), 0)
  return { total, done, active: Math.min(active, total - done) }
}

/** Tells the app how a torrent is doing. */
function report(id: string, { torrent, files }: Running): void {
  const ready = torrent.ready
  const p = ready ? progressOf(torrent, files) : { received: 0, size: 0 }
  send({
    type: 'progress',
    id,
    progress: {
      received: p.received,
      size: p.size,
      speed: torrent.downloadSpeed,
      uploadSpeed: sharedBy(torrent).meter.rate(),
      uploaded: sharedBy(torrent).total,
      peers: torrent.numPeers,
      pieces: ready ? piecesOf(torrent) : { total: 0, done: 0, active: 0 },
      files: ready ? torrent.files.map((f: any) => Math.min(f.length, f.downloaded)) : undefined
    }
  })
}

const chosenOf = (torrent: Torrent, files?: number[]): any[] =>
  torrent.files.filter((_: unknown, i: number) => !files || files.includes(i))

/** When each chosen file was last changed, or null when one is missing or the wrong size. */
function filesAsTheyAre(torrent: Torrent, folder: string, files?: number[]): string | null {
  try {
    return chosenOf(torrent, files)
      .filter((f) => f.length > 0)
      .map((f) => {
        const s = statSync(join(folder, f.path))
        if (s.size !== f.length) throw new Error('Wrong size')
        return s.mtimeMs
      })
      .join()
  } catch {
    return null
  }
}

/** A chosen file that had data is gone from the disk. */
const deleted = (torrent: Torrent, folder: string, files?: number[]): boolean =>
  chosenOf(torrent, files).some((f) => f.downloaded > 0 && !existsSync(join(folder, f.path)))

/** Seeding: only pieces of the chosen files are shared. */
function shareOnly(torrent: Torrent, files?: number[]): void {
  if (!files) return
  const keep = chosenOf(torrent, files).filter((f) => f.length > 0)
  for (let i = 0; i < torrent.pieces.length; i++)
    if (torrent.bitfield.get(i) && !keep.some((f) => f._startPiece <= i && i <= f._endPiece))
      torrent._markUnverified(i)
}

const FILES_CHANGED = 'Its files are missing or have changed'
/** The latest start of each download: one stopped (or started again) meanwhile gives up. */
const starts = new Map<string, symbol>()

async function start(m: Extract<ToWorker, { type: 'start' }>): Promise<void> {
  const { id, source, folder, files, seed = false, name } = m
  const turn = Symbol(id)
  starts.set(id, turn)
  const c = await getClient()
  const existing = await c.get(sourceOf(source))
  if (starts.get(id) !== turn) return
  if (existing) {
    for (const [other, entry] of running)
      if (entry.torrent === existing) void fail(other, 'The same torrent was started again')
    await close(existing)
    if (starts.get(id) !== turn) return
  }
  const torrent = add(c, seed ? await renamed(source, name) : source, {
    path: folder,
    deselect: seed || !!files
  })
  const file = (): string | undefined =>
    'magnet' in source ? Buffer.from(torrent.torrentFile).toString('base64') : undefined
  const mine = (): boolean => running.get(id)?.torrent === torrent
  let asTheyWere: string | null = null
  torrent.on('error', (error: Error) => mine() && void fail(id, error.message))
  torrent.on('wire', (wire: any) => limitUploads(torrent, wire))
  // Before anything is read or written.
  torrent.on('metadata', () => {
    const problem = unsafe(torrent)
    if (problem) return void fail(id, problem)
    if (!seed) return
    asTheyWere = filesAsTheyAre(torrent, folder, files)
    if (asTheyWere === null) void fail(id, FILES_CHANGED)
  })
  const finish = async (): Promise<void> => {
    if (seed || !mine()) return
    const chosen = chosenOf(torrent, running.get(id)?.files)
    const metadata = file()
    await stop(id)
    flushUsage()
    await Promise.all(chosen.map((f) => markFromWeb(join(folder, f.path))))
    send({ type: 'done', id, file: metadata })
  }
  torrent.on('ready', () => {
    if (!mine()) return
    // The choice may have changed since starting.
    const chosen = running.get(id)?.files
    if (seed) {
      if (!progressOf(torrent, chosen).done) return void fail(id, FILES_CHANGED)
      shareOnly(torrent, chosen)
      return send({ type: 'seeding', id, file: file() })
    }
    if (chosen) choose(torrent, chosen)
    if (progressOf(torrent, chosen).done) void finish()
  })
  torrent.on('download', () => {
    if (!seed && torrent.ready && progressOf(torrent, running.get(id)?.files).done) void finish()
  })
  torrent.on('done', () => void finish())
  let ticks = 0
  const timer = setInterval(() => {
    const entry = running.get(id)
    if (!entry) return
    if (seed && torrent.ready && ++ticks % 10 === 0) {
      if (filesAsTheyAre(torrent, folder, files) !== asTheyWere) return void fail(id, FILES_CHANGED)
    }
    // A file deleted while downloading: start again, which checks what's on disk and fetches the rest.
    if (!seed && torrent.ready && ++ticks % 10 === 0 && deleted(torrent, folder, entry.files)) {
      void stop(id).then(() => start({ ...m, files: entry.files }))
      return
    }
    // Finished pieces don't always come with an event; look each time too.
    if (!seed && torrent.ready && progressOf(torrent, entry.files).done) void finish()
    else report(id, entry)
  }, 500)
  running.set(id, { torrent, timer, files })
}

/** Fetch only these files from now on (all when unset); what's on disk stays. */
function select(id: string, files?: number[]): void {
  const entry = running.get(id)
  if (!entry) return
  entry.files = files
  const torrent = entry.torrent
  if (!torrent.ready) return
  choose(torrent, files)
}

/** Skipped files first: WebTorrent's deselect drops whole pieces, so a piece a skipped file shares
 * with a chosen one is put back by the chosen file's select. */
function choose(torrent: Torrent, files?: number[]): void {
  torrent.files.forEach((f: any, i: number) => files && !files.includes(i) && f.deselect())
  torrent.files.forEach((f: any, i: number) => (!files || files.includes(i)) && f.select())
}

/** Stops a torrent; its files are closed once this resolves. */
async function stop(id: string): Promise<void> {
  starts.delete(id)
  const entry = running.get(id)
  running.delete(id)
  if (!entry) return
  clearInterval(entry.timer)
  // What was sent since the last report counts too.
  if (entry.torrent.ready && !entry.torrent.destroyed) report(id, entry)
  await close(entry.torrent)
  sweep()
}

/** Closes peer connections that no torrent still holds (see closeUnused). */
function sweep(): void {
  const inUse = new Set<unknown>()
  for (const torrent of client?.torrents ?? [])
    for (const peer of torrent._peers?.values() ?? []) if (peer.conn) inUse.add(peer.conn)
  closeUnused(inUse)
}
setInterval(sweep, 5000)

async function fail(id: string, message: string): Promise<void> {
  await stop(id)
  send({ type: 'error', id, message })
}

async function info(req: number, source: TorrentSource, tmp: string): Promise<void> {
  const c = await getClient()
  // One that's downloading or seeding can't be added again, but is known already.
  const existing = await c.get(sourceOf(source))
  if (existing?.metadata) {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
    return send({ type: 'info', req, info: describe(existing) })
  }
  const torrent = add(c, source, { path: tmp, deselect: true, skipVerify: true })
  const done = (message: FromWorker): void => {
    clearTimeout(timer)
    send(message)
    torrent.destroy(
      { destroyStore: true },
      () => void rm(tmp, { recursive: true, force: true }).catch(() => {})
    )
  }
  const timer = setTimeout(
    () => done({ type: 'info', req, error: 'No one sharing this torrent could be found' }),
    90_000
  )
  torrent.once('metadata', () => {
    const error = unsafe(torrent)
    done({ type: 'info', req, ...(error ? { error } : { info: describe(torrent) }) })
  })
  torrent.once('error', (error: Error) => done({ type: 'info', req, error: error.message }))
}

function flushUsage(): void {
  const { bytes, sent } = takeUsage()
  const { written, read } = disk
  disk.written = disk.read = 0
  if (Object.keys(bytes).length || Object.keys(sent).length || written || read)
    send({ type: 'usage', bytes, sent, written, read })
}
setInterval(flushUsage, 1000)

port.on('message', (event: { data: ToWorker }) => {
  const m = event.data
  if (m.type === 'networks') setNetworks(m.adapters, m.bindDevices)
  else if (m.type === 'networkLimits') setNetworkLimits(m.rates)
  else if (m.type === 'limit')
    void getClient().then((c) => c.throttleDownload(m.rate > 0 ? m.rate : -1))
  else if (m.type === 'uploadLimit') uploads.setRate(m.rate)
  else if (m.type === 'sharing') {
    sharingOn = m.on
    for (const torrent of client?.torrents ?? []) {
      if (!sharingOn) for (const wire of torrent.wires ?? []) wire.choke()
      // Let back in everyone who still asks. WebTorrent lets a peer in only when it first asks,
      // and its regular choice skips peers it wrongly takes for having everything.
      else for (const wire of torrent.wires ?? []) if (wire.peerInterested) wire.unchoke()
    }
  } else if (m.type === 'info')
    void info(m.req, m.source, m.tmp).catch((e) =>
      send({ type: 'info', req: m.req, error: String(e?.message ?? e) })
    )
  else if (m.type === 'start')
    void start(m).catch((e) => send({ type: 'error', id: m.id, message: String(e?.message ?? e) }))
  else if (m.type === 'stop') void stop(m.id).then(() => send({ type: 'stopped', id: m.id }))
  else if (m.type === 'select') select(m.id, m.files)
})
