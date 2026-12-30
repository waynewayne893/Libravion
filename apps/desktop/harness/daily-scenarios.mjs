// Daily situations, run end to end in a real browser.
//
// Two of the ten situations in the delivery goal can be run against the
// fixture, and this script runs them:
//
//   1. Reading a formula and taking it away. The formula has to be laid
//      out on the screen, the TeX source must not reach the reader, and
//      what is copied has to be the source of the formula — the glyphs of
//      a laid out formula cannot be pasted into anything.
//   2. Working in more than one project. The workspace follows the
//      project that is opened, and the place a reader stopped at stays
//      with its session: it is neither lost nor handed to another one.
//
//   node harness/daily-scenarios.mjs --out ../../reports/daily-scenarios
//
// Every check is a number or a string read from the rendered page, never
// an opinion.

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
  : mkdtempSync(path.join(tmpdir(), 'libravion-daily-scenarios-'))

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
    this.listeners = new Map()
    ws.onmessage = ev => {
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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-daily-scenarios-'))
  const child = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=1',
    '--window-size=1440,900', 'about:blank',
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

// The probes run in the page. They are written as lines and joined, so that
// they stay readable and stay valid JavaScript.
const FORMULA_PROBE = [
  '(() => {',
  '  const body = [...document.querySelectorAll(".alpha2-message-body")].find(b => b.querySelector(".katex"));',
  '  if (!body) return { found: false };',
  '  const text = body.innerText || "";',
  '  const annotation = body.querySelector(".katex-mathml annotation");',
  '  const mathText = [...body.querySelectorAll(".katex")].map(k => k.innerText || "").join("");',
  '  const glyphs = new Set();',
  '  for (const ch of mathText) { const code = ch.codePointAt(0); if (code > 0x2000) glyphs.add(code); }',
  '  return {',
  '    found: true,',
  '    laidOut: body.querySelectorAll(".katex").length,',
  '    dollars: (text.match(/\\$/g) || []).length,',
  '    sourceLeft: text.includes("\\\\hat{\\\\beta}"),',
  '    sourceWords: ["hat", "top", "frac", "sum"].filter(word => text.includes(word)),',
  '    mathmlSource: annotation ? annotation.textContent : null,',
  '    glyphs: [...glyphs],',
  '    text: text.slice(0, 120),',
  '  };',
  '})()',
].join('\n')

const FOCUS_PROBE = [
  '(() => {',
  '  const body = [...document.querySelectorAll(".alpha2-message-body")].find(b => b.querySelector(".katex"));',
  '  const message = body ? body.closest(".alpha2-message") : null;',
  '  const button = message ? message.querySelector(".alpha2-message-copy") : null;',
  '  if (button) button.focus();',
  '  return { button: !!button, focused: !!button && document.activeElement === button };',
  '})()',
].join('\n')

const COPY_LABEL_PROBE = [
  '(() => {',
  '  const body = [...document.querySelectorAll(".alpha2-message-body")].find(b => b.querySelector(".katex"));',
  '  const message = body ? body.closest(".alpha2-message") : null;',
  '  const button = message ? message.querySelector(".alpha2-message-copy") : null;',
  '  return { label: button ? button.getAttribute("aria-label") : null };',
  '})()',
].join('\n')

const MONEY_PROBE = [
  '(() => {',
  '  const bodies = [...document.querySelectorAll(".alpha2-message-body")];',
  '  const body = bodies.find(b => (b.innerText || "").includes("12,000"));',
  '  if (!body) return { found: false };',
  '  const text = body.innerText || "";',
  '  const math = [...body.querySelectorAll(".katex")].map(k => k.innerText || "");',
  '  return {',
  '    found: true,',
  '    text: text.slice(0, 200),',
  '    moneyVisible: text.includes("$12,000-$15,000") && text.includes("$250"),',
  '    moneyInMath: math.some(value => value.includes("12,000") || value.includes("250")),',
  '    mathDollars: math.reduce((sum, value) => sum + value.split("$").length - 1, 0),',
  '    laidOut: body.querySelectorAll(".katex").length,',
  '  };',
  '})()',
].join('\n')
const READ_SURFACE_PROBE = [
  '(() => {',
  '  const pane = document.querySelector(".alpha2-stream");',
  '  if (!pane) return { found: false };',
  '  const base = pane.getBoundingClientRect().top - pane.scrollTop;',
  '  const rows = [...pane.querySelectorAll("[data-message-id]")]',
  '    .map(el => ({ id: el.getAttribute("data-message-id") || "", top: el.getBoundingClientRect().top - base }))',
  '    .filter(row => row.id);',
  '  let chosen = null;',
  '  for (const row of rows) { if (row.top <= pane.scrollTop) chosen = row; else break; }',
  '  if (!chosen && rows.length) chosen = rows[0];',
  '  let stored = null;',
  '  try {',
  '    const raw = localStorage.getItem("libravion.reading.position.v1");',
  '    const parsed = raw ? JSON.parse(raw) : {};',
  '    const keys = Object.keys(parsed);',
  '    stored = keys.length ? parsed[keys[0]] : null;',
  '  } catch (error) { stored = null; }',
  '  return {',
  '    found: true,',
  '    top: Math.round(pane.scrollTop),',
  '    atBottom: pane.scrollHeight - pane.scrollTop - pane.clientHeight < 64,',
  '    anchorId: chosen ? chosen.id : null,',
  '    offset: chosen ? Math.round(pane.scrollTop - chosen.top) : null,',
  '    stored,',
  '  };',
  '})()',
].join('\n')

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  // The clipboard is read back, so the browser has to hand it over.
  await client.send('Browser.grantPermissions', {
    origin,
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
  })

  const evalJson = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  const waitForSelector = async (selector, label) => {
    for (let i = 0; i < 80; i++) {
      try {
        if (await evalJson('Boolean(document.querySelector(' + JSON.stringify(selector) + '))')) return true
      } catch (err) {
        if (!String(err).includes('navigated or closed')) throw err
      }
      await sleep(150)
    }
    throw new Error('the surface never appeared: ' + label)
  }
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, name + '.png'), Buffer.from(data, 'base64'))
    report.screenshots.push(name + '.png')
  }
  const pressEnter = async () => {
    const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 0 }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    await sleep(200)
  }
  const pressKey = async (key, code, vk, modifiers = 0) => {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    await sleep(200)
  }
  const clickRow = (selector, text) => evalJson([
    '(() => {',
    '  const row = [...document.querySelectorAll(' + JSON.stringify(selector) + ')].find(x => (x.textContent || "").includes(' + JSON.stringify(text) + '));',
    '  if (row) row.click();',
    '  return !!row;',
    '})()',
  ].join('\n'))

  // ---- 1. Reading a formula and taking it away ---------------------------
  await send('Page.navigate', { url: origin + '/harness/index.html?math=1&view=session' })
  await waitForSelector('.alpha2-message-body .katex', 'a formula')
  await sleep(900)

  const formula = await evalJson(FORMULA_PROBE)
  await snap('01-formula-on-screen')

  // The copy button of the answer that carries the formula. The clipboard
  // wants a real gesture, so the button is focused and Enter is pressed —
  // a synthetic click would be refused and the check would prove nothing.
  const focused = await evalJson(FOCUS_PROBE)
  await pressEnter()
  await sleep(700)
  const copied = await evalJson(COPY_LABEL_PROBE)
  const clipboard = await evalJson('(async () => { try { return { ok: true, text: await navigator.clipboard.readText() }; } catch (error) { return { ok: false, error: String(error) }; } })()')
  await snap('02-formula-copied')

  report.checks.formula = {
    formula,
    focused,
    copied,
    clipboard: { ok: clipboard.ok, length: clipboard.text ? clipboard.text.length : 0, text: clipboard.text ? clipboard.text.slice(0, 200) : null },
  }
  console.log('formula', JSON.stringify(report.checks.formula))

  assert.equal(formula.found, true, 'an answer with a formula is there')
  assert.ok(formula.laidOut > 0, 'the formula is laid out')
  assert.equal(formula.dollars, 0, 'no dollar sign reaches the reader')
  assert.equal(formula.sourceLeft, false, 'the TeX source does not reach the reader')
  assert.deepEqual(formula.sourceWords, [], 'no TeX command reaches the reader')
  assert.ok(formula.mathmlSource && formula.mathmlSource.includes('hat'),
    'the document keeps the source of the formula behind the glyphs')
  assert.equal(focused.focused, true, 'the copy button of that answer takes the keyboard')
  assert.equal(copied.label, '已复制这条回复', 'copying says so')
  assert.equal(clipboard.ok, true, 'the clipboard can be read back')
  assert.ok(clipboard.text.includes('\\hat{\\beta} = (X^\\top X)^{-1} X^\\top y'),
    'what is taken away is the source of the formula')
  assert.ok(clipboard.text.includes('\\sum_{i=1}^{n} (y_i - \\hat{y}_i)^2'),
    'the second formula is taken away as its source too')
  const glyphs = new Set((formula.glyphs || []).map(code => String.fromCodePoint(code)))
  for (const glyph of glyphs) {
    assert.ok(!clipboard.text.includes(glyph),
      'the glyphs of the laid out formula are not what is taken away')
  }


  // The same answer with money beside a formula: the amounts have to stay
  // amounts, and the formula has to stay a formula.
  const money = await evalJson(MONEY_PROBE)
  await snap('02b-money-beside-formula')
  report.checks.money = money
  console.log('money', JSON.stringify(report.checks.money))

  assert.equal(money.found, true, 'an answer with money in it is there')
  assert.equal(money.moneyVisible, true, 'the amounts stay the way they were written')
  assert.equal(money.moneyInMath, false, 'no amount was swallowed into a formula')
  assert.equal(money.mathDollars, 0, 'no dollar sign reaches the rendered formula')
  assert.ok(money.laidOut > 0, 'the formula beside the money is still laid out')
  // ---- 2. More than one project, and the place that belongs to a session
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&turns=40' })
  await waitForSelector('.alpha2-stream', 'a long conversation')
  await sleep(1500)
  await evalJson([
    '(() => {',
    '  const pane = document.querySelector(".alpha2-stream");',
    '  if (!pane) return false;',
    '  const room = Math.max(0, pane.scrollHeight - pane.clientHeight);',
    '  pane.scrollTop = Math.floor(room / 2);',
    '  return true;',
    '})()',
  ].join('\n'))
  // A scroll event is delivered with a painted frame.
  await send('Page.captureScreenshot', { format: 'png' })
  await sleep(500)
  const reading = await evalJson(READ_SURFACE_PROBE)

  // The other project. The workspace follows it.
  const opened = await clickRow('.alpha2-project-row', 'Q1')
  await sleep(1400)
  const otherProject = JSON.parse(await evalJson([
    'JSON.stringify({',
    '  hostProject: localStorage.getItem("libravion.harness.project"),',
    '  conversationOpen: !!document.querySelector(".alpha2-stream"),',
    '  projectRows: [...document.querySelectorAll(".alpha2-project-row")].map(x => (x.textContent || "").trim()),',
    '})',
  ].join('\n')))

  // Back to the first project, and to the same conversation.
  await clickRow('.alpha2-project-row', 'Libravion')
  await sleep(1400)
  await clickRow('.session-leaf button, .alpha2-session-row', '梳理 Alpha.2')
  await waitForSelector('.alpha2-stream', 'the conversation again')
  await sleep(1600)
  const back = await evalJson(READ_SURFACE_PROBE)
  await snap('03-project-and-reading-place')

  report.checks.projects = { reading, opened, otherProject, back }
  console.log('projects', JSON.stringify(report.checks.projects))

  assert.equal(opened, true, 'the other project is on screen')
  assert.equal(otherProject.hostProject, '2', 'the workspace is on the other project')
  assert.equal(otherProject.conversationOpen, false, 'the conversation is not open there')
  assert.equal(back.found, true, 'the conversation came back')
  assert.equal(back.anchorId, reading.anchorId,
    'the place of the reader is still the same message (' + back.anchorId + ' vs ' + reading.anchorId + ')')
  assert.ok(Math.abs(back.offset - reading.offset) <= 2, 'the reader is at the same depth into it')
  assert.equal(back.atBottom, false, 'it did not jump to the newest message')
  assert.ok(back.stored && back.stored.anchorId === reading.anchorId,
    'the place that is written down is the same message')

  // ---- 3. Stopping a running turn is not stopping it yet ------------------
  // A turn that is still running has a stop control. Pressing it registers a
  // cancellation; the native turn has not ended yet, so the control says so
  // and stays disabled. Nothing on the surface may claim the turn was
  // stopped.
  await send('Page.navigate', { url: origin + '/harness/index.html?running=1&view=session' })
  await waitForSelector('.alpha2-stream', 'a session')
  await sleep(1500)
  const wrote = await evalJson([
    '(() => {',
    '  const field = document.querySelector("textarea.alpha2-composer-input");',
    '  if (!field) return false;',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;',
    '  setter.call(field, "这一轮会留在运行态");',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(400)
  const sent = await evalJson('(() => { const b = document.querySelector(".alpha2-send"); if (b && !b.disabled) { b.click(); return true } return false })()')
  await sleep(2000)
  const STOP_PROBE = [
    '(() => {',
    '  const b = document.querySelector(".alpha2-stop");',
    '  const surface = document.querySelector(".alpha2-session");',
    '  return {',
    '    present: !!b,',
    '    label: b ? (b.textContent || "").trim() : null,',
    '    disabled: b ? b.disabled : null,',
    '    claimsStopped: !!surface && (surface.innerText || "").includes("已停止"),',
    '    streaming: !!document.querySelector(".alpha2-message.is-streaming"),',
    '  };',
    '})()',
  ].join('\n')
  const running = await evalJson(STOP_PROBE)
  await snap('04-stop-running')
  const focusedStop = await evalJson('(() => { const b = document.querySelector(".alpha2-stop"); if (b) b.focus(); return !!b && document.activeElement === b })()')
  await pressEnter()
  await sleep(1400)
  const cancelled = await evalJson(STOP_PROBE)
  await snap('05-stop-cancelled')

  report.checks.stop = { wrote, sent, running, focusedStop, cancelled }
  console.log('stop', JSON.stringify(report.checks.stop))

  assert.equal(wrote, true, 'the composer takes a prompt')
  assert.equal(sent, true, 'the prompt is sent')
  assert.equal(running.present, true, 'a running turn has a stop control')
  assert.equal(running.label, '停止', 'the control says 停止')
  assert.equal(running.disabled, false, 'the control can be pressed')
  assert.equal(running.claimsStopped, false, 'nothing claims the turn was stopped')
  assert.equal(focusedStop, true, 'the stop control takes the keyboard')
  assert.equal(cancelled.present, true, 'the control is still there')
  assert.equal(cancelled.label, '取消已登记，等待原生终态',
    'the cancellation is registered, and the native turn has not ended')
  assert.equal(cancelled.disabled, true, 'the control is disabled while the native turn has not ended')
  assert.equal(cancelled.claimsStopped, false, 'nothing claims the turn was stopped')

  // ---- 4. A process that dies must not stay out of sight ----------------
  // The reader is reading older messages when the local Agent process
  // exits. The error is a new fact: it comes into the view by itself.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&turns=40' })
  await waitForSelector('.alpha2-stream', 'a long conversation')
  await sleep(1500)
  await evalJson([
    '(() => {',
    '  const pane = document.querySelector(".alpha2-stream");',
    '  if (!pane) return false;',
    '  const room = Math.max(0, pane.scrollHeight - pane.clientHeight);',
    '  pane.scrollTop = Math.floor(room / 3);',
    '  return true;',
    '})()',
  ].join('\n'))
  await send('Page.captureScreenshot', { format: 'png' })
  await sleep(500)
  const readingBefore = await evalJson(READ_SURFACE_PROBE)
  const exited = await evalJson('(() => { try { return String(window.__harness.exitProcess(1)) } catch (error) { return "error: " + String(error) } })()')
  await sleep(1500)
  const EXIT_PROBE = [
    '(() => {',
    '  const card = document.querySelector(".alpha2-inline-error");',
    '  const pane = document.querySelector(".alpha2-stream");',
    '  if (!card || !pane) return { present: !!card, visible: false, text: null };',
    '  const c = card.getBoundingClientRect();',
    '  const p = pane.getBoundingClientRect();',
    '  return {',
    '    present: true,',
    '    visible: c.height > 0 && c.top < p.bottom && c.bottom > p.top,',
    '    text: (card.innerText || "").trim().slice(0, 40),',
    '    top: Math.round(c.top),',
    '    bottom: Math.round(c.bottom),',
    '    paneTop: Math.round(p.top),',
    '    paneBottom: Math.round(p.bottom),',
    '  };',
    '})()',
  ].join('\n')
  const error = await evalJson(EXIT_PROBE)
  await snap('06-process-exit-in-view')

  report.checks.exit = { readingBefore, exited, error }
  console.log('exit', JSON.stringify(report.checks.exit))

  assert.equal(readingBefore.atBottom, false, 'the reader is reading older messages')
  assert.ok(readingBefore.anchorId, 'the reader is in the middle of the conversation')
  assert.notEqual(exited, 'no-channel', 'the local process could be ended')
  assert.equal(error.present, true, 'the exit is on screen')
  assert.equal(error.visible, true, 'the exit came into the view by itself')
  assert.ok((error.text || '').includes('意外退出'), 'the exit says what happened')

  // ---- 5. The local resource library: a skill and an MCP config ---------
  // The real list comes from a native scan. The fixture answers with the
  // same shapes the committed tests use, so the page has content to read.
  await send('Page.navigate', { url: origin + '/harness/index.html?resources=1&host=mac' })
  await waitForSelector('#home-agent', 'home')
  await sleep(900)
  const openedResources = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("nav.workbench-links button")].find(x => x.getAttribute("aria-label") === "本机资源");',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('.local-resources', 'the resource library')
  await sleep(1400)
  const inventory = await evalJson([
    '(() => {',
    '  const rows = [...document.querySelectorAll(".local-resource-list li")].map(li => (li.innerText || "").trim().split("\\n")[0]);',
    '  const counts = [...document.querySelectorAll(".local-resources p[role=status]")].map(p => (p.textContent || "").trim()).filter(t => t.startsWith("显示 "));',
    '  return { rows, counts };',
    '})()',
  ].join('\n'))

  // The skill: the public description is what may be shown.
  const skillOpened = await evalJson([
    '(() => {',
    '  const li = [...document.querySelectorAll(".local-resource-list li")].find(x => (x.innerText || "").includes("docs"));',
    '  if (!li) return false;',
    '  const summary = li.querySelector("summary");',
    '  if (summary) summary.click();',
    '  const b = [...li.querySelectorAll("button")].find(x => (x.getAttribute("aria-label") || "").startsWith("预览公开说明"));',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(900)
  const skillText = await evalJson([
    '(() => {',
    '  const li = [...document.querySelectorAll(".local-resource-list li")].find(x => (x.innerText || "").includes("docs"));',
    '  const p = li ? li.querySelector(".local-public-preview") : null;',
    '  return p ? (p.innerText || "").trim() : null;',
    '})()',
  ].join('\n'))

  // The MCP config: the servers, their tools, and what is not granted.
  const mcpOpened = await evalJson([
    '(() => {',
    '  const li = [...document.querySelectorAll(".local-resource-list li")].find(x => (x.innerText || "").includes("mcp.json"));',
    '  if (!li) return false;',
    '  const summary = li.querySelector("summary");',
    '  if (summary) summary.click();',
    '  const b = [...li.querySelectorAll("button")].find(x => (x.getAttribute("aria-label") || "").startsWith("查看服务器与工具"));',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(1000)
  const mcpText = await evalJson([
    '(() => {',
    '  const li = [...document.querySelectorAll(".local-resource-list li")].find(x => (x.innerText || "").includes("mcp.json"));',
    '  const panel = li ? li.querySelector(".local-mcp-preview") : null;',
    '  return panel ? [...panel.querySelectorAll(".local-public-preview")].map(p => (p.innerText || "").trim()) : [];',
    '})()',
  ].join('\n'))

  // The file itself: the native side locates it, the page says so.
  const revealClicked = await evalJson([
    '(() => {',
    '  const li = [...document.querySelectorAll(".local-resource-list li")].find(x => (x.innerText || "").includes("docs"));',
    '  if (!li) return false;',
    '  const b = [...li.querySelectorAll("button")].find(x => (x.getAttribute("aria-label") || "").startsWith("在 Finder 中显示"));',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(800)
  const revealed = await evalJson([
    '(() => {',
    '  const li = [...document.querySelectorAll(".local-resource-list li")].find(x => (x.innerText || "").includes("docs"));',
    '  return li ? [...li.querySelectorAll("p[role=status]")].map(p => (p.textContent || "").trim()) : [];',
    '})()',
  ].join('\n'))
  await snap('07-resource-library')

  report.checks.resources = { openedResources, inventory, skillOpened, skillText, mcpOpened, mcpText, revealClicked, revealed }
  console.log('resources', JSON.stringify(report.checks.resources))

  assert.equal(openedResources, true, 'the resource library opens')
  assert.deepEqual(inventory.counts, ['显示 2 项'], 'the inventory is read')
  assert.ok(inventory.rows.some(row => row.includes('docs')), 'the skill is listed')
  assert.ok(inventory.rows.some(row => row.includes('mcp.json')), 'the MCP config is listed')
  assert.equal(skillOpened, true, 'the skill can be previewed')
  assert.ok((skillText || '').includes('整理需求，编写评审文档。'), 'the public description is shown')
  assert.ok((skillText || '').includes('共享 Skill'), 'the skill says where it comes from')
  assert.equal(mcpOpened, true, 'the MCP config can be opened')
  assert.equal(mcpText.length, 2, 'both servers are shown')
  assert.ok((mcpText[0] || '').includes('notes'), 'the first server is named')
  assert.ok((mcpText[0] || '').includes('运行状态未知'), 'the running state is not invented')
  assert.ok((mcpText[0] || '').includes('未授予 Agent 调用权限'), 'the permission is not implied')
  assert.ok((mcpText[0] || '').includes('read_notes'), 'the declared tools are listed')
  assert.ok((mcpText[0] || '').includes('edit_notes'), 'the excluded tools are listed')
  assert.ok((mcpText[1] || '').includes('配置已停用'), 'a disabled config says so')
  assert.equal(revealClicked, true, 'the file can be located')
  assert.ok(revealed.some(text => text.includes('已在 Finder 中选中')), 'the page says what the native side did')

  // ---- 6. A task relay: what is handed over, to whom, and who confirms -
  // The relay card is carried by hand. The page has to say what is being
  // handed over and to whom, and nothing may be stored before the person
  // confirms it.
  await send('Page.navigate', { url: origin + '/harness/index.html?relay=1' })
  await waitForSelector('#home-agent', 'home')
  await sleep(900)
  await evalJson([
    '(() => {',
    '  const project = [...document.querySelectorAll(".alpha2-project-row")].find(x => {',
    '    const t = x.getAttribute("title");',
    '    return t && t !== "独立会话";',
    '  });',
    '  if (project) project.click();',
    '  return !!project;',
    '})()',
  ].join('\n'))
  await waitForSelector('.workflow-panel', 'the workflow panel')
  await sleep(900)
  await evalJson([
    '(() => {',
    '  const toggle = document.querySelector(".workflow-panel .wf-toggle");',
    '  if (toggle && toggle.getAttribute("aria-expanded") !== "true") toggle.click();',
    '  return !!toggle;',
    '})()',
  ].join('\n'))
  await sleep(900)
  const relayOpened = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll(".workflow-panel button")].find(x => (x.textContent || "").includes("任务接续卡"));',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('section[aria-label="任务接续卡"]', 'the relay card')
  await sleep(1200)
  const relayList = await evalJson([
    '(() => {',
    '  const section = document.querySelector("section[aria-label=\\"任务接续卡\\"]");',
    '  const text = (section.innerText || "").trim();',
    '  const buttons = [...section.querySelectorAll("button")].map(b => (b.textContent || "").trim());',
    '  return { text, buttons };',
    '})()',
  ].join('\n'))

  // The card arrives as text. The page does not read the clipboard by itself.
  const pasted = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("section[aria-label=\\"任务接续卡\\"] button")].find(x => (x.textContent || "").includes("接收接续卡"));',
    '  if (!b) return { opened: false };',
    '  b.click();',
    '  return { opened: true };',
    '})()',
  ].join('\n'))
  await sleep(600)
  const filled = await evalJson([
    '(() => {',
    '  const field = document.querySelector("textarea[aria-label=\\"粘贴接续卡\\"]");',
    '  if (!field) return { filled: false };',
    '  const packet = window.__harness.relayPacket();',
    '  if (!packet) return { filled: false, reason: "no packet" };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;',
    '  setter.call(field, packet);',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { filled: true, length: packet.length };',
    '})()',
  ].join('\n'))
  const checked = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("section[aria-label=\\"任务接续卡\\"] button")].find(x => (x.textContent || "").includes("检查接续卡"));',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1400)
  const preview = await evalJson([
    '(() => {',
    '  const section = document.querySelector("section[aria-label=\\"任务接续卡\\"]");',
    '  const card = section ? section.querySelector(".lr-card") : null;',
    '  const buttons = section ? [...section.querySelectorAll("button")].map(b => (b.textContent || "").trim()) : [];',
    '  return {',
    '    text: card ? (card.innerText || "").trim() : null,',
    '    buttons,',
    '    stored: buttons.some(b => b.includes("申请领取")),',
    '  };',
    '})()',
  ].join('\n'))
  const confirmed = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("section[aria-label=\\"任务接续卡\\"] button")].find(x => (x.textContent || "").includes("已核对身份和内容"));',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1500)
  const stored = await evalJson([
    '(() => {',
    '  const section = document.querySelector("section[aria-label=\\"任务接续卡\\"]");',
    '  const buttons = section ? [...section.querySelectorAll("button")].map(b => (b.textContent || "").trim()) : [];',
    '  const card = section ? section.querySelector(".lr-card") : null;',
    '  return { buttons, text: card ? (card.innerText || "").trim() : null };',
    '})()',
  ].join('\n'))
  await snap('08-task-relay')

  report.checks.relay = { relayOpened, relayList, pasted, filled, checked, preview, confirmed, stored }
  console.log('relay', JSON.stringify(report.checks.relay))

  assert.equal(relayOpened, true, 'the relay card opens')
  assert.ok(relayList.text.includes('人工传递'), 'the card says it is carried by hand')
  assert.ok(relayList.text.includes('外部文字不授予命令、数据或预算权限'),
    'the card says that foreign text grants no permission')
  assert.ok(relayList.buttons.some(b => b.includes('接收接续卡')), 'a card can be received')
  assert.equal(pasted.opened, true, 'the receive path opens')
  assert.equal(filled.filled, true, 'the card text is pasted by hand')
  assert.equal(checked, true, 'the card can be checked')
  assert.ok((preview.text || '').includes('发起人 @alice'), 'the preview names who hands over')
  assert.ok((preview.text || '').includes('当前接收人 @bob'), 'the preview names who receives')
  assert.ok((preview.text || '').includes('https://github.com/example/demo/issues/42'),
    'the preview names the original issue')
  assert.ok((preview.text || '').includes('检查菜单'), 'the preview names the goal')
  assert.ok((preview.text || '').includes('核对接收人、原始 Issue 和具体版本后，五分钟内确认'),
    'the preview asks for a human confirmation')
  assert.equal(preview.stored, false, 'nothing is stored before the person confirms')
  assert.equal(confirmed, true, 'the person can confirm')
  assert.ok(stored.buttons.some(b => b.includes('申请领取')), 'the stored card offers its next step')
  assert.ok(stored.buttons.some(b => b.includes('查看传递文本')), 'the transfer text can be read')

  // ---- 7. A file and a path, attached by hand ---------------------------
  // Data analysis needs the file, and the project needs the path. Neither
  // may reach the agent behind the person's back: the text is only sent
  // when the message is sent, and a path is only a path.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&project=1' })
  await waitForSelector('.alpha2-stream', 'a session')
  await sleep(1500)
  // The picker itself cannot open in a headless browser, so the wiring is
  // checked: the control has to drive the file input, and that input has to
  // be the one that takes text files.
  const fileButton = await evalJson([
    '(() => {',
    '  const button = document.querySelector(".alpha2-context-file");',
    '  const input = document.querySelector("input[type=file]");',
    '  if (!button || !input) return { present: false };',
    '  const original = HTMLInputElement.prototype.click;',
    '  let driven = null;',
    '  HTMLInputElement.prototype.click = function () { driven = this.getAttribute("type"); };',
    '  button.click();',
    '  HTMLInputElement.prototype.click = original;',
    '  return { present: true, disabled: button.disabled, drives: driven, accept: input.getAttribute("accept") };',
    '})()',
  ].join('\n'))
  await sleep(500)
  const chose = await evalJson([
    '(() => {',
    '  const input = document.querySelector("input[type=file]");',
    '  if (!input) return { chosen: false };',
    '  const transfer = new DataTransfer();',
    '  transfer.items.add(new File(["季度汇总,收入,1200\\n季度汇总,成本,800"], "summary.csv", { type: "text/csv" }));',
    '  input.files = transfer.files;',
    '  input.dispatchEvent(new Event("change", { bubbles: true }));',
    '  return { chosen: true };',
    '})()',
  ].join('\n'))
  await sleep(900)
  const filePreview = await evalJson([
    '(() => {',
    '  const preview = document.querySelector(".alpha2-context-preview");',
    '  if (!preview) return { present: false };',
    '  return { present: true, text: (preview.innerText || "").trim() };',
    '})()',
  ].join('\n'))
  const addedText = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll(".alpha2-context-actions button")].find(x => (x.textContent || "").includes("加入草稿"));',
    '  if (!b) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(600)
  const draftAfterText = await evalJson('(() => { const f = document.querySelector("textarea.alpha2-composer-input"); return f ? f.value : "" })()')

  const pathButton = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll(".alpha2-context-actions button")].find(x => (x.textContent || "").includes("引用项目路径"));',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(500)
  const pathNote = await evalJson([
    '(() => {',
    '  const preview = document.querySelector(".alpha2-context-preview");',
    '  const field = document.querySelector("input[aria-label=\\"项目相对路径\\"]");',
    '  if (!field) return { present: false };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;',
    '  setter.call(field, "docs/summary.csv");',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { present: true, note: preview ? (preview.innerText || "").trim() : null };',
    '})()',
  ].join('\n'))
  const addedPath = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll(".alpha2-context-actions button")].find(x => (x.textContent || "").includes("加入草稿"));',
    '  if (!b) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(600)
  const draftAfterPath = await evalJson('(() => { const f = document.querySelector("textarea.alpha2-composer-input"); return f ? f.value : "" })()')
  await snap('09-file-and-path')

  // A file that carries a credential is refused, and the page says why.
  const refused = await evalJson([
    '(() => {',
    '  const input = document.querySelector("input[type=file]");',
    '  if (!input) return null;',
    '  const transfer = new DataTransfer();',
    '  transfer.items.add(new File(["api_key = sk-not-a-real-key"], "notes.md", { type: "text/markdown" }));',
    '  input.files = transfer.files;',
    '  input.dispatchEvent(new Event("change", { bubbles: true }));',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(900)
  const refusal = await evalJson([
    '(() => {',
    '  const alert = document.querySelector(".alpha2-compose-hint.is-warning");',
    '  return alert ? (alert.textContent || "").trim() : null;',
    '})()',
  ].join('\n'))

  report.checks.attachment = {
    fileButton, chose, filePreview, addedText, draftAfterText,
    pathButton, pathNote, addedPath, draftAfterPath, refused, refusal,
  }
  console.log('attachment', JSON.stringify(report.checks.attachment))

  assert.equal(fileButton.present, true, 'the file control is on screen')
  assert.equal(fileButton.disabled, false, 'the file control can be used')
  assert.equal(fileButton.drives, 'file', 'the control opens the file picker')
  assert.ok((fileButton.accept || '').includes('.md'), 'the picker takes text files')
  assert.equal(chose.chosen, true, 'a file is chosen')
  assert.equal(filePreview.present, true, 'the file is previewed')
  assert.ok((filePreview.text || '').includes('summary.csv'), 'the preview names the file')
  assert.ok((filePreview.text || '').includes('加入草稿不会发送'), 'the preview says the text waits for the message')
  assert.equal(addedText, true, 'the file can be added to the draft')
  assert.ok(draftAfterText.includes('引用 · summary.csv'), 'the draft carries the file text')
  assert.ok(draftAfterText.includes('季度汇总,收入,1200'), 'the draft carries what the file said')
  assert.equal(pathButton, true, 'the project path control is on screen')
  assert.equal(pathNote.present, true, 'the path field is on screen')
  assert.ok((pathNote.note || '').includes('只加入相对路径，不会打开或发送文件内容'),
    'the page says a path is only a path')
  assert.equal(addedPath, true, 'the path can be added to the draft')
  assert.ok(draftAfterPath.includes('引用 · 项目文件路径（未附内容）'),
    'the draft carries the relative path and nothing else')
  assert.ok(draftAfterPath.includes('\ndocs/summary.csv'), 'the path is the only thing added')
  assert.equal(refused, true, 'a file can be offered')
  assert.ok((refusal || '').includes('凭据'), 'a file that carries a credential is refused')

  // ---- 8. Five agents, four states each, and no sixth entry -------------
  // One workbench for every agent, and the list is not allowed to grow a
  // product of its own: Grok Build reuses the Cursor runtime, so there is
  // no Cursor entry beside it. Each agent says what is known about it:
  // installed, entry, connected, authorized.
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await sleep(1200)
  const openedAccounts = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("nav.workbench-links button")].find(x => x.getAttribute("aria-label") === "Agent 与账户");',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('.agent-account-card', 'the agent accounts')
  await sleep(1400)
  const accounts = await evalJson([
    '(() => {',
    '  return [...document.querySelectorAll(".agent-account-card")].map(card => {',
    '    const name = card.querySelector("strong");',
    '    return {',
    '      name: name ? (name.textContent || "").trim() : "",',
    '      text: (card.innerText || "").trim(),',
    '    };',
    '  });',
    '})()',
  ].join('\n'))
  await snap('10-agent-accounts')

  report.checks.agents = { openedAccounts, accounts }
  console.log('agents', JSON.stringify(report.checks.agents))

  assert.equal(openedAccounts, true, 'the agent accounts open')
  assert.equal(accounts.length, 5, 'there are five agents, and no more')
  assert.deepEqual(accounts.map(card => card.name).sort(),
    ['Antigravity', 'Codex', 'DeepSeek Harness', 'Grok Build', 'MiniMax Code'],
    'the five agents are the ones the goal keeps')
  assert.equal(accounts.some(card => card.name.includes('Cursor')), false,
    'there is no Cursor product beside Grok Build')
  for (const card of accounts) {
    assert.ok(card.text.includes('安装'), card.name + ' says whether it is installed')
    assert.ok(card.text.includes('连接'), card.name + ' says whether it is connected')
    assert.ok(card.text.includes('授权'), card.name + ' says whether it is authorized')
  }
  assert.ok(accounts.some(card => card.text.includes('未知') || card.text.includes('未确认')),
    'nothing claims to know more than it does')

  // ---- 9. The update surface fails closed --------------------------------
  // Without a trusted signing key, the check and the install are stopped and
  // the page says why. The current version is still readable.
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await sleep(900)
  await evalJson('(() => { const p = document.querySelector("#agent-dock-profile"); if (p) p.click(); return !!p })()')
  await sleep(600)
  await evalJson('(() => { const s = document.querySelector(".alpha2-dock-profile-settings"); if (s) s.click(); return !!s })()')
  await sleep(1200)
  const updateCard = await evalJson([
    '(() => {',
    '  const card = document.querySelector(".software-update-settings-card");',
    '  if (!card) return { present: false };',
    '  const buttons = [...card.querySelectorAll("button")].map(b => ({ text: (b.textContent || "").trim(), disabled: b.disabled }));',
    '  return { present: true, text: (card.innerText || "").trim(), buttons };',
    '})()',
  ].join('\n'))
  await evalJson([
    '(() => {',
    '  const tab = [...document.querySelectorAll(".alpha2-settings-nav button")].find(b => {',
    '    const span = b.querySelector("span");',
    '    return span && (span.textContent || "").trim() === "诊断（开发者）";',
    '  });',
    '  if (tab) tab.click();',
    '  return !!tab;',
    '})()',
  ].join('\n'))
  await sleep(1200)
  const updateDiagnostics = await evalJson([
    '(() => {',
    '  const panel = document.querySelector(".software-update");',
    '  if (!panel) return { present: false };',
    '  return { present: true, text: (panel.innerText || "").trim() };',
    '})()',
  ].join('\n'))
  await snap('11-software-update')

  report.checks.update = { updateCard, updateDiagnostics }
  console.log('update', JSON.stringify(report.checks.update))

  assert.equal(updateCard.present, true, 'the update card is in the settings')
  assert.ok((updateCard.text || '').includes('v0.2.0-preview.4'), 'the current version is readable')
  const checkButton = (updateCard.buttons || []).find(b => b.text.includes('检查更新'))
  assert.ok(checkButton, 'checking for updates is the entry')
  assert.equal(checkButton.disabled, true, 'without a trusted signing key the check is stopped')
  assert.ok((updateCard.text || '').includes('未启用应用内更新'), 'the page says why the update is off')
  assert.equal((updateCard.buttons || []).some(b => b.text.includes('更新到 v')), false,
    'no install is offered')
  assert.equal(updateDiagnostics.present, true, 'the update diagnostics are readable')
  assert.ok((updateDiagnostics.text || '').includes('离线验证模式'), 'the harness says it is offline')
  assert.ok((updateDiagnostics.text || '').includes('未配置更新签名公钥'), 'the signing key is named')

  // ---- 10. Names too long for their row --------------------------------
  // A title that does not fit is cut on screen. The reader still has to be
  // able to read all of it, and the window must not be pushed sideways.
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 560, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: origin + '/harness/index.html?long=1&resources=1&host=mac&view=session&project=1' })
  await waitForSelector('.alpha2-stream', 'a session')
  await sleep(1600)
  const NAMED_PROBE = [
    '(() => {',
    '  const measure = el => el ? {',
    '    text: (el.textContent || "").trim(),',
    '    title: el.getAttribute("title"),',
    '    truncated: el.scrollWidth > el.clientWidth + 1,',
    '  } : null;',
    '  const rows = [...document.querySelectorAll(".alpha2-project-row")];',
    '  const project = rows.find(b => (b.getAttribute("title") || "").includes("跨供应商"));',
    '  const sessions = [...document.querySelectorAll(".alpha2-session-row")];',
    '  const session = sessions.find(b => (b.getAttribute("title") || "").includes("Alpha.2"));',
    '  return {',
    '    page: {',
    '      scrollWidth: document.documentElement.scrollWidth,',
    '      clientWidth: document.documentElement.clientWidth,',
    '    },',
    '    topbar: measure(document.querySelector(".alpha2-topbar-title")),',
    '    project: measure(project),',
    '    projectText: measure(project ? project.querySelector(".alpha2-session-title") : null),',
    '    session: measure(session),',
    '    sessionText: measure(session ? session.querySelector(".alpha2-session-title") : null),',
    '  };',
    '})()',
  ].join('\n')
  const named = await evalJson(NAMED_PROBE)
  await snap('12-long-names-800')

  await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("nav.workbench-links button")].find(x => x.getAttribute("aria-label") === "本机资源");',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('.local-resources', 'the resource library')
  await sleep(1400)
  const fileName = await evalJson([
    '(() => {',
    '  const name = document.querySelector(".local-resource-name");',
    '  return {',
    '    text: name ? (name.textContent || "").trim().split("\\n")[0] : null,',
    '    title: name ? name.getAttribute("title") : null,',
    '    clipped: name ? name.scrollHeight > name.clientHeight + 1 : null,',
    '    scrollWidth: document.documentElement.scrollWidth,',
    '    clientWidth: document.documentElement.clientWidth,',
    '  };',
    '})()',
  ].join('\n'))
  await snap('13-long-file-name-800')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  report.checks.longNames = { named, fileName }
  console.log('long names', JSON.stringify(report.checks.longNames))

  assert.equal(named.topbar.truncated, true, 'the long title is cut on screen')
  assert.equal(named.topbar.title, named.topbar.text, 'the whole title is still readable')
  assert.equal(named.projectText.truncated, true, 'the long project name is cut on screen')
  assert.equal(named.project.title, named.projectText.text, 'the whole project name is still readable')
  assert.equal(named.sessionText.truncated, true, 'the long session name is cut on screen')
  assert.equal(named.session.title, named.sessionText.text, 'the whole session name is still readable')
  assert.ok(named.page.scrollWidth <= named.page.clientWidth, 'the narrow window is not pushed sideways')
  assert.equal(fileName.clipped, false, 'the long file name is not cut off')
  assert.ok((fileName.title || '').includes('cross-vendor-evidence-index'), 'the whole file name is still readable')
  assert.ok(fileName.scrollWidth <= fileName.clientWidth, 'the long file name does not push the window sideways')

  // ---- 11. The workflow run view ----------------------------------------
  // The nodes, their dependencies, what state each one is in, the evidence a
  // finished node left, and the entry where a person decides.
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await sleep(900)
  await evalJson([
    '(() => {',
    '  const project = [...document.querySelectorAll(".alpha2-project-row")].find(x => {',
    '    const t = x.getAttribute("title");',
    '    return t && t !== "独立会话";',
    '  });',
    '  if (project) project.click();',
    '  return !!project;',
    '})()',
  ].join('\n'))
  await waitForSelector('.workflow-panel', 'the workflow panel')
  await sleep(900)
  await evalJson([
    '(() => {',
    '  const toggle = document.querySelector(".workflow-panel .wf-toggle");',
    '  if (toggle && toggle.getAttribute("aria-expanded") !== "true") toggle.click();',
    '  return !!toggle;',
    '})()',
  ].join('\n'))
  await sleep(900)
  const runOpened = await evalJson([
    '(() => {',
    '  const row = [...document.querySelectorAll(".workflow-panel .lr-row")].find(x => ((x.querySelector("strong") || {}).textContent || "").includes("通用交付"));',
    '  if (row) row.click();',
    '  return !!row;',
    '})()',
  ].join('\n'))
  await sleep(1500)
  const runView = await evalJson([
    '(() => {',
    '  const panel = document.querySelector(".workflow-panel");',
    '  if (!panel) return { present: false };',
    '  const picker = panel.querySelector("nav[aria-label=节点与依赖]");',
    '  return {',
    '    present: true,',
    '    text: (panel.innerText || "").trim(),',
    '    layers: picker ? [...picker.querySelectorAll(".wf-group > small")].map(s => (s.textContent || "").trim()) : [],',
    '    nodes: picker ? [...picker.querySelectorAll("button")].map(b => (b.innerText || "").trim()) : [],',
    '  };',
    '})()',
  ].join('\n'))
  // The finished node: its result and the evidence it left.
  await evalJson([
    '(() => {',
    '  const picker = document.querySelector("nav[aria-label=节点与依赖]");',
    '  const row = picker ? [...picker.querySelectorAll("button")].find(b => (b.innerText || "").includes("整理交付物")) : null;',
    '  if (row) row.click();',
    '  return !!row;',
    '})()',
  ].join('\n'))
  await sleep(900)
  const finishedNode = await evalJson([
    '(() => {',
    '  const panel = document.querySelector(".workflow-panel");',
    '  const evidence = panel ? [...panel.querySelectorAll(".wf-evidence")].map(e => (e.innerText || "").trim()) : [];',
    '  return { text: panel ? (panel.innerText || "").trim() : "", evidence };',
    '})()',
  ].join('\n'))
  // The node that waits for a person.
  await evalJson([
    '(() => {',
    '  const picker = document.querySelector("nav[aria-label=节点与依赖]");',
    '  const row = picker ? [...picker.querySelectorAll("button")].find(b => (b.innerText || "").includes("独立复核")) : null;',
    '  if (row) row.click();',
    '  return !!row;',
    '})()',
  ].join('\n'))
  await sleep(900)
  const approvalNode = await evalJson([
    '(() => {',
    '  const panel = document.querySelector(".workflow-panel");',
    '  if (!panel) return { present: false };',
    '  const buttons = [...panel.querySelectorAll("button")].map(b => ({ text: (b.textContent || "").trim(), disabled: b.disabled }));',
    '  return { present: true, text: (panel.innerText || "").trim(), buttons };',
    '})()',
  ].join('\n'))
  await snap('14-workflow-run')

  report.checks.workflow = { runOpened, runView, finishedNode, approvalNode }
  console.log('workflow', JSON.stringify(report.checks.workflow))

  assert.equal(runOpened, true, 'the saved workflow opens')
  assert.ok((runView.text || '').includes('通用交付'), 'the run names the workflow')
  assert.ok((runView.text || '').includes('已完成 1 / 3 个节点'), 'the run says how much is done')
  assert.equal(runView.layers.length, 3, 'the nodes are shown as three layers of dependency')
  assert.ok(runView.layers[0].includes('第 1 层'), 'the layers are named')
  assert.ok(runView.nodes.some(node => node.includes('整理交付物') && node.includes('已完成')),
    'the finished node says it is done')
  assert.ok(runView.nodes.some(node => node.includes('独立复核') && node.includes('待批准')),
    'the approval node says a person is awaited')
  assert.ok(runView.nodes.some(node => node.includes('验收交付物') && node.includes('未开始')),
    'the node that has not started says so')
  assert.ok(runView.nodes.some(node => node.includes('依赖 1')), 'the dependency is named')
  assert.ok((finishedNode.text || '').includes('已交付 3 个文件'), 'the finished node shows its result')
  assert.ok(finishedNode.evidence.some(item => item.includes('产物清单')), 'the evidence of the finished node is there')
  assert.ok((approvalNode.text || '').includes('审批意见'), 'the approval entry is there')
  const approve = (approvalNode.buttons || []).find(b => b.text === '批准')
  const reject = (approvalNode.buttons || []).find(b => b.text.includes('拒绝'))
  assert.ok(approve, 'there is an approve action')
  assert.ok(reject, 'there is a reject action with a reason')
  assert.equal(approve.disabled, true, 'approving is not offered before the runtime allows it')

  // ---- 12. No engineering identifiers in the surfaces a person reads ----
  // The goal asks for fewer engineering terms. The engineer's own surface may
  // show them; the settings a person opens may not.
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await sleep(1000)
  await evalJson('(() => { const p = document.querySelector("#agent-dock-profile"); if (p) p.click(); return !!p })()')
  await sleep(600)
  await evalJson('(() => { const s = document.querySelector(".alpha2-dock-profile-settings"); if (s) s.click(); return !!s })()')
  await waitForSelector('.alpha2-settings-nav', 'the settings')
  await sleep(1000)
  const SETTING_TABS = ['通用', 'Agent 与账户', '安全与权限']
  const tabTexts = {}
  for (const label of SETTING_TABS) {
    await evalJson('(() => { const t = [...document.querySelectorAll(".alpha2-settings-nav button")].find(b => ((b.querySelector("span") || {}).textContent || "").trim() === ' + JSON.stringify(label) + '); if (t) t.click(); return !!t })()')
    await sleep(800)
    tabTexts[label] = await evalJson('(() => { const body = document.querySelector(".alpha2-settings-body"); return body ? (body.innerText || "") : "" })()')
  }
  await evalJson('(() => { const t = [...document.querySelectorAll(".alpha2-settings-nav button")].find(b => ((b.querySelector("span") || {}).textContent || "").trim() === "诊断（开发者）"); if (t) t.click(); return !!t })()')
  await sleep(900)
  const diagnosticsText = await evalJson('(() => { const body = document.querySelector(".alpha2-settings-body"); return body ? (body.innerText || "") : "" })()')
  await snap('15-settings-wording')

  const INTERNAL_TERMS = ['runtimeId', 'requestId', 'threadId', 'turnId', 'catalogEpoch', 'sourceId',
    'sessionKey', 'editorKey', 'stopToken', 'activityState', 'eventCursor', 'nativePreview']
  const LEAKS = [/undefined/, /NaN/, /\[object Object\]/, /\bnull\b/]
  const findings = []
  for (const label of SETTING_TABS) {
    const text = tabTexts[label] || ''
    for (const term of INTERNAL_TERMS) {
      if (text.toLowerCase().includes(term.toLowerCase())) findings.push(label + ': ' + term)
    }
    for (const pattern of LEAKS) {
      if (pattern.test(text)) findings.push(label + ': ' + String(pattern))
    }
  }

  report.checks.wording = { findings, diagnosticsLength: (diagnosticsText || '').length }
  console.log('wording', JSON.stringify(report.checks.wording))

  assert.deepEqual(findings, [], 'the settings a person opens carry no engineering identifiers')
  assert.ok((diagnosticsText || '').length > 0, 'the engineer surface still says something')

  // ---- 13. Rename a session, archive it, bring it back -------------------
  // A session belongs to local history: it can be renamed, put away and
  // taken out again, without losing its messages or its place in a project.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&project=1' })
  await waitForSelector('.alpha2-stream', 'a session')
  await sleep(1600)
  const NEW_NAME = '把 Alpha.2 的边界与证据链核到第二稿'
  const openedManage = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button[aria-label]")].find(x => {',
    '    const label = x.getAttribute("aria-label") || "";',
    '    return label.startsWith("管理会话") && label.includes("· Codex");',
    '  });',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('dialog[aria-label=管理会话]', 'the session dialog')
  await sleep(700)
  const enteredRename = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=管理会话]");',
    '  const b = dialog ? [...dialog.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "重命名") : null;',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(500)
  const typedName = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=管理会话]");',
    '  const field = dialog ? dialog.querySelector("input:not([type=search])") : null;',
    '  if (!field) return { typed: false };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;',
    '  setter.call(field, ' + JSON.stringify(NEW_NAME) + ');',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { typed: true };',
    '})()',
  ].join('\n'))
  const savedName = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=管理会话]");',
    '  const b = dialog ? [...dialog.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "保存名称") : null;',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1400)
  const afterRename = await evalJson([
    '(() => {',
    '  const rows = [...document.querySelectorAll(".alpha2-session-row")].map(r => (r.innerText || "").trim());',
    '  return { rows, hasNew: rows.some(r => r.includes(' + JSON.stringify(NEW_NAME) + ')), hasOld: rows.some(r => r.includes("梳理 Alpha.2")) };',
    '})()',
  ].join('\n'))
  // Archive it.
  await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button[aria-label]")].find(x => {',
    '    const label = x.getAttribute("aria-label") || "";',
    '    return label.startsWith("管理会话") && label.includes("· Codex");',
    '  });',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('dialog[aria-label=管理会话]', 'the session dialog again')
  await sleep(600)
  const enteredArchive = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=管理会话]");',
    '  const b = dialog ? [...dialog.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "归档") : null;',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(400)
  const archiveNote = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=管理会话]");',
    '  const text = dialog ? (dialog.innerText || "") : "";',
    '  const b = dialog ? [...dialog.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "确认归档") : null;',
    '  return { text, hasConfirm: !!b };',
    '})()',
  ].join('\n'))
  const confirmedArchive = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=管理会话]");',
    '  const b = dialog ? [...dialog.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "确认归档") : null;',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1500)
  const afterArchive = await evalJson([
    '(() => {',
    '  const rows = [...document.querySelectorAll(".alpha2-session-row")].map(r => (r.innerText || "").trim());',
    '  return { rows, hasNew: rows.some(r => r.includes(' + JSON.stringify(NEW_NAME) + ')) };',
    '})()',
  ].join('\n'))
  // The archive holds it, and the search finds it.
  const openedArchive = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "已归档");',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await waitForSelector('dialog[aria-label=已归档]', 'the archive')
  await sleep(700)
  const archived = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=已归档]");',
    '  const rows = dialog ? [...dialog.querySelectorAll(".session-archive-row")].map(r => (r.innerText || "").trim()) : [];',
    '  return { rows, hasNew: rows.some(r => r.includes(' + JSON.stringify(NEW_NAME) + ')) };',
    '})()',
  ].join('\n'))
  const searched = await evalJson([
    '(() => {',
    '  const field = document.querySelector("input[aria-label=查找已归档会话]");',
    '  if (!field) return { searched: false };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;',
    '  setter.call(field, "第二稿");',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { searched: true };',
    '})()',
  ].join('\n'))
  await sleep(600)
  const found = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=已归档]");',
    '  const rows = dialog ? [...dialog.querySelectorAll(".session-archive-row")].map(r => (r.innerText || "").trim()) : [];',
    '  return { rows, hasNew: rows.some(r => r.includes(' + JSON.stringify(NEW_NAME) + ')) };',
    '})()',
  ].join('\n'))
  const restored = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector("dialog[aria-label=已归档]");',
    '  const b = dialog ? [...dialog.querySelectorAll("button")].find(x => (x.getAttribute("aria-label") || "").startsWith("恢复并打开")) : null;',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1600)
  const afterRestore = await evalJson([
    '(() => {',
    '  const rows = [...document.querySelectorAll(".alpha2-session-row")].map(r => (r.innerText || "").trim());',
    '  return { rows, hasNew: rows.some(r => r.includes(' + JSON.stringify(NEW_NAME) + ')) };',
    '})()',
  ].join('\n'))
  await snap('16-session-rename-archive')

  report.checks.sessionLife = {
    openedManage, enteredRename, typedName, savedName, afterRename,
    enteredArchive, archiveNote, confirmedArchive, afterArchive,
    openedArchive, archived, searched, found, restored, afterRestore,
  }
  console.log('session life', JSON.stringify(report.checks.sessionLife))

  assert.equal(openedManage, true, 'the session can be managed')
  assert.equal(enteredRename, true, 'it can be renamed')
  assert.equal(typedName.typed, true, 'the new name can be written')
  assert.equal(savedName, true, 'the new name can be saved')
  assert.equal(afterRename.hasNew, true, 'the sidebar shows the new name')
  assert.equal(afterRename.hasOld, false, 'the old name is gone')
  assert.equal(enteredArchive, true, 'it can be archived')
  assert.ok((archiveNote.text || '').includes('消息和项目归属都会保留'),
    'the archive says what is kept')
  assert.equal(confirmedArchive, true, 'the archive can be confirmed')
  assert.equal(afterArchive.hasNew, false, 'the archived session leaves the tree')
  assert.equal(openedArchive, true, 'the archive can be opened')
  assert.equal(archived.hasNew, true, 'the archived session is in the archive')
  assert.equal(searched.searched, true, 'the archive can be searched')
  assert.equal(found.hasNew, true, 'the search finds it')
  assert.equal(restored, true, 'it can be restored')
  assert.equal(afterRestore.hasNew, true, 'it is back in the tree with its name')

  // ---- 14. GitHub: bind it, open the read, and fail honestly ----------
  // The host reads GitHub through the machine's GitHub CLI. The harness has
  // neither the CLI nor the network, so a read has to fail out loud — and it
  // must not look like a repository with no issues.
  const CARD = [
    'const card = [...document.querySelectorAll("section")].find(s => (s.getAttribute("aria-label") || "").includes("GitHub MCP"));',
    'const field = [...document.querySelectorAll("input")].find(i => (i.getAttribute("aria-label") || "").includes("owner/repo"));',
  ].join('\n')
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await sleep(900)
  await evalJson([
    '(() => {',
    '  const project = [...document.querySelectorAll(".alpha2-project-row")].find(x => {',
    '    const t = x.getAttribute("title");',
    '    return t && t !== "独立会话";',
    '  });',
    '  if (project) project.click();',
    '  return !!project;',
    '})()',
  ].join('\n'))
  await waitForSelector('.alpha2-github-card', 'the GitHub card')
  await sleep(1200)
  const cardProbe = [
    '(() => {',
    CARD,
    '  if (!card) return { present: false };',
    '  const error = card.querySelector(".alpha2-github-error");',
    '  const sections = [...card.querySelectorAll("section")].map(s => s.getAttribute("aria-label") || "");',
    '  return {',
    '    present: true,',
    '    text: (card.innerText || "").trim(),',
    '    error: error ? (error.textContent || "").trim() : null,',
    '    hasIssueSection: sections.some(label => label.includes("Issue 列表")),',
    '    saysNoIssues: (card.innerText || "").includes("该仓库没有返回 Issue"),',
    '  };',
    '})()',
  ].join('\n')
  const unbound = await evalJson(cardProbe)
  const typedRepo = await evalJson([
    '(() => {',
    CARD,
    '  if (!field) return { typed: false };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;',
    '  setter.call(field, "example/demo");',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { typed: true };',
    '})()',
  ].join('\n'))
  const savedRepo = await evalJson([
    '(() => {',
    CARD,
    '  const b = card ? [...card.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "保存仓库") : null;',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1200)
  const bound = await evalJson(cardProbe)
  const toggled = await evalJson([
    '(() => {',
    CARD,
    '  const b = card ? [...card.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "开启只读") : null;',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1200)
  const enabled = await evalJson(cardProbe)
  const readIssues = await evalJson([
    '(() => {',
    CARD,
    '  const b = card ? [...card.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "查看 Issue 列表") : null;',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1600)
  const failed = await evalJson(cardProbe)
  await snap('17-github-card')

  report.checks.github = { unbound, typedRepo, savedRepo, bound, toggled, enabled, readIssues, failed }
  console.log('github', JSON.stringify(report.checks.github))

  assert.equal(unbound.present, true, 'the GitHub card is on the project')
  assert.ok((unbound.text || '').includes('尚未绑定 GitHub 仓库'), 'the card says nothing is bound yet')
  assert.equal(typedRepo.typed, true, 'a repository can be written')
  assert.equal(savedRepo, true, 'the repository can be saved')
  assert.ok((bound.text || '').includes('已绑定 example/demo'), 'the binding is shown')
  assert.ok((bound.text || '').includes('尚未开启'), 'the read-only switch is off by default')
  assert.equal(toggled, true, 'the read-only switch can be turned on')
  assert.ok((enabled.text || '').includes('已开启只读'), 'the switch is on')
  assert.equal(readIssues, true, 'a read can be asked for')
  assert.ok((failed.error || '').includes('GitHub CLI'), 'the failure names the missing login')
  assert.equal(failed.hasIssueSection, false, 'no Issue list is shown after a failed read')
  assert.equal(failed.saysNoIssues, false, 'a failed read does not look like a repository with no issues')

  // ---- 15. Find inside the conversation ---------------------------------
  // Searching inside a long conversation and landing on the hit. The count
  // has to be honest, the hit has to come into view, and closing has to
  // give the focus back.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&turns=40' })
  await waitForSelector('.alpha2-stream', 'a long conversation')
  await sleep(1600)
  const openedFind = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button[aria-label]")].find(x => x.getAttribute("aria-label") === "在当前会话查找");',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(600)
  const findFocus = await evalJson([
    '(() => {',
    '  const field = document.querySelector("input[aria-label=查找已加载的消息]");',
    '  return { present: !!field, focused: !!field && document.activeElement === field };',
    '})()',
  ].join('\n'))
  const typed = await evalJson([
    '(() => {',
    '  const field = document.querySelector("input[aria-label=查找已加载的消息]");',
    '  if (!field) return { typed: false };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;',
    '  setter.call(field, "长对话回复");',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { typed: true };',
    '})()',
  ].join('\n'))
  await sleep(800)
  const FIND_PROBE = [
    '(() => {',
    '  const bar = document.querySelector("div[role=search]");',
    '  const status = bar ? bar.querySelector("small[role=status]") : null;',
    '  const marked = [...document.querySelectorAll(".alpha2-message[aria-current=true]")];',
    '  const pane = document.querySelector(".alpha2-stream");',
    '  const rect = marked.length ? marked[0].getBoundingClientRect() : null;',
    '  const paneRect = pane ? pane.getBoundingClientRect() : null;',
    '  return {',
    '    status: status ? (status.textContent || "").trim() : null,',
    '    marked: marked.length,',
    '    markedId: marked.length ? marked[0].getAttribute("data-message-id") : null,',
    '    inView: !!(rect && paneRect && rect.top < paneRect.bottom && rect.bottom > paneRect.top),',
    '  };',
    '})()',
  ].join('\n')
  const firstHit = await evalJson(FIND_PROBE)
  const moved = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button[aria-label]")].find(x => x.getAttribute("aria-label") === "下一条匹配");',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(800)
  const secondHit = await evalJson(FIND_PROBE)
  const missed = await evalJson([
    '(() => {',
    '  const field = document.querySelector("input[aria-label=查找已加载的消息]");',
    '  if (!field) return { typed: false };',
    '  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;',
    '  setter.call(field, "这段话不在会话里");',
    '  field.dispatchEvent(new Event("input", { bubbles: true }));',
    '  return { typed: true };',
    '})()',
  ].join('\n'))
  await sleep(700)
  const noHit = await evalJson(FIND_PROBE)
  await pressKey('Escape', 'Escape', 27, 0)
  await sleep(600)
  const closed = await evalJson([
    '(() => {',
    '  const bar = document.querySelector("div[role=search]");',
    '  const trigger = [...document.querySelectorAll("button[aria-label]")].find(x => x.getAttribute("aria-label") === "在当前会话查找");',
    '  return { closed: !bar, focused: !!trigger && document.activeElement === trigger };',
    '})()',
  ].join('\n'))
  await snap('18-conversation-find')

  report.checks.find = { openedFind, findFocus, typed, firstHit, moved, secondHit, missed, noHit, closed }
  console.log('find', JSON.stringify(report.checks.find))

  assert.equal(openedFind, true, 'the conversation can be searched')
  assert.equal(findFocus.present, true, 'the search field is there')
  assert.equal(findFocus.focused, true, 'the search field takes the keyboard')
  assert.equal(typed.typed, true, 'a term can be written')
  assert.ok((firstHit.status || '').includes('/ 40 条'), 'the count of the matches is shown')
  assert.equal(firstHit.marked, 1, 'exactly one message is marked')
  assert.equal(firstHit.inView, true, 'the match is in view')
  assert.equal(moved, true, 'the next match can be taken')
  assert.ok((secondHit.status || '').includes('2 / 40 条'), 'the count follows the cursor')
  assert.equal(secondHit.markedId !== firstHit.markedId, true, 'a different message is marked')
  assert.equal(secondHit.inView, true, 'the next match comes into view')
  assert.equal(missed.typed, true, 'a term that is not there can be written')
  assert.equal(noHit.status, '没有匹配', 'a term that is not there says so')
  assert.equal(noHit.marked, 0, 'nothing is marked when there is no match')
  assert.equal(closed.closed, true, 'Escape closes the search')
  assert.equal(closed.focused, true, 'closing gives the focus back')

  // ---- 16. Archive a project and bring it back -------------------------
  // A project is put away, not thrown away: its sessions, its folders and
  // its grants stay, and it can be taken out again.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&project=1' })
  await waitForSelector('.alpha2-project-row', 'the sidebar')
  await sleep(900)
  const openedProject = await evalJson([
    '(() => {',
    '  const p = [...document.querySelectorAll(".alpha2-project-row")].find(x => (x.getAttribute("title") || "").includes("Libravion"));',
    '  if (p) p.click();',
    '  return !!p;',
    '})()',
  ].join('\n'))
  await sleep(1400)
  const archiveOffered = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "归档项目");',
    '  if (b) b.click();',
    '  return !!b;',
    '})()',
  ].join('\n'))
  await sleep(600)
  const projectArchiveNote = await evalJson([
    '(() => {',
    '  const s = [...document.querySelectorAll("small")].find(x => (x.textContent || "").includes("已归档项目"));',
    '  return s ? (s.textContent || "").trim() : null;',
    '})()',
  ].join('\n'))
  const archivedProject = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "确认归档项目");',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1600)
  const TREE_PROBE = [
    '(() => {',
    '  const rows = [...document.querySelectorAll(".alpha2-project-row")].filter(r => r.getBoundingClientRect().width > 0)',
    '    .map(r => ({ title: r.getAttribute("title") || "", text: (r.innerText || "").trim(), inArchive: !!r.closest(".project-archive-group") }));',
    '  const sessions = [...document.querySelectorAll(".alpha2-session-row")].filter(r => r.getBoundingClientRect().width > 0)',
    '    .map(r => (r.innerText || "").trim());',
    '  return {',
    '    rows,',
    '    sessions,',
    '    hasArchivedGroup: rows.some(r => r.text.includes("已归档项目")),',
    '    hasActiveProject: rows.some(r => r.title.includes("Libravion") && !r.inArchive),',
    '    archivedProject: rows.some(r => r.title.includes("Libravion") && r.inArchive),',
    '  };',
    '})()',
  ].join('\n')
  const afterProjectArchive = await evalJson(TREE_PROBE)
  // Open the archive group and the project inside it.
  const expanded = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll(".alpha2-project-row")].find(x => (x.innerText || "").includes("已归档项目"));',
    '  return b ? b.getAttribute("aria-expanded") === "true" : false;',
    '})()',
  ].join('\n'))
  await sleep(800)
  const openedArchived = await evalJson([
    '(() => {',
    '  const p = [...document.querySelectorAll(".alpha2-project-row")].find(x =>',
    '    (x.getAttribute("title") || "").includes("Libravion") && x.getBoundingClientRect().width > 0);',
    '  if (p) p.click();',
    '  return !!p;',
    '})()',
  ].join('\n'))
  await sleep(1400)
  const restoreOffered = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "恢复项目");',
    '  const s = [...document.querySelectorAll("small")].find(x => (x.textContent || "").includes("项目已归档"));',
    '  return { present: !!b, note: s ? (s.textContent || "").trim() : null };',
    '})()',
  ].join('\n'))
  const restoredProject = await evalJson([
    '(() => {',
    '  const b = [...document.querySelectorAll("button")].find(x => (x.textContent || "").trim() === "恢复项目");',
    '  if (!b || b.disabled) return false;',
    '  b.click();',
    '  return true;',
    '})()',
  ].join('\n'))
  await sleep(1600)
  const afterProjectRestore = await evalJson(TREE_PROBE)
  await snap('19-project-archive')

  report.checks.projectArchive = {
    openedProject, archiveOffered, projectArchiveNote, archivedProject, afterProjectArchive,
    expanded, openedArchived, restoreOffered, restoredProject, afterProjectRestore,
  }
  console.log('project archive', JSON.stringify(report.checks.projectArchive))

  assert.equal(openedProject, true, 'the project opens')
  assert.equal(archiveOffered, true, 'a project can be archivedProject')
  assert.ok((projectArchiveNote || '').includes('保留会话、文件夹和授权'), 'the archive says what is kept')
  assert.equal(archivedProject, true, 'the archive can be confirmed')
  assert.equal(afterProjectArchive.hasArchivedGroup, true, 'the archive group appears')
  assert.equal(afterProjectArchive.archivedProject, true, 'the project moves into the archive')
  assert.equal(afterProjectArchive.hasActiveProject, false, 'it is no longer an active project')
  assert.equal(expanded, true, 'the archive group is open, so the project stays visible')
  assert.equal(openedArchived, true, 'the archivedProject project can still be opened')
  assert.equal(restoreOffered.present, true, 'it can be restoredProject')
  assert.ok((restoreOffered.note || '').includes('仍可打开原有会话'), 'the archivedProject project says its sessions are still there')
  assert.equal(restoredProject, true, 'the restore can be confirmed')
  assert.equal(afterProjectRestore.hasActiveProject, true, 'it is back in the active list')

  writeFileSync(path.join(outDir, 'daily-scenarios-report.json'), JSON.stringify(report, null, 2))
  console.log('daily scenarios: ' + report.screenshots.length + ' screenshots, every check passed')
} catch (error) {
  writeFileSync(path.join(outDir, 'daily-scenarios-report.json'),
    JSON.stringify(Object.assign({}, report, { error: String(error) }), null, 2))
  console.error('daily scenarios: ' + String(error))
  process.exitCode = 1
} finally {
  stop()
  await server.close()
}
