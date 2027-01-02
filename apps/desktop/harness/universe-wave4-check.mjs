// Wave 4 of the Universe 2.5D front end, seen in a real browser.
//
//   node harness/universe-wave4-check.mjs --out ../../docs/delivery/evidence/universe/wave4
//
// The four pictures are the evidence of the wave: a result that waits for
// an acceptance, the energy and the trace of a run, a constellation that
// says what it is, and the same space in a small window.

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
  : mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave4-'))
const portFlag = args.indexOf('--port')
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5204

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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-universe-wave4-'))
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
  // ---- 1. the space of the multi agent scenario -------------------------
  await setSize(1280, 800)
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)

  const space = await evalJson([
    "(() => {",
    "  const pods = [...document.querySelectorAll('.uni-planet')];",
    "  const capsule = (pod) => { const node = pod.querySelector('.uni-pod-status-text'); return node ? (node.innerText || '').trim() : ''; };",
    "  const byStatus = (status) => pods.find(pod => pod.getAttribute('data-status') === status) || null;",
    "  const submitted = byStatus('submitted');",
    "  const running = byStatus('running');",
    "  const unknown = byStatus('unknown');",
    "  const ring = submitted ? submitted.querySelector('.uni-star-ring') : null;",
    "  return {",
    "    pods: pods.length,",
    "    submitted: Boolean(submitted),",
    "    submittedCapsule: submitted ? capsule(submitted) : '',",
    "    submittedRim: ring ? getComputedStyle(ring).stroke : '',",
    "    theme: document.documentElement.getAttribute('data-theme') || 'dark',",
    "    runningCapsule: running ? capsule(running) : '',",
    "    unknownCapsule: unknown ? capsule(unknown) : '',",
    "    runtimeRoutes: document.querySelectorAll('.uni-route.is-runtime').length,",
    "    layoutRoutes: document.querySelectorAll('.uni-route.is-layout').length,",
    "    layoutAnimations: [...document.querySelectorAll('.uni-route.is-layout')].map(n => getComputedStyle(n).animationName),",
    "    layoutFilters: [...document.querySelectorAll('.uni-route.is-layout')].map(n => getComputedStyle(n).filter),",
    "    layoutActive: [...document.querySelectorAll('.uni-route.is-layout')].filter(n => n.classList.contains('is-active')).length,",
    "    layoutMarkers: [...document.querySelectorAll('.uni-route.is-layout')].map(n => { const head = n.parentElement ? n.parentElement.querySelector('.uni-route-head') : null; return head ? (head.getAttribute('class') || '') : ''; }),",
    "    routeCount: document.querySelectorAll('.uni-route').length,",
    "    headCount: document.querySelectorAll('.uni-route-head').length,",
    "    dispatched: (() => {",
    "      const pod = document.querySelector('.uni-planet[data-phase=dispatched]');",
    "      if (!pod) return null;",
    "      const spin = pod.querySelector('.uni-star-spin');",
    "      const thread = spin ? getComputedStyle(spin.querySelector('svg') || spin) : null;",
    "      return {",
    "        thread: thread ? thread.animationName : '',",
    "        threadOpacity: thread ? thread.opacity : '',",
    "        locks: pod.querySelectorAll('.uni-star-locks').length,",
    "      };",
    "    })(),",
    "    layoutHint: (() => {",
    "      for (const group of document.querySelectorAll('.react-flow__edge')) {",
    "        if (!group.querySelector('.uni-route.is-layout')) continue;",
    "        const title = group.querySelector('title');",
    "        if (title) return (title.textContent || '').trim();",
    "      }",
    "      return '';",
    "    })(),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.space = space
  assert.equal(space.pods, 4, 'the space shows its instances')
  assert.equal(space.submitted, true, 'a result waits for an acceptance')
  assert.equal(space.submittedCapsule, '成果待验收', 'the capsule says what it waits for')
  assert.ok(
    space.theme === 'light' ? space.submittedRim === 'rgb(183, 121, 31)' : space.submittedRim === 'rgb(242, 184, 75)',
    'the ring of the result wears the amber',
  )
  assert.equal(space.runningCapsule, '已派发等待响应', 'a run the host only registered is not running')
  assert.equal(space.unknownCapsule, '在途 · 未观测', 'a run the host did not confirm is in flight, not unknown')
  assert.ok(space.runtimeRoutes >= 1, 'the real dependency carries the run')
  assert.ok(space.layoutRoutes >= 2, 'the other lines are layout lines')
  assert.equal(space.layoutHint, '仅布局示意，非执行依赖', 'a layout line says what it is')
  assert.equal(space.layoutActive, 0, 'a layout line carries no run of its own')
  assert.ok(
    space.layoutAnimations.every((name) => name === 'none'),
    'a layout line never travels',
  )
  assert.ok(
    space.layoutFilters.every((filter) => filter === 'none'),
    'a layout line never glows',
  )
  assert.ok(
    space.layoutMarkers.every((marker) => !marker.includes('-active')),
  assert.equal(space.headCount, space.routeCount, 'every relation carries one head'),
  assert.ok(space.layoutMarkers.every((marker) => marker.includes('is-')), 'every relation names its kind in the head'),
    'the head of a layout line is not the head of a running one',
  )
  assert.ok(space.dispatched, 'the run the host only registered is on the canvas')
  assert.equal(space.dispatched.thread, 'none', 'a registered run does not travel yet')
  assert.equal(space.dispatched.locks, 0, 'a registered run does not wear the brackets of a result')

  // ---- the light of a running pod stays inside its band ------------------
  const spill = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet.is-running');",
    "  const core = pod ? pod.querySelector('.uni-star-core') : null;",
    "  const spin = pod ? pod.querySelector('.uni-star-spin') : null;",
    "  if (!pod || !core || !spin) return { found: false };",
    "  const podBox = pod.getBoundingClientRect();",
    "  const coreBox = core.getBoundingClientRect();",
    "  const spinBox = spin.getBoundingClientRect();",
    "  const region = { x: Math.round(podBox.left - 130), y: Math.round(coreBox.top - 3), width: 120, height: 8 };",
    "  const busy = [];",
    "  for (let dx = 4; dx < region.width; dx += 12) {",
    "    for (const dy of [2, 5]) {",
    "      for (const el of document.elementsFromPoint(region.x + dx, region.y + dy)) {",
    "        if (!el.closest) continue;",
    "        if (el.closest('.uni-route')) busy.push('route');",
    "        if (el.closest('.uni-planet')) busy.push('pod');",
    "        if (el.closest('.uni-attention, .uni-demo-chip')) busy.push('chip');",
    "      }",
    "    }",
    "  }",
    "  return { found: true, inside: spinBox.left >= coreBox.left - 1 && spinBox.right <= coreBox.right + 1 && spinBox.top >= coreBox.top - 1 && spinBox.bottom <= coreBox.bottom + 1, busy: [...new Set(busy)], region };",
    "})()",
  ].join('\n'))
  report.checks.spill = spill
  assert.equal(spill.found, true, 'a running pod was found')
  assert.deepEqual(spill.busy, [], 'the region outside the core holds nothing that moves')
  assert.equal(spill.inside, true, 'the arc of a run stays inside the core')
  const spillFirst = await snapRegion(spill.region)
  await sleep(500)
  const spillSecond = await snapRegion(spill.region)
  await sleep(500)
  const spillThird = await snapRegion(spill.region)
  const spillStable = spillFirst.equals(spillSecond) && spillSecond.equals(spillThird)
  report.checks.spillPixels = { stable: spillStable }
  assert.equal(spillStable, true, 'nothing is painted outside the band')

  // ---- 2. the workspace of an acceptance --------------------------------
  const picked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-status=submitted]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod);",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(picked.picked, true, 'the result was picked')
  await sleep(1200)
  const review = await evalJson([
    "(() => {",
    "  const drawer = document.querySelector('.universe-drawer');",
    "  const excerpt = document.querySelector('.uni-review-excerpt');",
    "  const chips = [...document.querySelectorAll('.uni-review-evidence .uni-chip')].map(n => (n.innerText || '').trim());",
    "  const trace = [...document.querySelectorAll('.uni-trace-field')].map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim());",
    "  const buttons = [...document.querySelectorAll('.uni-review .uni-button')].map(n => (n.innerText || '').trim());",
    "  return {",
    "    drawer: Boolean(drawer),",
    "    excerpt: excerpt ? (excerpt.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "    chips,",
    "    trace,",
    "    buttons,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.review = review
  assert.equal(review.drawer, true, 'the cockpit opened')
  assert.match(review.excerpt, /取证明细已整理/, 'the excerpt of the result is there')
  assert.ok(review.chips.length > 0, 'the evidence of the result is there')
  assert.ok(review.trace.some((line) => line.includes('尝试')), 'the trace shows the attempt')
  assert.ok(review.trace.some((line) => line.includes('请求')), 'the trace shows the request')
  assert.ok(review.buttons.includes('接受结果'), 'the result can be accepted')
  assert.ok(review.buttons.includes('驳回'), 'the result can be turned down')

  const asked = await evalJson([
    "(() => {",
    "  const reject = window.__lr.byText('.uni-review .uni-button', '驳回');",
    "  if (!reject) return { asked: false };",
    "  window.__lr.click(reject);",
    "  return { asked: true };",
    "})()",
  ].join('\n'))
  assert.equal(asked.asked, true, 'the rejection was asked for')
  await sleep(500)
  const reason = await evalJson([
    "(() => {",
    "  const input = document.querySelector('.uni-confirm-reason input');",
    "  const confirm = window.__lr.byText('.uni-confirm .uni-button', '确认');",
    "  return {",
    "    input: Boolean(input),",
    "    placeholder: input ? (input.getAttribute('placeholder') || '') : '',",
    "    confirmDisabled: confirm ? Boolean(confirm.disabled) : null,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.reason = reason
  assert.equal(reason.input, true, 'a rejection asks for a reason')
  assert.ok(reason.placeholder.length > 0, 'the reason says what to write')
  assert.equal(reason.confirmDisabled, true, 'a rejection without a reason cannot be sent')
  await snap('01-wave4-submitted-review-dark-1280x800')
  // ---- 3. the energy evidence and the unknown state ---------------------
  const energyPicked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-agent=deepseek-harness]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod);",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(energyPicked.picked, true, 'the instance with the quota evidence was picked')
  await sleep(1200)
  const energy = await evalJson([
    "(() => {",
    "  const card = document.querySelector('.uni-detail .uni-energy');",
    "  const rows = card ? [...card.querySelectorAll('.uni-energy-row')].map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const suggest = document.querySelector('.uni-energy-suggest');",
    "  const hint = document.querySelector('.uni-energy-hint');",
    "  const slots = card ? [...card.querySelectorAll('.uni-energy-slot')].map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const windows = card ? [...card.querySelectorAll('.uni-energy-windows .uni-chip')].map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const reconcile = document.querySelector('.uni-reconcile');",
    "  const candidates = [...document.querySelectorAll('.uni-detail .uni-energy-candidate')].map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim());",
    "  return {",
    "    card: Boolean(card),",
    "    candidates,",
    "    rows,",
    "    suggest: suggest ? (suggest.textContent || '').replace(/\\s+/g, ' ').trim() : '',",
    "    hint: hint ? (hint.textContent || '').replace(/\\s+/g, ' ').trim() : '',",
    "    slots,",
    "    windows,",
    "    reconcile: reconcile ? (reconcile.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.energy = energy
  assert.equal(energy.card, true, 'the energy evidence is on the panel')
  assert.ok(energy.rows.some((row) => row.includes('V4.1 Flash')), 'the capability of the agent is named')
  assert.ok(energy.rows.some((row) => row.includes('额度原文')), 'the wording of the provider is there')
  assert.ok(energy.rows.some((row) => row.includes('重置时间')), 'the reset of the quota is there')
  assert.match(energy.suggest, /不会自动切换/, 'the suggestion says that nothing happens by itself')
  assert.match(energy.hint, /需要重新预览/, 'a moved budget says the preview has to be made again')
  assert.equal(energy.slots.length, 5, 'the five products of the project are listed')
  assert.ok(energy.slots.some((slot) => slot.includes('已连接')), 'a product says whether it is connected')
  assert.ok(energy.slots.some((slot) => slot.includes('未就绪')), 'a product that is not ready says so')
  assert.ok(energy.windows.some((line) => line.includes('剩余 62%')), 'a quota window shows what is left')
  assert.ok(energy.windows.some((line) => line.includes('剩余未知')), 'a window the host did not measure says so')
  assert.ok(energy.windows.some((line) => line.includes('5 小时窗口')), 'the window carries the name the host gave it')
  assert.ok(energy.windows.some((line) => line.includes('有可用额度证据')), 'the group says what the host measured')
  assert.ok(energy.windows.some((line) => line.includes('额度未知')), 'a group the host did not measure says so')
  assert.equal(energy.candidates.length, 3, 'the host ranked three candidates')
  assert.ok(energy.candidates[0].includes('主选'), 'the first candidate is the primary one')
  assert.ok(energy.candidates[0].includes('Codex'), 'the primary one is the host s first')
  assert.ok(energy.candidates[1].includes('备用'), 'the rest are backups')
  assert.ok(energy.candidates[1].includes('Antigravity'), 'the backups keep the order the host gave')
  assert.match(energy.reconcile, /未知结果不会被自动重发/, 'an unknown result is not sent again')
  assert.match(energy.reconcile, /核实对账/, 'an unknown result can be reconciled')
  await snap('02-wave4-energy-and-trace-dark-1280x800')

  // ---- 3b. the command center holds the same evidence --------------------
  // The core projects the evidence of the compute onto the node, and the
  // command center can only read it from there. Its panel is 320px wide:
  // the card has to fit inside the panel, not run out of it.
  const commandOpened = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.universe-bar-right .uni-button', '指挥中心');",
    "  if (!button) return { opened: false };",
    "  window.__lr.click(button);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(commandOpened.opened, true, 'the command center opened')
  await sleep(1000)
  // The compute of the project lives in its own tab: the tasks come
  // first. The gate opens that tab before it reads the evidence.
  const energyTab = await evalJson([
    "(() => {",
    "  const tab = window.__lr.byText('.uni-cc-tab', '算力');",
    "  if (!tab) return { opened: false };",
    "  window.__lr.click(tab);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(energyTab.opened, true, 'the command center has a tab for the compute')
  await sleep(600)
  const command = await evalJson([
    "(() => {",
    "  const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right }; };",
    "  const panel = document.querySelector('.universe-inspector.uni-cc');",
    "  const card = document.querySelector('.uni-cc .uni-energy');",
    "  const panelBox = panel ? box(panel) : null;",
    "  const cardBox = card ? box(card) : null;",
    "  const slots = card ? [...card.querySelectorAll('.uni-energy-slot')].map(n => box(n)) : [];",
    "  return {",
    "    panel: panel ? { cw: panel.clientWidth, sw: panel.scrollWidth } : null,",
    "    panelBox,",
    "    cardBox,",
    "    card: Boolean(card),",
    "    slots: slots.length,",
    "    slotBoxes: slots,",
    "    rows: card ? card.querySelectorAll('.uni-energy-row').length : 0,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.command = command
  assert.equal(command.card, true, 'the command center shows the evidence of the compute')
  assert.equal(command.slots, 5, 'the five products of the project are listed')
  assert.ok(command.rows > 0, 'the card reads what the host reported')
  assert.ok(
    Boolean(command.panel) && command.panel.sw <= command.panel.cw,
    'the narrow panel does not scroll sideways',
  )
  assert.ok(
    Boolean(command.cardBox) &&
      Boolean(command.panelBox) &&
      command.cardBox.right <= command.panelBox.right + 1,
    'the card stays inside the panel',
  )
  assert.ok(
    command.slotBoxes.every((b) => !command.cardBox || b.right <= command.cardBox.right + 1),
    'every product row stays inside the card',
  )
  await snap('02b-wave4-command-center-energy-dark-1280x800')

  // ---- 3c. the details are the fallback for a host that reports per instance
  // Another instance carries the evidence of the compute in its details
  // instead of on its node. The cockpit falls back to it, and the rows the
  // host did not report say so.
  const fallbackPicked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-agent=grok-build]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod);",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(fallbackPicked.picked, true, 'the instance that reports per instance was picked')
  await sleep(1200)
  const fallback = await evalJson([
    "(() => {",
    "  const card = document.querySelector('.uni-detail .uni-energy');",
    "  const rows = card ? [...card.querySelectorAll('.uni-energy-row')].map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const slots = card ? card.querySelectorAll('.uni-energy-slot').length : 0;",
    "  const source = rows.find(row => row.startsWith('额度来源')) || '';",
    "  return { card: Boolean(card), rows, slots, source };",
    "})()",
  ].join('\n'))
  report.checks.fallback = fallback
  assert.equal(fallback.card, true, 'the cockpit falls back to the evidence of the details')
  assert.ok(
    fallback.rows.some((row) => row.includes('cursor-agent 兼容入口')),
    'the model the host reported is shown',
  )
  assert.ok(fallback.source.includes('宿主未报告'), 'the rows the host did not report say so')
  // The details of this instance carry no products; the card shows the
  // slot the project frame reports for its product, and nothing else.
  assert.equal(fallback.slots, 1, 'the card shows the slot of the project frame')
  assert.ok(
    fallback.rows.some((row) => row.includes('Grok Build')),
    'the slot names the product of the instance',
  )

  // The selection goes back to the instance the energy belongs to, so the
  // pictures after this step keep the same framing as before.
  await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-agent=deepseek-harness]');",
    "  if (!pod) return false;",
    "  window.__lr.click(pod);",
    "  return true;",
    "})()",
  ].join('\n'))
  await sleep(900)

  // ---- 4. the constellation and its boundary ----------------------------
  const opened = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.universe-bar-right .uni-button', '星座');",
    "  if (!button) return { opened: false };",
    "  window.__lr.click(button);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(opened.opened, true, 'the constellation drawer opened')
  await sleep(1000)
  const constellation = await evalJson([
    "(() => {",
    "  const card = document.querySelector('.uni-tpl-card');",
    "  const tags = card ? [...card.querySelectorAll('.uni-tpl-tag')].map(n => (n.innerText || '').trim()) : [];",
    "  const roles = card ? [...card.querySelectorAll('.uni-tpl-roles .uni-chip')].map(n => (n.innerText || '').trim()) : [];",
    "  const plans = card ? [...card.querySelectorAll('.uni-tpl-planets li')].map(n => (n.innerText || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const boundary = [...document.querySelectorAll('.uni-tpl-boundary')].map(n => (n.innerText || '').replace(/\\s+/g, ' ').trim());",
    "  return { tags, roles, plans, boundary };",
    "})()",
  ].join('\n'))
  report.checks.constellation = constellation
  assert.ok(constellation.tags.some((tag) => tag.includes('节点')), 'the card says how many instances')
  assert.ok(constellation.tags.some((tag) => tag.includes('连线')), 'the card says how many relations')
  assert.ok(constellation.tags.some((tag) => tag.includes('人工门禁')), 'the card says how many gates')
  assert.ok(constellation.roles.length > 0, 'the card says which roles it needs')
  assert.ok(
    constellation.tags.some((tag) => tag.includes('版本 v')),
    'the card says which version of the shape it is',
  )
  assert.ok(constellation.plans.length > 0, 'the card says what every instance needs')
  assert.ok(
    constellation.plans.some((plan) => plan.includes('规划者')),
    'the card names the role of every instance',
  )
  assert.ok(
    constellation.boundary.some((line) => line.includes('导入不授予执行权限')),
    'the boundary of a shape is written down',
  )
  // the shape that carries a private session is refused, in Chinese
  const imported = await evalJson([
    "(() => {",
    "  const area = document.querySelector('.uni-tpl-text[aria-label=\"导入模板\"]');",
    "  if (!area) return { done: false, reason: 'no field' };",
    "  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;",
    "  setter.call(area, JSON.stringify({ collaboration: { steps: [{ task: { kind: 'approval' } }] }, sessionId: 'private-1' }));",
    "  area.dispatchEvent(new Event('input', { bubbles: true }));",
    "  const button = window.__lr.byText('.uni-tpl-group .uni-button', '导入');",
    "  if (!button) return { done: false, reason: 'no button' };",
    "  button.click();",
    "  return { done: true };",
    "})()",
  ].join('\n'))
  assert.equal(imported.done, true, 'the import was tried')
  await sleep(600)
  const refused = await evalJson([
    "(() => {",
    "  const lines = [...document.querySelectorAll('.uni-tpl-verify.is-error li')].map(n => (n.innerText || '').trim());",
    "  const summary = [...document.querySelectorAll('.uni-tpl-verify li')].map(n => (n.innerText || '').trim());",
    "  return { lines, summary };",
    "})()",
  ].join('\n'))
  report.checks.import = refused
  assert.ok(refused.lines.length > 0, 'the refusal is written down')
  assert.match(refused.lines[0], /私人会话/, 'the refusal says what is wrong, in the words of the reader')
  assert.match(refused.lines[0], /已拒绝导入/, 'the refusal says that nothing was imported')
  assert.ok(
    refused.summary.some((line) => line.includes('预算归零')),
    'the boundary of an import is written down',
  )
  await snap('03-wave4-constellation-executable-dark-1280x800')

  // ---- 5. the light theme in a small window ------------------------------
  await evalJson([
    "(() => { document.documentElement.dataset.theme = 'light'; return true; })()",
  ].join('\n'))
  await setSize(800, 560)
  await sleep(1400)
  const compact = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const bar = document.querySelector('.universe-bar');",
    "  const drawer = document.querySelector('.universe-drawer');",
    "  const inspector = document.querySelector('.universe-inspector');",
    "  const pod = document.querySelector('.uni-planet');",
    "  return {",
    "    canvas: canvas ? getComputedStyle(canvas).backgroundColor : '',",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    drawer: Boolean(drawer),",
    "    inspectorScrolls: inspector ? inspector.scrollHeight > inspector.clientHeight : false,",
    "    podWidth: pod ? Math.round(parseFloat(getComputedStyle(pod).width)) : 0,",
    "    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.compact = compact
  assert.equal(compact.canvas, 'rgb(245, 247, 251)', 'the canvas is a clean drawing board')
  assert.ok(compact.barHeight <= 46, 'the bar is one row in the small window')
  assert.equal(compact.drawer, true, 'the side panel is there')
  assert.equal(compact.podWidth, 248, 'the card keeps its size')
  assert.equal(compact.sideways, false, 'the small window does not scroll sideways')
  assert.equal(compact.inspectorScrolls, true, 'the long panel can be scrolled')
  await snap('04-wave4-light-and-800x560-compact')

  // ---- 6. an instance the host never reported ---------------------------
  // The same instance, with a host that reported no node at all: the state
  // is unknown, because nothing was observed.
  await setSize(1280, 800)
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1&unreported=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)
  const unreported = await evalJson([
    "(() => {",
    "  const pods = [...document.querySelectorAll('.uni-planet')];",
    "  const unknown = pods.find(pod => pod.getAttribute('data-status') === 'unknown');",
    "  const capsule = unknown ? unknown.querySelector('.uni-pod-status-text') : null;",
    "  return {",
    "    found: Boolean(unknown),",
    "    capsule: capsule ? (capsule.innerText || '').trim() : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.unreported = unreported
  assert.equal(unreported.found, true, 'the instance the host did not report is on the canvas')
  assert.equal(unreported.capsule, '状态未知', 'an instance the host never reported is unknown')
  const unreportedPicked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-status=unknown]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod);",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(unreportedPicked.picked, true, 'the instance the host did not report was picked')
  await sleep(1200)
  const cockpit = await evalJson([
    "(() => {",
    "  const head = document.querySelector('.uni-cockpit-status');",
    "  return { text: head ? (head.innerText || '').trim() : '' };",
    "})()",
  ].join('\n'))
  report.checks.unreportedCockpit = cockpit
  assert.equal(cockpit.text, '状态未知', 'the cockpit says what the canvas says')
  await snap('05-wave4-unreported-node-dark-1280x800')

  // ---- 7. the binding dropdown says what kind of node it is -------------
  await setSize(1280, 800)
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)
  const kindPicked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-agent=codex]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod.querySelector('.uni-star-core'));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(kindPicked.picked, true, 'the instance was picked')
  await sleep(1200)
  const configOpened = await evalJson([
    "(() => {",
    "  const target = document.querySelector('.uni-cockpit-config-toggle');",
    "  if (!target) return { opened: false };",
    "  const opts = { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0, pointerId: 1, isPrimary: true };",
    "  target.dispatchEvent(new PointerEvent('pointerdown', opts));",
    "  target.dispatchEvent(new MouseEvent('mousedown', opts));",
    "  target.dispatchEvent(new PointerEvent('pointerup', opts));",
    "  target.dispatchEvent(new MouseEvent('mouseup', opts));",
    "  target.dispatchEvent(new MouseEvent('click', opts));",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(configOpened.opened, true, 'the node configuration was opened')
  await sleep(600)
  const binding = await evalJson([
    "(() => {",
    "  const select = document.querySelector('select[aria-label=\"关联工作流节点\"]');",
    "  if (!select) return { found: false, options: [] };",
    "  const options = [...select.options].map((option) => ({",
    "    text: (option.textContent || '').replace(/\\s+/g, ' ').trim(),",
    "    disabled: option.disabled,",
    "    selected: option.selected,",
    "  }));",
    "  return { found: true, options };",
    "})()",
  ].join('\n'))
  report.checks.binding = binding
  assert.equal(binding.found, true, 'the binding dropdown is there')
  const bound = binding.options.find((option) => option.selected)
  assert.ok(bound, 'the bound node is in the list')
  assert.equal(bound.disabled, false, 'the bound node is not the unusable one')
  const texts = binding.options.map((option) => option.text)
  assert.ok(
    texts.some((text) => / · Agent 节点 · /.test(text)),
    'an agent node says what it is',
  )
  assert.ok(
    texts.some((text) => / · 人工节点 · /.test(text)),
    'a human node says what it is',
  )
  assert.ok(
    texts.some((text) => / · 审批节点 · /.test(text)),
    'an approval says what it is',
  )
  // The dropdown has to be in the picture: the panel scrolls, the window
  // does not, so the panel itself is moved.
  const framed = await evalJson([
    "(() => {",
    "  const select = document.querySelector('select[aria-label=\"关联工作流节点\"]');",
    "  if (!select) return { moved: false };",
    "  const winY = window.scrollY;",
    "  select.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });",
    "  window.scrollTo(0, winY);",
    "  const box = select.getBoundingClientRect();",
    "  return { moved: true, top: Math.round(box.top), left: Math.round(box.left), winY: window.scrollY };",
    "})()",
  ].join('\n'))
  report.checks.bindingFrame = framed
  assert.equal(framed.moved, true, 'the dropdown was brought into the picture')
  assert.ok(framed.top >= 0 && framed.top < 800, 'the dropdown is on the screen, not below it')
  await sleep(600)
  await snap('06-wave4-node-kind-dark-1280x800')

  // The stages this gate also covers get their evidence filed under the
  // stage they belong to. The bytes are the ones of this run: the same
  // file, copied, so the stage folders never drift from the gate.
  const stageEvidence = {
    stage2: [
      '02-wave4-energy-and-trace-dark-1280x800.png',
      '02b-wave4-command-center-energy-dark-1280x800.png',
    ],
    stage3: ['03-wave4-constellation-executable-dark-1280x800.png'],
    stage4: [
      '04-wave4-light-and-800x560-compact.png',
      '06-wave4-node-kind-dark-1280x800.png',
    ],
  }
  const evidenceRoot = path.dirname(outDir)
  for (const [stage, names] of Object.entries(stageEvidence)) {
    mkdirSync(path.join(evidenceRoot, stage), { recursive: true })
    for (const name of names) {
      copyFileSync(path.join(outDir, name), path.join(evidenceRoot, stage, name))
    }
  }

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-wave4-report.json'), JSON.stringify(report, null, 2))
  console.log('universe wave4: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}