import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Adapter } from '../../src/shared/network'
import { checkLink, headersFor } from '../../src/main/engine/probe'
import { safeName } from '../../src/main/engine/names'
import { WebTransfer } from '../../src/main/engine/webTransfer'
import { PacketTable } from '../../src/main/engine/packets'
import { startBridge } from '../../src/main/bridge'
import { markFromWeb } from '../../src/main/fromWeb'
import { staysInside, trackerAllowed, unsafeNames } from '../../src/main/torrent/paths'
import { acceptLink } from '../../src/main/links'

process.env['MASCOT_TEST_ADAPTERS'] = ''
const A: Adapter = { id: 'A', name: 'A', kind: 'ethernet', ipv4: '127.0.0.2' }
const SECRET = { cookie: 'session=secret', referer: 'http://private.example/account' }
const BODY = Buffer.alloc(3_000_000, 7)

/** A file server on its own address (its own "site") that notes the headers it gets. */
async function site(
  address: string,
  redirect?: () => string
): Promise<{ url: string; seen: IncomingHttpHeaders[]; server: Server }> {
  const seen: IncomingHttpHeaders[] = []
  const server = createServer((req, res) => {
    seen.push(req.headers)
    if (redirect) {
      res.writeHead(302, { location: redirect() })
      return res.end()
    }
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')
    const [from, to] = m ? [Number(m[1]), Number(m[2])] : [0, BODY.length - 1]
    res.writeHead(206, {
      'content-range': `bytes ${from}-${to}/${BODY.length}`,
      'content-length': to - from + 1
    })
    res.end(BODY.subarray(from, to + 1))
  })
  await new Promise<void>((r) => server.listen(0, address, r))
  return { url: `http://${address}:${(server.address() as AddressInfo).port}/f.bin`, seen, server }
}

