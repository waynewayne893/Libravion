// Task Pack 2 · E-3: the whole matrix of the ephemeris marker.
//
//   node harness/universe-ephemeris-check.mjs --out ../../docs/delivery/evidence/universe/ephemeris
//
// The pictures are the evidence: the quiet board, the plate that opens,
// the paper theme, the perspective of the compute, the far view with its
// triage flags, the galaxy switcher and the narrow window. Every picture
// is written after the checks that belong to it.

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
  : mkdtempSync(path.join(tmpdir(), 'libravion-universe-ephemeris-'))
const portFlag = args.indexOf('--port')
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5207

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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-universe-ephemeris-'))
  const child = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=1',
    '--window-size=1280,800', 'about:blank',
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

  const PAGE_HELPERS = [
    "window.__lr = {",
    "  click(el) {",
    "    if (!el) return false;",
    "    const box = el.getBoundingClientRect();",
    "    const x = box.left + box.width / 2;",
    "    const y = box.top + box.height / 2;",
    "    const target = document.elementFromPoint(x, y) || el;",
    "    const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true };",
    "    target.dispatchEvent(new PointerEvent('pointerdown', opts));",
    "    target.dispatchEvent(new MouseEvent('mousedown', opts));",
    "    target.dispatchEvent(new PointerEvent('pointerup', opts));",
    "    target.dispatchEvent(new MouseEvent('mouseup', opts));",
    "    target.dispatchEvent(new MouseEvent('click', opts));",
    "    return true;",
    "  },",
    "  byText(selector, needle) {",
    "    return [...document.querySelectorAll(selector)].find(node => (node.innerText || '').includes(needle)) || null;",
    "  },",
    "  clickText(selector, needle) {",
    "    const found = this.byText(selector, needle);",
    "    if (!found) return false;",
    "    return this.click(found);",
    "  },",
    "};",
    "true",
  ].join('\n')

  // The reading of the board: the cores, the plates, the lines and the
  // words. One probe, every state of the gate uses it.
  const PROBE = [
    "(() => {",
    "  const rect = (n) => { const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }; };",
    "  const canvas = rect(document.querySelector('.uni-canvas'));",
    "  const cores = [...document.querySelectorAll('.uni-star-core')].map(rect);",
    "  const plates = [...document.querySelectorAll('.uni-star-plate')].map(rect);",
    "  const cats = [...document.querySelectorAll('.uni-star-cat')].map(n => (n.innerText || '').trim());",
    "  const glyphs = [...document.querySelectorAll('.uni-star-glyph')].map(n => getComputedStyle(n).color);",
    "  const flags = [...document.querySelectorAll('.uni-star-flag')].map(n => ({ text: (n.innerText || '').trim(), shown: getComputedStyle(n).display !== 'none' }));",
    "  const bodies = [...document.querySelectorAll('.uni-pod-body')].map(n => getComputedStyle(n).display);",
    "  const hit = (a, b) => Boolean(a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b);",
    "  let pairs = 0;",
    "  for (let i = 0; i < cores.length; i++) for (let j = i + 1; j < cores.length; j++) if (hit(cores[i], cores[j])) pairs++;",
    "  const covered = [];",
    "  for (const text of document.querySelectorAll('.uni-planet-label, .uni-pod-status-text')) {",
    "    const r = text.getBoundingClientRect();",
    "    if (!r.width || !r.height) continue;",
    "    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);",
    "    if (at && at.closest && at.closest('.uni-route')) covered.push((text.innerText || '').trim());",
    "  }",
    "  const catHitsPlate = [];",
    "  for (const cat of document.querySelectorAll('.uni-star-cat')) {",
    "    const pod = cat.closest('.uni-planet');",
    "    const plate = pod ? pod.querySelector('.uni-star-plate') : null;",
    "    if (!plate) continue;",
    "    const span = document.createRange();",
    "    span.selectNodeContents(cat);",
    "    const t = span.getBoundingClientRect();",
    "    const p = plate.getBoundingClientRect();",
    "    if (t.right > p.left + 1 && t.bottom > p.top && t.top < p.bottom) catHitsPlate.push((cat.innerText || '').trim());",
    "  }",
    "  return {",
    "    canvas,",
    "    catHitsPlate,",
    "    cores: cores.length,",
    "    plates: plates.length,",
    "    cats,",
    "    glyphs,",
    "    flags,",
    "    platesGone: [...document.querySelectorAll('.uni-star-plate')].every(el => getComputedStyle(el).display === 'none'),",
    "    bodies,",
    "    corePairs: pairs,",
    "    cut: plates.filter(p => p.b > canvas.b + 1 || p.t < canvas.t - 1).length,",
    "    covered,",
    "    zoom: document.querySelector('.uni-canvas') ? document.querySelector('.uni-canvas').dataset.zoom : null,",
    "    stars: (() => { const s = document.querySelector('.uni-stars'); return s ? getComputedStyle(s).display : 'none'; })(),",
    "    halo: getComputedStyle(document.querySelector('.uni-canvas')).backgroundImage,",
    "    grid: getComputedStyle(document.querySelector('.react-flow__background-pattern-line') || document.body).stroke,",
    "    xray: document.querySelectorAll('.uni-xray').length,",
    "    scroll: { width: document.documentElement.scrollWidth, client: document.documentElement.clientWidth },",
    "  };",
    "})()",
  ].join('\n')

  // ---- 1. the quiet board, read from the middle ------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(2600)
  const mid = await evalJson(PROBE)
  report.checks.mid = mid
  assert.ok(mid.cores >= 4, 'the board shows its cores')
  assert.equal(mid.corePairs, 0, 'no core lies on another one')
  assert.equal(mid.cut, 0, 'no plate is cut by the window')
  assert.deepEqual(mid.covered, [], 'no line lies on a word')
  assert.deepEqual(mid.catHitsPlate, [], 'the catalogue of an instance never reaches the plate beside it')
  assert.ok(mid.cats.every(c => /^[A-Z]{3}\u00b7\d{2}/.test(c)), 'every core carries a catalogue number')
  assert.ok(mid.glyphs.length >= 4, 'every core carries a star of its agent')
  assert.ok(mid.bodies.every(d => d === 'none'), 'the plates are quiet by default')
  assert.equal(mid.scroll.width, mid.scroll.client, 'the board does not scroll sideways')
  // The anchors stand on the rim of the core: the arc of a relation is
  // drawn from the middle of the core because of it.
  const anchors = await evalJson("(() => { const core = document.querySelector('.uni-star-core'); if (!core) return null; const view = document.querySelector('.react-flow__viewport'); const scale = view ? Number((view.style.transform.match(/scale\\(([\\d.]+)\\)/) || [0, 1])[1]) : 1; const c = core.getBoundingClientRect(); const mid = { x: c.left + c.width / 2, y: c.top + c.height / 2 }; const hs = [...core.querySelectorAll('.uni-handle')].map(h => { const r = h.getBoundingClientRect(); return Math.round(Math.hypot(r.left + r.width / 2 - mid.x, r.top + r.height / 2 - mid.y) / scale); }); return hs; })()")
  report.checks.anchors = anchors
  assert.ok(anchors && anchors.length === 8, 'the core carries its eight anchors')
  assert.ok(anchors.every(d => Math.abs(d - 32) <= 1), 'every anchor stands 32px from the middle of the core')
  await snap('01-ephemeris-mid-dark-1280x720')

  // ---- 2. the plate that opens ----------------------------------------
  const plate = await evalJson("(() => { const p = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); if (!p) return null; const r = p.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
  assert.ok(plate, 'the board has a plate to open')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: plate.x, y: plate.y, button: 'none', buttons: 0 })
  await sleep(500)
  const peek = await evalJson("(() => { const p = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); if (!p) return null; const pod = p.closest('.uni-planet'); const body = pod.querySelector('.uni-pod-body'); return { display: getComputedStyle(body).display, summary: (body.querySelector('.uni-pod-summary') || {}).innerText || '' }; })()")
  report.checks.peek = peek
  assert.notEqual(peek.display, 'none', 'the pointer peeks at the plate')
  assert.ok(peek.summary.length > 0, 'the peek carries the line of the work')
  await evalJson("(() => { const p = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); return p ? window.__lr.click(p) : false; })()")
  await sleep(600)
  const pinned = await evalJson("(() => { const p = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); if (!p) return null; const pod = p.closest('.uni-planet'); return { pinned: pod.getAttribute('data-pinned'), body: getComputedStyle(pod.querySelector('.uni-pod-body')).display }; })()")
  report.checks.pinned = pinned
  const geom = await evalJson([
    "(() => {",
    "  const core = document.querySelector('.uni-star-core');",
    "  const cr = core ? core.getBoundingClientRect() : null;",
    "  const scale = cr ? cr.width / 64 : 1;",
    "  const cat = document.querySelector('.uni-star-cat');",
    "  const span = document.createRange();",
    "  if (cat) span.selectNodeContents(cat);",
    "  const plates = [...document.querySelectorAll('.uni-star-plate')];",
    "  const plate = plates.find(el => (el.closest('.uni-planet') || {}).getAttribute && el.closest('.uni-planet').getAttribute('data-pinned') === 'true');",
    "  const rel = (r) => r ? { l: Math.round((r.left - (cr ? cr.left : 0)) / scale), r: Math.round((r.right - (cr ? cr.left : 0)) / scale), t: Math.round(r.top), b: Math.round(r.bottom) } : null;",
    "  return {",
    "    catBox: rel(cat ? cat.getBoundingClientRect() : null),",
    "    catText: rel(cat ? span.getBoundingClientRect() : null),",
    "    plate: rel(plate ? plate.getBoundingClientRect() : null),",
    "    catText2: cat ? (cat.innerText || '').trim() : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.geom = geom
  assert.ok(geom.catText && geom.plate, 'the instance wears a catalogue and a plate')
  assert.ok(
    geom.catText.r <= geom.plate.l,
    'the pinned plate never covers the catalogue of its own instance: ' + JSON.stringify(geom),
  )
  assert.equal(pinned.pinned, 'true', 'the plate is pinned open')
  assert.notEqual(pinned.body, 'none', 'the pinned plate shows the rest of the words')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, button: 'none', buttons: 0 })
  await sleep(300)
  await snap('02-ephemeris-pinned-dark-1280x720')
  await evalJson("(() => { const p = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); return p ? window.__lr.click(p) : false; })()")
  await sleep(400)

  // ---- 3. the paper theme ---------------------------------------------
  await evalJson("(() => { document.documentElement.dataset.theme = 'light'; return true; })()")
  await sleep(1200)
  const paper = await evalJson(PROBE)
  report.checks.paper = paper
  assert.equal(paper.stars, 'none', 'the paper theme carries no stars')
  assert.equal(paper.halo, 'none', 'the paper theme carries no halo')
  await snap('03-ephemeris-mid-light-1280x720')
  await evalJson("(() => { document.documentElement.dataset.theme = 'dark'; return true; })()")
  await sleep(900)

  // ---- 4. the perspective of the compute ------------------------------
  const xrayOn = await evalJson("(() => { const b = window.__lr.byText('.universe-bar-right .uni-button', '算力透视'); if (!b) return false; window.__lr.click(b); return true; })()")
  assert.equal(xrayOn, true, 'the perspective of the compute is on')
  await sleep(1600)
  const near = await evalJson(PROBE)
  report.checks.xray = near
  assert.ok(near.xray >= 4, 'the perspective is on every instance')
  assert.equal(near.cut, 0, 'the perspective is not cut by the window')
  assert.deepEqual(near.covered, [], 'no line lies on a word of the perspective')
  await snap('04-ephemeris-xray-near-1280x720')
  await evalJson("(() => { const b = window.__lr.byText('.universe-bar-right .uni-button', '算力透视'); if (b) window.__lr.click(b); return true; })()")
  await sleep(1200)

  // ---- 5. twenty stars, read from far away ----------------------------
  await send('Page.navigate', { url: origin + '/harness/universe.html?scale=20' })
  await waitFor('.uni-planet', 'the twenty stars')
  await evalJson(PAGE_HELPERS)
  await sleep(2600)
  // One instance fails, so the far view has a flag to keep.
  const broke = await evalJson("(() => { const box = [...document.querySelectorAll('.harness-tools input[type=checkbox]')].find(b => ((b.parentElement || {}).innerText || '').includes('让一个实例失败')); if (!box) return false; box.click(); return true; })()")
  assert.equal(broke, true, 'one instance of the twenty fails')
  await sleep(1600)
  await evalJson("(() => { const pane = document.querySelector('.react-flow__pane'); if (!pane) return false; const r = pane.getBoundingClientRect(); window.__lr.at = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; return true; })()")
  const far = await evalJson("(() => { const canvas = document.querySelector('.uni-canvas'); return { zoom: canvas ? canvas.dataset.zoom : '' }; })()")
  assert.ok(['far', 'mid', 'near'].includes(far.zoom), 'the board says how close it is read')
  // The reader walks away from the board.
  for (let step = 0; step < 6; step += 1) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 360, deltaX: 0, deltaY: 120 })
    await sleep(140)
  }
  await sleep(1400)
  const distant = await evalJson(PROBE)
  report.checks.far = distant
  assert.equal(distant.zoom, 'far', 'the board is read from far away')
  assert.ok(distant.cores >= 20, 'the far view carries every star')
  assert.ok(distant.flags.length > 0, 'the far view keeps the triage flags')
  assert.ok(distant.flags.every(f => f.shown), 'the flags of the far view are shown')
  assert.ok(
    distant.flags.every(f => f.text.includes('待验收') || f.text.includes('失败')),
    'only a result that waits and a failure keep a flag',
  )
  assert.ok(distant.platesGone, 'the far view folds the plate away whole')
  await snap('05-ephemeris-far-triage-1280x720')

  // ---- 6. the galaxy switcher -----------------------------------------
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(2400)
  const galaxy = await evalJson("(() => { const b = document.querySelector('.uni-space-trigger'); if (!b) return null; window.__lr.click(b); return true; })()")
  assert.equal(galaxy, true, 'the galaxy switcher opens')
  await sleep(900)
  const sky = await evalJson("(() => { const maps = document.querySelectorAll('.uni-space-map .uni-minimap'); const states = [...document.querySelectorAll('.uni-space-state')].map(n => (n.innerText || '').trim()); const lights = document.querySelectorAll('.uni-minimap-light').length; return { maps: maps.length, states, lights }; })()")
  report.checks.galaxy = sky
  assert.ok(sky.maps >= 1, 'every space shows a small sky of its own')
  assert.ok(sky.lights >= 1, 'the sky of the open space carries the lights of the host')
  assert.ok(sky.states.some(s => s.includes('待验收') || s.includes('运行中')), 'the space says what the host reported')
  // The reader makes a second space, so the galaxy holds more than one.
  const before = await evalJson("(() => { const t = document.querySelector('.uni-space-current'); return t ? (t.innerText || '').trim() : ''; })()")
  const created = await evalJson("(() => { const b = window.__lr.byText('.uni-space-pop .uni-button', '新建空间'); if (!b) return false; window.__lr.click(b); return true; })()")
  assert.equal(created, true, 'the reader makes a second space')
  await sleep(1400)
  await evalJson("(() => { const b = document.querySelector('.uni-space-trigger'); if (b) window.__lr.click(b); return true; })()")
  await sleep(900)
  const galaxies = await evalJson("(() => ({ spaces: document.querySelectorAll('.uni-space').length, maps: document.querySelectorAll('.uni-space-map .uni-minimap').length }))()")
  report.checks.galaxySpaces = galaxies
  assert.ok(galaxies.spaces >= 2, 'the galaxy holds both spaces')
  assert.equal(galaxies.maps, galaxies.spaces, 'every space of the galaxy shows a small sky of its own')
  await snap('06-ephemeris-galaxy-switcher-1280x720')
  // And the reader comes back to the first space.
  const switched = await evalJson("(() => { const names = [...document.querySelectorAll('.uni-space-name')]; const first = names[0]; if (!first) return false; window.__lr.click(first); return true; })()")
  assert.equal(switched, true, 'the reader picks a space of the galaxy')
  await sleep(1400)
  const after = await evalJson("(() => { const t = document.querySelector('.uni-space-current'); return t ? (t.innerText || '').trim() : ''; })()")
  assert.equal(after, before, 'the galaxy switcher brought the reader back to the space it was in')
  await evalJson("(() => { const b = document.querySelector('.uni-space-trigger'); if (b) window.__lr.click(b); return true; })()")
  await sleep(500)

  // ---- 7. the narrow window -------------------------------------------
  await setSize(800, 560)
  await sleep(1600)
  const narrow = await evalJson(PROBE)
  report.checks.narrow = narrow
  assert.equal(narrow.scroll.width, narrow.scroll.client, 'the narrow window does not scroll sideways')
  assert.equal(narrow.corePairs, 0, 'no core lies on another one in the narrow window')
  assert.equal(narrow.cut, 0, 'no plate is cut in the narrow window')
  await snap('07-ephemeris-narrow-800x560')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-ephemeris-report.json'), JSON.stringify(report, null, 2))
  console.log('universe ephemeris: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}
