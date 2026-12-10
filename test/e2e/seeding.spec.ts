/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { createServer as createTcp, type AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomFile, sha256 } from '../support/server'
import { magnetTo, Swarm } from '../support/torrents'
import { launch, type Launched } from './app'

let swarm: Swarm
let run: Launched | undefined
test.beforeEach(() => {
  swarm = new Swarm()
})
test.afterEach(async () => {
  await run?.close()
  run = undefined
  await swarm.close()
})

async function addMagnet(magnet: string, more: object = {}): Promise<string> {
  const info = await run!.call('torrentInfo', { magnet })
  const d = await run!.call('add', { url: magnet, torrent: { source: { magnet }, info }, ...more })
  return d.id
}

async function startTracker(): Promise<{ tracker: any; announce: string[] }> {
  // @ts-expect-error it has no types
  const { Server } = await import('bittorrent-tracker')
  const tracker: any = new Server({ udp: false, ws: false, stats: false, interval: 1000 })
  await new Promise<void>((r) => tracker.listen(0, '127.0.0.1', r))
  return { tracker, announce: [`http://127.0.0.1:${tracker.http.address().port}/announce`] }
}

test('seeding: carries on after a restart, stops at its ratio, and never downloads again', async () => {
  test.setTimeout(150_000)
  const { tracker, announce } = await startTracker()
  const env = { MASCOT_TEST_TRACKERS: '1' }
  try {
    const body = randomFile(6_000_000)
    const { client, torrent } = await swarm.seeder('Pack', { 'a.bin': body }, {}, { announce })
    const file = Buffer.from(torrent.torrentFile)
    run = await launch({ env })
    const { userData, downloads } = run
    await run.call('updateSettings', { seedAfter: true })
    const id = await addMagnet(magnetTo(torrent, client))
    const seeding = (): Promise<unknown> =>
      run!.until((l) => l[0]?.status === 'done' && l[0].seeding === 'seeding')
    await seeding()
    // "Seed when done" off: it moves to Finished; on again, it carries on.
    await run.call('updateSettings', { seedAfter: false })
    await run.until((l) => !l[0].seeding && l[0].seedResume === true)
    await run.call('updateSettings', { seedAfter: true })
    await seeding()
    await expect(run.page.getByText('Seeding · No one is downloading')).toBeVisible()
    // Shown on the tray icon.
    expect((await run.call('testTray')).tooltip).toContain('1 seeding')
    // It doesn't take a place in the queue, and clearing finished ones leaves it.
    await run.call('clearFinished')
    expect(await run.list()).toHaveLength(1)

    // Restarted with no one to ask for the torrent's details.
    await swarm.stop(client)
    await run.app.close()
    run = await launch({ env, userData })
    await seeding()

    await run.call('pauseAll')
    expect((await run.list())[0].seeding).toBe('paused')
    const other = await swarm.leecher(file, { tracker: {} })
    await run.page.waitForTimeout(1500)
    expect(other.torrent.received).toBe(0)
    // Paused by hand: "Seed when done" off and on again leaves it stopped; started by hand again.
    await run.call('updateSettings', { seedAfter: false })
    await run.until((l) => !l[0].seeding)
    await run.call('updateSettings', { seedAfter: true })
    await run.page.waitForTimeout(1500)
    expect((await run.list())[0].seeding).toBeUndefined()
    await run.call('act', [id], 'seed')
    const [ended] = await run.until((l) => !l[0].seeding, 60_000)
    console.log('ended:', ended.seedNote, '| uploaded', ended.uploaded, 'of', ended.size)
    expect(ended.seedNote).toBe('Finished seeding: reached ratio 1')
    expect(ended.uploaded).toBeGreaterThanOrEqual(body.length)
    await expect(run.page.getByText('Finished seeding: reached ratio 1')).toBeVisible()
    await swarm.stop(other.client)

    // By hand it starts again, with the limits counting from there.
    await run.call('act', [id], 'seed')
    await seeding()
    // The same torrent can still be looked at.
    expect((await run.call('torrentInfo', { file: file.toString('base64') })).name).toBe('Pack')
    await run.call('updateSettings', { seedHours: 0.0005 })
    await run.until((l) => /hours? passed/.test(l[0].seedNote ?? ''))
    // A longer time: it carries on by itself.
    await run.call('updateSettings', { seedHours: 24 })
    await seeding()
    // No limits: it seeds with no end, and its row shows neither a ratio nor time left.
    await run.call('updateSettings', { seedRatio: 0, seedHours: 0 })
    const row = run.page.getByRole('article', { name: 'Pack' }).first()
    await expect(row).toContainText('uploaded')
    await expect(row).not.toContainText('Ratio')
    await expect(row).not.toContainText('left')
    await run.page.waitForTimeout(1500)
    expect((await run.list())[0].seeding).toBe('seeding')
    await run.call('updateSettings', { seedRatio: 1, seedHours: 24 })

    // A changed file: it stops, says why, and the file stays as it is.
    await run.call('act', [id], 'seed')
    await seeding()
    const path = join(downloads, 'Pack', 'a.bin')
    const mine = Buffer.alloc(body.length, 1)
    writeFileSync(path, mine)
    const [changed] = await run.until((l) => !l[0].seeding)
    expect(changed.seedNote).toBe('Stopped seeding: Its files are missing or have changed')
    await run.call('act', [id], 'seed')
    await run.until((l) => !l[0].seeding && !!l[0].seedNote)
    expect(sha256(readFileSync(path))).toBe(sha256(mine))

    // Renaming waits until its files are let go.
    writeFileSync(path, body)
    // Sharing off: nothing is sent; on again, it seeds again.
    await run.call('act', [id], 'seed')
    await seeding()
    await run.call('updateSettings', { torrentShare: false })
    await run.until((l) => !l[0].seeding && l[0].seedResume === true)
    const late = await swarm.leecher(file, { tracker: {} })
    await run.page.waitForTimeout(3000)
    expect(late.torrent.received).toBe(0)
    await run.call('updateSettings', { torrentShare: true })
    await seeding()
    await expect.poll(() => late.torrent.received, { timeout: 30_000 }).toBeGreaterThan(0)
    await swarm.stop(late.client)
    // Started by hand: "Seed when done" off stops it too, its button is greyed out and starting
    // it is refused; on again, it carries on.
    await run.call('updateSettings', { seedAfter: false })
    await run.until((l) => !l[0].seeding && l[0].seedResume === true)
    await run.page.getByRole('button', { name: 'Details for Pack' }).click()
    await run.page.getByRole('complementary').getByRole('button', { name: 'More' }).click()
    await expect(run.page.getByRole('menuitem', { name: 'Start seeding' })).toBeDisabled()
    await run.page.keyboard.press('Escape')
    await run.call('act', [id], 'seed')
    await run.page.waitForTimeout(1500)
    expect((await run.list())[0].seeding).toBeUndefined()
    await run.call('updateSettings', { seedAfter: true })
    await seeding()
    // Stopped by hand: sharing off and on again doesn't start it.
    await run.call('act', [id], 'stop-seed')
    await run.until((l) => !l[0].seeding)
    await run.call('updateSettings', { torrentShare: false })
    await run.call('updateSettings', { torrentShare: true })
    await run.page.waitForTimeout(1500)
    expect((await run.list())[0].seeding).toBeUndefined()

    await run.call('act', [id], 'seed')
    await seeding()
    await run.call('rename', id, 'Renamed')
    expect((await run.list())[0].seeding).toBeUndefined()
    expect(existsSync(join(downloads, 'Renamed', 'a.bin'))).toBe(true)
    // It seeds again from where its files are now.
    await run.call('act', [id], 'seed')
    await seeding()
    const renamed = await swarm.leecher(file, { tracker: {} })
    await expect.poll(() => renamed.torrent.progress, { timeout: 30_000 }).toBe(1)
    expect(existsSync(join(downloads, 'Pack'))).toBe(false)
  } finally {
    await new Promise((r) => tracker.close(r))
  }
})

