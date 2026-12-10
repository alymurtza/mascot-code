// Screenshots of every page with sample downloads, for checking the design by eye.
// Run: npx tsx scripts/screenshots.ts <out-folder> [dark|light] [theme]
import { _electron as electron } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { randomFile, startServer } from '../test/support/server'

const out = process.argv[2] ?? 'shots'
const mode = (process.argv[3] ?? 'dark') as 'dark' | 'light'
const palette = process.argv[4]
const tag = palette ? `${palette}` : mode

async function main(): Promise<void> {
  mkdirSync(out, { recursive: true })
  const server = await startServer()
  const big = randomFile(256 * 1024 * 1024)
  server.files.set('/ubuntu-24.04.3-desktop-amd64.iso', { body: big, rate: 160_000, etag: '"u1"' })
  server.files.set('/mirror/ubuntu-24.04.3-desktop-amd64.iso', {
    body: big,
    rate: 160_000,
    etag: '"u1"'
  })
  server.files.set('/unreal-sample-project.zip', {
    body: randomFile(160 * 1024 * 1024),
    rate: 120_000
  })
  server.files.set('/nature-documentary-4k.mkv', { body: randomFile(30 * 1024 * 1024) })
  server.files.set('/linux-6.18.tar.xz', { body: randomFile(5 * 1024 * 1024) })
  server.files.set('/blender-assets-pack.zip', { body: randomFile(8 * 1024 * 1024) })
  const small = randomFile(3 * 1024 * 1024)
  server.files.set('/node-v24.11.1-x64.msi', { body: small })
  server.files.set('/annual-report-2026.pdf', { body: randomFile(900_000) })
  server.files.set('/game-patch-v2.3.pak', { body: randomFile(4 * 1024 * 1024), rate: 10_000 })
  const userData = mkdtempSync(join(tmpdir(), 'mascot-shots-'))
  const downloads = join(userData, 'Downloads')
  mkdirSync(downloads)
  const app = await electron.launch({
    args: [join(__dirname, '..')],
    env: {
      ...process.env,
      MASCOT_TEST_USER_DATA: userData,
      MASCOT_TEST_ADAPTERS:
        'Ethernet=127.0.0.2:ethernet,Wi-Fi=127.0.0.3:wifi,iPhone USB=127.0.0.4:usb',
      MASCOT_TEST_GIVE_UP_MS: '1500',
      MASCOT_TEST_CHOOSE_FOLDER: downloads
    }
  })
  app.process().stdout?.on('data', (d) => process.stdout.write('[app] ' + d))
  app.process().stderr?.on('data', (d) => process.stdout.write('[app] ' + d))
  const page = await app.firstWindow()
  await page.waitForFunction(() => 'mascot' in window)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1240, 860))
  const call = (method: string, ...args: unknown[]): Promise<{ id: string }> =>
    page.evaluate(([m, a]) => window.mascot.invoke(m as never, ...(a as unknown[])), [
      method,
      args
    ] as const)
  await call('updateSettings', {
    folder: downloads,
    runAtOnce: 2,
    palette: palette ?? `cream-${mode}`,
    specialThemes: true,
    newLookNote: false
  })
  await call('updateNetwork', 'iPhone USB', {
    role: 'backup',
    dataLimit: { bytes: 5 * 1024 ** 3, period: 'day' }
  })
  const u = (p: string): string => server.url(p)
  const sha = createHash('sha256').update(small).digest('hex')
  await call('add', {
    url: u('/node-v24.11.1-x64.msi'),
    checksum: { algorithm: 'sha256', expected: sha }
  })
  await call('add', { url: u('/annual-report-2026.pdf') })
  await new Promise((r) => setTimeout(r, 1500))
  const iso = await call('add', {
    url: u('/ubuntu-24.04.3-desktop-amd64.iso'),
    mirrors: [u('/mirror/ubuntu-24.04.3-desktop-amd64.iso')]
  })
  await call('add', { url: u('/unreal-sample-project.zip') })
  const failing = await call('add', { url: u('/game-patch-v2.3.pak'), when: 'queue' })
  await call('add', { url: u('/nature-documentary-4k.mkv'), when: 'queue' })
  await call('add', { url: u('/linux-6.18.tar.xz'), when: 'queue' })
  await call('add', { url: u('/blender-assets-pack.zip'), when: { at: Date.now() + 9 * 3600_000 } })
  // A failure: the file disappears while it's being fetched.
  await call('act', [failing.id], 'start-now')
  await new Promise((r) => setTimeout(r, 1200))
  server.files.delete('/game-patch-v2.3.pak')
  // Long enough for the speed chart to fill most of its two minutes.
  await new Promise((r) => setTimeout(r, 80_000))
  await page.evaluate((id) => {
    const row = document.querySelector(
      `article[aria-label="ubuntu-24.04.3-desktop-amd64.iso"] .row`
    ) as HTMLElement
    row?.click()
    return id
  }, iso.id)
  await new Promise((r) => setTimeout(r, 1500))
  await page.screenshot({ path: join(out, `downloads-${tag}.png`) })
  await page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('button', { name: 'Networks' })
    .click()
  await new Promise((r) => setTimeout(r, 700))
  await page.screenshot({ path: join(out, `networks-${tag}.png`) })
  // Schedule and the limit for set hours, for their pages (on earlier, they'd hold downloads back).
  await call('updateSettings', {
    hours: {
      enabled: true,
      days: [true, true, true, true, true, true, true],
      from: '01:00',
      to: '07:00'
    },
    limitWindow: {
      enabled: true,
      days: [false, true, true, true, true, true, false],
      from: '09:00',
      to: '18:00',
      rate: 2 * 1024 * 1024
    }
  })
  for (const [name, label] of [
    ['speed', 'Speed'],
    ['schedule', 'Schedule'],
    ['settings', 'Settings']
  ]) {
    await page
      .getByRole('navigation', { name: 'Pages' })
      .getByRole('button', { name: label })
      .click()
    await new Promise((r) => setTimeout(r, 700))
    await page.screenshot({ path: join(out, `${name}-${tag}.png`) })
  }
  // Add download opens in a window of its own.
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Add download' }).first().click()
  const add = await opened
  await add.getByLabel('Links').fill(u('/linux-6.18.tar.xz'))
  await new Promise((r) => setTimeout(r, 1200))
  await add.screenshot({ path: join(out, `add-${tag}.png`) })
  await app.close()
  await server.close()
}

void main()
