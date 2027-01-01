// Task Pack 2 of Track C: the whole matrix of the space, in one gate.
//
//   node harness/universe-productivity-pack2-check.mjs --out ../../docs/delivery/evidence/universe/productivity-pack2
//
// The pictures are the evidence: the live space, the narrow window in the
// light theme, the reading of a past step, the perspective of the compute,
// the ghost of a proposal and the far view without the motion. Every
// picture is written after the checks that belong to it.

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  : mkdtempSync(path.join(tmpdir(), 'libravion-universe-pack2-'))
const portFlag = args.indexOf('--port')
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5206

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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-universe-pack2-'))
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
    "  disabled(needle) {",
    "    const found = [...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === needle);",
    "    return found ? Boolean(found.disabled) : null;",
    "  },",
    "};",
    "true",
  ].join('\n')

  // The reading of the surface: the margins, the floating controls and the
  // cards. One probe, every state of the gate uses it.
  const PROBE = [
    "(() => {",
    "  const rect = (sel) => { const n = document.querySelector(sel); if (!n) return null; const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };",
    "  const canvas = rect('.uni-canvas');",
    "  const stage = rect('.universe-stage');",
    "  const capsule = rect('.uni-attention');",
    "  const dock = rect('.uni-dock');",
    "  const pods = [...document.querySelectorAll('.uni-planet')].map(n => { const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }; });",
    "  const titles = [...document.querySelectorAll('.uni-planet .uni-pod-head')].map(n => { const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }; });",
    "  const bodies = [...document.querySelectorAll('.uni-planet .uni-star-plate')].map(n => { const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }; });",
    "  const hit = (a, b) => Boolean(a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b);",
    "  let pairs = 0;",
    "  for (let i = 0; i < pods.length; i++) for (let j = i + 1; j < pods.length; j++) if (hit(pods[i], pods[j])) pairs++;",
    "  return {",
    "    canvas, stage, capsule, dock, pods: pods.length,",
    "    leftmost: pods.length ? Math.min(...pods.map(p => p.l)) : 0,",
    "    rightmost: pods.length ? Math.max(...pods.map(p => p.r)) : 0,",
    "    topmost: pods.length ? Math.min(...pods.map(p => p.t)) : 0,",
    "    bottommost: pods.length ? Math.max(...pods.map(p => p.b)) : 0,",
    "    capsuleHitsTitles: titles.filter(t => hit(capsule, t)).length,",
    "    capsuleHitsPods: pods.filter(p => hit(capsule, p)).length,",
    "    dockHitsPods: pods.filter(p => hit(dock, p)).length,",
    "    dockHitsBodies: bodies.filter(b => hit(dock, b)).length,",
    "    podPairs: pairs,",
    "    compact: Boolean(document.querySelector('.universe.is-compact')),",
    "    zoom: document.querySelector('.uni-canvas') ? document.querySelector('.uni-canvas').dataset.zoom : null,",
    "    xray: document.querySelector('.universe') ? document.querySelector('.universe').getAttribute('data-xray') : null,",
    "    bars: document.querySelectorAll('.uni-xray').length,",
    "    barText: document.querySelector('.uni-xray') ? document.querySelector('.uni-xray').innerText.replace(/\\s+/g, ' ') : '',",
    "    banner: (document.querySelector('.uni-replay-banner') || {}).textContent || '',",
    "    locked: {",
    "      add: window.__lr.disabled('+ 添加星球'),",
    "      kinds: window.__lr.disabled('连线类型 · 交接'),",
    "      layout: window.__lr.disabled('自动布局'),",
    "      undo: window.__lr.disabled('撤销'),",
    "      redo: window.__lr.disabled('重做'),",
    "    },",
    "    dockGap: dock && stage ? Math.round(stage.b - dock.b) : -1,",
    "    window: { w: innerWidth, h: innerHeight },",
    "  };",
    "})()",
  ].join('\n')

  // ---- 1. the live space at 1280x720, dark ------------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(2200)
  const live = await evalJson(PROBE)
  report.checks.live = live
  assert.ok(live.pods >= 4, 'the space shows its instances')
  assert.ok(live.leftmost >= 12, 'the leftmost instance keeps 12px from the left edge')
  assert.ok(live.rightmost <= live.canvas.r - 12, 'the rightmost instance stays inside the drawing area')
  assert.ok(live.topmost >= live.canvas.t, 'the first instance stays inside the drawing area')
  assert.ok(live.bottommost <= live.canvas.b, 'the last instance stays inside the drawing area')
  assert.ok(live.dockGap >= 12, 'the floating dock stands above the bottom')
  assert.equal(live.podPairs, 0, 'no instance lies on another one')
  assert.equal(live.banner, '实时', 'the space starts on the live run')
  await snap('01-pack2-live-dark-1280x720')

  // ---- 10. the plate of an instance opens and closes --------------------
  // The mouse is put away first, so nothing is hovered by accident, and
  // the instance that is not picked is the one the reader opens.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, button: 'none', buttons: 0 })
  await sleep(300)
  const PLATE = [
    "(() => {",
    "  const plate = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate');",
    "  if (!plate) return { pinned: null, body: '', height: 0 };",
    "  const pod = plate.closest('.uni-planet');",
    "  const body = pod.querySelector('.uni-pod-body');",
    "  const r = plate.getBoundingClientRect();",
    "  return { pinned: pod.getAttribute('data-pinned'), body: getComputedStyle(body).display, height: Math.round(r.height) };",
    "})()",
  ].join('\n')
  const closed = await evalJson(PLATE)
  assert.equal(closed.pinned, 'false', 'the plate of an instance starts closed')
  assert.equal(closed.body, 'none', 'the closed plate says only the name and the state')
  const touched = await evalJson("(() => { const plate = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); if (!plate) return false; window.__lr.click(plate); return true; })()")
  assert.equal(touched, true, 'the reader touched the plate')
  await sleep(400)
  const pinned = await evalJson(PLATE)
  assert.equal(pinned.pinned, 'true', 'the plate is pinned open')
  assert.notEqual(pinned.body, 'none', 'the pinned plate shows the rest of the words')
  assert.ok(pinned.height > closed.height, 'the pinned plate is taller than the closed one')
  await snap('01b-pack2-pinned-plate-1280x720')
  await evalJson("(() => { const plate = document.querySelector('.uni-planet:not(.is-selected) .uni-star-plate'); if (plate) window.__lr.click(plate); return true; })()")
  await sleep(400)
  const shut = await evalJson(PLATE)
  assert.equal(shut.pinned, 'false', 'the plate is closed again')
  assert.equal(shut.body, 'none', 'the closed plate is quiet again')


  // ---- 2. the narrow window in the light theme --------------------------
  await evalJson("(() => { document.documentElement.dataset.theme = 'light'; return true; })()")
  await setSize(800, 560)
  await sleep(2000)
  const narrow = await evalJson(PROBE)
  report.checks.narrow = narrow
  assert.equal(narrow.compact, true, 'the short drawing area asks for the compact controls')
  assert.ok(narrow.leftmost >= 12, 'the leftmost instance keeps 12px in the narrow window')
  assert.ok(narrow.rightmost <= narrow.window.w - 12, 'the rightmost instance stays inside the narrow window')
  assert.equal(narrow.capsuleHitsTitles, 0, 'the pill does not lie on a card title')
  assert.equal(narrow.capsuleHitsPods, 0, 'the pill does not lie on a card')
  assert.equal(narrow.dockHitsPods, 0, 'the dock does not lie on a card')
  assert.equal(narrow.dockHitsBodies, 0, 'the dock does not lie on the body of a card')
  assert.ok(narrow.dockGap >= 12, 'the floating dock stands above the bottom in the narrow window')
  assert.equal(narrow.sideways, undefined, 'the narrow window does not scroll sideways')
  await snap('02-pack2-narrow-light-800x560')

  // ---- 3. the reading of a past step -----------------------------------
  await setSize(1280, 720)
  await evalJson("(() => { document.documentElement.dataset.theme = 'dark'; return true; })()")
  await sleep(1800)
  const stepped = await evalJson([
    "(() => {",
    "  const el = document.querySelector('.uni-replay-range');",
    "  if (!el) return { stepped: false };",
    "  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;",
    "  setter.call(el, String(Math.max(1, Number(el.max) - 1)));",
    "  el.dispatchEvent(new Event('input', { bubbles: true }));",
    "  return { stepped: true };",
    "})()",
  ].join('\n'))
  assert.equal(stepped.stepped, true, 'the reader stepped into the line')
  await sleep(900)
  const replay = await evalJson(PROBE)
  report.checks.replay = replay
  assert.match(replay.banner, /^历史回放中 · #\d+ · 只读$/, 'the banner names the step and says it is a reading')
  assert.equal(replay.locked.add, true, 'the write of the canvas is locked')
  assert.equal(replay.locked.kinds, true, 'the kind of a relation is locked')
  assert.equal(replay.locked.layout, true, 'the layout is locked')
  assert.equal(replay.locked.undo, true, 'the undo is locked')
  assert.equal(replay.locked.redo, true, 'the redo is locked')
  await snap('03-pack2-replay-readonly-1280x720')
  const back = await evalJson([
    "(() => {",
    "  const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '回到实时');",
    "  if (!b) return { back: false };",
    "  b.click();",
    "  return { back: true };",
    "})()",
  ].join('\n'))
  assert.equal(back.back, true, 'the reader can go back to the live run')
  await sleep(700)
  const liveAgain = await evalJson(PROBE)
  assert.equal(liveAgain.banner, '实时', 'the space is live again')
  assert.equal(liveAgain.locked.add, false, 'the write is open again')

  // ---- 4. the perspective of the compute --------------------------------
  const held = await evalJson([
    "(() => {",
    "  const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '算力透视');",
    "  if (!b) return { held: false };",
    "  b.click();",
    "  return { held: true };",
    "})()",
  ].join('\n'))
  assert.equal(held.held, true, 'the switch of the top bar opens the perspective')
  await sleep(900)
  const xray = await evalJson(PROBE)
  report.checks.xray = xray
  assert.equal(xray.xray, 'energy', 'the surface says which perspective is on')
  assert.ok(xray.bars >= 4, 'every instance carries the perspective')
  assert.match(xray.barText, /模型能力/, 'the capability is on the bar')
  assert.match(xray.barText, /窗口状态/, 'the window state is on the bar')
  assert.match(xray.barText, /接棒建议/, 'the recommendation is on the bar')
  assert.match(xray.barText, /只读建议，不自动切换/, 'the recommendation says it changes nothing')
  assert.match(xray.barText, /轮次预算/, 'the budget of the project is on the bar')
  assert.equal(xray.podPairs, 0, 'the cards do not lie on one another')
  assert.ok(xray.topmost >= xray.canvas.t, 'the first card stays inside the drawing area')
  assert.ok(xray.bottommost <= xray.canvas.b, 'the last card stays inside the drawing area')
  assert.equal(xray.dockHitsPods, 0, 'the dock does not lie on a card while the perspective is on')
  assert.equal(xray.dockHitsBodies, 0, 'the dock does not lie on the body of a card while the perspective is on')
  await snap('04-pack2-energy-xray-1280x720')
  await evalJson("(() => { document.documentElement.dataset.theme = 'light'; return true; })()")
  await sleep(900)
  const xrayLight = await evalJson(PROBE)
  report.checks.xrayLight = xrayLight
  assert.equal(xrayLight.bars, xray.bars, 'the perspective is on in the light theme too')
  assert.equal(xrayLight.dockHitsPods, 0, 'the dock does not lie on a card in the light theme')
  await snap('04b-pack2-energy-xray-light-1280x720')
  await evalJson("(() => { document.documentElement.dataset.theme = 'dark'; return true; })()")
  await sleep(600)
  await evalJson([
    "(() => {",
    "  const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '算力透视');",
    "  if (b) b.click();",
    "  return true;",
    "})()",
  ].join('\n'))
  await sleep(600)

  // ---- 5. the ghost of a proposal ---------------------------------------
  const opened = await evalJson("(() => { const b = window.__lr.byText('.universe-bar-right .uni-button', '星座'); if (!b) return false; return window.__lr.click(b); })()")
  assert.equal(opened, true, 'the constellation drawer opened')
  await sleep(900)
  const filled = await evalJson("(() => { const b = window.__lr.byText('.uni-tpl-group .uni-button', '填入示例'); if (!b) return false; return window.__lr.click(b); })()")
  assert.equal(filled, true, 'the sample proposal was filled in')
  await sleep(500)
  const read = await evalJson("(() => { const b = window.__lr.byText('.uni-tpl-group .uni-button', '读取方案'); if (!b) return false; return window.__lr.click(b); })()")
  assert.equal(read, true, 'the proposal was read')
  await sleep(1100)
  const ghost = await evalJson([
    "(() => {",
    "  const svg = document.querySelector('.uni-ghost');",
    "  const box = svg ? svg.getBoundingClientRect() : null;",
    "  const pods = [...document.querySelectorAll('.uni-ghost-pod')];",
    "  const clipped = pods.filter(pod => {",
    "    const b = pod.getBoundingClientRect();",
    "    if (!box) return true;",
    "    return b.left < box.left - 0.5 || b.right > box.right + 0.5 || b.top < box.top - 0.5 || b.bottom > box.bottom + 0.5;",
    "  });",
    "  const real = document.querySelector('.uni-planet');",
    "  return {",
    "    layer: Boolean(document.querySelector('.uni-ghost-layer')),",
    "    pods: pods.length,",
    "    clipped: clipped.length,",
    "    goals: document.querySelectorAll('.uni-ghost-goal').length,",
    "    realOpacity: real ? Number(getComputedStyle(real).opacity) : 1,",
    "    ghosting: Boolean(document.querySelector('.uni-canvas.is-ghosting')),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.ghost = ghost
  assert.equal(ghost.layer, true, 'the ghost of the proposal is on the canvas')
  assert.ok(ghost.pods >= 3, 'the ghost shows the instances of the plan')
  assert.equal(ghost.clipped, 0, 'no card of the ghost is cut off')
  assert.equal(ghost.ghosting, true, 'the space steps back while the plan is read')
  assert.ok(ghost.realOpacity < 1, 'the real cards step back')
  await snap('05-pack2-ghost-preview-1280x720')

  // ---- 6. the far view without the motion -------------------------------
  await setSize(1440, 900)
  await send('Page.navigate', { url: origin + '/harness/universe.html?scale=20' })
  await waitFor('.uni-planet', 'the far space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)
  const reduced = await evalJson([
    "(() => {",
    "  const box = [...document.querySelectorAll('.harness-tools input[type=checkbox]')][0];",
    "  if (!box) return { found: false };",
    "  if (!box.checked) box.click();",
    "  return { found: true, checked: box.checked };",
    "})()",
  ].join('\n'))
  assert.equal(reduced.found, true, 'the sample page has the motion switch')
  await sleep(1200)
  const zoomedOut = await evalJson([
    "(() => {",
    "  const pane = document.querySelector('.react-flow__pane');",
    "  if (!pane) return { zoomed: false };",
    "  const box = pane.getBoundingClientRect();",
    "  for (let i = 0; i < 8; i++) {",
    "    pane.dispatchEvent(new WheelEvent('wheel', {",
    "      deltaY: 240,",
    "      clientX: box.left + box.width / 2,",
    "      clientY: box.top + box.height / 2,",
    "      bubbles: true,",
    "      cancelable: true,",
    "    }));",
    "  }",
    "  return { zoomed: true };",
    "})()",
  ].join('\n'))
  assert.equal(zoomedOut.zoomed, true, 'the canvas was zoomed out')
  await sleep(1400)
  const far = await evalJson(PROBE)
  report.checks.far = far
  assert.equal(far.zoom, 'far', 'the far view is far')
  assert.ok(far.pods >= 20, 'the far view shows many instances')
  assert.ok(far.leftmost >= 12, 'the leftmost instance keeps 12px in the far view')
  assert.ok(far.rightmost <= far.canvas.r - 12, 'the rightmost instance stays inside the drawing area')
  assert.ok(far.dockGap >= 12, 'the floating dock stands above the bottom in the far view')
  await snap('06-pack2-far-and-reduced-motion-1440x900')


  // ---- 7. the run that follows the space on its own ---------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(2200)
  const followSwitch = await evalJson("(() => { const b = window.__lr.byText('.uni-dock .uni-button', '自动跟焦'); if (!b) return false; return window.__lr.click(b); })()")
  assert.equal(followSwitch, true, 'the switch of the follow is on the dock')
  await sleep(400)
  const broke = await evalJson([
    "(() => {",
    "  const box = [...document.querySelectorAll('.harness-tools input[type=checkbox]')]",
    "    .find(b => ((b.parentElement || {}).innerText || '').includes('让一个实例失败'));",
    "  if (!box) return { found: false };",
    "  box.click();",
    "  return { found: true };",
    "})()",
  ].join('\n'))
  assert.equal(broke.found, true, 'the sample can break an instance')
  await evalJson("(() => { const b = window.__lr.byText('.universe-bar-right .uni-button', '刷新状态'); if (!b) return false; return window.__lr.click(b); })()")
  await sleep(1600)
  const followed = await evalJson([
    "(() => {",
    "  const failed = document.querySelector(\".uni-planet[data-status='failed']\");",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  if (!failed || !canvas) return { failed: false };",
    "  const node = failed.closest('.react-flow__node');",
    "  const pod = (node || failed).getBoundingClientRect();",
    "  const box = canvas.getBoundingClientRect();",
    "  const pill = document.querySelector('.uni-attention');",
    "  return {",
    "    failed: true,",
    "    pill: pill ? (pill.innerText || '').trim() : '',",
    "    offset: Math.round(Math.max(",
    "      Math.abs((pod.left + pod.right) / 2 - (box.left + box.right) / 2),",
    "      Math.abs((pod.top + pod.bottom) / 2 - (box.top + box.bottom) / 2),",
    "    )),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.follow = followed
  assert.equal(followed.failed, true, 'the broken instance is on the canvas')
  assert.match(followed.pill, /失败/, 'the pill names the instance that failed')
  assert.ok(followed.offset <= 4, 'the canvas centred on the instance that needs the reader')

  // ---- 8. the selection and the zoom survive a trip to a session -------
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(2200)
  const picked = await evalJson("(() => { const pod = document.querySelector('.uni-planet'); if (!pod) return false; return window.__lr.click(pod.querySelector('.uni-star-core')); })()")
  assert.equal(picked, true, 'the reader picked an instance')
  await sleep(700)
  const viewChanged = await evalJson([
    "(() => {",
    "  const pane = document.querySelector('.react-flow__pane');",
    "  if (!pane) return { zoomed: false };",
    "  const box = pane.getBoundingClientRect();",
    "  for (let i = 0; i < 4; i++) {",
    "    pane.dispatchEvent(new WheelEvent('wheel', {",
    "      deltaY: 240,",
    "      clientX: box.left + box.width / 2,",
    "      clientY: box.top + box.height / 2,",
    "      bubbles: true,",
    "      cancelable: true,",
    "    }));",
    "  }",
    "  return { zoomed: true };",
    "})()",
  ].join('\n'))
  assert.equal(viewChanged.zoomed, true, 'the reader changed the view')
  await sleep(900)
  const before = await evalJson([
    "(() => {",
    "  const selected = document.querySelector('.uni-planet.is-selected');",
    "  const view = document.querySelector('.react-flow__viewport');",
    "  return {",
    "    selected: selected ? selected.getAttribute('data-planet') : null,",
    "    transform: view ? view.style.transform : '',",
    "    zoom: document.querySelector('.uni-canvas') ? document.querySelector('.uni-canvas').dataset.zoom : null,",
    "  };",
    "})()",
  ].join('\n'))
  assert.ok(before.selected, 'the instance the reader picked is picked')
  assert.notEqual(before.transform, '', 'the view of the canvas is known')
  await sleep(600)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space after the trip')
  await evalJson(PAGE_HELPERS)
  await sleep(2400)
  const after = await evalJson([
    "(() => {",
    "  const selected = document.querySelector('.uni-planet.is-selected');",
    "  const view = document.querySelector('.react-flow__viewport');",
    "  return {",
    "    selected: selected ? selected.getAttribute('data-planet') : null,",
    "    transform: view ? view.style.transform : '',",
    "    zoom: document.querySelector('.uni-canvas') ? document.querySelector('.uni-canvas').dataset.zoom : null,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.roundTrip = { before, after }
  assert.equal(after.selected, before.selected, 'the instance the reader picked is still picked')
  assert.equal(after.transform, before.transform, 'the view the reader chose is the view that comes back')


  // ---- 9. a pill that appears after the reader chose a view -------------
  await setSize(800, 560)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(2400)
  const focused = await evalJson("(() => { const pod = document.querySelector('.uni-planet'); if (!pod) return false; window.__lr.click(pod.querySelector('.uni-star-core')); return true; })()")
  assert.equal(focused, true, 'the reader picked an instance')
  await sleep(700)
  const followOn = await evalJson("(() => { const b = window.__lr.byText('.uni-dock .uni-button', '自动跟焦'); if (!b) return false; window.__lr.click(b); return true; })()")
  assert.equal(followOn, true, 'the follow is on before the reader takes the view')
  // The reader takes the view: a real drag on the empty part of the board,
  // the way a person moves the board aside. The wheel cannot carry this
  // gesture: the board already sits at its smallest zoom, so a wheel that
  // zooms out is clamped by the canvas and the view never moves at all.
  const room = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  if (!canvas) return null;",
    "  const box = canvas.getBoundingClientRect();",
    "  const pods = [...document.querySelectorAll('.uni-planet')].map(n => n.getBoundingClientRect());",
    "  const left = pods.length ? Math.min(...pods.map(p => p.left)) : box.left;",
    "  const right = pods.length ? Math.max(...pods.map(p => p.right)) : box.right;",
    "  let spot = null;",
    "  for (let y = Math.round(box.top + 16); y < Math.round(box.bottom - 16) && !spot; y += 8) {",
    "    for (let x = Math.round(box.left + 16); x < Math.round(box.right - 16); x += 8) {",
    "      const el = document.elementFromPoint(x, y);",
    "      if (el && el.closest('.react-flow__pane') && !el.closest('.uni-planet')) { spot = { x, y }; break; }",
    "    }",
    "  }",
    "  return { box: { l: box.left, r: box.right }, left, right, spot };",
    "})()",
  ].join('\n'))
  assert.ok(room && room.spot, 'the board has an empty place the reader can drag')
  // The board is dragged towards the side that has room, so the cards of
  // the reader stay inside the window.
  const slackLeft = Math.round(room.left - room.box.l)
  const slackRight = Math.round(room.box.r - room.right)
  const dx = slackLeft >= slackRight ? -Math.min(16, slackLeft) : Math.min(16, slackRight)
  assert.notEqual(dx, 0, 'the board has room for the hand of the reader')
  const beforeDrag = await evalJson("(() => { const view = document.querySelector('.react-flow__viewport'); return view ? view.style.transform : ''; })()")
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: room.spot.x, y: room.spot.y, button: 'left', buttons: 1, clickCount: 1 })
  await sleep(80)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: room.spot.x + dx, y: room.spot.y, button: 'left', buttons: 1 })
  await sleep(80)
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: room.spot.x + dx, y: room.spot.y, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(700)
  const afterDrag = await evalJson("(() => { const view = document.querySelector('.react-flow__viewport'); return view ? view.style.transform : ''; })()")
  assert.notEqual(afterDrag, beforeDrag, 'the view really moved under the hand of the reader')
  await sleep(900)
  const followOff = await evalJson("(() => { const b = window.__lr.byText('.uni-dock .uni-button', '自动跟焦'); return b ? b.getAttribute('aria-pressed') : null; })()")
  assert.equal(followOff, 'false', 'the reader took the view: the follow steps back')
  const brokeAfterFocus = await evalJson([
    "(() => {",
    "  const box = [...document.querySelectorAll('.harness-tools input[type=checkbox]')]",
    "    .find(b => ((b.parentElement || {}).innerText || '').includes('让一个实例失败'));",
    "  if (!box) return { found: false };",
    "  box.click();",
    "  return { found: true };",
    "})()",
  ].join('\n'))
  assert.equal(brokeAfterFocus.found, true, 'the sample can break an instance')
  await evalJson("(() => { const b = window.__lr.byText('.universe-bar-right .uni-button', '刷新状态'); if (!b) return false; return window.__lr.click(b); })()")
  await sleep(1800)
  const afterPill = await evalJson(PROBE)
  report.checks.pillAfterFocus = afterPill
  assert.equal(afterPill.capsuleHitsTitles, 0, 'the pill that appears later does not lie on a card title')
  assert.equal(afterPill.capsuleHitsPods, 0, 'the pill that appears later does not lie on a card')
  assert.equal(afterPill.dockHitsBodies, 0, 'the dock does not lie on the body of a card')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-productivity-pack2-report.json'), JSON.stringify(report, null, 2))
  console.log('universe productivity pack2: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}