test('a one-file torrent renamed after it finished seeds from its new name', async () => {
  test.setTimeout(90_000)
  const { tracker, announce } = await startTracker()
  try {
    const one = await swarm.seedOne('movie.mkv', randomFile(3_000_000), { announce })
    expect(one.torrent.files).toHaveLength(1)
    const file = Buffer.from(one.torrent.torrentFile)
    run = await launch({ env: { MASCOT_TEST_TRACKERS: '1' } })
    await run.call('updateSettings', { seedAfter: true })
    const id = await addMagnet(magnetTo(one.torrent, one.client))
    await run.until((l) => l[0]?.status === 'done' && l[0].seeding === 'seeding')
    await swarm.stop(one.client)
    await run.call('rename', id, 'Holiday.mkv')
    expect(existsSync(join(run.downloads, 'Holiday.mkv'))).toBe(true)
    await run.call('act', [id], 'seed')
    await run.until((l) => l[0].seeding === 'seeding')
    const other = await swarm.leecher(file, { tracker: {} })
    await expect.poll(() => other.torrent.progress, { timeout: 30_000 }).toBe(1)
  } finally {
    await new Promise((r) => tracker.close(r))
  }
})

test('seeding shares only the chosen files', async () => {
  test.setTimeout(90_000)
  const { tracker, announce } = await startTracker()
  try {
    const { client, torrent } = await swarm.seeder(
      'Pack',
      { 'a.bin': randomFile(3_000_000), 'b.bin': randomFile(3_000_000) },
      {},
      { announce }
    )
    const file = Buffer.from(torrent.torrentFile)
    run = await launch({ env: { MASCOT_TEST_TRACKERS: '1' } })
    // Everything is downloaded first, then one file is taken out.
    const id = await addMagnet(magnetTo(torrent, client))
    await run.until((l) => l[0]?.status === 'done')
    await swarm.stop(client)
    await run.call('setTorrentFiles', id, [0])
    await run.call('updateSettings', { seedRatio: 0, seedAfter: true })
    const other = await swarm.leecher(file, { tracker: {} })
    await run.page.waitForTimeout(1500)
    await run.call('act', [id], 'seed')
    await expect.poll(() => other.torrent.files[0]?.progress, { timeout: 30_000 }).toBe(1)
    await expect(run.page.getByText(/Sharing 1 of 2 files/)).toBeVisible()
    await run.page.waitForTimeout(3000)
    const b = other.torrent.files[1]
    console.log('second file shared:', Math.round(b.progress * 100) + '%')
    expect(b.progress).toBeLessThan(0.1)
    // Its details are kept only while it's in the list.
    const details = join(run.userData, 'torrents', `${id}.torrent`)
    expect(existsSync(details)).toBe(true)
    // Cancelled while seeding: it leaves the list and stops sharing; its files stay.
    await run.call('act', [id], 'cancel')
    expect(existsSync(details)).toBe(false)
    expect(await run.list()).toHaveLength(0)
    // The other has the first file now: it mustn't be the one sharing.
    await swarm.stop(other.client)
    const after = await swarm.leecher(file, { tracker: {} })
    await run.page.waitForTimeout(4000)
    expect(after.torrent.received).toBe(0)
    expect(existsSync(join(run.downloads, 'Pack', 'a.bin'))).toBe(true)
  } finally {
    await new Promise((r) => tracker.close(r))
  }
})

