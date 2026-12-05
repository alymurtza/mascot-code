/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { EVENT_CHANNEL } from '../../src/shared/api'
import { launch } from './app'

/** A .torrent as raw bytes, so its paths can be anything. */
function torrentFile(name: string, path: string[], body: Buffer): Buffer {
  const s = (b: Buffer | string): Buffer => {
    const raw = Buffer.from(b)
    return Buffer.concat([Buffer.from(`${raw.length}:`), raw])
  }
  const piece = createHash('sha1').update(body).digest()
  return Buffer.concat([
    Buffer.from('d4:infod5:filesld6:lengthi' + body.length + 'e4:pathl'),
    ...path.map(s),
    Buffer.from('eee4:name'),
    s(name),
    Buffer.from('12:piece lengthi16384e6:pieces'),
    s(piece),
    Buffer.from('ee')
  ])
}

for (const [name, path] of [
  ['..', ['mine.txt']],
  ['Pack', ['..', 'mine.txt']],
  ['Pack/..', ['mine.txt']]
] as [string, string[]][]) {
  test(`a torrent can’t write over files outside its own folder: ${name} + ${path.join('/')}`, async () => {
    const run = await launch()
    const dir = mkdtempSync(join(tmpdir(), 'mascot-bad-'))
    const evil = Buffer.alloc(9000, 'E')
    const bytes = torrentFile(name, path, evil)
    // Seeds it, so the app could really download it.
    mkdirSync(join(dir, 'seed'), { recursive: true })
    writeFileSync(join(dir, 'seed', 'mine.txt'), evil)
    const { default: WebTorrent } = await import('webtorrent')
    const seeder: any = new WebTorrent({
      dht: false,
      tracker: false,
      lsd: false,
      utp: false,
      natUpnp: false,
      natPmp: false
    } as any)
    try {
      const mine = join(run.downloads, 'mine.txt')
      writeFileSync(mine, 'my own file')
      const t: any = seeder.add(bytes, { path: join(dir, 'seed'), announce: [] })
      await new Promise<void>((r) => (t.done ? r() : t.once('done', r)))
      await new Promise<void>((r) => (seeder.address() ? r() : seeder.once('listening', r)))
      const source = {
        magnet: `magnet:?xt=urn:btih:${t.infoHash}&x.pe=127.0.0.1:${seeder.address().port}`
      }
      const info = await run.call('torrentInfo', source).catch((e: Error) => e)
      console.log(
        name,
        path,
        info instanceof Error ? info.message : 'accepted: ' + JSON.stringify(info.files)
      )
      // Even if it got past that check, starting it must not write there.
      await run.call('add', {
        url: source.magnet,
        torrent: {
          source,
          info: {
            name: 'x',
            infoHash: t.infoHash,
            size: evil.length,
            files: [{ name: 'mine.txt', path: 'x/mine.txt', length: evil.length }]
          }
        }
      })
      await run.until((l) => ['done', 'failed'].includes(l[0]?.status), 20_000)
      console.log(
        'then',
        (await run.list())[0].status,
        (await run.list())[0].message,
        '| my file:',
        readFileSync(mine, 'utf8').slice(0, 12)
      )
      expect(readFileSync(mine, 'utf8')).toBe('my own file')
      expect(existsSync(mine)).toBe(true)
      expect(info).toBeInstanceOf(Error)
    } finally {
      await run.close()
      await new Promise((r) => seeder.destroy(r))
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test('the window never leaves the app’s own page', async () => {
  const run = await launch()
  const dir = mkdtempSync(join(tmpdir(), 'mascot-page-'))
  try {
    const page = join(dir, 'evil.html')
    writeFileSync(page, '<title>evil</title>')
    const before = run.page.url()
    await run.page.evaluate((to) => void (location.href = to), 'file://' + page).catch(() => {})
    await run.page.waitForTimeout(1500)
    console.log(
      'window is at',
      run.page.url().slice(-30),
      '| api there:',
      await run.page.evaluate(() => 'mascot' in window)
    )
    expect(run.page.url()).toBe(before)
  } finally {
    await run.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the window can only open files in the download list', async () => {
  const run = await launch()
  try {
    // Opening is replaced, so nothing really starts.
    await run.app.evaluate(({ shell }) => {
      ;(globalThis as any).opened = []
      shell.openPath = async (p: string) => ((globalThis as any).opened.push(p), '')
      shell.showItemInFolder = () => {}
    })
    await run.call('openFile', '/bin/sh').catch(() => {})
    // Not there, so its folder is shown; as a "folder", a program must not be started.
    await run.call('showInFolder', '/bin/sh/x').catch(() => {})
    const opened = await run.app.evaluate(() => (globalThis as any).opened)
    console.log('opened', opened)
    expect(opened).toEqual([])
  } finally {
    await run.close()
  }
})

test('cookies from the browser aren’t sent to a link typed over theirs', async () => {
  const seen: Record<string, string | undefined> = {}
  const server = createServer((req, res) => {
    seen[req.headers.host!.split(':')[0]] = req.headers.cookie
    res.writeHead(200, { 'content-length': 5 }).end('hello')
  })
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
  const { port } = server.address() as AddressInfo
  const run = await launch()
  try {
    const link = `http://127.0.0.4:${port}/a`
    await run.app.evaluate(
      ({ BrowserWindow }, [channel, url]) =>
        BrowserWindow.getAllWindows()[0].webContents.send(channel, 'link', {
          url,
          headers: { cookie: 'session=secret' }
        }),
      [EVENT_CHANNEL, link] as const
    )
    const box = run.page.getByRole('dialog').getByRole('textbox').first()
    await expect.poll(() => seen['127.0.0.4']).toBe('session=secret')
    await box.fill(`http://127.0.0.9:${port}/b`)
    await expect.poll(() => '127.0.0.9' in seen).toBe(true)
    expect(seen['127.0.0.9']).toBeUndefined()
  } finally {
    await run.close()
    server.closeAllConnections()
    server.close()
  }
})

test('sign-in details go once a download finishes; a small upload limit stays', async () => {
  const server = createServer((req, res) => {
    if (!req.headers.cookie) return void res.writeHead(403).end()
    res.writeHead(200, { 'content-length': 5 }).end('hello')
  })
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
  const run = await launch()
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/f`
    const { id } = await run.call('add', { url, headers: { cookie: 'session=secret' } })
    const [d] = await run.until((l) => l[0]?.status === 'done')
    expect(d.headers).toBeUndefined()
    await run.page.waitForTimeout(1500)
    await expect
      .poll(() => readFileSync(join(run.userData, 'downloads.json'), 'utf8'))
      .toContain('"status":"done"')
    expect(readFileSync(join(run.userData, 'downloads.json'), 'utf8')).not.toContain('secret')
    // A checksum that's wrong, added afterwards: it says what to do instead.
    await run.call('setChecksum', id, '0'.repeat(64))
    await run.until((l) => l[0].checksum?.result === 'mismatch')
    await run.page.getByRole('button', { name: `Expand ${d.name}` }).click()
    await expect(run.page.getByText('start it from your browser')).toBeVisible()
    await expect(run.page.getByRole('button', { name: 'Download again' })).toHaveCount(0)
    await expect(run.call('act', [id], 'restart')).rejects.toThrow(/from your browser/)
    expect((await run.list())[0].status).toBe('done')

    await run.call('updateSettings', { torrentUploadLimit: 4096 })
    await run.page
      .getByRole('button', { name: /^Queue/ })
      .first()
      .click()
    const box = run.page.getByLabel(/Torrent upload limit/)
    expect(Number(await box.inputValue())).toBeGreaterThan(0)
    await box.focus()
    await box.blur()
    await run.page.waitForTimeout(300)
    expect((await run.call('initial')).settings.torrentUploadLimit).toBe(4096)
    await box.fill('')
    await box.blur()
    await expect.poll(async () => (await run.call('initial')).settings.torrentUploadLimit).toBe(0)
  } finally {
    await run.close()
    server.closeAllConnections()
    server.close()
  }
})
