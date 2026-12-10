import dgram from 'node:dgram'
import { EventEmitter } from 'node:events'
import net, { isIPv6, type Socket } from 'node:net'
import { Duplex } from 'node:stream'
import type { Adapter } from '../../shared/network'
import { connectOnDevice } from '../net/bind'
import { Limiter } from '../engine/throttle'

/**
 * Outgoing peer connections spread over the networks downloads may use. WebTorrent opens each
 * peer connection with net.connect; in the torrent process that function is replaced by one
 * that picks the network with the fewest connections and leaves through it.
 */

let adapters: Adapter[] = []
let bindDevices = false
const original = net.connect.bind(net) as typeof net.connect
/** Open connections and how many bytes each had read and sent at the last report. */
const open = new Map<Paced, { adapter: string; read: number; sent: number }>()

/** A peer connection on one network: it leaves through that network's device (Linux, macOS) or
 * from its address, connects in the background, and paces what it reads and sends to the
 * network's speed limit. Behaves like the socket WebTorrent expects: 'connect', 'error', 'close', data. */
class Paced extends Duplex {
  private socket: Socket | null = null
  private waiting: (() => void) | null = null
  /** A chunk is waiting for the speed limit: nothing else is read until it's through. */
  private held = false
  private endAfterHeld = false
  bytesRead = 0
  bytesSent = 0

  constructor(
    connecting: Promise<Socket>,
    private readonly adapter: string,
    readonly remoteAddress: string,
    readonly remotePort: number
  ) {
    super()
    connecting.then(
      (socket) => {
        if (this.destroyed) return socket.destroy()
        this.socket = socket
        socket.on('data', (chunk: Buffer) => this.arrived(socket, chunk))
        socket.on('end', () => {
          if (this.held) this.endAfterHeld = true
          else this.push(null)
        })
        socket.on('error', (error) => this.destroy(error))
        socket.on('close', () => this.destroy())
        this.emit('connect')
        this.waiting?.()
      },
      (error: Error) => this.destroy(error)
    )
  }

  private arrived(socket: Socket, chunk: Buffer): void {
    this.bytesRead += chunk.length
    const limiter = limiters.get(this.adapter)
    if (!limiter || !(limiter.rate > 0)) {
      if (!this.push(chunk)) socket.pause()
      return
    }
    // Over the network's speed limit: stop reading until its turn comes.
    socket.pause()
    this.held = true
    void limiter.take(chunk.length).then(() => {
      this.held = false
      if (this.destroyed) return
      const more = this.push(chunk)
      if (this.endAfterHeld) this.push(null)
      else if (more) socket.resume()
    })
  }

  _read(): void {
    if (!this.held) this.socket?.resume()
  }

  _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    if (!this.socket) {
      this.waiting = () => this._write(chunk, _encoding, done)
      return
    }
    const socket = this.socket
    const write = (): void => {
      if (this.destroyed) return done()
      this.bytesSent += chunk.length
      socket.write(chunk, done)
    }
    const limiter = limiters.get(this.adapter)
    if (limiter && limiter.rate > 0) void limiter.take(chunk.length).then(write)
    else write()
  }

  _final(done: () => void): void {
    this.socket?.end()
    done()
  }

  _destroy(error: Error | null, done: (error: Error | null) => void): void {
    this.socket?.destroy()
    done(error)
  }

  setTimeout(): this {
    return this
  }
  setNoDelay(): this {
    return this
  }
  setKeepAlive(): this {
    return this
  }
}

/** Each network's own speed limit (bytes/s), shared by every torrent connection on it. */
const limiters = new Map<string, Limiter>()

export function setNetworkLimits(rates: Record<string, number>): void {
  for (const [id, limiter] of limiters) if (!(id in rates)) limiter.setRate(0)
  for (const [id, rate] of Object.entries(rates)) {
    const limiter = limiters.get(id)
    if (limiter) limiter.setRate(rate)
    else limiters.set(id, new Limiter(rate))
  }
}

function connectPlain(host: string, port: number, localAddress?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = original({ host, port, localAddress })
    s.once('connect', () => resolve(s))
    s.once('error', reject)
  })
}

function pick(remote: string): Adapter | undefined {
  const v6 = isIPv6(remote)
  const usable = adapters.filter((a) => (v6 ? a.ipv6 : a.ipv4))
  if (usable.length === 0) return undefined
  const counts = new Map(usable.map((a) => [a.id, 0]))
  for (const { adapter } of open.values())
    if (counts.has(adapter)) counts.set(adapter, counts.get(adapter)! + 1)
  return usable.reduce((best, a) => (counts.get(a.id)! < counts.get(best.id)! ? a : best))
}

function track(conn: Paced, adapter: string): void {
  open.set(conn, { adapter, read: 0, sent: 0 })
  conn.once('close', () => {
    report(conn)
    open.delete(conn)
  })
}

