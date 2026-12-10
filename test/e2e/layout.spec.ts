import { expect, test, type Page } from '@playwright/test'
import { randomFile, startServer, type TestServer } from '../support/server'
import { launch, type Launched } from './app'

let server: TestServer
let run: Launched
test.beforeAll(async () => {
  server = await startServer()
})
test.afterAll(async () => {
  await server.close()
})
test.afterEach(async () => {
  await run?.close()
})

/** What's wrong on the page as it is: anything that scrolls sideways, and controls of the wrong
 * size (every button and box is one height, so rows line up). */
function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = []
    const name = (e: Element): string =>
      `${e.tagName.toLowerCase()}.${Array.from(e.classList).join('.')} “${(e.textContent ?? '').trim().slice(0, 30)}”`
    const shown = (e: Element): boolean => {
      const r = e.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'
    }
    const root = document.scrollingElement!
    if (root.scrollWidth > root.clientWidth + 1) found.push('the window scrolls sideways')
    for (const e of Array.from(document.querySelectorAll('*'))) {
      // The link box scrolls sideways on purpose: long links don't wrap.
      if (!shown(e) || e.matches('textarea.links')) continue
      const x = getComputedStyle(e).overflowX
      if ((x === 'auto' || x === 'scroll') && e.scrollWidth > e.clientWidth + 1)
        found.push(`${name(e)} scrolls sideways`)
    }
    // Downloads' search and buttons stay beside the title, not on a line below it.
    const head = document.querySelector('.head.one-line')
    if (head && shown(head)) {
      const title = head.firstElementChild!.getBoundingClientRect()
      if (head.getBoundingClientRect().height > title.height + 1)
        found.push('the Downloads buttons dropped below the title')
    }
    const sizes: [string, number, number?][] = [
      ['.btn:not(.small):not(.icon)', 34],
      ['.btn.small', 28],
      ['.inp:not(textarea):not(.nm)', 34],
      ['.ddb', 34],
      ['.mini-seg button', 28],
      ['.switch', 18, 32]
    ]
    for (const [selector, height, width] of sizes)
      for (const e of Array.from(document.querySelectorAll(selector))) {
        if (!shown(e) || e.closest('.stepper, .unitbox')) continue
        const r = e.getBoundingClientRect()
        if (Math.round(r.height) !== height)
          found.push(`${name(e)} is ${Math.round(r.height)} high, not ${height}`)
        if (width && Math.round(r.width) !== width)
          found.push(`${name(e)} is ${Math.round(r.width)} wide, not ${width}`)
      }
    return found
  })
}

const LONG_NAME = '/layout/' + 'a-file-with-a-really-long-name-'.repeat(6) + 'to-see-it-fit.iso'

/** The sizes every screen is checked at: the usual window, a narrow one, the whole screen (as
 * maximised) and a big monitor. */
async function sizes(run: Launched): Promise<{ width: number; height: number }[]> {
  const screen = await run.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize)
  return [
    { width: 1180, height: 760 },
    { width: 820, height: 620 },
    screen,
    { width: 2560, height: 1440 }
  ]
}

/** The networks pop-up's window: where it is, the screen it's on, and its page. */
async function networksPop(run: Launched): Promise<{
  box: { x: number; y: number; width: number; height: number }
  area: { x: number; y: number; width: number; height: number }
  page: Page
}> {
  let page: Page | undefined
  await expect
    .poll(() => (page = run.app.windows().find((w) => w.url().endsWith('#pop'))))
    .toBeTruthy()
  await page!.locator('.pop').waitFor()
  await page!.waitForTimeout(300)
  const { bounds, area } = await run.app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('#pop'))!
    const bounds = w.getBounds()
    return { bounds, area: screen.getDisplayMatching(bounds).workArea }
  })
  const pad = 24 // POP_PAD: clear room around the box for its shadow.
  return {
    box: {
      x: bounds.x + pad,
      y: bounds.y + pad,
      width: bounds.width - 2 * pad,
      height: bounds.height - 2 * pad
    },
    area,
    page: page!
  }
}