test('sign-in details only go to the site they’re for', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mascot-security-'))
  const other = await site('127.0.0.5')
  const backup = await site('127.0.0.6')
  const first = await site('127.0.0.4', () => other.url)
  try {
    const info = await checkLink(A, first.url, SECRET)
    const transfer = new WebTransfer(
      {
        partPath: join(dir, 'f'),
        size: info.size,
        ranged: true,
        packetSize: PacketTable.packetSizeFor(info.size!),
        sources: [{ url: first.url }, { url: backup.url }],
        headers: SECRET,
        home: first.url,
        perNetwork: 4
      },
      {
        networks: () => [A],
        limiters: () => [],
        received: () => {},
        networkHealth: () => {},
        sourceDropped: () => {}
      }
    )
    assert.equal(await transfer.run(), 'done')
    assert.ok(first.seen.length > 0 && other.seen.length > 0 && backup.seen.length > 0)
    for (const h of first.seen) assert.equal(h.cookie, SECRET.cookie)
    for (const h of [...other.seen, ...backup.seen]) {
      assert.equal(h.cookie, undefined, 'cookie sent to another site')
      assert.equal(h.referer, 'http://private.example/', 'page sent to another site')
    }
  } finally {
    for (const s of [first, other, backup]) {
      s.server.closeAllConnections()
      s.server.close()
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a web page’s mascot:// link can only carry a web or magnet link, never a file', () => {
  const wrap = (u: string): string => 'mascot://add?url=' + encodeURIComponent(u)
  assert.equal(acceptLink(wrap('https://example.com/a')), 'https://example.com/a')
  assert.equal(acceptLink(wrap('magnet:?xt=urn:btih:abc')), 'magnet:?xt=urn:btih:abc')
  assert.equal(acceptLink(wrap('C:\\a.torrent')), undefined)
  // A file that really is there: taken from the computer itself, never from a page's link.
  const dir = mkdtempSync(join(tmpdir(), 'mascot-security-'))
  try {
    const file = join(dir, 'x.torrent')
    writeFileSync(file, '')
    assert.equal(acceptLink(file), file)
    assert.equal(acceptLink(wrap(file)), undefined)
    assert.equal(acceptLink(wrap(wrap(file))), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('names can’t hide what a file is, or be ones Windows acts on', () => {
  assert.equal(safeName('photo‮gpj.exe'), 'photo_gpj.exe')
  assert.ok(!/[‎‏‪-‮⁦-⁩]/.test(safeName('a⁦b‏c.exe')))
  assert.equal(safeName('CON.tar.gz'), '_CON.tar.gz')
  assert.equal(safeName('desktop.ini'), '_desktop.ini')
  assert.equal(safeName('report.pdf'), 'report.pdf')
  assert.equal(safeName('../../x.txt'), '.._.._x.txt')
})

test('sign-in details never go over plain http when the site uses https', () => {
  const own = 'https://site.example/a'
  const headers = { Cookie: 'x', Authorization: 'y', Referer: 'https://site.example/a', range: 'r' }
  assert.deepEqual(headersFor(new URL('https://site.example/b'), own, headers), headers)
  assert.deepEqual(headersFor(new URL('http://site.example/b'), own, headers), { range: 'r' })
  assert.deepEqual(headersFor(new URL('https://cdn.example/b'), own, headers), {
    Referer: 'https://site.example/',
    range: 'r'
  })
})

test('a torrent’s files must all be inside its own folder', () => {
  assert.ok(staysInside('Pack', ['Pack/a.txt', 'Pack/sub/b.txt'], 'linux'))
  assert.ok(staysInside('Pack', ['Pack\\a.txt', 'Pack\\sub\\b.txt'], 'win32'))
  assert.ok(staysInside('movie.mkv', ['movie.mkv'], 'win32'))
  assert.ok(staysInside('A: B', ['A: B/c.txt'], 'linux'))
  for (const [name, path] of [
    ['..', 'mine.txt'],
    ['Pack', 'mine.txt'],
    ['Pack', 'Pack/../mine.txt'],
    ['Pack', 'Pack\\..\\mine.txt'],
    ['Pack', 'Pack/.. /mine.txt'],
    ['Pack/..', 'mine.txt'],
    ['', ''],
    ['.', 'mine.txt'],
    ['mine.txt::$DATA', 'mine.txt::$DATA'],
    ['Pack', 'Pack/mine.txt::$DATA']
  ])
    assert.equal(staysInside(name, [path], 'win32'), false, `${name} | ${path}`)
})

test('downloads are marked as from the internet on Windows only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mascot-security-'))
  try {
    const file = join(dir, 'a.exe')
    await markFromWeb(file, 'linux')
    assert.ok(!existsSync(`${file}:Zone.Identifier`))
    await markFromWeb(file, 'win32')
    assert.match(
      readFileSync(`${file}:Zone.Identifier`, 'utf8'),
      /^\[ZoneTransfer\]\r\nZoneId=3\r\n$/
    )
    await markFromWeb(join(dir, 'missing', 'a.exe'), 'win32')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('only Mascot’s own extension can hand over downloads', async () => {
  const taken: string[] = []
  const bridge = await startBridge(
    { version: '1', minBytes: () => 0, take: (d) => taken.push(d.url), show: () => {} },
    [0]
  )
  const { port } = bridge!.server.address() as AddressInfo
  const send = (headers: Record<string, string>): Promise<number> =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: '/download',
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers }
        },
        (res) => {
          res.resume()
          resolve(res.statusCode!)
        }
      )
      req.on('error', reject)
      req.end(JSON.stringify({ url: 'https://example.com/a' }))
    })
  try {
    assert.equal(await send({}), 200) // the native host
    assert.equal(await send({ origin: 'chrome-extension://jdbajgaajkoafbdfgnldbfmloclfgnjg' }), 200)
    assert.equal(taken.length, 2)
    assert.equal(
      await send({ origin: 'moz-extension://0d1f6f0e-1111-2222-3333-444455556666' }),
      403
    )
    assert.equal(await send({ 'sec-fetch-site': 'cross-site' }), 403)
    assert.equal(await send({ origin: 'chrome-extension://abcdefghijklmnop' }), 403)
    assert.equal(await send({ origin: 'https://example.com' }), 403)
    assert.equal(await send({ origin: 'null' }), 403)
    assert.equal(await send({ host: `evil.example:${port}` }), 403)
    assert.equal(taken.length, 2)
  } finally {
    bridge!.server.close()
  }
})

test(
  'a link with an IP address needs a certificate for that address',
  { skip: noOpenssl() },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'mascot-security-'))
    try {
      const attempt = (name: string): string => {
        const [key, cert] = [join(dir, 'k.pem'), join(dir, 'c.pem')]
        const args = [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-subj',
          '/CN=t'
        ]
        execFileSync(
          'openssl',
          [...args, '-keyout', key, '-out', cert, '-addext', `subjectAltName=${name}`],
          { stdio: 'ignore' }
        )
        // In its own process: the certificate is only trusted from the start of one.
        const script = `
        const { createServer } = require('node:https')
        const { readFileSync } = require('node:fs')
        const { connectVia } = require('./src/main/net/connect.ts')
        const s = createServer({ key: readFileSync(process.argv[1]), cert: readFileSync(process.argv[2]) })
        s.listen(0, '127.0.0.4', () =>
          connectVia({ id: 'A', name: 'A', kind: 'ethernet', ipv4: '127.0.0.2' }, '127.0.0.4', s.address().port, { secure: true, timeoutMs: 5000 })
            .then(() => 'accepted', (e) => e.code)
            .then((r) => { console.log(r); process.exit(0) }))`
        return execFileSync(process.execPath, ['--import', 'tsx', '-e', script, key, cert], {
          env: { ...process.env, NODE_EXTRA_CA_CERTS: cert, MASCOT_TEST_ADAPTERS: '' },
          encoding: 'utf8'
        }).trim()
      }
      assert.equal(attempt('IP:127.0.0.4'), 'accepted')
      assert.equal(attempt('DNS:localhost'), 'ERR_TLS_CERT_ALTNAME_INVALID')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
)

