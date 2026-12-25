#!/usr/bin/env node
// Independent QA-03 real-browser AgentPicker probe.
// Uses the same Vite + Chrome CDP bootstrap as the repository harness, then
// records portal placement and keyboard focus without modifying candidate files.
//
//   node qa03-agentpicker-cdp.mjs --desktop <apps/desktop> --out <dir> --label t6-r2 --expect r2

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
function arg(name, fallback) {
  const i = args.indexOf('--' + name)
  return i === -1 ? fallback : args[i + 1]
}
const desktopRoot = path.resolve(arg('desktop', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')))
const outDir = path.resolve(arg('out', path.join(tmpdir(), 'qa03-out')))
const label = arg('label', 'run')
const expectFixed = arg('expect', 'r2')
if (!desktopRoot || !existsSync(desktopRoot)) {
  console.error('usage: node qa03-agentpicker-cdp.mjs --desktop <apps/desktop> --out <dir> --label <id> --expect r2|r3')
  process.exit(2)
}

function findBrowser() {
  if (process.env.LIBRAVION_CHECK_BROWSER && existsSync(process.env.LIBRAVION_CHECK_BROWSER)) {
    return process.env.LIBRAVION_CHECK_BROWSER
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ]
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error('No Chrome/Chromium/Edge found')
  return found
}

const require = createRequire(path.join(desktopRoot, 'package.json'))
require(path.join(desktopRoot, 'scripts/viteWindowsGuard.cjs'))
const { createServer } = await import(path.join(desktopRoot, '../../node_modules/vite/dist/node/index.js'))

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
  const profile = mkdtempSync(path.join(tmpdir(), 'qa03-chrome-'))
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
  const client = await Cdp.connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`)
  const stop = () => {
    try { client.ws.close() } catch {}
    child.kill()
    for (let i = 0; i < 50 && existsSync(profile); i++) {
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
    }
  }
  return { client, stop, browserPath }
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
const { client, stop, browserPath } = await launchBrowser()
const report = {
  label,
  expect: expectFixed,
  engine: 'Google Chrome headless CDP, offline synthetic IPC harness; not WKWebView, not WebView2',
  browserPath,
  origin,
  findings: {},
  verdict: 'UNSET',
}

try {
  const version = await client.send('Browser.getVersion')
  report.browser = version.product
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  const evalJson = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  const pressKey = async (key, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
    await sleep(100)
  }

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: `${origin}/harness/index.html` })
  let appReady = false
  for (let i = 0; i < 80; i++) {
    try {
      const ok = await evalJson(`Boolean(document.querySelector('#home-agent'))`)
      if (ok) { appReady = true; break }
    } catch (err) {
      if (!String(err).includes('navigated or closed')) throw err
    }
    await sleep(150)
  }
  if (!appReady) throw new Error('App did not hydrate #home-agent')

  await evalJson(`document.querySelector('#home-agent')?.focus()`)
  await evalJson(`document.querySelector('#home-agent')?.click()`)
  await sleep(220)
  const before = await evalJson(`(() => {
    const root = document.querySelector('.agent-picker');
    const trigger = document.querySelector('#home-agent');
    const listId = trigger?.getAttribute('aria-controls');
    const list = listId ? document.getElementById(listId) : document.querySelector('[role="listbox"]');
    const optionsInsideRoot = root ? root.querySelectorAll('[role="option"]').length : -1;
    const portalOptions = list ? [...list.querySelectorAll('[role="option"]')].map(el => (el.textContent || '').trim()) : [];
    const locked = list ? [...list.querySelectorAll('.is-locked')].map(el => ({
      tag: el.tagName, role: el.getAttribute('role'), text: (el.textContent || '').trim()
    })) : [];
    return {
      listId,
      listParent: list ? list.parentElement.tagName : null,
      optionsInsideRoot,
      portalOptionCount: portalOptions.length,
      portalOptions,
      lockedCount: locked.length,
      locked,
      active: {
        id: document.activeElement?.id || '',
        tag: document.activeElement?.tagName || '',
        role: document.activeElement?.getAttribute('role') || null,
        text: (document.activeElement?.textContent || '').trim(),
      },
    };
  })()`)

  const activeInfo = () => evalJson(`(() => {
    const el = document.activeElement;
    return {
      id: el?.id || '',
      tag: el?.tagName || '',
      role: el?.getAttribute('role') || null,
      isLocked: Boolean(el?.closest('.is-locked')),
      text: (el?.textContent || '').trim(),
    };
  })()`)

  await pressKey('ArrowDown', 'ArrowDown', 40)
  const afterArrowDown = await activeInfo()
  await pressKey('ArrowDown', 'ArrowDown', 40)
  const afterArrowDown2 = await activeInfo()
  await evalJson(`document.querySelector('textarea')?.focus()`)
  await pressKey('ArrowDown', 'ArrowDown', 40)
  const afterOutside = await activeInfo()

  report.findings = { before, afterArrowDown, afterArrowDown2, afterOutside }
  const portal = before.optionsInsideRoot === 0 && before.portalOptionCount >= 2
  const lockedPresent = before.lockedCount >= 1
  const r2Defect = portal && afterArrowDown.role !== 'option'
  const r3Fixed = portal
    && afterArrowDown.role === 'option'
    && afterArrowDown.isLocked === false
    && afterArrowDown2.role === 'option'
    && afterArrowDown2.isLocked === false
    && afterArrowDown2.text !== afterArrowDown.text
    && afterOutside.tag === 'TEXTAREA'

  if (expectFixed === 'r2') report.verdict = (r2Defect && lockedPresent) ? 'DEFECT_REPRODUCED' : 'UNEXPECTED'
  else report.verdict = (r3Fixed && lockedPresent) ? 'FIX_OBSERVED' : 'FIX_NOT_OBSERVED'

  writeFileSync(path.join(outDir, `${label}.json`), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({
    label,
    browser: report.browser,
    origin,
    verdict: report.verdict,
    optionsInsideRoot: before.optionsInsideRoot,
    portalOptionCount: before.portalOptionCount,
    lockedCount: before.lockedCount,
    afterArrowDown,
    afterArrowDown2,
    afterOutside,
  }, null, 2))
  if (report.verdict !== 'DEFECT_REPRODUCED' && report.verdict !== 'FIX_OBSERVED') process.exit(1)
} finally {
  stop()
  await server.close()
}
