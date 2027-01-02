// Task Pack 1 of Track C: the real projection reaches the view, and the
// cockpit shows it.
//
//   node harness/universe-productivity-pack1-check.mjs --out ../../docs/delivery/evidence/universe/productivity-pack1
//
// The four pictures are the evidence: the cockpit of an instance, the command
// centre of the project, the narrow window in the light theme, and the far
// view without the motion. Every picture is written after the checks that
// belong to it.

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
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 5205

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

  // ---- 1. the cockpit of an instance at 1280x720 ------------------------
  await setSize(1280, 720)
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await waitFor('.uni-planet', 'the space')
  await evalJson(PAGE_HELPERS)
  await sleep(1800)

  const picked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-agent=deepseek-harness]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod.querySelector('.uni-star-core'));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(picked.picked, true, 'the instance with the evidence was picked')
  await sleep(1200)

  const cockpit = await evalJson([
    "(() => {",
    "  const dock = document.querySelector('.uni-dock');",
    "  const stage = document.querySelector('.universe-stage');",
    "  const panel = document.querySelector('.universe-inspector');",
    "  const box = panel ? panel.getBoundingClientRect() : null;",
    "  const inside = (node) => {",
    "    if (!node || !box) return false;",
    "    const r = node.getBoundingClientRect();",
    "    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;",
    "  };",
    "  const head = document.querySelector('.uni-cockpit-head');",
    "  const open = document.querySelector('.uni-cockpit-actions .uni-button');",
    "  const folds = [...document.querySelectorAll('.uni-detail .uni-fold > summary')].map(n => (n.textContent || '').trim());",
    "  const text = (panel && panel.innerText) || '';",
    "  const missing = (text.match(/宿主未报告/g) || []).length;",
    "  const dockBox = dock ? dock.getBoundingClientRect() : null;",
    "  const stageBox = stage ? stage.getBoundingClientRect() : null;",
    "  return {",
    "    dockGap: dockBox ? Math.round(innerHeight - dockBox.bottom) : -1,",
    "    dockClipped: dockBox && stageBox ? dockBox.bottom > stageBox.bottom + 1 : true,",
    "    headVisible: inside(head),",
    "    openVisible: inside(open),",
    "    folds,",
    "    missing,",
    "    englishPublish: /\\bpublish\\b/.test(text),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.cockpit = cockpit
  assert.ok(cockpit.dockGap >= 12, 'the floating dock stands 12px above the bottom of the window')
  assert.equal(cockpit.dockClipped, false, 'the floating dock is not cut off')
  assert.equal(cockpit.headVisible, true, 'the state of the instance is on the first screen')
  assert.equal(cockpit.openVisible, true, 'the session button is on the first screen')
  assert.ok(cockpit.missing <= 2, 'the first screen is not a wall of "the host did not report it"')
  assert.equal(cockpit.englishPublish, false, 'no action is left in English')
  assert.ok(cockpit.folds.some((line) => line.includes('执行追溯')), 'the trace is folded into one line')
  assert.ok(cockpit.folds.some((line) => line.includes('算力')), 'the evidence is folded into one line')
  await snap('01-pack1-cockpit-dark-1280x720')

  // ---- 2. the command center of the project at 1280x800 ------------------
  await setSize(1280, 800)
  await sleep(1200)
  const command = await evalJson([
    "(() => {",
    "  const button = window.__lr.byText('.universe-bar-right .uni-button', '指挥中心');",
    "  if (!button) return { opened: false };",
    "  window.__lr.click(button);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(command.opened, true, 'the command center opened')
  await sleep(1200)
  const center = await evalJson([
    "(() => {",
    "  const panel = document.querySelector('.uni-cc');",
    "  const box = panel ? panel.getBoundingClientRect() : null;",
    "  const inside = (node) => {",
    "    if (!node || !box) return false;",
    "    const r = node.getBoundingClientRect();",
    "    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;",
    "  };",
    "  const tabs = document.querySelector('.uni-cc-tabs');",
    "  const items = [...document.querySelectorAll('.uni-cc-item')];",
    "  const budget = document.querySelector('.uni-cc-budget-line');",
    "  return {",
    "    tabsVisible: inside(tabs),",
    "    tasks: items.length,",
    "    firstTaskVisible: inside(items[0]),",
    "    budget: budget ? (budget.textContent || '').trim() : '',",
    "    tabLabels: [...document.querySelectorAll('.uni-cc-tab')].map(n => (n.textContent || '').trim()),",
    "    canvasRight: (() => { const c = document.querySelector('.uni-canvas'); return c ? Math.round(c.getBoundingClientRect().right) : 0; })(),",
    "    rightmostPod: (() => { const pods = [...document.querySelectorAll('.uni-planet')].map(n => n.getBoundingClientRect().right); return pods.length ? Math.round(Math.max(...pods)) : 0; })(),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.command = center
  assert.equal(center.tabsVisible, true, 'the three views are on the first screen')
  assert.ok(center.tasks > 0, 'the instances of the project are listed')
  assert.equal(center.firstTaskVisible, true, 'the first instance is on the first screen')
  assert.match(center.budget, /轮次 2\/2/, 'the budget of the project is in the capsule')
  assert.match(center.budget, /并发 1/, 'the concurrency of the project is in the capsule')
  assert.deepEqual(center.tabLabels, ['任务', '算力', '共享资料'], 'the views are tasks, compute and shared material')
  assert.ok(
    center.rightmostPod <= center.canvasRight - 12,
    'the drawing area keeps clear of the drawer',
  )
  await snap('02-pack1-command-center-tabs-dark-1280x800')

  // The compute of the project: the card must fit the narrow panel.
  const energyTab = await evalJson([
    "(() => {",
    "  const tab = window.__lr.byText('.uni-cc-tab', '算力');",
    "  if (!tab) return { opened: false };",
    "  window.__lr.click(tab);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(energyTab.opened, true, 'the compute has its own view')
  await sleep(800)
  const energy = await evalJson([
    "(() => {",
    "  const panel = document.querySelector('.uni-cc');",
    "  const card = document.querySelector('.uni-cc .uni-energy');",
    "  const p = panel ? panel.getBoundingClientRect() : null;",
    "  const c = card ? card.getBoundingClientRect() : null;",
    "  const slots = [...document.querySelectorAll('.uni-cc .uni-energy-slot')].map(n => {",
    "    const r = n.getBoundingClientRect();",
    "    return { left: Math.round(r.left), right: Math.round(r.right) };",
    "  });",
    "  return {",
    "    card: Boolean(card),",
    "    inside: Boolean(p && c) ? c.right <= p.right + 1 : false,",
    "    slots,",
    "    panelWidth: p ? Math.round(p.width) : 0,",
    "    panelRight: p ? Math.round(p.right) : 0,",
    "    note: (document.querySelector('.uni-cc .uni-cc-note') || {}).textContent || '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.energy = energy
  assert.equal(energy.card, true, 'the compute of the project is shown')
  assert.equal(energy.inside, true, 'the card stays inside the narrow panel')
  assert.ok(energy.slots.length >= 5, 'the five products of the project are listed')
  assert.ok(energy.slots.every((slot) => slot.right <= energy.panelRight + 1), 'no product row runs out of the panel')
  assert.match(energy.note, /新派发暂停/, 'the reason the dispatch stopped is written down')

  // ---- 3. the light theme in the narrow window --------------------------
  await evalJson("(() => { document.documentElement.dataset.theme = 'light'; return true; })()")
  await setSize(800, 560)
  await sleep(1400)
  const narrow = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const dock = document.querySelector('.uni-dock');",
    "  const box = dock ? dock.getBoundingClientRect() : null;",
    "  const pods = [...document.querySelectorAll('.uni-planet')].map(n => {",
    "    const r = n.getBoundingClientRect();",
    "    return { left: Math.round(r.left), right: Math.round(r.right) };",
    "  });",
    "  return {",
    "    canvas: canvas ? getComputedStyle(canvas).backgroundColor : '',",
    "    dockGap: box ? Math.round(innerHeight - box.bottom) : -1,",
    "    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,",
    "    leftmost: pods.length ? Math.min(...pods.map(p => p.left)) : 0,",
    "    rightmost: pods.length ? Math.max(...pods.map(p => p.right)) : 0,",
    "    width: innerWidth,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.narrow = narrow
  assert.equal(narrow.canvas, 'rgb(245, 247, 251)', 'the canvas is a clean drawing board')
  assert.equal(narrow.sideways, false, 'the narrow window does not scroll sideways')
  assert.ok(narrow.dockGap >= 12, 'the floating dock stands above the bottom in the narrow window')
  assert.ok(narrow.leftmost >= 0, 'no card runs out of the left edge of the window')
  assert.ok(narrow.rightmost <= narrow.width, 'no card runs out of the right edge of the window')
  await snap('03-pack1-light-and-narrow-800x560')

  // ---- 4. the far view without the motion ------------------------------
  await setSize(1280, 800)
  await send('Page.navigate', { url: origin + '/harness/universe.html?scale=20' })
  await waitFor('.uni-planet', 'the far space')
  await evalJson(PAGE_HELPERS)
  await sleep(1600)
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
  const far = await evalJson([
    "(() => {",
    "  const pods = document.querySelectorAll('.uni-planet').length;",
    "  const dock = document.querySelector('.uni-dock');",
    "  const box = dock ? dock.getBoundingClientRect() : null;",
    "  const drawn = [...document.querySelectorAll('.uni-planet')].filter(n => {",
    "    const r = n.getBoundingClientRect();",
    "    return r.width > 0 && r.height > 0;",
    "  }).length;",
    "  return {",
    "    pods,",
    "    drawn,",
    "    dockGap: box ? Math.round(innerHeight - box.bottom) : -1,",
    "    reduced: document.querySelector('.harness-tools input[type=checkbox]').checked,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.far = far
  assert.ok(far.pods >= 20, 'the far view shows many instances')
  assert.equal(far.drawn, far.pods, 'every instance is drawn in the far view')
  assert.ok(far.dockGap >= 12, 'the floating dock stands above the bottom in the far view')
  assert.equal(far.reduced, true, 'the motion is off')
  await snap('04-pack1-far-and-reduced-motion')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-productivity-pack1-report.json'), JSON.stringify(report, null, 2))
  console.log('universe productivity pack1: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}