test('what torrents send counts, keeps to a network’s speed limit, and stops when it must', async () => {
  test.setTimeout(150_000)
  const body = randomFile(90_000_000)
  const { client, torrent } = await swarm.seeder(
    'Pack',
    { 'a.bin': body },
    { uploadLimit: 1_500_000 }
  )
  const other = await swarm.leecher(torrent.torrentFile)
  const got = other.torrent
  run = await launch({ adapters: 'Ethernet=127.0.0.2:ethernet' })
  const net = (await run.call('initial')).networks[0].id
  const used = async (): Promise<number> =>
    Object.values(await run!.call('usage')).reduce((sum, day) => sum + (day[net] ?? 0), 0)
  await addMagnet(magnetTo(torrent, client, other.client))
  await expect.poll(() => got.received, { timeout: 30_000 }).toBeGreaterThan(4_000_000)
  await run.page.waitForTimeout(1500)
  const [d] = await run.list()
  const counted = await used()
  console.log('received', d.received, 'sent', got.received, 'counted', counted)
  expect(counted).toBeGreaterThan((d.received + got.received) * 0.85)

  // Both ways together keep to the network's speed limit.
  await run.call('updateNetwork', net, { speedLimit: 600_000 })
  await run.page.waitForTimeout(5000)
  const [from, at] = [await used(), Date.now()]
  await run.page.waitForTimeout(8000)
  const rate = ((await used()) - from) / ((Date.now() - at) / 1000)
  console.log('both ways with a 600 KB/s limit:', Math.round(rate / 1000), 'KB/s')
  expect(rate).toBeGreaterThan(300_000)
  expect(rate).toBeLessThan(720_000)
  await run.call('updateNetwork', net, { speedLimit: undefined })

  // Switched off: nothing more is sent.
  const stopped = async (): Promise<void> => {
    await run!.page.waitForTimeout(1500)
    const sent = got.received
    await run!.page.waitForTimeout(3000)
    expect(got.received).toBe(sent)
  }
  await run.call('updateNetwork', net, { off: true })
  await stopped()
  await run.call('updateNetwork', net, { off: false })
  const resumed = got.received
  await expect.poll(() => got.received, { timeout: 60_000 }).toBeGreaterThan(resumed + 500_000)

  // Its data limit counts both ways, and stops both.
  await run.call('updateNetwork', net, { dataLimit: { bytes: 6_000_000, period: 'month' } })
  await run.call('resetDataLimit', net)
  await run.until(() => true)
  await expect
    .poll(async () => (await run!.call('initial')).networks[0].status, { timeout: 60_000 })
    .toBe('capped')
  await stopped()
  const total = (await run.call('initial')).networks[0].limitUsed ?? 0
  console.log('6 MB data limit: used', total)
  expect(total).toBeLessThan(12_000_000)
})