async function popOnScreen(run: Launched, where: string): Promise<void> {
  const { box, area, page } = await networksPop(run)
  expect(box.x, where).toBeGreaterThanOrEqual(area.x)
  expect(box.y, where).toBeGreaterThanOrEqual(area.y)
  expect(box.x + box.width, where).toBeLessThanOrEqual(area.x + area.width)
  expect(box.y + box.height, where).toBeLessThanOrEqual(area.y + area.height)
  // Exactly the box: nothing cut off inside its window.
  const shown = await page.locator('.pop').boundingBox()
  expect(Math.abs(shown!.width - box.width), where).toBeLessThanOrEqual(1)
  expect(Math.abs(shown!.height - box.height), where).toBeLessThanOrEqual(1)
}

test('no screen scrolls sideways and every button and box is the same size, wide or narrow, with popups open', async () => {
  test.setTimeout(180_000)
  server.files.set(LONG_NAME, {
    body: randomFile(2 * 1024 * 1024),
    rate: 50_000
  })
  run = await launch({
    adapters:
      'Ethernet=127.0.0.2:ethernet,Dock Ethernet=127.0.0.5:ethernet,Wi-Fi=127.0.0.3:wifi,iPhone USB=127.0.0.4:usb,' +
      'Realtek PCIe 2.5GbE Family Controller with a very long adapter name #2=127.0.0.6:ethernet'
  })
  const { page } = run
  await run.call('updateSettings', { newLookNote: false })
  await run.call('add', {
    url: server.url(LONG_NAME)
  })
  const go = (name: string): Promise<void> =>
    page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name }).click()
  const check = async (where: string): Promise<void> => {
    await page.waitForTimeout(150)
    expect(await problems(page), where).toEqual([])
  }
  let cutShort = 0
  for (const { width, height } of await sizes(run)) {
    await page.setViewportSize({ width, height })
    await go('Downloads')
    await check(`Downloads at ${width}`)
    // The networks in use, from the sidebar and from the page's heading.
    await page.locator('.inuse').click()
    await check(`sidebar networks at ${width}`)
    await popOnScreen(run, `sidebar networks at ${width}`)
    await page.locator('.head .hov').click()
    await check(`heading networks at ${width}`)
    await popOnScreen(run, `heading networks at ${width}`)
    await page.keyboard.press('Escape')
    // A name cut short shows in full on hover.
    const name = page.locator('.name').filter({ hasText: 'a-file-with-a-really' }).first()
    await name.hover()
    // Mascot shortens names too long for the drive, so the full name is the saved one.
    const saved = (await run.list()).find((d) => d.name.startsWith('a-file-with-a-really'))!
    if (await name.evaluate((el) => el.scrollWidth > el.clientWidth)) {
      await expect(name).toHaveAttribute('title', saved.name)
      cutShort++
    }
    await page
      .getByRole('button', { name: /^Details for / })
      .first()
      .click()
    await check(`details at ${width}`)
    await page.keyboard.press('Escape')
    await go('Networks')
    await page.getByRole('button', { name: 'Show Ethernet networks' }).click()
    await page.getByRole('button', { name: 'Ethernet', exact: true }).click()
    await page.getByRole('button', { name: 'Edit Wi-Fi' }).click()
    await check(`Networks at ${width}`)
    await go('Speed')
    await check(`Speed at ${width}`)
    await go('Schedule')
    await check(`Schedule at ${width}`)
    await go('Settings')
    for (const tab of [
      'General',
      'Theme',
      'Downloads',
      'Torrents',
      'Browser extension',
      'Updates',
      'Log'
    ]) {
      await page.getByRole('tablist', { name: 'Settings' }).getByRole('tab', { name: tab }).click()
      await check(`Settings, ${tab} at ${width}`)
    }
  }
  expect(cutShort, 'the long name is cut short at some size').toBeGreaterThan(0)
  // The Add download window, with one link and with many, at its smallest.
  await page.getByRole('button', { name: 'Add download' }).first().click()
  const add = await run.addWindow()
  const links = add.getByLabel('Links')
  for (const size of [
    { width: 600, height: 720 },
    { width: 460, height: 420 }
  ]) {
    await add.setViewportSize(size)
    await links.fill(server.url(LONG_NAME))
    await expect(add.getByLabel('Save as')).toBeVisible()
    expect(await problems(add), `Add, one link at ${size.width}`).toEqual([])
    await links.fill([1, 2, 3, 4, 5, 6].map((i) => server.url(`/layout/part-${i}.bin`)).join('\n'))
    await expect(add.getByRole('button', { name: 'Add 6 downloads' })).toBeVisible()
    expect(await problems(add), `Add, many links at ${size.width}`).toEqual([])
  }
})