function noOpenssl(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
    return false
  } catch {
    return true
  }
}

test('torrents can’t hide what a file is; Arabic and Hebrew names are fine', () => {
  assert.equal(unsafeNames('Pack', ['Pack/a.txt']), undefined)
  assert.equal(unsafeNames('\u0633\u200f', ['\u0633\u200f/\u05d0\u200e.txt']), undefined)
  assert.match(unsafeNames('Pack', ['Pack/photo\u202egpj.exe'])!, /hides/)
  assert.match(unsafeNames('Pa\u2067ck', ['Pa\u2067ck/a'])!, /hides/)
  assert.match(unsafeNames('..', ['a'])!, /outside/)
})

test('trackers can’t be devices at home, and only web and UDP ones are used', () => {
  for (const ok of [
    'udp://tracker.example:80',
    'http://tracker.example/announce',
    'https://8.8.8.8/announce',
    'http://[2606:4700::1]/announce'
  ])
    assert.ok(trackerAllowed(ok), ok)
  for (const bad of [
    'ws://tracker.example',
    'wss://tracker.example',
    'http://192.168.1.1/reboot',
    'http://10.0.0.1/',
    'http://127.1/',
    'http://0x7f000001/',
    'http://2130706433/',
    'http://169.254.169.254/latest',
    'http://localhost./',
    'http://router/',
    'http://nas.local/',
    'http://[::1]/',
    'http://[::ffff:192.168.1.1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://',
    'file:///etc/passwd'
  ])
    assert.equal(trackerAllowed(bad), false, bad)
})

test('the torrent process takes no connections, and listens on this computer only', async () => {
  const { default: net } = await import('node:net')
  const { installPeerSockets } = await import('../../src/main/torrent/peerSockets')
  const [createServer, connect] = [net.createServer, net.connect]
  installPeerSockets()
  const server = net.createServer()
  Object.assign(net, { createServer, connect })
  let reached = false
  server.on('connection', () => (reached = true))
  await new Promise<void>((r) => server.listen(0, () => r()))
  try {
    const { address, port } = server.address() as AddressInfo
    assert.equal(address, '127.0.0.1')
    const socket = connect({ port, host: '127.0.0.1' })
    await new Promise<void>((r) => {
      socket.once('close', () => r())
      socket.on('error', () => {})
      socket.resume()
    })
    assert.equal(reached, false)
  } finally {
    server.close()
  }
})

/* eslint-disable @typescript-eslint/no-explicit-any -- WebTorrent has no types */
test('a peer connection WebTorrent has lost track of is closed', async () => {
  const { default: net } = await import('node:net')
  const { closeUnused, installPeerSockets, setNetworks } =
    await import('../../src/main/torrent/peerSockets')
  const [createServer, connect] = [net.createServer, net.connect]
  const server = createServer()
  let [opened, closed] = [0, 0]
  server.on('connection', (socket) => {
    opened++
    socket.on('close', () => closed++).resume()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  installPeerSockets()
  setNetworks([{ id: 'A', name: 'A', kind: 'ethernet', ipv4: '127.0.0.2' }], false)
  const { default: WebTorrent } = await import('webtorrent')
  const client: any = new WebTorrent({
    dht: false,
    tracker: false,
    lsd: false,
    utp: false,
    natUpnp: false,
    natPmp: false
  } as any)
  try {
    const t: any = await new Promise((r) =>
      client.seed(Buffer.alloc(40_000, 1), { name: 'x', announce: [] }, r)
    )
    const addr = `127.0.0.1:${(server.address() as AddressInfo).port}`
    // What WebTorrent does when other peers say one has gone while it waits in the queue.
    t.addPeer(addr)
    const lost = t._peers.get(addr)
    t._numPending = client.maxConns
    t._queue.push(lost)
    t.removePeer(addr)
    t._numPending = 0
    t._drain()
    await new Promise((r) => setTimeout(r, 300))
    // The first connection closed with its peer; the second is the one nothing tracks.
    assert.deepEqual([opened, closed], [2, 1])
    const inUse = new Set<unknown>()
    for (const p of t._peers.values()) if (p.conn) inUse.add(p.conn)
    closeUnused(inUse)
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(closed, 2)
  } finally {
    Object.assign(net, { createServer, connect })
    client.destroy()
    server.close()
  }
})
/* eslint-enable @typescript-eslint/no-explicit-any */
