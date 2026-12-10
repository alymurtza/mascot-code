/* global document */
// Makes the Chrome Web Store pictures: five 1280×800 screenshots, the 440×280 and 1400×560
// promo tiles and the 128×128 icon, from app screenshots and the extension popup.
// Run from the repo, after `npx electron-vite build` and `npm run build:extension`, with app
// screenshots from `npx tsx scripts/screenshots.ts <work>/app dark` (Cream dark):
//   NODE_PATH=node_modules node tools/store-images/make.cjs <work>
// Writes the pictures to <work>/out.
const { chromium } = require('@playwright/test')
const fs = require('fs')
const path = require('path')

const S = path.resolve(process.argv[2] || 'store-work')
const R = path.resolve(__dirname, '..', '..')
const A = path.join(R, 'out', 'renderer', 'assets')
fs.mkdirSync(path.join(S, 'out'), { recursive: true })

// Mascot's colours: Cream dark.
const C = { bg: '#14100d', ink: '#f2ebe4', muted: '#c9bcae', acc: '#eedab9', glow: 'rgba(238,218,185,' }

const font = (f) =>
  'data:font/woff2;base64,' +
  fs.readFileSync(path.join(A, fs.readdirSync(A).find((n) => n.startsWith(f) && n.endsWith('.woff2')))).toString('base64')
const faces = `
@font-face{font-family:IS;font-weight:400;src:url(${font('instrument-sans-latin-400-normal')})}
@font-face{font-family:IS;font-weight:500;src:url(${font('instrument-sans-latin-500-normal')})}
@font-face{font-family:IS;font-weight:600;src:url(${font('instrument-sans-latin-600-normal')})}
@font-face{font-family:IS;font-weight:700;src:url(${font('instrument-sans-latin-700-normal')})}
@font-face{font-family:FR;font-weight:600;src:url(${font('fredoka-latin-600-normal')})}`
const css = `${faces}
*{box-sizing:border-box;margin:0}
body{font-family:IS,sans-serif;color:${C.ink};background:${C.bg};overflow:hidden;position:relative}
.bg{position:absolute;inset:0;background:radial-gradient(900px 600px at 85% 20%,${C.glow}.16),transparent 60%),radial-gradient(700px 500px at 0% 100%,${C.glow}.07),transparent 60%),${C.bg}}
h1{font-weight:700;letter-spacing:-.02em;line-height:1.08}
p{color:${C.muted};line-height:1.45}
.brand{display:flex;align-items:center;gap:12px;font-family:FR;font-weight:600;color:${C.ink}}
.brand img{border-radius:22%}
.shot{border-radius:14px;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.07);display:block}
.accent{color:${C.acc}}`
const img = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64')
const icon = img(path.join(R, 'build', 'icon.png'))
const app = (n) => img(path.join(S, 'app', n + '-dark.png'))
const pop = (n) => img(path.join(S, 'pop-' + n + '.png'))
const brand = (s) => `<div class="brand" style="font-size:${s}px"><img src="${icon}" width="${s * 1.4}" height="${s * 1.4}">Mascot</div>`

const states = {
  connected: { on: true, app: { running: true, version: require(path.join(R, 'package.json')).version }, site: 'download.blender.org', excluded: false, whenClosed: 'wait', waiting: [] },
  waiting: {
    on: true, app: { running: false }, site: 'download.blender.org', excluded: false, whenClosed: 'wait',
    waiting: [
      { id: '1', name: 'blender-4.5.3-windows-x64.msi', size: 351e6, site: 'download.blender.org' },
      { id: '2', name: 'ubuntu-24.04.3-desktop-amd64.iso', size: 6.3e9, site: 'releases.ubuntu.com' },
      { id: '3', name: 'annual-report-2026.pdf', size: 920e3, site: 'example.org' }
    ]
  }
}

