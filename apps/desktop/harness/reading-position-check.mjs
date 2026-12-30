// The reading position of a conversation, checked in a real browser.
//
// The place of a reader is a message, not a distance, and it is kept across a
// restart. This script reads the message at the top of the reading surface,
// leaves the conversation, comes back, and reloads the page, and checks that
// the same message is at the top every time.
//
//   node harness/reading-position-check.mjs --out ../../reports/reading-position
//
// Every check is a number read from the rendered page, never an opinion.

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
require('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const outFlag = args.indexOf('--out')
const outDir = outFlag >= 0 && args[outFlag + 1]
  ? path.resolve(args[outFlag + 1])
  : mkdtempSync(path.join(tmpdir(), 'libravion-reading-position-'))

function findBrowser() {
  if (process.env.LIBRAVION_CHECK_BROWSER && existsSync(process.env.LIBRAVION_CHECK_BROWSER)) {
    return process.env.LIBRAVION_CHECK_BROWSER
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error('No Chromium/Chrome/Edge browser found; set LIBRAVION_CHECK_BROWSER')
  return found
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.next = 1
    this.pending = new Map()
    ws.onmessage = ev => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    }
  }
  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
    return new Cdp(ws)
  }
  send(method, params = {}, sessionId) {
    const id = this.next++
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify(payload))
    })
  }
}

