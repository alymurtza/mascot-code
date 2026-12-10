import { expect, test } from '@playwright/test'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomFile, sha256 } from '../support/server'
import { launch } from './app'

test('a link that expires while paused: a fresh backup link carries on from there', async () => {
  test.setTimeout(90_000)
  const body = randomFile(24_000_000)
  let valid = 1
  const server = createServer((req, res) => {
    const sig = Number(new URL(req.url!, 'http://x').searchParams.get('sig'))
    if (sig !== valid) return void res.writeHead(403).end()
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')
    let at = m ? Number(m[1]) : 0
    const end = m ? Number(m[2]) : body.length - 1
    res.writeHead(206, {
      'content-range': `bytes ${at}-${end}/${body.length}`,
      'content-length': end - at + 1,
      etag: '"same"'
    })
    const timer = setInterval(() => {
      if (res.destroyed) return clearInterval(timer)
      const next = Math.min(end + 1, at + 30_000)
      res.write(body.subarray(at, next))
      at = next
      if (at > end) {
        clearInterval(timer)
        res.end()
      }
    }, 40)
  })
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
  const link = (sig: number): string =>
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/file.bin?sig=${sig}`
  const run = await launch()
  try {
    const { id } = await run.call('add', { url: link(1) })
    await run.until((l) => l[0]?.received > 4e6)
    await run.page.getByRole('button', { name: 'Details for file.bin' }).click()
    const links = run.page.getByRole('list', { name: 'Links for file.bin' })
    await expect(links.getByText(/^Main link · In use: \d+ connections?$/)).toBeVisible()
    await run.call('act', [id], 'pause')
    const [paused] = await run.until((l) => l[0].status === 'paused')
    await expect(links.getByText('Main link · Not in use')).toBeVisible()
    valid = 2 // expires while it's paused
    await run.call('act', [id], 'resume')
    const [failed] = await run.until((l) => l[0].status === 'failed')
    console.log('after resuming:', failed.message, JSON.stringify(failed.sources))
    await expect(links.getByText(/^Main link · Expired: The server refused access/)).toBeVisible()
    await run.call('addMirror', id, link(2))
    await expect(links.getByText('Not in use', { exact: true })).toBeVisible()
    if ((await run.list())[0].status === 'failed') await run.call('act', [id], 'retry')
    await expect(links.getByText(/^In use: \d+ connections?$/)).toBeVisible()
    if (process.env['MASCOT_SHOT']) await run.page.screenshot({ path: process.env['MASCOT_SHOT'] })
    const [end] = await run.until((l) => ['done', 'failed'].includes(l[0].status), 30_000)
    console.log(
      'after a fresh link and Retry:',
      end.status,
      end.message,
      JSON.stringify(end.sources)
    )
    expect(end.status).toBe('done')
    expect(paused.received).toBeGreaterThan(4e6)
    expect(sha256(readFileSync(end.path))).toBe(sha256(body))
  } finally {
    await run.close()
    server.closeAllConnections()
    server.close()
  }
})

for (const tags of [true, false])
  test(`resuming never mixes files: the main link expired and the backup ${tags ? 'has another file' : 'can’t show whether its file changed'}`, async () => {
    test.setTimeout(90_000)
    let body = randomFile(24_000_000)
    let tag = '"one"'
    let expired = false
    const server = createServer((req, res) => {
      if (expired && req.url!.startsWith('/main')) return void res.writeHead(403).end()
      const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')!
      const [end, from] = [Number(m[2]), body]
      let at = Number(m[1])
      res.writeHead(206, {
        'content-range': `bytes ${at}-${end}/${from.length}`,
        'content-length': end - at + 1,
        ...(tags ? { etag: tag } : {})
      })
      const timer = setInterval(() => {
        if (res.destroyed) return clearInterval(timer)
        const next = Math.min(end + 1, at + 30_000)
        res.write(from.subarray(at, next))
        at = next
        if (at > end) {
          clearInterval(timer)
          res.end()
        }
      }, 40)
    })
    await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const run = await launch()
    try {
      const { id } = await run.call('add', { url: base + '/main' })
      await run.call('addMirror', id, base + '/backup')
      await run.until((l) => l[0]?.received > 5e6)
      await run.call('act', [id], 'pause')
      await run.until((l) => l[0].status === 'paused')
      body = randomFile(24_000_000)
      tag = '"two"'
      expired = true
      await run.call('act', [id], 'resume')
      const [d] = await run.until((l) => ['done', 'failed'].includes(l[0].status), 60_000)
      console.log(
        d.status,
        d.message,
        d.sources.map((s) => s.dropped)
      )
      expect(d.status).toBe('failed')
      expect(d.message).toContain('changed on the server')
    } finally {
      await run.close()
      server.closeAllConnections()
      server.close()
    }
  })

for (const main of ['redirecting', 'expiring'] as const)
  test(`while downloading, one link expires and the other still works: it carries on (main link: ${main})`, async () => {
    test.setTimeout(90_000)
    const body = randomFile(40_000_000)
    // /page always works, and redirects to the address that's valid now; addresses expire.
    let valid = 1
    const refused: number[] = []
    const server = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x')
      if (url.pathname === '/page')
        return void setTimeout(
          () => res.writeHead(302, { location: `/file.bin?sig=${valid}` }).end(),
          200
        )
      const sig = Number(url.searchParams.get('sig'))
      // A little later, as over the internet: every connection has asked before any hears back.
      if (sig !== valid) {
        refused.push(sig)
        return void setTimeout(() => res.writeHead(403).end(), 50 + Math.random() * 100)
      }
      const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')!
      const end = Number(m[2])
      let at = Number(m[1])
      res.writeHead(206, {
        'content-range': `bytes ${at}-${end}/${body.length}`,
        'content-length': end - at + 1,
        etag: '"same"'
      })
      const timer = setInterval(() => {
        if (res.destroyed) return clearInterval(timer)
        // Expired: what's being sent is cut off too.
        if (sig !== valid) {
          clearInterval(timer)
          return res.destroy()
        }
        const next = Math.min(end + 1, at + 25_000)
        res.write(body.subarray(at, next))
        at = next
        if (at > end) {
          clearInterval(timer)
          res.end()
        }
      }, 50)
    })
    await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const [page, direct] = [`${base}/page`, `${base}/file.bin?sig=1`]
    const run = await launch()
    try {
      const { id } = await run.call('add', { url: main === 'redirecting' ? page : direct })
      await run.call('addMirror', id, main === 'redirecting' ? direct : page)
      for (const [sig, bytes] of [
        [2, 5e6],
        [3, 15e6]
      ]) {
        await run.until((l) => l[0]?.received > bytes || l[0]?.status === 'failed')
        valid = sig
      }
      const [d] = await run.until((l) => ['done', 'failed'].includes(l[0].status), 60_000)
      console.log(
        main,
        d.status,
        d.message,
        d.received,
        d.sources.map((s) => s.dropped),
        refused.length
      )
      // A link's trouble isn't a network's: none was given a rest.
      const log = readFileSync(join(run.userData, 'logs', 'mascot.log'), 'utf8')
      expect(log.match(/Networks in use: .*/g)).toEqual(['Networks in use: ethernet, wifi'])
      expect(d.status).toBe('done')
      expect(d.sources.find((s) => s.url === direct)?.expired).toBe(true)
      expect(d.sources.find((s) => s.url === page)?.dropped).toBeUndefined()
      expect(sha256(readFileSync(d.path))).toBe(sha256(body))
    } finally {
      await run.close()
      server.closeAllConnections()
      server.close()
    }
  })

/** Sends the part of `body` asked for, slowly. */
function sendPart(req: IncomingMessage, res: ServerResponse, body: Buffer): void {
  const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '')!
  const end = Number(m[2])
  let at = Number(m[1])
  res.writeHead(206, {
    'content-range': `bytes ${at}-${end}/${body.length}`,
    'content-length': end - at + 1,
    etag: '"same"'
  })
  const timer = setInterval(() => {
    if (res.destroyed) return clearInterval(timer)
    const next = Math.min(end + 1, at + 25_000)
    res.write(body.subarray(at, next))
    at = next
    if (at > end) {
      clearInterval(timer)
      res.end()
    }
  }, 50)
}

for (const how of ['refused', 'cut off'] as const)
  test(`while downloading, the main link’s server goes (${how}): the backup carries on at once`, async () => {
    test.setTimeout(90_000)
    const body = randomFile(30_000_000)
    let gone = false
    let asked = 0
    const main = createServer((req, res) => {
      const path = req.url!
      // It always leads to an address that's refused by then.
      if (gone && how === 'refused') {
        if (path === '/file') asked++
        return void (path === '/file'
          ? res.writeHead(302, { location: '/old' }).end()
          : res.writeHead(403).end())
      }
      if (gone) return void req.socket.destroy()
      if (path === '/file') return void res.writeHead(302, { location: '/old' }).end()
      sendPart(req, res, body)
    })
    const backup = createServer((req, res) => sendPart(req, res, body))
    const at = async (s: Server): Promise<string> => {
      await new Promise<void>((r) => s.listen(0, '0.0.0.0', r))
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}/file`
    }
    const links = [await at(main), await at(backup)]
    const run = await launch()
    try {
      const { id } = await run.call('add', { url: links[0] })
      await run.call('addMirror', id, links[1])
      await run.until((l) => l[0]?.received > 3e6)
      gone = true
      main.closeAllConnections()
      const started = Date.now()
      const [d] = await run.until((l) => ['done', 'failed'].includes(l[0].status), 60_000)
      const took = Date.now() - started
      console.log(how, d.status, 'after', took, 'ms; main link asked', asked, 'times')
      expect(d.status).toBe('done')
      expect(took).toBeLessThan(25_000)
      const log = readFileSync(join(run.userData, 'logs', 'mascot.log'), 'utf8')
      expect(log.match(/Networks in use: .*/g)).toEqual(['Networks in use: ethernet, wifi'])
      if (how === 'refused') {
        expect(d.sources[0].expired).toBe(true)
        // Not asked over and over.
        expect(asked).toBeLessThan(50)
      }
      expect(sha256(readFileSync(d.path))).toBe(sha256(body))
    } finally {
      await run.close()
      for (const s of [main, backup]) {
        s.closeAllConnections()
        s.close()
      }
    }
  })

