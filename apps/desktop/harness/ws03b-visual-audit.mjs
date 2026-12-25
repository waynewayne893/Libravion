// Reproducible headless Chromium visual & interactive audit for S01-WS03B (T6).
// Usage:
//   node apps/desktop/harness/ws03b-visual-audit.mjs [--out <dir>] [--sizes 1695x1087,1440x900,800x560]
// Environment:
//   LIBRAVION_CHECK_BROWSER  Optional path to Chrome / Chromium / Edge executable.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopRoot = path.resolve(here, '..')
const args = process.argv.slice(2)
const outFlag = args.indexOf('--out')
const outDir = outFlag >= 0 && args[outFlag + 1]
  ? path.resolve(args[outFlag + 1])
  : mkdtempSync(path.join(tmpdir(), 'libravion-ws03b-audit-out-'))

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
    '/usr/bin/chromium-browser',
  ]
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error('No Chromium/Chrome/Edge browser found; set LIBRAVION_CHECK_BROWSER')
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
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-visual-audit-'))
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
  return { client, stop }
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
const { client, stop } = await launchBrowser()
const report = {
  generatedAt: new Date().toISOString(),
  engine: 'Chromium headless (CDP over offline synthetic IPC; NOT WKWebView, NOT WebView2)',
  browser: (await client.send('Browser.getVersion')).product,
  node: process.version,
  platform: process.platform,
  screenshots: [],
  checks: {},
  consoleErrors: [],
}

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  client.ws.addEventListener('message', ev => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      report.consoleErrors.push('exception: ' + (msg.params?.exceptionDetails?.text || 'unknown'))
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      report.consoleErrors.push('console.error: ' + JSON.stringify(msg.params.args))
    }
  })

  const evalJson = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  const setSize = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await sleep(220)
  }
  const setTheme = async theme => {
    await evalJson(`(() => {
      const btn = document.querySelector(${JSON.stringify(theme === 'light' ? 'button[aria-label="切换至浅色主题"]' : 'button[aria-label="切换至深色主题"]')});
      if (btn) btn.click();
    })()`)
    await sleep(180)
  }
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
    report.screenshots.push(`${name}.png`)
  }
  const pressKey = async (key, code, vk, modifiers = 0, text = undefined) => {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    await sleep(100)
  }

  await setSize(1440, 900)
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
  assert.equal(appReady, true, 'App did not hydrate #home-agent on /harness/index.html')

  const contrastProbeCode = `(() => {
    const parse = s => { const m = /rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([0-9.]+))?/.exec(s || ''); return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null; };
    const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const cr = (a, b) => { const l1 = lum(a), l2 = lum(b); return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2); };
    const effBg = el => { let n = el; while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a >= 0.95) return c; n = n.parentElement; } return { r: 10, g: 12, b: 18, a: 1 }; };
    const el = document.querySelector('.agent-picker-item.is-locked');
    if (!el) return { found: false };
    const strong = el.querySelector('strong');
    const bg = effBg(el);
    const fg = parse(getComputedStyle(strong || el).color);
    return {
      found: true,
      itemOpacity: getComputedStyle(el).opacity,
      strongContrast: fg ? cr(fg, bg) : null,
      hasClickRole: el.tagName.toLowerCase() === 'button' || el.getAttribute('role') === 'option',
    };
  })()`

  const layoutProbeCode = `(() => {
    const doc = document.documentElement;
    const bar = document.querySelector('.alpha2-controlbar');
    const sendBtn = document.querySelector('.alpha2-send');
    const bodyText = document.body.innerText || '';
    const terms = ['ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'SQLite', 'UNKNOWN', 'fixture', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN'];
    const br = bar?.getBoundingClientRect();
    const sr = sendBtn?.getBoundingClientRect();
    return {
      theme: doc.dataset.theme || 'dark',
      overflowX: doc.scrollWidth > doc.clientWidth,
      scrollW: doc.scrollWidth,
      clientW: doc.clientWidth,
      sendRightDiff: br && sr ? Math.round(Math.abs(br.right - sr.right)) : null,
      leakedTerms: terms.filter(t => bodyText.includes(t)),
      staleCobalt: bodyText.includes('Cobalt Anchor'),
    };
  })()`

  // 1. Multi-width home checks
  await setSize(1695, 1087)
  await setTheme('dark')
  report.checks.homeDark1695 = await evalJson(layoutProbeCode)
  await snap('01-home-dark-1695')

  await setSize(1440, 900)
  report.checks.homeDark1440 = await evalJson(layoutProbeCode)
  await snap('02-home-dark-1440')

  await setSize(800, 560)
  report.checks.homeDark800 = await evalJson(layoutProbeCode)
  await snap('03-home-dark-800')

  // 2. Real-browser portal-aware AgentPicker keyboard navigation (T6-R2-F1 regression guard)
  await setSize(1440, 900)
  await setTheme('dark')
  await evalJson(`document.querySelector('#home-agent')?.focus()`)
  await evalJson(`document.querySelector('#home-agent')?.click()`)
  await sleep(220)
  const kbBefore = await evalJson(`(() => {
    const root = document.querySelector('.agent-picker');
    const trigger = document.querySelector('#home-agent');
    const listId = trigger?.getAttribute('aria-controls');
    const list = listId ? document.getElementById(listId) : null;
    const optionsInsideRoot = root ? root.querySelectorAll('[role="option"]').length : -1;
    const portalOptions = list ? [...list.querySelectorAll('button[role="option"]:not([disabled])')].map(el => el.textContent.trim()) : [];
    const lockedCount = list ? list.querySelectorAll('.is-locked').length : 0;
    return { listId, optionsInsideRoot, portalOptions, lockedCount, triggerText: trigger?.textContent?.trim() };
  })()`)
  assert.equal(kbBefore.optionsInsideRoot, 0, 'Expected real portal rendering (options outside .agent-picker)')
  assert.ok(kbBefore.portalOptions.length >= 2, `Expected >= 2 selectable options, got ${kbBefore.portalOptions.length}`)
  assert.ok(kbBefore.lockedCount >= 1, 'Expected >= 1 locked item to prove skipping')

  const activeInfo = () => evalJson(`(() => {
    const el = document.activeElement;
    return { id: el?.id || '', tag: el?.tagName || '', role: el?.getAttribute('role') || null, isLocked: Boolean(el?.closest('.is-locked')), text: (el?.textContent || '').trim() };
  })()`)

  const kbSteps = {}
  await pressKey('ArrowDown', 'ArrowDown', 40)
  kbSteps.afterArrowDown1 = await activeInfo()
  assert.equal(kbSteps.afterArrowDown1.role, 'option')
  assert.equal(kbSteps.afterArrowDown1.isLocked, false)

  await pressKey('ArrowDown', 'ArrowDown', 40)
  kbSteps.afterArrowDown2 = await activeInfo()
  assert.equal(kbSteps.afterArrowDown2.role, 'option')
  assert.equal(kbSteps.afterArrowDown2.isLocked, false)
  assert.notEqual(kbSteps.afterArrowDown2.text, kbSteps.afterArrowDown1.text)

  await pressKey('ArrowUp', 'ArrowUp', 38)
  kbSteps.afterArrowUp = await activeInfo()
  assert.equal(kbSteps.afterArrowUp.text, kbSteps.afterArrowDown1.text)

  await pressKey('End', 'End', 35)
  kbSteps.afterEnd = await activeInfo()
  assert.equal(kbSteps.afterEnd.role, 'option')
  assert.equal(kbSteps.afterEnd.isLocked, false)

  await pressKey('Home', 'Home', 36)
  kbSteps.afterHome = await activeInfo()
  assert.equal(kbSteps.afterHome.text, kbSteps.afterArrowDown1.text)

  // Focus outside widget (composer textarea) must NOT be hijacked by picker arrows.
  await evalJson(`document.querySelector('textarea')?.focus()`)
  await pressKey('ArrowDown', 'ArrowDown', 40)
  kbSteps.afterOutsideArrowDown = await activeInfo()
  assert.equal(kbSteps.afterOutsideArrowDown.tag, 'TEXTAREA', 'Picker must not hijack arrows outside widget')

  // Return focus inside portal listbox and Escape restores focus to #home-agent.
  await evalJson(`document.querySelector('#home-agent')?.focus()`)
  await pressKey('Escape', 'Escape', 27)
  kbSteps.afterEscape = await activeInfo()
  kbSteps.listboxStillOpen = await evalJson(`Boolean(document.querySelector('[role="listbox"]'))`)
  assert.equal(kbSteps.listboxStillOpen, false)
  assert.equal(kbSteps.afterEscape.id, 'home-agent')

  // Reopen, ArrowDown -> ArrowDown -> Enter selects second agent and restores focus.
  await evalJson(`document.querySelector('#home-agent')?.click()`)
  await sleep(180)
  await pressKey('ArrowDown', 'ArrowDown', 40)
  await pressKey('ArrowDown', 'ArrowDown', 40)
  const targetOption = await activeInfo()
  await pressKey('Enter', 'Enter', 13, 0, '\r')
  await sleep(180)
  kbSteps.afterEnter = {
    active: await activeInfo(),
    triggerText: await evalJson(`document.querySelector('#home-agent')?.textContent?.trim()`),
    listboxStillOpen: await evalJson(`Boolean(document.querySelector('[role="listbox"]'))`),
    selectedOptionText: targetOption.text,
  }
  assert.equal(kbSteps.afterEnter.listboxStillOpen, false)
  assert.equal(kbSteps.afterEnter.active.id, 'home-agent')

  // Capture locked contrast (dark & light)
  await evalJson(`document.querySelector('#home-agent')?.click()`)
  await sleep(200)
  report.checks.agentPickerContrastDark = await evalJson(contrastProbeCode)
  await snap('04-agent-picker-dark-1440')
  await setTheme('light')
  report.checks.agentPickerContrastLight = await evalJson(contrastProbeCode)
  await pressKey('Escape', 'Escape', 27)

  report.checks.agentPickerKeyboard = { before: kbBefore, steps: kbSteps, pass: true }

  // 3. Settings general check
  await setTheme('dark')
  await evalJson(`document.querySelector('#agent-dock-profile')?.click()`)
  await sleep(150)
  await evalJson(`document.querySelector('.alpha2-dock-profile-settings')?.click()`)
  await sleep(220)
  report.checks.settingsGeneralDark = await evalJson(layoutProbeCode)
  await snap('05-settings-general-dark-1440')

  assert.equal(report.consoleErrors.length, 0, `Console errors: ${report.consoleErrors.join('; ')}`)
  assert.equal(report.checks.homeDark1440.overflowX, false)
  assert.equal(report.checks.homeDark1440.sendRightDiff, 0)
  assert.equal(report.checks.homeDark800.overflowX, false)
  assert.equal(report.checks.homeDark800.sendRightDiff, 0)
  assert.equal(report.checks.settingsGeneralDark.staleCobalt, false)

  writeFileSync(path.join(outDir, 'audit-report.json'), JSON.stringify(report, null, 2))
  console.log(`WS03B_AUDIT_PASS out=${outDir} screenshots=${report.screenshots.length} consoleErrors=${report.consoleErrors.length} kbOptions=${kbBefore.portalOptions.length}`)
} finally {
  stop()
  await server.close()
}
