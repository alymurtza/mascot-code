/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomFile } from '../support/server'
import { launch } from './app'

test('torrent uploads are shown, and their limit can change during a download', async () => {
  test.setTimeout(150_000)
  const dir = mkdtempSync(join(tmpdir(), 'mascot-up-'))
  mkdirSync(join(dir, 'seed', 'SecretPack'), { recursive: true })
  mkdirSync(join(dir, 'other'))
  // Big enough to still be downloading after every step below.
  writeFileSync(join(dir, 'seed', 'SecretPack', 'private.bin'), randomFile(100_000_000))
  const { default: WebTorrent } = await import('webtorrent')
  const opts: any = {
    dht: false,
    tracker: false,
    lsd: false,
    utp: false,
    natUpnp: false,
    natPmp: false,
    webSeeds: false
  }
  const seeder: any = new WebTorrent({ ...opts, uploadLimit: 1_500_000 })
  const t: any = await new Promise((r) =>
    seeder.seed(join(dir, 'seed', 'SecretPack'), { announce: [] }, r)
  )
  await new Promise<void>((r) => (seeder.address() ? r() : seeder.once('listening', r)))
  // Has nothing, and never learns of the seeder: all it gets comes from Mascot.
  const other: any = new WebTorrent(opts)
  const got: any = other.add(t.torrentFile, { path: join(dir, 'other'), announce: [] })
  await new Promise<void>((r) => (other.address() ? r() : other.once('listening', r)))
  const pe = (c: any): string => '&x.pe=127.0.0.1:' + c.address().port
  const magnet = t.magnetURI + pe(seeder) + pe(other)
  const run = await launch()
  /** Bytes/s the other computer got, over a few seconds. */
  const rate = async (ms = 7000): Promise<number> => {
    const from = got.received
    const at = Date.now()
    await run.page.waitForTimeout(ms)
    return ((got.received - from) * 1000) / (Date.now() - at)
  }
  try {
    const info = await run.call('torrentInfo', { magnet })
    const { id } = await run.call('add', { url: magnet, torrent: { source: { magnet }, info } })
    await run.until((l) => (l[0]?.uploadSpeed ?? 0) > 500_000, 30_000)
    await expect(run.page.getByText(/^uploading/i)).toBeVisible()
    const free = await rate(4000)

    await run.call('updateSettings', { torrentUploadLimit: 300_000 })
    await run.page.waitForTimeout(4000)
    const limited = await rate()
    const shown = (await run.list())[0].uploadSpeed ?? 0

    await run.call('updateSettings', { torrentUploadLimit: 50_000 })
    await run.page.waitForTimeout(4000)
    const low = await rate()

    // Sharing off: nothing goes to the other, while Mascot still downloads.
    await run.call('updateSettings', { torrentUploadLimit: 0, torrentShare: false })
    await run.page.waitForTimeout(1500)
    const off = await rate(4000)
    const downloading = (await run.list())[0].speed
    await run.call('updateSettings', { torrentShare: true })
    await run.page.waitForTimeout(1500)
    const freeAgain = await rate(4000)
    console.log('upload', { free, limited, shown, low, off, downloading, freeAgain })
    // At most the end of a block already on its way.
    expect(off).toBeLessThan(4_000)
    expect(downloading).toBeGreaterThan(0)
    expect(free).toBeGreaterThan(600_000)
    expect(limited).toBeGreaterThan(100_000)
    expect(limited).toBeLessThan(360_000)
    expect(shown).toBeLessThan(450_000)
    expect(low).toBeGreaterThan(5_000)
    expect(low).toBeLessThan(70_000)
    expect(freeAgain).toBeGreaterThan(600_000)

    // The amount sent is kept when it's paused, and carries on from there.
    await run.call('act', [id], 'pause')
    const [paused] = await run.until((l) => l[0].status === 'paused')
    const sent = paused.uploaded ?? 0
    console.log('sent', sent, 'other got', got.received)
    expect(Math.abs(sent - got.received)).toBeLessThan(got.received * 0.1)
    expect(paused.uploadSpeed ?? 0).toBe(0)
    await run.call('act', [id], 'resume')
    await run.until((l) => l[0].status === 'running')
    await run.page.waitForTimeout(1500)
    expect((await run.list())[0].uploaded).toBeGreaterThanOrEqual(sent)

    // Uploading ends with the download.
    await run.until((l) => l[0].status === 'done', 60_000)
    await run.page.waitForTimeout(1000)
    const atEnd = got.received
    await run.page.waitForTimeout(3000)
    expect(got.received).toBe(atEnd)

    const log = readFileSync(join(run.userData, 'logs', 'mascot.log'), 'utf8')
    console.log(log)
    expect(log).toContain(`torrent download ${id.slice(0, 8)}`)
    for (const s of ['SecretPack', 'private.bin', 'magnet:', t.infoHash, run.userData, '127.0.0.1'])
      expect(log).not.toContain(s)
    expect(log.match(/Networks in use/g)!.length).toBeLessThan(5)
  } finally {
    await run.close()
    await Promise.all([seeder, other].map((c) => new Promise((r) => c.destroy(r))))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the log notes failures without private details, and when Mascot didn’t close normally', async () => {
  test.setTimeout(120_000)
  // A link that stops working part-way.
  let expired = false
  const server = createServer((req, res) => {
    if (expired) {
      res.writeHead(403)
      return res.end()
    }
    res.writeHead(200, { 'content-length': 20_000_000 })
    if (req.method === 'HEAD') return res.end()
    const timer = setInterval(() => {
      if (!expired && !res.destroyed) return res.write(Buffer.alloc(30_000))
      clearInterval(timer)
      return res.destroy()
    }, 50)
  })
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
  let run = await launch()
  const { userData } = run
  const read = (): string => readFileSync(join(userData, 'logs', 'mascot.log'), 'utf8')
  try {
    const port = (server.address() as AddressInfo).port
    await run.call('add', { url: `http://127.0.0.1:${port}/secret-name.bin?token=hush` })
    await run.until((l) => l[0]?.received > 0)
    expired = true
    await run.until((l) => l[0]?.status === 'failed', 60_000)
    await expect.poll(read).toMatch(/to failed: \S+|added: failed: \S+/)
    for (const s of ['secret-name', 'hush', '127.0.0.1', userData]) expect(read()).not.toContain(s)

    // A normal close isn't reported as a problem.
    await run.app.close()
    expect(read()).toContain('Mascot closed')
    run = await launch({ userData })
    expect(read()).not.toContain('didn’t close normally')

    // Nor is being ended while Windows shuts down.
    await run.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].emit('session-end')
    })
    const ended = new Promise((r) => run.app.process().once('exit', r))
    run.app.process().kill('SIGKILL')
    await ended
    run = await launch({ userData })
    expect(read()).toContain('shutting down or signing out')
    expect(read()).not.toContain('didn’t close normally')

    // Being ended by force is.
    const gone = new Promise((r) => run.app.process().once('exit', r))
    run.app.process().kill('SIGKILL')
    await gone
    run = await launch({ userData })
    expect(read()).toContain('didn’t close normally')
    console.log(read())
  } finally {
    await run.close()
    server.closeAllConnections()
    server.close()
  }
})