const pages = () => ({
  'screenshot-1-connected': [1280, 800, `<div class="bg"></div>
    <div style="position:absolute;left:90px;top:0;bottom:0;width:470px;display:flex;flex-direction:column;justify-content:center;gap:26px">
      ${brand(30)}<h1 style="font-size:58px">Browser downloads, <span class="accent">sent to Mascot</span></h1>
      <p style="font-size:22px">Click a download as usual. Mascot takes it over and uses every internet connection you have to finish it faster.</p></div>
    <img class="shot" src="${app('downloads')}" style="position:absolute;left:640px;top:110px;width:780px">
    <img class="shot" src="${pop('connected')}" style="position:absolute;left:600px;top:250px;width:360px">`],
  'screenshot-2-networks': [1280, 800, `<div class="bg"></div>
    <div style="position:absolute;left:0;right:0;top:56px;text-align:center"><h1 style="font-size:46px">Wi-Fi, Ethernet and your phone, <span class="accent">together</span></h1>
    <p style="font-size:20px;margin-top:12px">Every connection works on the same file at once.</p></div>
    <img class="shot" src="${app('downloads')}" style="position:absolute;left:170px;top:200px;width:940px">`],
  'screenshot-3-waiting': [1280, 800, `<div class="bg"></div>
    <div style="position:absolute;left:90px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center;gap:26px">
      ${brand(30)}<h1 style="font-size:56px">Mascot closed? <span class="accent">Nothing is lost.</span></h1>
      <p style="font-size:22px">Downloads wait in the extension and go to Mascot as soon as it opens. Or send them to the browser instead.</p></div>
    <img class="shot" src="${pop('waiting')}" style="position:absolute;left:720px;top:50%;transform:translateY(-50%);width:400px">`],
  'screenshot-4-right-click': [1280, 800, `<div class="bg"></div>
    <div style="position:absolute;left:90px;top:0;bottom:0;width:470px;display:flex;flex-direction:column;justify-content:center;gap:26px">
      ${brand(30)}<h1 style="font-size:56px">Right-click <span class="accent">any link, image or video</span></h1>
      <p style="font-size:22px">Send exactly what you want to Mascot, straight from the page.</p></div>
    <div class="shot" style="position:absolute;left:640px;top:90px;width:560px;height:620px;background:#f6f2ed;overflow:hidden">
      <div style="height:42px;background:#e7e1da;display:flex;align-items:center;gap:8px;padding:0 16px"><i style="width:12px;height:12px;border-radius:50%;background:#d8cfc6"></i><i style="width:12px;height:12px;border-radius:50%;background:#d8cfc6"></i><i style="width:12px;height:12px;border-radius:50%;background:#d8cfc6"></i><span style="margin-left:14px;flex:1;height:24px;border-radius:12px;background:#fff"></span></div>
      <div style="padding:30px 34px;color:#2b241e"><div style="font-size:26px;font-weight:700">Downloads</div>
      <div style="margin-top:22px;height:150px;border-radius:10px;background:linear-gradient(135deg,#3c5a4a,#9fb59a 55%,#e8d6b4)"></div>
      <div style="margin-top:22px;font-size:17px">Latest release · <span style="color:#1a5fd0;text-decoration:underline">project-setup-x64.exe</span></div>
      <div style="margin-top:10px;font-size:17px">Older versions · <span style="color:#1a5fd0;text-decoration:underline">archive.zip</span></div></div>
      <div style="position:absolute;left:250px;top:318px;width:250px;background:#fff;border-radius:8px;box-shadow:0 12px 34px rgba(0,0,0,.25);padding:6px 0;color:#1f1f1f;font-size:15px">
        ${['Open link in new tab', 'Open link in new window', 'Save link as…', 'Copy link address'].map((t) => '<div style="padding:8px 18px">' + t + '</div>').join('')}
        <div style="height:1px;background:#e5e5e5;margin:6px 0"></div>
        <div style="padding:8px 18px;background:#f6ecdb;display:flex;align-items:center;gap:10px;font-weight:600"><img src="${icon}" width="18" height="18" style="border-radius:4px">Download with Mascot</div>
        <div style="height:1px;background:#e5e5e5;margin:6px 0"></div>
        <div style="padding:8px 18px">Inspect</div></div></div>`],
  'screenshot-5-schedule': [1280, 800, `<div class="bg"></div>
    <div style="position:absolute;left:0;right:0;top:56px;text-align:center"><h1 style="font-size:46px">Download when it suits you, <span class="accent">as fast as you like</span></h1>
    <p style="font-size:20px;margin-top:12px">Pick the hours and days, and a speed limit for when you need the connection.</p></div>
    <img class="shot" src="${app('speed')}" style="position:absolute;left:170px;top:200px;width:940px">`],
  'promo-small-440x280': [440, 280, `<div class="bg" style="background:radial-gradient(360px 260px at 90% 0%,${C.glow}.22),transparent 65%),${C.bg}"></div>
    <div style="position:absolute;inset:0;padding:0 36px;display:flex;flex-direction:column;justify-content:center;gap:16px">${brand(30)}
    <h1 style="font-size:28px">Faster downloads,<br><span class="accent">every connection at once</span></h1></div>`],
  'promo-marquee-1400x560': [1400, 560, `<div class="bg"></div>
    <div style="position:absolute;left:100px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center;gap:24px">${brand(34)}
    <h1 style="font-size:54px">Faster downloads, <span class="accent">every connection at once</span></h1>
    <p style="font-size:21px">Send browser downloads to Mascot with one click.</p></div>
    <img class="shot" src="${app('downloads')}" style="position:absolute;left:760px;top:70px;width:760px">
    <img class="shot" src="${pop('connected')}" style="position:absolute;left:720px;top:210px;width:320px">`]
})

;(async () => {
  const browser = await chromium.launch({ channel: 'chromium' })
  for (const [name, st] of Object.entries(states)) {
    const p = await browser.newPage({ colorScheme: 'dark', deviceScaleFactor: 2, viewport: { width: 400, height: 700 } })
    await p.addInitScript((s) => {
      globalThis.chrome = { runtime: { sendMessage: async () => s, getManifest: () => ({ version: s.app.version || '0' }) }, tabs: { query: async () => [{ url: 'https://download.blender.org/release/' }] } }
    }, st)
    await p.goto('file://' + path.join(R, 'extension', 'dist', 'chrome', 'popup.html'))
    await p.addStyleTag({ content: faces + 'body,button{font-family:IS,sans-serif!important}' })
    await p.waitForTimeout(400)
    await p.locator('body').screenshot({ path: path.join(S, 'pop-' + name + '.png') })
    await p.close()
  }
  for (const [name, [w, h, body]] of Object.entries(pages())) {
    const p = await browser.newPage({ viewport: { width: w, height: h } })
    await p.setContent('<!doctype html><html><head><style>' + css + '</style></head><body style="width:' + w + 'px;height:' + h + 'px">' + body + '</body></html>')
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(300)
    await p.screenshot({ path: path.join(S, 'out', name + '.png') })
    await p.close()
  }
  const p = await browser.newPage({ viewport: { width: 128, height: 128 } })
  await p.setContent('<html><body style="margin:0;background:transparent"><img src="' + icon + '" style="position:absolute;left:16px;top:16px;width:96px;height:96px"></body></html>')
  await p.screenshot({ path: path.join(S, 'out', 'store-icon-128.png'), omitBackground: true })
  await browser.close()
})()