async function launchBrowser() {
  const browserPath = findBrowser()
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-reading-position-'))
  const child = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=1',
    '--window-size=800,560', 'about:blank',
  ], { stdio: 'ignore' })
  const portFile = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100)
  if (!existsSync(portFile)) throw new Error('Browser did not open DevTools port')
  let lines = []
  for (let i = 0; i < 50; i++) {
    lines = readFileSync(portFile, 'utf8').split(/\r?\n/)
    if (lines.length >= 2 && lines[1]) break
    await sleep(100)
  }
  const client = await Cdp.connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`)
  const stop = () => {
    try { client.ws.close() } catch {}
    child.kill()
    for (let i = 0; i < 50 && existsSync(profile); i++) {
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
    }
  }
  return { client, stop }
}

mkdirSync(outDir, { recursive: true })
const server = await createServer({
  root: desktopRoot,
  configLoader: 'native',
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const { client, stop } = await launchBrowser()
const report = {
  generatedAt: new Date().toISOString(),
  engine: 'Chromium headless (CDP); NOT WKWebView, NOT WebView2',
  browser: (await client.send('Browser.getVersion')).product,
  node: process.version,
  platform: process.platform,
  checks: {},
  screenshots: [],
}

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 560, deviceScaleFactor: 1, mobile: false })

  const evalJson = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  const waitForSelector = async (selector, label) => {
    for (let i = 0; i < 80; i++) {
      try {
        if (await evalJson(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return true
      } catch (err) {
        if (!String(err).includes('navigated or closed')) throw err
      }
      await sleep(150)
    }
    throw new Error('the surface never appeared: ' + label)
  }
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
    report.screenshots.push(`${name}.png`)
  }

  // The reading surface, read as it is on the screen: the message at the top
  // of the viewport, how deep into it the reader is, and the place the app
  // has written down.
  const readSurface = `(() => {
    const pane = document.querySelector('.alpha2-stream');
    if (!pane) return { found: false };
    const origin = pane.getBoundingClientRect().top - pane.scrollTop;
    const rows = [...pane.querySelectorAll('[data-message-id]')]
      .map(el => ({ id: el.getAttribute('data-message-id') || '', top: el.getBoundingClientRect().top - origin }))
      .filter(row => row.id);
    const scrollTop = pane.scrollTop;
    const limit = Math.max(0, pane.scrollHeight - pane.clientHeight);
    let chosen = null;
    for (const row of rows) { if (row.top <= scrollTop) chosen = row; else break }
    if (!chosen && rows.length) chosen = rows[0];
    let stored = null;
    try {
      const raw = localStorage.getItem('libravion.reading.position.v1');
      const parsed = raw ? JSON.parse(raw) : {};
      const keys = Object.keys(parsed);
      stored = keys.length ? { key: keys[0], value: parsed[keys[0]] } : null;
    } catch (error) { stored = null; }
    return {
      found: true,
      title: (document.querySelector('.alpha2-topbar-title')?.textContent || '').trim(),
      top: Math.round(scrollTop),
      limit: Math.round(limit),
      atBottom: limit - scrollTop < 64,
      rows: rows.length,
      anchorId: chosen ? chosen.id : null,
      offset: chosen ? Math.round(scrollTop - chosen.top) : null,
      stored,
    };
  })()`

  // The session view is asked for by name: the host always reports the
  // session directory, and the shell reads it to decide which surface to
  // open. The harness reports it in the session view only, so that the
  // delivered visual matrix stays on the home surface.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&turns=40' })
  await waitForSelector('.alpha2-stream', 'long session')
  await sleep(1600)

  // Read up into the conversation. A scroll event is delivered with a painted
  // frame, and a headless page that paints none would never tell the app
  // where the reader is.
  const limit = await evalJson(`(() => {
    const pane = document.querySelector('.alpha2-stream');
    if (!pane) return 0;
    const room = Math.max(0, pane.scrollHeight - pane.clientHeight);
    pane.scrollTop = Math.floor(room / 2);
    return Math.round(room);
  })()`)
  await send('Page.captureScreenshot', { format: 'png' })
  await sleep(500)
  const reading = await evalJson(readSurface)
  await snap('01-reading-position')

  // Leave the conversation and come back.
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.alpha2-side-actions-row button, nav.workbench-links button')].find(x => (x.textContent || '').includes('新建会话'));
    if (b) b.click();
    return !!b;
  })()`)
  await sleep(900)
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.session-leaf button, .alpha2-session-row')].find(x => (x.textContent || '').includes('梳理 Alpha.2'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.alpha2-stream', 'session again')
  await sleep(1600)
  const back = await evalJson(readSurface)
  await snap('02-reading-position-back')

  // Close the application and open it again: the page is reloaded, so the
  // place has to come out of the storage of the browser.
  await send('Page.reload', {})
  await sleep(2600)
  const restarted = await evalJson(readSurface)
  const surface = await evalJson(`JSON.stringify({
    url: location.href,
    hasStream: !!document.querySelector('.alpha2-stream'),
    hasHome: !!document.querySelector('#home-agent'),
    title: (document.querySelector('.alpha2-topbar-title')?.textContent || '').trim(),
    locationHint: localStorage.getItem('libravion.workspace.location.v1'),
    hostProject: localStorage.getItem('libravion.harness.project'),
  })`)
  await snap('03-reading-position-after-restart')

  report.checks = { limit, reading, back, restarted, surface: JSON.parse(surface) }
  console.log('reading position', JSON.stringify(report.checks, null, 1))

  assert.ok(limit > 200, 'the conversation is long enough to scroll')
  assert.equal(reading.found, true, 'the conversation pane is there')
  assert.ok(reading.anchorId, 'the message at the top of the reading surface is known')
  assert.equal(reading.atBottom, false, 'the reader is not at the newest message')
  assert.ok(reading.stored, 'the app wrote the place down')
  assert.equal(reading.stored.value.anchorId, reading.anchorId,
    'the place that was written down is the message, not a distance')
  assert.equal(typeof reading.stored.value.offset, 'number', 'the depth into the message is written down')

  assert.equal(back.found, true, 'the conversation came back')
  assert.equal(back.anchorId, reading.anchorId,
    `the same message is at the top again (${back.anchorId} vs ${reading.anchorId})`)
  assert.ok(Math.abs(back.offset - reading.offset) <= 2,
    `the reader is at the same depth into it (${back.offset} vs ${reading.offset})`)
  assert.equal(back.atBottom, false, 'it does not jump back to the newest message')

  assert.equal(restarted.found, true, 'the conversation came back after a restart')
  assert.equal(restarted.anchorId, reading.anchorId,
    `the same message is at the top after a restart (${restarted.anchorId} vs ${reading.anchorId})`)
  assert.ok(Math.abs(restarted.offset - reading.offset) <= 2,
    `the reader is at the same depth into it after a restart (${restarted.offset} vs ${reading.offset})`)
  assert.equal(restarted.atBottom, false, 'it does not jump back to the newest message after a restart')

  writeFileSync(path.join(outDir, 'reading-position-report.json'), JSON.stringify(report, null, 2))
  console.log('reading position: ' + report.screenshots.length + ' screenshots, every check passed')
} catch (error) {
  writeFileSync(path.join(outDir, 'reading-position-report.json'), JSON.stringify({ ...report, error: String(error) }, null, 2))
  console.error('reading position: ' + String(error))
  process.exitCode = 1
} finally {
  stop()
  await server.close()
}
