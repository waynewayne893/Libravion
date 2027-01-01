// Wave 3 of the Universe 2.5D front end, seen in a real browser.
//
//   node harness/universe-wave3-check.mjs --out ../../docs/delivery/evidence/universe/wave3
//
// The four pictures are the evidence of the wave: a compact pod that says
// what belongs to it, a ghost of a proposal that is not cut in half, the
// pill that points at the instances that wait for a human, and the same
// space in the light theme.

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
  : mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave3-'))
const portFlag = args.indexOf('--port')
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5203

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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave3-'))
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
  const snapRegion = async (region) => {
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: region.x, y: region.y, width: region.width, height: region.height, scale: 1 },
    })
    return Buffer.from(data, 'base64')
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

  // ---- 1. the polished canvas --------------------------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)

  const polished = await evalJson([
    "(() => {",
    "  const pods = [...document.querySelectorAll('.uni-planet')];",
    "  const first = pods[0];",
    "  const style = first ? getComputedStyle(first) : null;",
    "  const foot = first ? first.querySelector('.uni-pod-foot') : null;",
    "  const summaries = pods.map(p => (p.querySelector('.uni-pod-summary') || {}).innerText || '');",
    "  const marks = pods.map(p => (p.querySelector('.uni-pod-mark') || {}).innerText || '');",
    "  const running = document.querySelector('.uni-planet.is-running');",
    "  const thread = running ? getComputedStyle(running.querySelector('.uni-pod-rim'), '::after') : null;",
    "  const lead = pods.filter(p => p.classList.contains('is-lead'));",
    "  return {",
    "    pods: pods.length,",
    "    podWidth: style ? Math.round(parseFloat(style.width)) : 0,",
    "    podHeight: style ? Math.round(parseFloat(style.height)) : 0,",
    "    footText: foot ? (foot.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "    summaries,",
    "    marks,",
    "    lead: lead.length,",
    "    leadRim: lead.length ? getComputedStyle(lead[0].querySelector('.uni-pod-rim')).opacity : '0',",
    "    threadAnimation: thread ? thread.animationName : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.polished = polished
  assert.equal(polished.pods, 4, 'the space shows its pods')
  assert.equal(polished.podWidth, 248, 'a pod is a card of 248 pixels')
  assert.ok(polished.podHeight >= 104 && polished.podHeight <= 120, 'a pod is a compact card')
  assert.ok(polished.footText.includes('默认模型'), 'the foot of the card names the model')
  assert.ok(polished.footText.includes('未连会话'), 'the foot of the card says whether a session is bound')
  assert.equal(polished.summaries[0], '架构规划', 'the summary of an instance is the name of its work')
  assert.ok(polished.summaries[1].includes('完成'), 'the finished instance shows its own event')
  assert.ok(polished.summaries[2].includes('复核'), 'the running instance shows its own event')
  assert.equal(polished.summaries[3], '交付统筹', 'the summary of an instance is the name of its work')
  assert.equal(new Set(polished.summaries).size, 4, 'no two instances share the same line')
  assert.ok(polished.marks.includes('规'), 'the planner wears the mark of its role')
  assert.ok(polished.marks.includes('协'), 'the coordinator wears the mark of its role')
  assert.ok(polished.lead >= 2, 'the cards that lead are marked as such')
  assert.equal(polished.threadAnimation, 'uni-pod-thread', 'a running pod lets a thread of light travel')
  await snap('01-wave3-polished-dark-1280x720')

  // The light that travels along the rim must not leave the band.
  const spill = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet.is-running');",
    "  const rim = pod ? pod.querySelector('.uni-pod-rim') : null;",
    "  if (!pod || !rim) return { found: false };",
    "  const podBox = pod.getBoundingClientRect();",
    "  const rimBox = rim.getBoundingClientRect();",
    "  const rimStyle = getComputedStyle(rim);",
    "  const after = getComputedStyle(rim, '::after');",
    "  const region = {",
    "    x: Math.round(podBox.left - 130),",
    "    y: Math.round(rimBox.top - 3),",
    "    width: 120,",
    "    height: 8,",
    "  };",
    "  const busy = [];",
    "  for (let dx = 4; dx < region.width; dx += 12) {",
    "    for (const dy of [2, 5]) {",
    "      const hit = document.elementsFromPoint(region.x + dx, region.y + dy);",
    "      for (const el of hit) {",
    "        if (!el.closest) continue;",
    "        if (el.closest('.uni-route')) busy.push('route');",
    "        if (el.closest('.uni-planet')) busy.push('pod');",
    "        if (el.closest('.uni-attention, .uni-demo-chip')) busy.push('chip');",
    "      }",
    "    }",
    "  }",
    "  const mark = document.querySelector('.uni-pod-mark');",
    "  const markPod = mark ? mark.closest('.uni-planet') : null;",
    "  return {",
    "    found: true,",
    "    overflow: rimStyle.overflow,",
    "    threadWidth: Math.round(parseFloat(after.width)),",
    "    threadLeft: Math.round(parseFloat(after.left)),",
    "    rimWidth: Math.round(rimBox.width),",
    "    busy: [...new Set(busy)],",
    "    region,",
    "    cardOverflow: getComputedStyle(pod).overflow,",
    "    markAbove: mark && markPod ? mark.getBoundingClientRect().top < markPod.getBoundingClientRect().top : false,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.spill = spill
  assert.equal(spill.found, true, 'a running pod was found')
  assert.deepEqual(spill.busy, [], 'the region outside the band holds nothing that moves')
  assert.equal(spill.overflow, 'hidden', 'the band clips the light that travels over it')
  assert.ok(spill.threadLeft < 0, 'the light starts outside the band, so the clip does work')
  assert.equal(spill.cardOverflow, 'visible', 'the card does not clip its own content')
  assert.equal(spill.markAbove, true, 'the mark of a leading role still stands above the card')
  const spillFirst = await snapRegion(spill.region)
  await sleep(500)
  const spillSecond = await snapRegion(spill.region)
  await sleep(500)
  const spillThird = await snapRegion(spill.region)
  const spillStable = spillFirst.equals(spillSecond) && spillSecond.equals(spillThird)
  report.checks.spillPixels = { stable: spillStable }
  assert.equal(spillStable, true, 'nothing is painted outside the band')

  // ---- 2. the ghost of a proposal, whole ---------------------------------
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
  const filled = await evalJson([
    "(() => {",
    "  const sample = window.__lr.byText('.uni-tpl-group .uni-button', '填入示例');",
    "  if (!sample) return { sample: false };",
    "  window.__lr.click(sample);",
    "  return { sample: true };",
    "})()",
  ].join('\n'))
  assert.equal(filled.sample, true, 'the sample proposal was filled in')
  await sleep(500)
  const readProposal = await evalJson([
    "(() => {",
    "  const read = window.__lr.byText('.uni-tpl-group .uni-button', '读取方案');",
    "  if (!read) return { read: false };",
    "  window.__lr.click(read);",
    "  return { read: true };",
    "})()",
  ].join('\n'))
  assert.equal(readProposal.read, true, 'the proposal was read')
  await sleep(1000)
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
    "    links: document.querySelectorAll('.uni-ghost-link').length,",
    "    roles: document.querySelectorAll('.uni-ghost-role').length,",
    "    dots: document.querySelectorAll('.uni-ghost-dot').length,",
    "    realOpacity: real ? Number(getComputedStyle(real).opacity) : 1,",
    "    ghosting: Boolean(document.querySelector('.uni-canvas.is-ghosting')),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.ghost = ghost
  assert.equal(ghost.layer, true, 'the ghost of the proposal is on the canvas')
  assert.equal(ghost.pods, 3, 'the ghost shows every instance of the proposal')
  assert.equal(ghost.clipped, 0, 'no card of the ghost is cut by the edge of the picture')
  assert.equal(ghost.links, 2, 'the ghost shows every relation of the proposal')
  assert.equal(ghost.roles, 3, 'the ghost names the role of every instance')
  assert.equal(ghost.dots, 3, 'the ghost shows the colour of every agent')
  assert.equal(ghost.ghosting, true, 'the canvas knows that a ghost stands over it')
  assert.ok(ghost.realOpacity > 0.3 && ghost.realOpacity < 0.45, 'the real pods step back for the ghost')
  await snap('02-wave3-ghost-unclipped-dark-1280x720')

  const closed = await evalJson([
    "(() => {",
    "  const cancel = window.__lr.byText('.uni-proposal .uni-button', '放弃方案');",
    "  if (!cancel) return { cancelled: false };",
    "  window.__lr.click(cancel);",
    "  return { cancelled: true };",
    "})()",
  ].join('\n'))
  assert.equal(closed.cancelled, true, 'the proposal was abandoned')
  await sleep(900)
  const afterGhost = await evalJson([
    "(() => {",
    "  const real = document.querySelector('.uni-planet');",
    "  return {",
    "    layer: Boolean(document.querySelector('.uni-ghost-layer')),",
    "    realOpacity: real ? Number(getComputedStyle(real).opacity) : 0,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.ghostClosed = afterGhost
  assert.equal(afterGhost.layer, false, 'the ghost is gone')
  assert.equal(afterGhost.realOpacity, 1, 'the real pods are back')

  // ---- 3. the pill of attention and the question before an action -------
  await send('Page.navigate', { url: origin + '/harness/universe.html?attention=1' })
  await waitFor('.uni-attention', 'the pill of attention')
  await evalJson(PAGE_HELPERS)
  await sleep(1600)
  const pill = await evalJson([
    "(() => {",
    "  const pill = document.querySelector('.uni-attention');",
    "  return {",
    "    text: pill ? (pill.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "    tone: pill ? pill.getAttribute('data-tone') : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.pill = pill
  assert.match(pill.text, /等待人工确认/, 'the pill says what waits for a human')
  assert.match(pill.text, /失败/, 'the pill says what failed')
  assert.match(pill.text, /点击定位/, 'the pill says that it locates')
  assert.equal(pill.tone, 'failed', 'a failure is the stronger tone')

  const clicked = await evalJson([
    "(() => {",
    "  const pill = document.querySelector('.uni-attention');",
    "  if (!pill) return { clicked: false };",
    "  window.__lr.click(pill);",
    "  return { clicked: true };",
    "})()",
  ].join('\n'))
  assert.equal(clicked.clicked, true, 'the pill was clicked')
  await sleep(1400)
  const focused = await evalJson([
    "(() => {",
    "  const cockpit = document.querySelector('.uni-cockpit-ident strong');",
    "  const selected = document.querySelector('.uni-planet.is-selected');",
    "  return {",
    "    drawer: Boolean(document.querySelector('.universe-drawer')),",
    "    cockpit: cockpit ? (cockpit.innerText || '').trim() : '',",
    "    selected: selected ? selected.getAttribute('data-planet') : null,",
    "    status: selected ? selected.getAttribute('data-status') : null,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.focused = focused
  assert.equal(focused.drawer, true, 'the cockpit opened')
  // The pill goes to the most urgent instance first: a failure before a
  // result that waits for an acceptance.
  assert.equal(focused.cockpit, '交付统筹', 'the pill goes to the most urgent instance')
  assert.equal(focused.status, 'failed', 'a failure comes first')

  const asked = await evalJson([
    "(() => {",
    "  const action = window.__lr.byText('.uni-cockpit-blocks .uni-button', '接受结果');",
    "  if (!action) return { asked: false, reason: 'the action is not there' };",
    "  action.scrollIntoView({ block: 'center' });",
    "  action.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));",
    "  return { asked: true };",
    "})()",
  ].join('\n'))
  assert.equal(asked.asked, true, 'the action was asked for')
  await sleep(500)
  const confirm = await evalJson([
    "(() => {",
    "  const bar = document.querySelector('.uni-confirm');",
    "  return {",
    "    open: Boolean(bar),",
    "    text: bar ? (bar.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "    buttons: bar ? [...bar.querySelectorAll('button')].map(b => (b.innerText || '').trim()) : [],",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.confirm = confirm
  assert.equal(confirm.open, true, 'the action asks before it acts')
  assert.ok(confirm.text.includes('确认'), 'the question is written down')
  assert.deepEqual(confirm.buttons, ['确认', '取消'], 'the question offers a way out')

  const sent = await evalJson([
    "(() => {",
    "  const yes = window.__lr.byText('.uni-confirm .uni-button', '确认');",
    "  if (!yes) return { sent: false };",
    "  window.__lr.click(yes);",
    "  return { sent: true };",
    "})()",
  ].join('\n'))
  assert.equal(sent.sent, true, 'the action was confirmed')
  await sleep(500)
  const done = await evalJson([
    "(() => {",
    "  const done = document.querySelector('.uni-confirm-done');",
    "  return { text: done ? (done.innerText || '').trim() : '', notice: (document.getElementById('notice') || {}).textContent || '' };",
    "})()",
  ].join('\n'))
  report.checks.sent = done
  assert.equal(done.text, '正在核对任务', 'the panel says that the request was handed over')
  assert.match(done.notice, /人工干预 accept/, 'the host was asked, and only the host')
  await snap('03-wave3-attention-pill-and-confirm-dark-1280x720')

  // ---- 3b. the pill also works in the run view --------------------------
  const switched = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.uni-segmented button', '运行视图');",
    "  if (!button) return { switched: false };",
    "  window.__lr.click(button);",
    "  return { switched: true };",
    "})()",
  ].join('\n'))
  assert.equal(switched.switched, true, 'the run view was opened')
  await sleep(1300)
  const runPill = await evalJson([
    "(() => {",
    "  const pill = document.querySelector('.uni-attention');",
    "  return { visible: Boolean(pill), text: pill ? (pill.innerText || '').trim() : '' };",
    "})()",
  ].join('\n'))
  report.checks.runPill = runPill
  assert.equal(runPill.visible, true, 'the pill of attention is there in the run view too')
  const runClicked = await evalJson([
    "(() => {",
    "  const pill = document.querySelector('.uni-attention');",
    "  if (!pill) return { clicked: false };",
    "  window.__lr.click(pill);",
    "  return { clicked: true };",
    "})()",
  ].join('\n'))
  assert.equal(runClicked.clicked, true, 'the pill was clicked in the run view')
  await sleep(1300)
  const runFocused = await evalJson([
    "(() => {",
    "  return {",
    "    cockpit: Boolean(document.querySelector('.uni-cockpit-head')),",
    "    command: Boolean(document.querySelector('.uni-cc-head')),",
    "    cockpitName: (document.querySelector('.uni-cockpit-ident strong') || {}).innerText || '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.runFocused = runFocused
  assert.equal(runFocused.cockpit, true, 'the cockpit opens over the run view')
  assert.equal(runFocused.command, false, 'the command center steps aside')
  assert.equal(runFocused.cockpitName, '交付统筹', 'the pill goes to the most urgent instance')

  await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.uni-segmented button', '编辑视图');",
    "  if (button) window.__lr.click(button);",
    "  return true;",
    "})()",
  ].join('\n'))
  await sleep(900)

  // ---- 4. the light theme and the narrow frame ---------------------------
  const light = await evalJson([
    "(() => {",
    "  document.documentElement.dataset.theme = 'light';",
    "  return { light: true };",
    "})()",
  ].join('\n'))
  assert.equal(light.light, true, 'the light theme is on')
  await sleep(1000)
  const polishedLight = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const pods = [...document.querySelectorAll('.uni-planet')];",
    "  const first = pods[0];",
    "  const foot = first ? first.querySelector('.uni-pod-foot') : null;",
    "  return {",
    "    canvas: canvas ? getComputedStyle(canvas).backgroundColor : '',",
    "    podBackground: first ? getComputedStyle(first).backgroundColor : '',",
    "    footText: foot ? (foot.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "    podHeight: first ? Math.round(parseFloat(getComputedStyle(first).height)) : 0,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.light = polishedLight
  assert.equal(polishedLight.canvas, 'rgb(245, 247, 251)', 'the canvas is a clean drawing board')
  assert.ok(polishedLight.footText.includes('未连会话'), 'the foot of the card is there in the light theme')
  await snap('04-wave3-polished-light-1280x720')

  await setSize(900, 760)
  await send('Page.navigate', { url: origin + '/harness/universe-narrow.html' })
  await sleep(2400)
  const narrow = await evalJson([
    "(() => {",
    "  const frame = document.querySelector('iframe');",
    "  const doc = frame && frame.contentDocument;",
    "  if (!doc) return { found: false };",
    "  const bar = doc.querySelector('.universe-bar');",
    "  const pod = doc.querySelector('.uni-planet');",
    "  return {",
    "    found: true,",
    "    frameWidth: frame ? Math.round(frame.getBoundingClientRect().width) : 0,",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    podWidth: pod ? Math.round(parseFloat(getComputedStyle(pod).width)) : 0,",
    "    overflow: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.narrow = narrow
  assert.equal(narrow.found, true, 'the narrow frame is there')
  assert.equal(narrow.frameWidth, 820, 'the frame is 820 pixels wide')
  assert.ok(narrow.barHeight <= 46, 'the bar is one row in the narrow frame too')
  assert.equal(narrow.podWidth, 248, 'the card keeps its size in the narrow frame')
  assert.equal(narrow.overflow, false, 'the narrow frame does not scroll sideways')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-wave3-report.json'), JSON.stringify(report, null, 2))
  console.log('universe wave3: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}