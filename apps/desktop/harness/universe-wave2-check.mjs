// Wave 2 of the Universe 2.5D front end, seen in a real browser.
//
//   node harness/universe-wave2-check.mjs --out ../../docs/delivery/evidence/universe/wave2
//
// The four pictures are the evidence of the wave: the pod floating over the
// deep canvas, the cockpit with the handover that grew a new pod, the
// gallery of constellations with the ghost of a proposal, and the run view
// in the light theme.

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
  : mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave2-'))
const portFlag = args.indexOf('--port')
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5202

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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave2-'))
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

  // The helpers of the page: a real click and a real drag of the pointer.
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
    "  clickText(selector, needle) {",
    "    const found = [...document.querySelectorAll(selector)].find(node => (node.innerText || '').includes(needle));",
    "    if (!found) return false;",
    "    return this.click(found);",
    "  },",
    "  byText(selector, needle) {",
    "    return [...document.querySelectorAll(selector)].find(node => (node.innerText || '').includes(needle)) || null;",
    "  },",
    "};",
    "true",
  ].join('\n')

  // ---- 1. the pod over the deep canvas ---------------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)

  const edit = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const pods = [...document.querySelectorAll('.uni-planet')];",
    "  const boxes = pods.map(pod => pod.getBoundingClientRect());",
    "  const area = canvas ? canvas.getBoundingClientRect() : null;",
    "  const left = Math.min(...boxes.map(b => b.left));",
    "  const right = Math.max(...boxes.map(b => b.right));",
    "  const top = Math.min(...boxes.map(b => b.top));",
    "  const bottom = Math.max(...boxes.map(b => b.bottom));",
    "  const glyph = document.querySelector('.uni-planet .uni-star-glyph');",
    "  const core = document.querySelector('.uni-planet .uni-star-core');",
    "  const bar = document.querySelector('.universe-bar');",
    "  const barRight = document.querySelector('.universe-bar-right');",
    "  const dock = document.querySelector('.uni-dock');",
    "  const first = pods[0];",
    "  const firstStyle = first ? getComputedStyle(first) : null;",
    "  return {",
    "    pods: pods.length,",
    "    podWidth: firstStyle ? Math.round(parseFloat(firstStyle.width)) : 0,",
    "    podHeight: firstStyle ? Math.round(parseFloat(firstStyle.height)) : 0,",
    "    glyphColour: glyph ? getComputedStyle(glyph).color : '',",
    "    coreSize: core ? Math.round(parseFloat(getComputedStyle(core).width)) : 0,",
    "    centreOffset: area ? Math.round(Math.max(",
    "      Math.abs((left + right) / 2 - (area.left + area.right) / 2),",
    "      Math.abs((top + bottom) / 2 - (area.top + area.bottom) / 2),",
    "    )) : 9999,",
    "    oldFoot: Boolean(document.querySelector('.universe-foot')),",
    "    wideNote: Boolean(document.querySelector('.universe-note')),",
    "    demoChip: Boolean(document.querySelector('.uni-demo-chip')) || Boolean(document.querySelector('.harness-synthetic')),",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    barFocus: barRight ? (barRight.innerText || '').includes('聚焦') : false,",
    "    dockFocus: dock ? (dock.innerText || '').includes('聚焦') : false,",
    "    dock: Boolean(dock),",
    "    canvasBackground: canvas ? getComputedStyle(canvas).backgroundColor : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.edit = edit
  assert.equal(edit.pods, 4, 'the space shows its pods')
  assert.equal(edit.podWidth, 248, 'a pod is a card of 248 pixels')
  assert.ok(
    edit.podHeight >= 104 && edit.podHeight <= 140,
    'a pod is a compact card',
  )
  assert.ok(
    ['rgb(102, 217, 232)', 'rgb(11, 114, 133)'].includes(edit.glyphColour),
    'the star of the pod carries the colour of the agent',
  )
  assert.equal(edit.coreSize, 64, 'the core of the pod is 64 pixels')
  assert.equal(edit.oldFoot, false, 'the old footer is gone')
  assert.equal(edit.wideNote, false, 'the sample data is not a band any more')
  assert.equal(edit.demoChip, true, 'the sample data is a small chip')
  assert.ok(edit.barHeight <= 46, 'the bar is one row')
  assert.equal(edit.barFocus, false, 'the bar does not repeat the focus of the island')
  assert.equal(edit.dockFocus, true, 'the island keeps the focus')
  assert.equal(edit.dock, true, 'the island floats over the canvas')
  assert.ok(edit.centreOffset <= 90, 'the space is framed in the middle of the canvas')
  assert.equal(edit.canvasBackground, 'rgb(9, 12, 20)', 'the canvas is deep midnight blue')
  await snap('01-wave2-spatial-pod-dark-1280x720')

  // ---- 2. the cockpit and the handover ---------------------------------
  const picked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-planet=planet-2]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod.querySelector('.uni-star-core'));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(picked.picked, true, 'a pod was picked')
  await sleep(1200)
  const cockpit = await evalJson([
    "(() => {",
    "  const drawer = document.querySelector('.universe-drawer');",
    "  const head = document.querySelector('.uni-cockpit-head');",
    "  const blocks = [...document.querySelectorAll('.uni-cockpit-blocks h4')].map(n => (n.innerText || '').trim());",
    "  const actions = document.querySelector('.uni-planet.is-selected .uni-pod-actions');",
    "  const open = document.querySelector('.uni-cockpit-actions .uni-button.is-primary');",
    "  const config = document.querySelector('.uni-cockpit-config-toggle');",
    "  return {",
    "    drawer: Boolean(drawer),",
    "    head: Boolean(head),",
    "    blocks,",
    "    podActions: Boolean(actions),",
    "    selected: Boolean(document.querySelector('.uni-planet.is-selected')),",
    "    podActionsOpen: Boolean(actions && actions.querySelector('button')),",
    "    openSession: Boolean(open),",
    "    openSessionLabel: open ? (open.innerText || '').trim() : '',",
    "    configCollapsed: config ? config.getAttribute('aria-expanded') : null,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.cockpit = cockpit
  assert.equal(cockpit.drawer, true, 'the drawer opened for the pod')
  assert.equal(cockpit.head, true, 'the cockpit shows the state of the pod')
  assert.ok(cockpit.blocks.includes('人工干预动作'), 'the cockpit shows the actions of the host')
  assert.ok(cockpit.blocks.includes('最近运行事件'), 'the cockpit shows the recent events')
  assert.ok(cockpit.blocks.includes('输入资料'), 'the cockpit shows the inputs')
  assert.ok(cockpit.blocks.includes('输出成果'), 'the cockpit shows the outputs')
  assert.equal(cockpit.selected, true, 'the picked pod is the selected one')
  assert.equal(cockpit.podActions, true, 'the pod carries a bar of actions')
  assert.equal(cockpit.podActionsOpen, true, 'the bar of the pod carries its buttons')
  assert.equal(cockpit.openSessionLabel, '打开会话', 'the cockpit offers the session')
  assert.equal(cockpit.configCollapsed, 'false', 'the settings are folded away')

  const handed = await evalJson([
    "(() => {",
    "  const before = document.querySelectorAll('.uni-planet').length;",
    "  const linesBefore = document.querySelectorAll('.uni-route.is-handoff').length;",
    "  const handoff = window.__lr.byText('.uni-pod-action', '交接下一棒');",
    "  if (!handoff) return { started: false, before, linesBefore };",
    "  window.__lr.click(handoff);",
    "  return { started: true, before, linesBefore, menu: document.querySelectorAll('.uni-pod-agent').length };",
    "})()",
  ].join('\n'))
  assert.equal(handed.started, true, 'the handover opened')
  await sleep(400)
  const menu = await evalJson([
    "(() => ({",
    "  agents: [...document.querySelectorAll('.uni-pod-agent')].map(n => (n.innerText || '').trim()),",
    "}))()",
  ].join('\n'))
  report.checks.handoffMenu = menu
  assert.equal(menu.agents.length, 5, 'the handover offers the five agents')

  const afterHandoff = await evalJson([
    "(() => {",
    "  const agent = window.__lr.byText('.uni-pod-agent', 'Antigravity') || window.__lr.byText('.uni-pod-agent', '重力');",
    "  if (!agent) return { picked: false };",
    "  window.__lr.click(agent);",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(afterHandoff.picked, true, 'an agent was chosen')
  await sleep(1200)
  const handoff = await evalJson([
    "(() => {",
    "  const pods = [...document.querySelectorAll('.uni-planet')];",
    "  const lines = [...document.querySelectorAll('.uni-route.is-handoff')];",
    "  const names = pods.map(p => (p.querySelector('.uni-planet-label') || {}).innerText || '');",
    "  const open = document.querySelector('.uni-cockpit-actions .uni-button.is-primary');",
    "  return {",
    "    pods: pods.length,",
    "    handoffLines: lines.length,",
    "    names,",
    "    newPod: names.some(name => name.includes('Antigravity')),",
    "    cockpit: (document.querySelector('.uni-cockpit-ident strong') || {}).innerText || '',",
    "    openDisabled: open ? Boolean(open.disabled) : null,",
    "    openTitle: open ? (open.getAttribute('title') || '') : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.handoff = handoff
  assert.equal(handoff.pods, 5, 'the handover grew a pod')
  assert.equal(
    handoff.handoffLines,
    handed.linesBefore + 1,
    'the handover drew one more line',
  )
  assert.equal(handoff.newPod, true, 'the new pod carries the agent that was chosen')
  assert.equal(handoff.cockpit, 'Antigravity', 'the cockpit follows the pod that was handed to')
  assert.equal(handoff.openDisabled, true, 'a session that cannot be opened stays disabled')
  assert.ok(handoff.openTitle.length > 0, 'the disabled session says why')
  await snap('02-wave2-cockpit-handoff-dark-1280x720')

  // ---- 3. the gallery of constellations and the ghost ------------------
  const opened = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.universe-bar-right .uni-button', '星座');",
    "  if (!button) return { opened: false };",
    "  window.__lr.click(button);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(opened.opened, true, 'the constellation drawer opened')
  await sleep(900)
  const gallery = await evalJson([
    "(() => {",
    "  const cards = document.querySelectorAll('.uni-tpl-card');",
    "  const maps = document.querySelectorAll('.uni-tpl-gallery .uni-minimap');",
    "  const sample = window.__lr.byText('.uni-tpl-group .uni-button', '填入示例');",
    "  if (!sample) return { cards: cards.length, maps: maps.length, sample: false };",
    "  window.__lr.click(sample);",
    "  return { cards: cards.length, maps: maps.length, sample: true };",
    "})()",
  ].join('\n'))
  report.checks.gallery = gallery
  assert.equal(gallery.cards, 7, 'the seven built in constellations are cards')
  assert.equal(gallery.maps, 7, 'every card carries its own star map')
  assert.equal(gallery.sample, true, 'the sample proposal was filled in')

  await sleep(300)
  const read = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.uni-tpl-group .uni-button', '读取方案');",
    "  if (!button) return { read: false };",
    "  window.__lr.click(button);",
    "  return { read: true };",
    "})()",
  ].join('\n'))
  assert.equal(read.read, true, 'the proposal was read')
  await sleep(900)
  const ghost = await evalJson([
    "(() => {",
    "  const layer = document.querySelector('.uni-ghost-layer');",
    "  const pods = document.querySelectorAll('.uni-ghost-pod');",
    "  const links = document.querySelectorAll('.uni-ghost-link');",
    "  return {",
    "    layer: Boolean(layer),",
    "    pods: pods.length,",
    "    links: links.length,",
    "    dashed: pods.length ? getComputedStyle(pods[0]).strokeDasharray : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.ghost = ghost
  assert.equal(ghost.layer, true, 'the ghost of the proposal is on the canvas')
  assert.equal(ghost.pods, 3, 'the ghost shows every instance of the proposal')
  assert.equal(ghost.links, 2, 'the ghost shows every relation of the proposal')
  assert.ok(ghost.dashed.length > 0, 'the ghost is drawn with a dashed outline')
  await snap('03-wave2-constellation-gallery-ghost-1280x720')

  // ---- 4. the run view and the light theme -----------------------------
  const ran = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.uni-segmented button', '运行视图');",
    "  if (!button) return { switched: false };",
    "  window.__lr.click(button);",
    "  document.documentElement.dataset.theme = 'light';",
    "  return { switched: true };",
    "})()",
  ].join('\n'))
  assert.equal(ran.switched, true, 'the run view was opened')
  await sleep(1400)
  const run = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const handles = [...document.querySelectorAll('.uni-handle')];",
    "  const visible = handles.filter(handle => {",
    "    const style = getComputedStyle(handle);",
    "    return Number(style.opacity) > 0.02 && style.pointerEvents !== 'none';",
    "  });",
    "  const barRight = document.querySelector('.universe-bar-right');",
    "  const dock = document.querySelector('.uni-dock');",
    "  const bar = document.querySelector('.universe-bar');",
    "  return {",
    "    handles: handles.length,",
    "    visibleHandles: visible.length,",
    "    barRefresh: barRight ? (barRight.innerText || '').includes('刷新状态') : false,",
    "    dockText: dock ? (dock.innerText || '').replace(/\s+/g, ' ').trim() : '',",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    canvasBackground: canvas ? getComputedStyle(canvas).backgroundColor : '',",
    "    commandTitle: Boolean(document.querySelector('.uni-cc-head h3')),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.run = run
  assert.ok(run.handles > 0, 'the pods carry anchors')
  assert.equal(run.visibleHandles, 0, 'the run view shows no anchor')
  assert.equal(run.barRefresh, true, 'the bar keeps the refresh of the state')
  assert.equal(run.dockText.includes('刷新状态'), false, 'the island does not repeat the refresh')
  assert.equal(run.dockText.includes('定位下一个需处理节点'), true, 'the island points at the next node')
  assert.ok(run.barHeight <= 46, 'the bar is one row in the run view')
  assert.equal(run.canvasBackground, 'rgb(245, 247, 251)', 'the canvas is a clean drawing board')
  assert.equal(run.commandTitle, false, 'the command center does not repeat its title')
  await snap('04-wave2-run-and-light-1280x720')

  // ---- 5. the narrow frame ---------------------------------------------
  await setSize(900, 760)
  await send('Page.navigate', { url: origin + '/harness/universe-narrow.html' })
  await sleep(2200)
  await evalJson([
    "(() => {",
    "  const frame = document.querySelector('iframe');",
    "  const doc = frame && frame.contentDocument;",
    "  if (doc) doc.documentElement.dataset.theme = 'light';",
    "  return { light: Boolean(doc) };",
    "})()",
  ].join('\n'))
  await sleep(1200)
  const narrow = await evalJson([
    "(() => {",
    "  const frame = document.querySelector('iframe');",
    "  const doc = frame && frame.contentDocument;",
    "  if (!doc) return { found: false };",
    "  const bar = doc.querySelector('.universe-bar');",
    "  const dock = doc.querySelector('.uni-dock');",
    "  const drawer = doc.querySelector('.universe-drawer');",
    "  const pods = doc.querySelectorAll('.uni-planet');",
    "  const pod = pods[0];",
    "  const width = pod ? Math.round(pod.getBoundingClientRect().width) : 0;",
    "  return {",
    "    found: true,",
    "    frameWidth: frame ? Math.round(frame.getBoundingClientRect().width) : 0,",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    dock: Boolean(dock),",
    "    drawer: Boolean(drawer),",
    "    podWidth: width,",
    "    overflow: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.narrow = narrow
  assert.equal(narrow.found, true, 'the narrow frame is there')
  assert.equal(narrow.frameWidth, 820, 'the frame is 820 pixels wide')
  assert.ok(narrow.barHeight <= 46, 'the bar is one row in the narrow frame too')
  assert.equal(narrow.dock, true, 'the island floats over the canvas in the narrow frame')
  assert.equal(narrow.overflow, false, 'the narrow frame does not scroll sideways')

  // ---- 6. the far view hides the bar of the pod -------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await sleep(1800)
  const far = await evalJson([
    "(() => {",
    "  const pane = document.querySelector('.react-flow__pane');",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  if (!pane || !canvas) return { zoomed: false };",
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
  await sleep(1200)
  const farState = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const bar = document.querySelector('.uni-pod-foot');",
    "  return {",
    "    zoom: canvas ? canvas.dataset.zoom : '',",
    "    barDisplay: bar ? getComputedStyle(bar).display : '',",
    "    bodyDisplay: (() => {",
    "      const body = document.querySelector('.uni-pod-body');",
    "      return body ? getComputedStyle(body).display : '';",
    "    })(),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.far = farState
  assert.equal(far.zoomed, true, 'the canvas was zoomed out')
  assert.equal(farState.zoom, 'far', 'the space is read from far away')
  assert.equal(farState.barDisplay, 'none', 'the foot of the pod is hidden in the far view')
  assert.equal(farState.bodyDisplay, 'none', 'the line of the pod is hidden in the far view')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-wave2-report.json'), JSON.stringify(report, null, 2))
  console.log('universe wave2: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}
