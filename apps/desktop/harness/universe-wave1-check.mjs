// Wave 1 of the Universe 2.5D front end, seen in a real browser.
//
//   node harness/universe-wave1-check.mjs --out ../../docs/delivery/evidence/universe/wave1
//
// The four pictures are the evidence of the cockpit: the bar in one row, the
// island under the canvas, the drawer that folds away, and a relation that
// does not cross the name of an instance.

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
  : mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave1-'))
const portFlag = args.indexOf('--port')
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5201

function findBrowser() {
  if (process.env.LIBRAVION_CHECK_BROWSER && existsSync(process.env.LIBRAVION_CHECK_BROWSER)) {
    return process.env.LIBRAVION_CHECK_BROWSER
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error('No Chromium browser found; set LIBRAVION_CHECK_BROWSER')
  return found
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.next = 1
    this.pending = new Map()
    this.listeners = new Map()
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.method && this.listeners.has(msg.method)) {
        for (const listener of this.listeners.get(msg.method)) listener(msg.params)
      }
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
  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, [])
    this.listeners.get(method).push(listener)
  }
}

async function launchBrowser() {
  const browserPath = findBrowser()
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave1-'))
  const child = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=1',
    '--window-size=1280,720', 'about:blank',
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
  const client = await Cdp.connect('ws://127.0.0.1:' + lines[0] + lines[1])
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
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + port
const { client, stop } = await launchBrowser()
const report = {
  generatedAt: new Date().toISOString(),
  engine: 'Chromium headless (CDP); NOT WKWebView, NOT WebView2',
  browser: (await client.send('Browser.getVersion')).product,
  node: process.version,
  platform: process.platform,
  checks: {},
  screenshots: [],
  console: [],
}

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  client.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error' || params.type === 'warning') {
      report.console.push({
        type: params.type,
        text: (params.args || []).map(a => a.value ?? a.description ?? '').join(' '),
      })
    }
  })
  client.on('Log.entryAdded', (params) => {
    if (!params.entry) return
    if (params.entry.level !== 'error' && params.entry.level !== 'warning') return
    // The browser asks for a favicon on its own; that request is not the
    // page's doing and it says nothing about the surface.
    if ((params.entry.url || '').endsWith('/favicon.ico')) return
    report.console.push({ type: params.entry.level, text: params.entry.text, url: params.entry.url || null })
  })

  const evalJson = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  const setSize = (width, height) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  const snap = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, name + '.png'), Buffer.from(data, 'base64'))
    report.screenshots.push(name + '.png')
  }
  const waitFor = async (selector, label) => {
    for (let i = 0; i < 100; i++) {
      try {
        if (await evalJson('Boolean(document.querySelector(' + JSON.stringify(selector) + '))')) return true
      } catch (error) {
        if (!String(error).includes('navigated or closed')) throw error
      }
      await sleep(150)
    }
    throw new Error('the surface never appeared: ' + label)
  }

  // ---- 1. the edit view at 1280x720, dark --------------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await sleep(1500)

  const edit = await evalJson([
    "(() => {",
    "  const bar = document.querySelector('.universe-bar');",
    "  const dock = document.querySelector('.uni-dock');",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const drawer = document.querySelector('.universe-drawer');",
    "  const barBox = bar ? bar.getBoundingClientRect() : null;",
    "  const dockBox = dock ? dock.getBoundingClientRect() : null;",
    "  const canvasBox = canvas ? canvas.getBoundingClientRect() : null;",
    "  const handles = [];",
    "  for (const planet of document.querySelectorAll('.uni-planet')) {",
    "    const label = planet.querySelector('.uni-planet-label');",
    "    const handle = planet.querySelector('.react-flow__handle-bottom');",
    "    if (!label || !handle) continue;",
    "    handles.push({",
    "      planet: planet.getAttribute('data-planet'),",
    "      below: handle.getBoundingClientRect().top + handle.getBoundingClientRect().height / 2 >= label.getBoundingClientRect().bottom,",
    "    });",
    "  }",
    "  return {",
    "    barHeight: barBox ? Math.round(barBox.height) : 0,",
    "    dock: Boolean(dock),",
    "    dockCentered: Boolean(dockBox && canvasBox)",
    "      ? Math.abs((dockBox.left + dockBox.right) / 2 - (canvasBox.left + canvasBox.right) / 2) < 24",
    "      : false,",
    "    dockBottom: dockBox && canvasBox ? Math.round(canvasBox.bottom - dockBox.bottom) : 0,",
    "    drawer: Boolean(drawer),",
    "    handles,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.edit = edit
  assert.ok(edit.barHeight <= 46, 'the bar is one row of 44 pixels')
  assert.equal(edit.dock, true, 'the floating island is on the canvas')
  assert.equal(edit.dockCentered, true, 'the island sits in the middle of the canvas')
  assert.equal(edit.drawer, false, 'the drawer is folded away until something is selected')
  assert.ok(edit.handles.length > 0, 'the instances carry anchors')
  assert.ok(edit.handles.every(handle => handle.below), 'the bottom anchor hangs under the name, not across it')
  await snap('01-wave1-edit-dark-1280x720')

  // ---- 2. a selected instance: the drawer and the lit chain --------------
  const picked = await evalJson([
    "(() => {",
    "  const planet = document.querySelector('[data-planet=planet-2]');",
    "  if (!planet) return { picked: false };",
    "  const box = planet.getBoundingClientRect();",
    "  const target = document.elementFromPoint(box.left + box.width / 2, box.top + 40);",
    "  (target || planet).dispatchEvent(new MouseEvent('click', { bubbles: true }));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(picked.picked, true, 'an instance was picked')
  await sleep(1000)
  const chain = await evalJson([
    "(() => {",
    "  const planets = [...document.querySelectorAll('.uni-planet')];",
    "  const dimmed = planets.filter(p => p.classList.contains('is-dimmed'));",
    "  const lit = planets.filter(p => !p.classList.contains('is-dimmed'));",
    "  return {",
    "    drawer: Boolean(document.querySelector('.universe-drawer')),",
    "    dimmed: dimmed.map(p => p.getAttribute('data-planet')),",
    "    lit: lit.map(p => p.getAttribute('data-planet')),",
    "    dimmedRoutes: document.querySelectorAll('.uni-route.is-dimmed').length,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.chain = chain
  assert.equal(chain.drawer, true, 'the drawer opened for the selection')
  assert.ok(chain.dimmed.length > 0, 'the instances that are not next to it step back')
  assert.ok(chain.lit.includes('planet-2'), 'the selected instance stays lit')
  await snap('02-wave1-edit-selected-chain-1280x720')

  // ---- 3. the run view ---------------------------------------------------
  const ran = await evalJson([
    "(() => {",
    "  const button = [...document.querySelectorAll('.uni-segmented button')]",
    "    .find(b => (b.innerText || '').includes('运行视图'));",
    "  if (!button) return { switched: false };",
    "  button.click();",
    "  return { switched: true };",
    "})()",
  ].join('\n'))
  assert.equal(ran.switched, true, 'the run view was opened')
  await sleep(1000)
  const run = await evalJson([
    "(() => {",
    "  const bar = document.querySelector('.universe-bar');",
    "  const capsule = document.querySelector('.uni-status-capsule');",
    "  const drawer = document.querySelector('.universe-drawer');",
    "  return {",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    capsule: Boolean(capsule),",
    "    drawer: Boolean(drawer),",
    "    drawerText: drawer ? (drawer.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40) : null,",
    "    dockText: (document.querySelector('.uni-dock')?.innerText || '').replace(/\s+/g, ' ').trim(),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.run = run
  assert.ok(run.barHeight <= 46, 'the bar is still one row in the run view')
  assert.equal(run.capsule, true, 'the state of the space is a capsule in the bar')
  assert.equal(run.drawer, true, 'the command center is open in the run view')
  await snap('03-wave1-run-dark-1280x720')

  // ---- 4. the light theme in a narrow frame ------------------------------
  await setSize(900, 760)
  await send('Page.navigate', { url: origin + '/harness/universe-narrow.html' })
  await sleep(1800)
  await evalJson([
    "(() => {",
    "  const frame = document.querySelector('iframe');",
    "  const doc = frame && frame.contentDocument;",
    "  if (doc) doc.documentElement.dataset.theme = 'light';",
    "  return { light: Boolean(doc) };",
    "})()",
  ].join('\n'))
  await sleep(1000)
  const narrow = await evalJson([
    "(() => {",
    "  const frame = document.querySelector('iframe');",
    "  const doc = frame && frame.contentDocument;",
    "  if (!doc) return { found: false };",
    "  const bar = doc.querySelector('.universe-bar');",
    "  const dock = doc.querySelector('.uni-dock');",
    "  const drawer = doc.querySelector('.universe-drawer');",
    "  return {",
    "    found: true,",
    "    theme: doc.documentElement.dataset.theme || '',",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    dock: Boolean(dock),",
    "    drawer: Boolean(drawer),",
    "    dockOverlapsDrawer: Boolean(dock && drawer)",
    "      ? (() => {",
    "          const a = dock.getBoundingClientRect();",
    "          const b = drawer.getBoundingClientRect();",
    "          return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);",
    "        })()",
    "      : false,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.narrow = narrow
  assert.equal(narrow.found, true, 'the narrow frame is there')
  assert.equal(narrow.theme, 'light', 'the light theme is on')
  assert.ok(narrow.barHeight <= 46, 'the bar is one row in the narrow frame too')
  assert.equal(narrow.dockOverlapsDrawer, false, 'the island does not sit on the drawer')
  await snap('04-wave1-edit-light-and-narrow')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-wave1-report.json'), JSON.stringify(report, null, 2))
  console.log('universe wave1: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}