test('torrents can’t make Mascot use web seeds, WebRTC or links to other details', async () => {
  test.setTimeout(60_000)
  const hits: string[] = []
  const web = createServer((req, res) => {
    hits.push('web ' + req.url)
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const ws = createTcp((socket) => {
    hits.push('WebSocket tracker')
    socket.destroy()
  })
  await new Promise<void>((r) => ws.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const { client, torrent } = await swarm.seeder(
    'Pack',
    { 'a.bin': randomFile(6_000_000) },
    { uploadLimit: 1_000_000 },
    {
      announce: [`ws://127.0.0.1:${(ws.address() as AddressInfo).port}`],
      urlList: [site + '/seed/']
    }
  )
  hits.length = 0
  run = await launch({ env: { MASCOT_TEST_TRACKERS: '1' } })
  try {
    const magnet = magnetTo(torrent, client) + '&xs=' + encodeURIComponent(site + '/details')
    expect(magnet).toContain('ws%3A')
    expect(magnet).toContain('ws=')
    await addMagnet(magnet)
    await run.until((l) => l[0]?.status === 'done')
    // Straight from a .torrent too.
    const file = Buffer.from(torrent.torrentFile).toString('base64')
    const info = await run.call('torrentInfo', { file })
    const again = { folder: join(run.downloads, 'again'), url: 'x.torrent' }
    await run.call('add', { ...again, torrent: { source: { file }, info } })
    await run.page.waitForTimeout(3000)
    expect(hits).toEqual([])
  } finally {
    web.closeAllConnections()
    web.close()
    ws.close()
  }
})

test('cancelling a torrent deletes only its own files', async () => {
  test.setTimeout(90_000)
  const { client, torrent } = await swarm.seeder(
    'Pack',
    { 'a.bin': randomFile(4_000_000), 'sub/b.bin': randomFile(4_000_000) },
    { uploadLimit: 300_000 }
  )
  const magnet = magnetTo(torrent, client)
  run = await launch()
  const pack = join(run.downloads, 'Pack')
  const started = (): Promise<unknown> => run!.until((l) => l[0]?.received > 0)

  // A folder of its own, with nothing else in it: all of it goes.
  await run.call('act', [await addMagnet(magnet)], 'cancel')
  let id = await addMagnet(magnet)
  await started()
  await run.call('act', [id], 'cancel')
  expect(existsSync(pack)).toBe(false)

  // Something of the user's was put in it: that stays.
  id = await addMagnet(magnet)
  await started()
  writeFileSync(join(pack, 'sub', 'mine.txt'), 'mine')
  await run.call('act', [id], 'cancel')
  expect(readFileSync(join(pack, 'sub', 'mine.txt'), 'utf8')).toBe('mine')
  expect(existsSync(join(pack, 'a.bin'))).toBe(false)

  // Carried on in a folder that was there: nothing in it is deleted, even after a restart.
  mkdirSync(pack, { recursive: true })
  writeFileSync(join(pack, 'a.bin'), 'an older copy')
  id = await addMagnet(magnet, { existing: 'continue' })
  await started()
  const { userData } = run
  await run.app.close()
  run = await launch({ userData })
  await run.call('act', [id], 'cancel')
  expect(existsSync(join(pack, 'a.bin'))).toBe(true)
  expect(readFileSync(join(pack, 'sub', 'mine.txt'), 'utf8')).toBe('mine')
})

test('a torrent is found under its own name, and a normal close isn’t logged as a crash', async () => {
  // A mark real Arabic and Hebrew names can have.
  const name = 'Pack‏ one'
  const { client, torrent } = await swarm.seeder(name, { 'a.bin': randomFile(1_000_000) })
  run = await launch()
  const { userData } = run
  await addMagnet(magnetTo(torrent, client))
  const [d] = await run.until((l) => l[0]?.status === 'done')
  expect(d.path).toBe(join(run.downloads, name))
  expect(existsSync(d.path)).toBe(true)
  await run.app.close()
  run = await launch({ userData })
  const log = readFileSync(join(userData, 'logs', 'mascot.log'), 'utf8')
  expect(log).not.toContain('didn’t close normally')
})