test('the speed chart: its download, upload and drive scales stay apart, inside the chart, and every line stays in its own band', async () => {
  server.files.set('/layout/chart.bin', { body: randomFile(8 * 1024 * 1024), rate: 80_000 })
  run = await launch()
  const { page } = run
  await run.call('add', { url: server.url('/layout/chart.bin') })
  await run.until((l) => (l[0]?.received ?? 0) > 500_000)
  for (const { width, height } of await sizes(run)) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(1200)
    const wrong = await page.evaluate(() => {
      const out: string[] = []
      const wrap = document.querySelector('.chartwrap')!.getBoundingClientRect()
      const labels = Array.from(document.querySelectorAll('.chartwrap .axl span')).map((e) => ({
        text: e.textContent ?? '',
        r: e.getBoundingClientRect()
      }))
      for (const [i, a] of labels.entries()) {
        if (a.r.top < wrap.top - 1 || a.r.bottom > wrap.bottom + 1)
          out.push(`"${a.text}" is outside the chart`)
        for (const b of labels.slice(i + 1)) {
          const across = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left)
          const down = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top)
          if (across > 0 && down > 0) out.push(`"${a.text}" overlaps "${b.text}"`)
        }
      }
      for (const svg of Array.from(document.querySelectorAll<SVGSVGElement>('.chartwrap svg'))) {
        const box = svg.viewBox.baseVal
        for (const p of Array.from(svg.querySelectorAll<SVGGraphicsElement>('path'))) {
          const b = p.getBBox()
          if (b.y < box.y - 0.5 || b.y + b.height > box.y + box.height + 0.5)
            out.push(`a ${p.getAttribute('class')} line leaves its band`)
        }
      }
      return out
    })
    expect(wrong, `chart at ${width}`).toEqual([])
  }
})

test('the networks pop-up opens on a click, one column at one width anywhere, and a long list scrolls', async () => {
  test.setTimeout(120_000)
  const kinds = ['ethernet', 'wifi', 'usb']
  run = await launch({
    adapters: Array.from(
      { length: 220 },
      (_, i) => `Network ${i + 1} on a long adapter name=127.0.0.${i + 2}:${kinds[i % 3]}`
    ).join(',')
  })
  const { page } = run
  const popOpen = (): Promise<boolean> => run.call('testPopOpen')
  const widths: number[] = []
  for (const { width, height } of await sizes(run)) {
    await page.setViewportSize({ width, height })
    // Hovering alone doesn't open it.
    await page.locator('.inuse').hover()
    await page.waitForTimeout(400)
    expect(await popOpen()).toBe(false)
    await page.locator('.inuse').click()
    await expect.poll(popOpen).toBe(true)
    await popOnScreen(run, `at ${width}`)
    const { box, page: pop } = await networksPop(run)
    widths.push(box.width)
    // It never covers what opened it.
    const t = (await page.locator('.inuse').boundingBox())!
    const at = await run.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('#'))!
        .getContentBounds()
    )
    const tx = at.x + t.x
    const ty = at.y + t.y
    const apart =
      box.x >= tx + t.width ||
      box.x + box.width <= tx ||
      box.y >= ty + t.height ||
      box.y + box.height <= ty
    expect(apart, `pop-up over its button at ${width}`).toBe(true)
    await expect(pop.getByText('Network 220 on a long adapter name')).toBeAttached()
    // One column.
    const lefts = await pop
      .locator('.pop-net')
      .evaluateAll(
        (rows) => new Set(rows.map((r) => Math.round(r.getBoundingClientRect().left))).size
      )
    expect(lefts).toBe(1)
    // The list scrolls with the wheel; nothing moves by itself.
    const list = pop.locator('.pop-list')
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await pop.waitForTimeout(1500)
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0)
    await list.hover()
    await pop.mouse.wheel(0, 600)
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
    // A click elsewhere closes it; so does a second click on it.
    await page.mouse.click(Math.round(width / 2), 30)
    await expect.poll(popOpen).toBe(false)
    await page.locator('.inuse').click()
    await expect.poll(popOpen).toBe(true)
    await page.locator('.inuse').click()
    await expect.poll(popOpen).toBe(false)
  }
  // The same width wherever and however big the window is.
  expect(new Set(widths).size).toBe(1)
})