/** Bytes per network since the last call, including connections closed in between. */
let received: Record<string, number> = {}
let sent: Record<string, number> = {}
function report(conn: Paced): void {
  const entry = open.get(conn)
  if (!entry) return
  const { adapter } = entry
  if (conn.bytesRead > entry.read)
    received[adapter] = (received[adapter] ?? 0) + conn.bytesRead - entry.read
  if (conn.bytesSent > entry.sent)
    sent[adapter] = (sent[adapter] ?? 0) + conn.bytesSent - entry.sent
  entry.read = conn.bytesRead
  entry.sent = conn.bytesSent
}

export function takeUsage(): { bytes: Record<string, number>; sent: Record<string, number> } {
  for (const conn of open.keys()) report(conn)
  const out = { bytes: received, sent }
  received = {}
  sent = {}
  return out
}

/** Closes connections no torrent uses. WebTorrent can lose track of one: a peer that others
 * report as gone is closed while still in its queue, then connected to anyway, and that
 * connection is never closed (seen with real torrents: idle connections stayed after pausing). */
export function closeUnused(inUse: Set<unknown>): void {
  for (const conn of open.keys()) if (!inUse.has(conn)) conn.destroy()
}

/** The networks to use; connections on networks no longer allowed are closed. */
export function setNetworks(next: Adapter[], devices: boolean): void {
  adapters = next
  bindDevices = devices
  const allowed = new Set(next.map((a) => a.id))
  for (const [conn, { adapter }] of open) if (!allowed.has(adapter)) conn.destroy()
  for (const socket of udpSockets) socket.networksChanged(allowed)
}

const udpSockets = new Set<RoutedUdp>()

/**
 * A UDP socket (the DHT, UDP trackers) that follows the same rules as peer connections: one real
 * socket per network it uses, bound to that network's address, paced to its speed limit, counted
 * in its usage, and closed when the network is switched off. Answers go back the way the asker
 * came. Behaves like the dgram socket those libraries expect.
 */
class RoutedUdp extends EventEmitter {
  private readonly real = new Map<string, dgram.Socket>()
  /** Which network each remote address was last heard on or sent to. */
  private readonly route = new Map<string, string>()
  private port = 0
  private bound = false
  private closed = false
  private unrefd = false

  constructor(private readonly type: 'udp4' | 'udp6') {
    super()
    udpSockets.add(this)
  }

  bind(...args: unknown[]): this {
    const port = typeof args[0] === 'number' ? args[0] : 0
    const done = args.find((a) => typeof a === 'function') as (() => void) | undefined
    this.port = port
    this.bound = true
    if (done) this.once('listening', done)
    void this.open().then(() => this.emit('listening'))
    return this
  }

  address(): { address: string; family: string; port: number } {
    const v6 = this.type === 'udp6'
    return { address: v6 ? '::' : '0.0.0.0', family: v6 ? 'IPv6' : 'IPv4', port: this.port }
  }

  private usable(): Adapter[] {
    return adapters.filter((a) => (this.type === 'udp6' ? a.ipv6 : a.ipv4))
  }

  /** Opens a real socket on each usable network that hasn't one yet. */
  private async open(): Promise<void> {
    // The first sets the port, so every network uses the same one when it can.
    const [first, ...rest] = this.usable()
    if (first) await this.socketFor(first)
    await Promise.all(rest.map((a) => this.socketFor(a)))
  }

  /** Remembers the network a remote (address or name) uses; the oldest go past a limit. */
  private remember(remote: string, adapter: string): void {
    this.route.delete(remote)
    this.route.set(remote, adapter)
    if (this.route.size > 10_000) this.route.delete(this.route.keys().next().value!)
  }

  private socketFor(adapter: Adapter): Promise<dgram.Socket | undefined> {
    const have = this.real.get(adapter.id)
    if (have) return Promise.resolve(have)
    if (this.closed) return Promise.resolve(undefined)
    const address = this.type === 'udp6' ? adapter.ipv6! : adapter.ipv4!
    const socket = createUdp(this.type)
    this.real.set(adapter.id, socket)
    socket.on('message', (msg: Buffer, rinfo: dgram.RemoteInfo) =>
      this.arrived(adapter.id, msg, rinfo)
    )
    socket.on('error', () => {})
    if (this.unrefd) socket.unref()
    return new Promise((resolve) => {
      const tryBind = (port: number): void => {
        const failed = (error: NodeJS.ErrnoException): void => {
          // The same port is taken on this network: any port will do.
          if (port !== 0 && error.code === 'EADDRINUSE') return tryBind(0)
          this.real.delete(adapter.id)
          socket.close()
          resolve(undefined)
        }
        socket.once('error', failed)
        socket.bind(port, address, () => {
          // Only binding errors close it; later ones don't.
          socket.off('error', failed)
          if (!this.port) this.port = socket.address().port
          resolve(socket)
        })
      }
      tryBind(this.port)
    })
  }

