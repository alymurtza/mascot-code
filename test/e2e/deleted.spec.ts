import { expect, test } from '@playwright/test'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { randomFile, sha256, startServer, type TestServer } from '../support/server'
import { magnetTo, Swarm } from '../support/torrents'
import { launch, type Launched } from './app'

let run: Launched
let swarm: Swarm
let server: TestServer
test.beforeAll(async () => {
  server = await startServer()
})
test.afterAll(async () => {
  await server.close()
})
test.beforeEach(() => {
  swarm = new Swarm()
})
test.afterEach(async () => {
  await run?.close()
  await swarm.close()
})

// 100,000 bytes over 32 KB pieces: a.bin's last piece also holds the start of b.bin.
const files = { 'a.bin': randomFile(100_000), 'b.bin': randomFile(300_000) }
const PIECES = { pieceLength: 32 * 1024 }

async function addTorrent(chosen: string[], seederOptions: object = {}): Promise<string> {
  const { client, torrent } = await swarm.seeder('Pair', files, seederOptions, PIECES)
  const magnet = magnetTo(torrent, client)
  const info = await run.call('torrentInfo', { magnet })
  const pick = chosen.map((n) => info.files.findIndex((f) => f.name === n))
  const d = await run.call('add', {
    url: magnet,
    torrent: { source: { magnet }, info, files: pick }
  })
  return d.id
}

test('a skipped file never holds back a chosen one that shares a piece with it', async () => {
  run = await launch()
  await addTorrent(['a.bin'])
  const [done] = await run.until((l) => l[0]?.status === 'done', 30_000)
  expect(sha256(readFileSync(join(done.path, 'a.bin')))).toBe(sha256(files['a.bin']))
})

test('a file deleted from a finished torrent and ticked again is fetched again', async () => {
  run = await launch()
  const id = await addTorrent(['a.bin', 'b.bin'])
  const [done] = await run.until((l) => l[0]?.status === 'done', 30_000)
  await run.call('setTorrentFiles', id, [0])
  rmSync(join(done.path, 'b.bin'))
  await run.call('setTorrentFiles', id, [0, 1])
  const [again] = await run.until(
    (l) =>
      l[0]?.status === 'done' && !!l[0].files?.every((f) => f.selected && f.received === f.length),
    30_000
  )
  expect(sha256(readFileSync(join(again.path, 'b.bin')))).toBe(sha256(files['b.bin']))
})

test('a torrent file deleted while downloading is fetched again', async () => {
  run = await launch()
  await addTorrent(['a.bin', 'b.bin'], { uploadLimit: 40_000 })
  const [going] = await run.until((l) => (l[0]?.received ?? 0) > 60_000, 30_000)
  rmSync(join(going.path, 'a.bin'), { force: true })
  const [done] = await run.until((l) => l[0]?.status === 'done', 60_000)
  for (const [name, body] of Object.entries(files))
    expect(sha256(readFileSync(join(done.path, name))), name).toBe(sha256(body))
})

test('a web download whose file is deleted while downloading starts again', async () => {
  const body = randomFile(3 * 1024 * 1024)
  server.files.set('/gone.bin', { body, rate: 400_000 })
  run = await launch()
  await run.call('add', { url: server.url('/gone.bin') })
  await run.until((l) => l[0].received > 512 * 1024)
  rmSync(join(run.downloads, 'gone.bin.mascot-part'), { force: true })
  server.files.get('/gone.bin')!.rate = 0
  await run.until((l) => l[0].status === 'done', 30_000)
  expect(sha256(readFileSync(join(run.downloads, 'gone.bin')))).toBe(sha256(body))
})
