import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomFile, sha256, startServer, type TestServer } from '../support/server'
import { launch, type Launched } from './app'

let server: TestServer
test.beforeAll(async () => {
  server = await startServer({ '/big.iso': { body: randomFile(20_000_000), rate: 1_000_000 } })
})
test.afterAll(async () => {
  await server.close()
})

let run: Launched
test.afterEach(async () => {
  await run?.close()
})

/** Adds a download, pauses it, and quits: the list on disk has it. */
async function oneSaved(): Promise<string> {
  run = await launch()
  const d = await run.call('add', { url: server.url('/big.iso') })
  await run.until((l) => l[0]?.received > 2_000_000)
  await run.call('act', [d.id], 'pause')
  await run.until((l) => l[0]?.status === 'paused')
  // Long enough for the list to have been saved more than once.
  await run.page.waitForTimeout(2500)
  await run.app.evaluate(({ app }) => app.quit())
  await new Promise<void>((r) =>
    run.app.process().exitCode !== null ? r() : void run.app.process().once('exit', () => r())
  )
  return run.userData
}

test('a list file blanked by a power cut is read back from its backup', async () => {
  const userData = await oneSaved()
  const file = join(userData, 'downloads.json')
  expect(existsSync(file + '.bak')).toBe(true)
  // What a power cut can leave: the file in place, its contents never written.
  writeFileSync(file, Buffer.alloc(readFileSync(file).length))
  run = await launch({ userData })
  const list = await run.list()
  expect(list.map((d) => [d.name, d.status])).toEqual([['big.iso', 'paused']])
  expect(list[0].received).toBeGreaterThan(0)
})

test('an unreadable list with no backup is kept aside, not written over', async () => {
  const userData = await oneSaved()
  const file = join(userData, 'downloads.json')
  writeFileSync(file, '{ not json')
  writeFileSync(file + '.bak', '')
  run = await launch({ userData })
  expect(await run.list()).toEqual([])
  const kept = readdirSync(userData).filter((f) => f.startsWith('downloads.json.broken-'))
  expect(kept).toHaveLength(1)
  expect(readFileSync(join(userData, kept[0]), 'utf8')).toBe('{ not json')
})

test('closed by force again and again while saving: the list and the file come through', async () => {
  test.setTimeout(240_000)
  const body = randomFile(60_000_000)
  const slow = await startServer({ '/long.iso': { body, rate: 400_000 } })
  try {
    run = await launch()
    const { userData } = run
    const { id } = await run.call('add', { url: slow.url('/long.iso'), perNetwork: 1 })
    for (let i = 0; i < 4; i++)
      await run.call('add', {
        url: slow.url('/long.iso') + `?copy=${i}`,
        when: 'queue',
        perNetwork: 1
      })
    const ids = (await run.list()).map((d) => d.id).sort()
    await run.until((l) => l.some((d) => d.received > 500_000))
    // Until it's been saved once, there's nothing to lose.
    await expect.poll(() => existsSync(join(userData, 'downloads.json'))).toBe(true)
    await run.page.waitForTimeout(1500)
    /** Bytes the list on disk says are safely there (what's shown can be a little ahead). */
    const saved = (): number => {
      const file = join(userData, 'downloads.json')
      const text = readFileSync(existsSync(file) ? file : file + '.bak', 'utf8')
      const { filled } = JSON.parse(text).find((s: { d: { id: string } }) => s.d.id === id)
      const bytes = Buffer.from(filled ?? '', 'base64')
      let sum = 0
      for (let at = 0; at < bytes.length; at += 4) sum += bytes.readUInt32LE(at)
      return sum
    }
    let kept = 0
    let grew = 0
    for (let i = 0; i < 12; i++) {
      // Settings, the list and data used are all being saved meanwhile.
      // (Data goes to the disk every 2 s, and the list up to 1 s later.)
      const until = Date.now() + 2500 + Math.random() * 2500
      while (Date.now() < until)
        await run.call('updateSettings', { runAtOnce: 1 + Math.floor(Math.random() * 3) })
      const gone = new Promise((r) => run.app.process().once('exit', r))
      run.app.process().kill('SIGKILL')
      await gone
      const onDisk = saved()
      expect(onDisk).toBeGreaterThanOrEqual(kept)
      if (onDisk > kept) grew++
      kept = onDisk
      run = await launch({ userData })
      const list = await run.list()
      expect(list.map((d) => d.id).sort()).toEqual(ids)
      // Nothing that was saved is fetched again.
      expect(list.find((d) => d.id === id)!.received).toBeGreaterThanOrEqual(kept)
    }
    console.log('kept after 12 forced closes:', kept, 'of', body.length, '| grew', grew, 'times')
    // It really was saving all along.
    expect(grew).toBeGreaterThanOrEqual(8)
    expect(readdirSync(userData).filter((f) => f.includes('.broken'))).toEqual([])
    // What was kept is right: the finished file is the same as the server's.
    for (const other of ids.filter((x) => x !== id)) await run.call('act', [other], 'cancel')
    await run.call('updateSettings', { runAtOnce: 3 })
    const [done] = await run.until((l) => l[0].status === 'done', 120_000)
    expect(sha256(readFileSync(done.path))).toBe(sha256(body))
  } finally {
    await slow.close()
  }
})
