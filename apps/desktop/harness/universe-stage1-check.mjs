// Wave 4 of the Universe 2.5D front end, seen in a real browser.
//
//   node harness/universe-wave4-check.mjs --out ../../docs/delivery/evidence/universe/wave4
//
// The four pictures are the evidence of the wave: a result that waits for
// an acceptance, the energy and the trace of a run, a constellation that
// says what it is, and the same space in a small window.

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

  // ---- 2. the excerpt of an accepted result -----------------------------
  const picked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-planet=planet-4]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod.querySelector('.uni-star-core'));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(picked.picked, true, 'the accepted result was picked')
  await sleep(1200)
  const excerpt = await evalJson([
    "(() => {",
    "  const block = document.querySelector('.uni-excerpt');",
    "  const chips = block ? [...block.querySelectorAll('.uni-chip')].map(n => (n.innerText || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const buttons = block ? [...block.querySelectorAll('.uni-button')].map(n => (n.innerText || '').trim()) : [];",
    "  const text = block ? (block.innerText || '').replace(/\\s+/g, ' ').trim() : '';",
    "  return { block: Boolean(block), chips, buttons, text };",
    "})()",
  ].join('\n'))
  report.checks.excerpt = excerpt
  assert.equal(excerpt.block, true, 'the excerpt of the result is there')
  assert.ok(excerpt.chips.some((chip) => chip.includes('条目 note-7')), 'the entry of the excerpt is traced')
  assert.ok(excerpt.chips.some((chip) => chip.includes('版本 v3')), 'the version of the excerpt is traced')
  assert.ok(excerpt.chips.some((chip) => chip.includes('来源')), 'the source of the excerpt is traced')
  assert.ok(excerpt.text.includes('已发布摘录 2 份'), 'the number of published excerpts is written down')
  assert.ok(excerpt.buttons.includes('发布摘录'), 'the excerpt can be published')
  assert.ok(excerpt.buttons.includes('逐级撤销'), 'the excerpt can be revoked')
  await snap('01-stage1-excerpt-and-revoke-dark-1280x800')

  // the revoke asks for a reason
  const asked = await evalJson([
    "(() => {",
    "  const revoke = window.__lr.byText('.uni-excerpt .uni-button', '逐级撤销');",
    "  if (!revoke) return { asked: false };",
    "  window.__lr.click(revoke);",
    "  return { asked: true };",
    "})()",
  ].join('\n'))
  assert.equal(asked.asked, true, 'the revocation was asked for')
  await sleep(500)
  const reason = await evalJson([
    "(() => {",
    "  const input = document.querySelector('.uni-confirm-reason input');",
    "  const confirm = window.__lr.byText('.uni-confirm .uni-button', '确认');",
    "  return { input: Boolean(input), confirmDisabled: confirm ? Boolean(confirm.disabled) : null };",
    "})()",
  ].join('\n'))
  report.checks.reason = reason
  assert.equal(reason.input, true, 'a revocation asks for a reason')
  assert.equal(reason.confirmDisabled, true, 'a revocation without a reason cannot be sent')

  // ---- 3. the human branch ---------------------------------------------
  const branchPicked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-planet=planet-1]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod.querySelector('.uni-star-core'));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(branchPicked.picked, true, 'the instance with the branch was picked')
  await sleep(1200)
  const branch = await evalJson([
    "(() => {",
    "  const block = document.querySelector('.uni-branch');",
    "  const chips = block ? [...block.querySelectorAll('.uni-chip')].map(n => (n.innerText || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const text = block ? (block.innerText || '').replace(/\\s+/g, ' ').trim() : '';",
    "  return { block: Boolean(block), chips, text };",
    "})()",
  ].join('\n'))
  report.checks.branch = branch
  assert.equal(branch.block, true, 'the human branch is there')
  assert.ok(branch.chips.some((chip) => chip.includes('快线复核')), 'the options of the branch are listed')
  assert.ok(branch.chips.some((chip) => chip.includes('慢线复核') && chip.includes('已锁定')), 'the locked branch is marked')
  assert.ok(branch.text.includes('当前锁定'), 'the panel says which branch is locked')
  await snap('02-stage1-human-branch-dark-1280x800')

  // ---- 4. the lock of an attempt nobody can read ------------------------
  const lockPicked = await evalJson([
    "(() => {",
    "  const pod = document.querySelector('.uni-planet[data-planet=planet-3]');",
    "  if (!pod) return { picked: false };",
    "  window.__lr.click(pod.querySelector('.uni-star-core'));",
    "  return { picked: true };",
    "})()",
  ].join('\n'))
  assert.equal(lockPicked.picked, true, 'the locked instance was picked')
  await sleep(1200)
  const lock = await evalJson([
    "(() => {",
    "  const block = document.querySelector('.uni-lock');",
    "  const buttons = block ? [...block.querySelectorAll('.uni-button')].map(n => (n.innerText || '').trim()) : [];",
    "  const text = block ? (block.innerText || '').replace(/\\s+/g, ' ').trim() : '';",
    "  return { block: Boolean(block), buttons, text };",
    "})()",
  ].join('\n'))
  report.checks.lock = lock
  assert.equal(lock.block, true, 'the lock is there')
  assert.ok(lock.text.includes('请求 req-0b44'), 'the request that holds the lock is named')
  assert.ok(lock.text.includes('不能自动重发'), 'the panel says that nothing is sent again')
  assert.ok(lock.buttons.includes('核实原请求'), 'the original request can be checked')
  assert.ok(lock.buttons.includes('补查'), 'the result can be looked up again')
  assert.ok(lock.buttons.includes('手动继续'), 'the attempt can be continued by hand')
  await snap('03-stage1-locked-reconcile-dark-1280x800')

  // ---- 4b. the fork and the branch of the plan ------------------------
  const routes = await evalJson([
    "(() => {",
    "  const lines = [...document.querySelectorAll('.uni-route')];",
    "  const kind = (name) => lines.filter(line => line.classList.contains('is-' + name));",
    "  return {",
    "    parallel: kind('parallel').filter(line => line.classList.contains('is-structural')).length,",
    "    branch: kind('branch').filter(line => line.classList.contains('is-structural')).length,",
    "    structuralRuntime: lines.filter(line => line.classList.contains('is-structural') && line.classList.contains('is-runtime')).length,",
    "    structuralAnimations: lines.filter(line => line.classList.contains('is-structural')).map(line => getComputedStyle(line).animationName),",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.routes = routes
  assert.equal(routes.parallel, 1, 'the fork of the plan is drawn as a shape')
  assert.equal(routes.branch, 1, 'the branch of the plan is drawn as a shape')
  assert.equal(routes.structuralRuntime, 0, 'a shape of the plan never carries a run')
  assert.ok(
    routes.structuralAnimations.every((name) => name === 'none'),
    'a shape of the plan never travels',
  )

  // ---- 5. the shared excerpts of the project ----------------------------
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
  // The budget of the project and the reason it stops stand at the top of
  // the command center; the shared material has its own tab.
  const budget = await evalJson([
    "(() => {",
    "  const line = document.querySelector('.uni-cc-budget-line');",
    "  const note = document.querySelector('.uni-cc .uni-cc-note');",
    "  return {",
    "    line: line ? (line.innerText || '').trim() : '',",
    "    note: note ? (note.innerText || '').replace(/\\s+/g, ' ').trim() : '',",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.budget = budget
  assert.match(budget.line, /轮次 2\/2/, 'the budget of the project is written down')
  assert.match(budget.line, /并发 1/, 'the concurrency of the project is written down')
  assert.match(budget.note, /新派发暂停/, 'a reached limit says what it stops')
  assert.match(budget.note, /仍可验收成果、保存摘录与停止/, 'a reached limit keeps the rest alive')
  const contextTab = await evalJson([
    "(() => {",
    "  const tab = window.__lr.byText('.uni-cc-tab', '共享资料');",
    "  if (!tab) return { opened: false };",
    "  window.__lr.click(tab);",
    "  return { opened: true };",
    "})()",
  ].join('\n'))
  assert.equal(contextTab.opened, true, 'the command center has a tab for the shared material')
  await sleep(600)
  const shared = await evalJson([
    "(() => {",
    "  const block = document.querySelector('.uni-context-excerpts');",
    "  const chips = block ? [...block.querySelectorAll('.uni-chip')].map(n => (n.innerText || '').replace(/\\s+/g, ' ').trim()) : [];",
    "  const boundary = block ? (block.querySelector('.uni-context-boundary') || {}).innerText || '' : '';",
    "  return { block: Boolean(block), chips, boundary: boundary.replace(/\\s+/g, ' ').trim() };",
    "})()",
  ].join('\n'))
  report.checks.shared = shared
  assert.equal(shared.block, true, 'the shared excerpts are there')
  assert.ok(shared.chips.some((chip) => chip.includes('条目 excerpt-1')), 'the entry of the excerpt is traced')
  assert.ok(shared.chips.some((chip) => chip.includes('版本 v3')), 'the version of the excerpt is traced')
  assert.match(shared.boundary, /私有会话/, 'the boundary of a shared excerpt is written down')

  await snap('04-stage1-shared-excerpts-command-center-dark-1280x800')

  await evalJson([
    "(() => { document.documentElement.dataset.theme = 'light'; return true; })()",
  ].join('\n'))
  await sleep(900)
  const lightWide = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  return { canvas: canvas ? getComputedStyle(canvas).backgroundColor : '' };",
    "})()",
  ].join('\n'))
  report.checks.lightWide = lightWide
  assert.equal(lightWide.canvas, 'rgb(245, 247, 251)', 'the light theme is a clean drawing board at 1280x800')
  await setSize(800, 560)
  await sleep(1400)
  const compact = await evalJson([
    "(() => {",
    "  const canvas = document.querySelector('.uni-canvas');",
    "  const bar = document.querySelector('.universe-bar');",
    "  const inspector = document.querySelector('.universe-inspector');",
    "  const tabs = document.querySelector('.uni-cc-tabs');",
    "  const firstGroup = document.querySelector('.uni-cc-group h4');",
    "  const box = inspector ? inspector.getBoundingClientRect() : null;",
    "  const inside = (node) => {",
    "    if (!node || !box) return false;",
    "    const r = node.getBoundingClientRect();",
    "    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;",
    "  };",
    "  return {",
    "    canvas: canvas ? getComputedStyle(canvas).backgroundColor : '',",
    "    barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,",
    "    scrolls: inspector ? inspector.scrollHeight > inspector.clientHeight : false,",
    "    tabsVisible: inside(tabs),",
    "    taskVisible: inside(firstGroup),",
    "    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,",
    "  };",
    "})()",
  ].join('\n'))
  report.checks.compact = compact
  assert.equal(compact.canvas, 'rgb(245, 247, 251)', 'the canvas is a clean drawing board')
  assert.ok(compact.barHeight <= 46, 'the bar is one row in the small window')
  assert.equal(compact.sideways, false, 'the small window does not scroll sideways')
  // The command center opens on the tasks: the three tabs and the first
  // instance are on the first screen of the small window.
  assert.equal(compact.tabsVisible, true, 'the tabs of the command center are on the first screen')
  assert.equal(compact.taskVisible, true, 'the list of the instances starts on the first screen')

  assert.deepEqual(report.console, [], 'the console stayed quiet')
  writeFileSync(path.join(outDir, 'universe-stage1-report.json'), JSON.stringify(report, null, 2))
  console.log('universe stage1: ' + report.screenshots.length + ' screenshots, every check passed')
} finally {
  await server.close()
  stop()
}