test('paused, then the main link expired (410): the backup it already had carries on', async () => {
  test.setTimeout(90_000)
  const body = randomFile(24_000_000)
  let expired = false
  const server = createServer((req, res) => {
    if (expired && req.url === '/main') return void res.writeHead(410).end()
    sendPart(req, res, body)
  })
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  let run = await launch()
  const { userData } = run
  try {
    const { id } = await run.call('add', { url: base + '/main' })
    await run.call('addMirror', id, base + '/backup')
    await run.until((l) => l[0]?.received > 4e6)
    await run.call('act', [id], 'pause')
    await run.until((l) => l[0].status === 'paused')
    // As 0.6.1 saved it: without what the backup link had when it was added.
    await run.app.close()
    const file = join(userData, 'downloads.json')
    const list = JSON.parse(readFileSync(file, 'utf8'))
    for (const s of list[0].d.sources) delete s.etag
    writeFileSync(file, JSON.stringify(list))
    expired = true
    run = await launch({ userData })
    await run.call('act', [id], 'resume')
    const [d] = await run.until((l) => ['done', 'failed'].includes(l[0].status), 60_000)
    expect(d.message).toBeUndefined()
    expect(d.status).toBe('done')
    expect(d.sources[0].expired).toBe(true)
    expect(sha256(readFileSync(d.path))).toBe(sha256(body))
  } finally {
    await run.close()
    server.closeAllConnections()
    server.close()
  }
})