  private arrived(adapter: string, msg: Buffer, rinfo: dgram.RemoteInfo): void {
    if (!this.real.has(adapter)) return
    received[adapter] = (received[adapter] ?? 0) + msg.length
    this.remember(rinfo.address, adapter)
    const deliver = (): void => {
      if (this.real.has(adapter)) this.emit('message', msg, rinfo)
    }
    const limiter = limiters.get(adapter)
    if (limiter && limiter.rate > 0) void limiter.take(msg.length).then(deliver)
    else deliver()
  }

  send(msg: Buffer, ...args: unknown[]): void {
    // send(msg, offset, length, port, host, cb) or send(msg, port, host, cb)
    const [offset, length, port, host] =
      typeof args[2] === 'number'
        ? (args as [number, number, number, string])
        : [0, msg.length, args[0] as number, args[1] as string]
    const done = args.find((a) => typeof a === 'function') as
      ((error: Error | null) => void) | undefined
    const usable = this.usable()
    const routed = usable.find((a) => a.id === this.route.get(host))
    // Spread over the networks, like peer connections; a remote keeps the network it's on.
    const adapter = routed ?? usable[Math.floor(Math.random() * usable.length)]
    if (!adapter || this.closed) return done?.(new Error('No network can be used right now'))
    // Names too: a UDP tracker expects every message from the address it first heard.
    this.remember(host, adapter.id)
    const data = msg.subarray(offset, offset + length)
    void this.socketFor(adapter).then((socket) => {
      if (!socket) return done?.(new Error('No network can be used right now'))
      const go = (): void => {
        if (!this.real.has(adapter.id)) return done?.(new Error('That network was switched off'))
        sent[adapter.id] = (sent[adapter.id] ?? 0) + data.length
        socket.send(data, port, host, (error) => done?.(error ?? null))
      }
      const limiter = limiters.get(adapter.id)
      if (limiter && limiter.rate > 0) void limiter.take(data.length).then(go)
      else go()
    })
  }

  /** Real sockets on networks no longer allowed are closed; new networks join if it's bound. */
  networksChanged(allowed: Set<string>): void {
    for (const [id, socket] of this.real)
      if (!allowed.has(id)) {
        this.real.delete(id)
        socket.close()
      }
    for (const [remote, id] of this.route) if (!allowed.has(id)) this.route.delete(remote)
    if (this.bound) void this.open()
  }

  close(done?: () => void): void {
    if (this.closed) return
    this.closed = true
    udpSockets.delete(this)
    for (const socket of this.real.values()) socket.close()
    this.real.clear()
    if (done) this.once('close', done)
    queueMicrotask(() => this.emit('close'))
  }

  unref(): this {
    this.unrefd = true
    for (const socket of this.real.values()) socket.unref()
    return this
  }

  ref(): this {
    this.unrefd = false
    for (const socket of this.real.values()) socket.ref()
    return this
  }
}

const createUdp = dgram.createSocket.bind(dgram) as (type: 'udp4' | 'udp6') => dgram.Socket

/** Replaces dgram.createSocket in the torrent process: the DHT and UDP trackers follow the rules. */
export function installRoutedUdp(): void {
  ;(dgram as { createSocket: unknown }).createSocket = (
    type: 'udp4' | 'udp6' | { type: 'udp4' | 'udp6' }
  ): RoutedUdp => new RoutedUdp(typeof type === 'string' ? type : type.type)
}

export function installPeerSockets(): void {
  installRoutedUdp()
  // No one can connect to Mascot: those connections would go around the chosen networks, their
  // limits and switching them off. WebTorrent still needs something to listen on.
  const create = net.createServer.bind(net) as typeof net.createServer
  ;(net as { createServer: unknown }).createServer = (): net.Server => {
    const server = create()
    server.maxConnections = 0
    const listen = server.listen.bind(server) as (p: number, h: string, f: () => void) => net.Server
    server.listen = ((port: number, done: () => void) =>
      listen(port, '127.0.0.1', done)) as typeof server.listen
    return server
  }
  ;(net as { connect: unknown }).connect = (...args: unknown[]): Socket | Paced => {
    const opts = (typeof args[0] === 'object' ? args[0] : { port: args[0], host: args[1] }) as {
      host: string
      port: number
    }
    const adapter = pick(opts.host)
    if (!adapter) {
      // No network may be used: fail the connection.
      const s = new net.Socket()
      queueMicrotask(() => s.destroy(new Error('No network can be used right now')))
      return s
    }
    const local = isIPv6(opts.host) ? adapter.ipv6 : adapter.ipv4
    const connecting =
      bindDevices && adapter.device
        ? connectOnDevice(adapter.device, opts.host, opts.port, 10_000).then(
            (s) => s ?? connectPlain(opts.host, opts.port, local)
          )
        : connectPlain(opts.host, opts.port, local)
    const conn = new Paced(connecting, adapter.id, opts.host, opts.port)
    track(conn, adapter.id)
    return conn
  }
}