test('a very low upload limit slows uploads, not downloads', async () => {
  test.setTimeout(90_000)
  const dir = mkdtempSync(join(tmpdir(), 'mascot-up-'))
  mkdirSync(join(dir, 'seed', 'Pack'), { recursive: true })
  mkdirSync(join(dir, 'other'))
  writeFileSync(join(dir, 'seed', 'Pack', 'big.bin'), randomFile(60_000_000))
  const { default: WebTorrent } = await import('webtorrent')
  const opts: any = {
    dht: false,
    tracker: false,
    lsd: false,
    utp: false,
    natUpnp: false,
    natPmp: false,
    webSeeds: false
  }
  const seeder: any = new WebTorrent({ ...opts, uploadLimit: 1_500_000 })
  const t: any = await new Promise((r) =>
    seeder.seed(join(dir, 'seed', 'Pack'), { announce: [] }, r)
  )
  await new Promise<void>((r) => (seeder.address() ? r() : seeder.once('listening', r)))
  const other: any = new WebTorrent(opts)
  const got: any = other.add(t.torrentFile, { path: join(dir, 'other'), announce: [] })
  await new Promise<void>((r) => (other.address() ? r() : other.once('listening', r)))
  const pe = (c: any): string => '&x.pe=127.0.0.1:' + c.address().port
  const magnet = t.magnetURI + pe(seeder) + pe(other)
  const run = await launch()
  try {
    await run.call('updateSettings', { torrentUploadLimit: 125 })
    const info = await run.call('torrentInfo', { magnet })
    await run.call('add', { url: magnet, torrent: { source: { magnet }, info } })
    await run.until((l) => (l[0]?.received ?? 0) > 3_000_000, 30_000)
    const [from, at] = [(await run.list())[0].received, Date.now()]
    // The upload speed shown is what's shared, not the requests for what's downloaded.
    let shown = 0
    for (let i = 0; i < 12; i++) {
      await run.page.waitForTimeout(500)
      shown = Math.max(shown, (await run.list())[0].uploadSpeed ?? 0)
    }
    const down = (((await run.list())[0].received - from) * 1000) / (Date.now() - at)
    console.log(
      'download with a 125 B/s upload limit:',
      Math.round(down / 1000),
      'KB/s | the other got',
      got.received,
      'bytes | shown',
      Math.round(shown),
      'B/s'
    )
    expect(shown).toBeLessThan(1000)
    // Still shown while it's next to nothing, so it's clear the torrent can upload.
    await expect(run.page.getByText(/^uploading \d+ (Kbps|KB\/s)/i)).toBeVisible()
    // The seeder sends up to 1.5 MB/s; requests mustn't wait behind the upload limit.
    expect(down).toBeGreaterThan(800_000)
    // At most what the limit allows in this time, plus one block.
    expect(got.received).toBeLessThan(40_000)
  } finally {
    await run.close()
    await Promise.all([seeder, other].map((c) => new Promise((r) => c.destroy(r))))
    rmSync(dir, { recursive: true, force: true })
  }
})
