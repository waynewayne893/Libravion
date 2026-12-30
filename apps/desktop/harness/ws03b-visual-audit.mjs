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
      const details = msg.params?.exceptionDetails
      report.consoleErrors.push('exception: ' + (details?.exception?.description || details?.text || 'unknown'))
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
  // The top bar carries the appearance control, so the theme is switched
  // through it. A plain click on the old theme button found nothing to
  // click, and the audit kept reporting the dark theme under the name of
  // the light one.
  const setTheme = async theme => {
    const mode = theme === 'light' ? 'light' : 'dark'
    const switched = await evalJson(`(() => {
      const select = document.querySelector('select[aria-label="外观主题"]');
      if (select) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(select, ${JSON.stringify(mode)});
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return 'select';
      }
      const btn = document.querySelector(${JSON.stringify(theme === 'light' ? 'button[aria-label="切换至浅色主题"]' : 'button[aria-label="切换至深色主题"]')});
      if (btn) { btn.click(); return 'button'; }
      return 'none';
    })()`)
    await sleep(240)
    const now = await evalJson(`document.documentElement.dataset.theme || 'dark'`)
    const where = await evalJson(`JSON.stringify({ url: location.search, shell: !!document.querySelector('.alpha2'), topbar: !!document.querySelector('.alpha2-topbar') })`)
    assert.equal(now, theme, `the theme did not switch to ${theme} (control: ${switched}, page: ${where})`)
  }
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
    report.screenshots.push(`${name}.png`)
  }
  const waitForSelector = async (selector, label) => {
    for (let i = 0; i < 80; i++) {
      try {
        if (await evalJson(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return true
      } catch (err) {
        if (!String(err).includes('navigated or closed')) throw err
      }
      await sleep(150)
    }
    throw new Error('the surface never appeared: ' + label)
  }
  const pressKey = async (key, code, vk, modifiers = 0, text = undefined) => {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    await sleep(100)
  }

  // A reading of contrast belongs to the settled surface. A theme change
  // moves the colours over a transition, and a page that paints no frame
  // does not move them, so a reading taken in that moment belongs to the
  // old theme. The transitions are frozen for the whole run: the state
  // that is read is the state a person rests on.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      try {
        const style = document.createElement('style');
        style.textContent = '*, *::before, *::after { transition: none !important; }';
        const mount = () => { try { (document.head || document.documentElement).appendChild(style); } catch (error) {} };
        if (document.documentElement) mount(); else document.addEventListener('DOMContentLoaded', mount);
      } catch (error) {}
    })()`,
  })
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

  // The text a person reads for a long time has to carry its contrast
  // in both themes. The measurement walks the way the narrow window check
  // does: the colour of the text over the first opaque background behind
  // it, so a translucent colour is measured as it is seen and not as it is
  // written. The scope is a reading surface, so the text of a list row or
  // of a chip is left to the check that owns that surface.
  const textContrastProbeCode = `(() => {
    const parse = s => { const m = /rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([0-9.]+))?/.exec(s || ''); return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null; };
    const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const cr = (a, b) => { const l1 = lum(a), l2 = lum(b); return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2); };
    const bg = el => { let n = el; while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a >= 0.95) return c; n = n.parentElement; } return { r: 10, g: 12, b: 18, a: 1 }; };
    const describe = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
    const scope = document.querySelector(__SCOPE__);
    if (!scope) return { scope: __SCOPE__, found: false, total: 0, below: [], worst: [] };
    const rows = [];
    for (const el of scope.querySelectorAll('*')) {
      const own = Array.from(el.childNodes).filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
      if (!own) continue;
      if (el.closest('.sr-only')) continue;
      if (el.matches('[disabled], [aria-disabled="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const front = parse(cs.color);
      if (!front) continue;
      const back = bg(el);
      const ink = { r: front.r * front.a + back.r * (1 - front.a), g: front.g * front.a + back.g * (1 - front.a), b: front.b * front.a + back.b * (1 - front.a) };
      rows.push({ el, selector: describe(el), text: own.slice(0, 36), ratio: cr(ink, back), size: cs.fontSize, color: cs.color });
    }
    rows.sort((a, b) => a.ratio - b.ratio);
    // The tokens a failing element resolves and the chain it sits in. They
    // are only worth carrying for a failure, so they are read there.
    for (const row of rows) {
      if (row.ratio >= 4.5) { delete row.el; continue }
      const el = row.el
      const cs = getComputedStyle(el)
      row.resolved = { sub: cs.getPropertyValue('--sub').trim(), secondary: cs.getPropertyValue('--lr-text-secondary').trim(), link: cs.getPropertyValue('--lr-text-link').trim() }
      row.chain = []
      for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
        const s = getComputedStyle(n)
        row.chain.push(n.tagName.toLowerCase() + '.' + String(n.className || '').trim().split(/\s+/).slice(0, 2).join('.') + ' theme=' + (n.getAttribute('data-theme') || '-') + ' color=' + s.color + ' bg=' + s.backgroundColor)
        if (row.chain.length >= 4) break
      }
      delete row.el
    }
    // The placeholder of the composer is text as well, and a sweep of text
    // nodes cannot see it, so it is measured on its own.
    let placeholder = null;
    const field = document.querySelector('textarea.alpha2-composer-input, input.alpha2-composer-input');
    if (field) {
      const cs = getComputedStyle(field, '::placeholder');
      const front = parse(cs.color);
      if (front) {
        const back = bg(field);
        const ink = { r: front.r * front.a + back.r * (1 - front.a), g: front.g * front.a + back.g * (1 - front.a), b: front.b * front.a + back.b * (1 - front.a) };
        placeholder = { color: cs.color, ratio: cr(ink, back) };
      }
    }
    return {
      scope: __SCOPE__, found: true, total: rows.length,
      below: rows.filter(row => row.ratio < 4.5).length, worst: rows.slice(0, 12), placeholder,
      // The theme and the tokens the measurement was taken in, so a reading
      // that does not belong to the theme it claims can be seen.
      theme: document.documentElement.dataset.theme || null,
      tokenSecondary: getComputedStyle(document.documentElement).getPropertyValue('--lr-text-secondary').trim(),
      tokenLink: getComputedStyle(document.documentElement).getPropertyValue('--lr-text-link').trim(),
    };
  })()`
  const measureContrast = async scope => {
    const code = textContrastProbeCode.replace(/__SCOPE__/g, JSON.stringify(scope))
    return evalJson(code)
  }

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

  // The entry state: an environment that admits no Agent at all. This is
  // the first answer of a fresh install, so it has to be auditable too: the
  // guide takes the place of the composer, and it never offers a composer
  // that cannot send.
  const entryProbeCode = `(() => {
    const doc = document.documentElement;
    const entry = document.querySelector('.workbench-entry');
    const heading = entry ? entry.querySelector('.entry-inner h1') : null;
    const actions = [...document.querySelectorAll('.entry-connect-actions button')]
      .map(b => (b.textContent || '').trim());
    const cards = [...document.querySelectorAll('.entry-actions button')]
      .map(b => { const span = b.querySelector('span'); return span && span.childNodes[0] ? span.childNodes[0].textContent.trim() : ''; })
      .filter(Boolean);
    const primary = document.querySelector('.entry-connect-actions .primary');
    const bodyText = document.body.innerText || '';
    const terms = ['ACP', 'PID', 'Runtime ID', 'strictMediumVerified', 'SQLite', 'fixture', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN'];
    return {
      theme: doc.dataset.theme || 'dark',
      overflowX: doc.scrollWidth > doc.clientWidth,
      entryPresent: !!entry,
      heading: heading ? heading.textContent.trim() : null,
      actions,
      cards,
      composerPresent: !!document.querySelector('#home-agent'),
      primaryText: primary ? (primary.textContent || '').trim() : null,
      primaryVisible: primary ? primary.getBoundingClientRect().width > 0 && primary.getBoundingClientRect().height > 0 : false,
      leakedTerms: terms.filter(t => bodyText.includes(t)),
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

  // The search palette advertises its keys on screen, so they have to work:
  // the arrows move the selection, Escape closes and gives the focus back,
  // Enter opens the session that is selected.
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.alpha2-side-actions-row button')].find(x => (x.textContent || '').includes('搜索'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.session-search', 'search')
  const selected = () => evalJson(`(document.querySelector('.session-search [role="option"][aria-selected="true"]')?.textContent || '').trim().slice(0, 24)`)
  const kbSearch = { first: await selected() }
  await pressKey('ArrowDown', 'ArrowDown', 40)
  await sleep(220)
  kbSearch.second = await selected()
  await pressKey('ArrowUp', 'ArrowUp', 38)
  await sleep(220)
  kbSearch.third = await selected()
  await pressKey('Escape', 'Escape', 27)
  await sleep(320)
  kbSearch.closed = !(await evalJson(`Boolean(document.querySelector('.session-search'))`))
  kbSearch.focusReturned = await evalJson(`document.activeElement ? (document.activeElement.getAttribute('aria-label') || document.activeElement.tagName) : null`)
  assert.ok(kbSearch.first, 'the palette shows a selected session')
  assert.notEqual(kbSearch.second, kbSearch.first, 'the arrow key moves the selection')
  assert.equal(kbSearch.third, kbSearch.first, 'the arrow key moves back')
  assert.equal(kbSearch.closed, true, 'Escape closes the palette')
  assert.ok(kbSearch.focusReturned && kbSearch.focusReturned !== 'BODY',
    'Escape gives the focus back to a control, not to nothing')
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.alpha2-side-actions-row button')].find(x => (x.textContent || '').includes('搜索'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.session-search', 'search')
  await pressKey('Enter', 'Enter', 13, 0, '\r')
  await sleep(900)
  kbSearch.opened = await evalJson(`Boolean(document.querySelector('.alpha2-stream'))`)
  assert.equal(kbSearch.opened, true, 'Enter opens the selected session')
  report.checks.searchKeyboard = kbSearch

  // The answer with formulas has to arrive typeset, not as source: the
  // fixture carries an inline and a display formula, and neither the TeX
  // source nor a dollar sign may be left in what a reader sees.
  await send('Page.navigate', { url: origin + '/harness/index.html?math=1&view=session' })
  await waitForSelector('.alpha2-stream', 'math session')
  await sleep(900)
  report.checks.formula = await evalJson(`(() => {
    const stream = document.querySelector('.alpha2-stream');
    const text = stream ? stream.innerText : '';
    const math = stream ? [...stream.querySelectorAll('.katex')].map(k => k.innerText || '') : [];
    return {
      katex: stream ? stream.querySelectorAll('.katex').length : 0,
      display: stream ? stream.querySelectorAll('.katex-display').length : 0,
      sourceLeft: text.includes('\\hat{\\beta}'),
      dollarsLeft: (text.match(/\\$/g) || []).length,
      mathDollars: math.reduce((sum, value) => sum + value.split('$').length - 1, 0),
      moneyVisible: text.includes('$12,000-$15,000') && text.includes('$250'),
    };
  })()`)
  await snap('10-formula-dark-1440')
  assert.ok(report.checks.formula.katex > 0, 'a formula is typeset')
  assert.ok(report.checks.formula.display >= 1, 'a display formula is a block of its own')
  assert.equal(report.checks.formula.sourceLeft, false, 'the TeX source does not reach the reader')
  assert.equal(report.checks.formula.mathDollars, 0, 'no dollar sign is left in the typeset formulas')
  assert.equal(report.checks.formula.moneyVisible, true, 'the amounts keep their dollar signs')

  // The reading position: read up into a long conversation, leave it, and
  // come back. You have to be where you left off, not at the newest
  // message, and not at the top either.
  await setSize(800, 560)
  await send('Page.navigate', { url: origin + '/harness/index.html?turns=40' })
  await waitForSelector('#home-agent', 'home')
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.session-leaf button, .alpha2-session-row')].find(x => (x.textContent || '').includes('梳理 Alpha.2'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.alpha2-stream', 'long session')
  await sleep(1200)
  const read = () => evalJson(`(() => {
    const pane = document.querySelector('.alpha2-stream');
    if (!pane) return { found: false };
    const limit = Math.max(0, pane.scrollHeight - pane.clientHeight);
    return {
      found: true, top: Math.round(pane.scrollTop), limit: Math.round(limit), atBottom: limit - pane.scrollTop < 64,
      title: (document.querySelector('.alpha2-topbar-title')?.textContent || '').trim(),
      turns: pane.querySelectorAll('.alpha2-msg').length,
    };
  })()`)
  const left = await evalJson(`(() => {
    const pane = document.querySelector('.alpha2-stream');
    if (!pane) return { found: false };
    const limit = Math.max(0, pane.scrollHeight - pane.clientHeight);
    pane.scrollTop = Math.floor(limit / 2);
    return { found: true, limit: Math.round(limit) };
  })()`)
  // A scroll event is delivered with a painted frame. A headless page that
  // paints none would never tell the app where the reader is, and the
  // position would silently be lost. Ask for a frame before reading.
  await send('Page.captureScreenshot', { format: 'png' })
  await sleep(400)
  const reading = await read()
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.alpha2-side-actions-row button, nav.workbench-links button')].find(x => (x.textContent || '').includes('新建会话'));
    if (b) b.click();
    return !!b;
  })()`)
  await sleep(800)
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.session-leaf button, .alpha2-session-row')].find(x => (x.textContent || '').includes('梳理 Alpha.2'));
    if (b) b.click();
    return !!b;
  })()`)
  await sleep(1400)
  const back = await read()
  report.checks.readingPosition = { left, reading, back }
  console.log('  reading position', JSON.stringify({ left, reading, back }))
  assert.equal(left.found, true, 'the conversation pane is there')
  assert.ok(left.limit > 200, 'the conversation is long enough to scroll')
  assert.equal(back.found, true, 'the conversation came back')
  assert.ok(Math.abs(back.top - reading.top) <= 2, `the reading position is restored (${back.top} vs ${reading.top})`)
  assert.equal(back.atBottom, false, 'it does not jump back to the newest message')
  await snap('11-reading-position-800')

  // The ported AGY topology, on its own page. It has to be readable in
  // both themes, its keyboard path has to work, and a narrow window must
  // not break it.
  for (const theme of ['dark', 'light']) {
    await send('Page.navigate', { url: origin + '/harness/oss-topology.html?theme=' + theme })
    await waitForSelector('.wf-topo-node', 'oss topology')
    await sleep(1400)
    report.checks['ossTopology' + theme] = await measureContrast('.wf-topo-wrap')
    await snap('12-oss-topology-' + theme + '-1440')
  }
  // The keyboard path: a chip takes the focus and Enter selects the node.
  const chipBefore = await evalJson(`(document.querySelector('.wf-topo-chip[aria-pressed="true"]')?.textContent || '').trim().slice(0, 24)`)
  await evalJson(`(() => {
    const chips = [...document.querySelectorAll('.wf-topo-chip')];
    const next = chips.find(chip => chip.getAttribute('aria-pressed') !== 'true');
    if (next) next.focus();
    return !!next;
  })()`)
  await pressKey('Enter', 'Enter', 13, 0, '\r')
  await sleep(500)
  const chipAfter = await evalJson(`(document.querySelector('.wf-topo-chip[aria-pressed="true"]')?.textContent || '').trim().slice(0, 24)`)
  report.checks.ossTopologyKeyboard = { chipBefore, chipAfter }
  assert.notEqual(chipAfter, chipBefore, 'the keyboard path selects a node')
  // A narrow window: the graph and its chips have to stay inside.
  await setSize(800, 560)
  await sleep(700)
  report.checks.ossTopologyNarrow = await evalJson(layoutProbeCode)
  await snap('13-oss-topology-narrow-800')
  // Back to the shell: the steps that follow work on the app, not on the
  // preview page.
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  await sleep(600)

  // An answer has to be takeable away: the prose as it reads, a formula as
  // its source. The laid out glyphs of a formula cannot be pasted into
  // anything, so the copy has to hand back the source instead.
  await send('Page.navigate', { url: origin + '/harness/index.html?math=1&turns=3' })
  await waitForSelector('#home-agent', 'home')
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.session-leaf button, .alpha2-session-row')].find(x => (x.textContent || '').includes('梳理 Alpha.2'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.alpha2-message', 'answer')
  await sleep(1400)
  report.checks.answerCopy = await evalJson(`(() => {
    const bodies = [...document.querySelectorAll('.alpha2-message-body')];
    const withMath = bodies.find(b => b.querySelector('.katex'));
    const buttons = [...document.querySelectorAll('.alpha2-message-copy')];
    return {
      found: !!withMath,
      copyButtons: buttons.length,
      label: buttons[0] ? buttons[0].getAttribute('aria-label') : null,
      formulaCount: withMath ? withMath.querySelectorAll('.katex').length : 0,
    };
  })()`)
  // Clicking it has to say so. The clipboard wants a real gesture, so the
  // button is focused and Enter is pressed — a synthetic click would be
  // refused by the clipboard and the check would prove nothing.
  await evalJson(`(() => {
    const b = document.querySelector('.alpha2-message-copy');
    if (b) b.focus();
    return !!b;
  })()`)
  await pressKey('Enter', 'Enter', 13, 0, '\r')
  await sleep(600)
  report.checks.answerCopy.copied = await evalJson(`(document.querySelector('.alpha2-message-copy')?.getAttribute('aria-label') || null)`)
  await snap('14-answer-copy-1440')
  // A long formula must not push the transcript sideways. The narrow window
  // is where a formula that does not fit would show.
  await setSize(800, 560)
  await sleep(700)
  report.checks.longFormula = await evalJson(`(() => {
    const pane = document.querySelector('.alpha2-stream');
    const widest = [...document.querySelectorAll('.alpha2-message-body .katex')]
      .map(k => k.getBoundingClientRect().width)
      .reduce((a, b) => Math.max(a, b), 0);
    return {
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      paneOverflow: pane ? pane.scrollWidth > pane.clientWidth + 1 : false,
      widestFormula: Math.round(widest),
    };
  })()`)
  await snap('15-long-formula-800')
  assert.equal(report.checks.longFormula.overflowX, false, 'a long formula does not widen the window')
  assert.equal(report.checks.longFormula.paneOverflow, false, 'a long formula does not widen the transcript')
  assert.equal(report.checks.answerCopy.found, true, 'the answer with a formula is there')
  assert.ok(report.checks.answerCopy.copyButtons > 0, 'an answer offers a copy')
  assert.ok(report.checks.answerCopy.formulaCount > 0, 'the answer carries a formula')
  assert.equal(report.checks.answerCopy.label, '复制这条回复')
  assert.equal(report.checks.answerCopy.copied, '已复制这条回复', 'copying says so')

  // The everyday path: write, send, read, take away. This is the flow a
  // person runs all day, so it is a check and not a hope: the answer has to
  // arrive, the turn has to settle into a state that is true, and the answer
  // has to be copyable.
  await setSize(1440, 900)
  await send('Page.navigate', { url: origin + '/harness/index.html' })
  await waitForSelector('#home-agent', 'home')
  // The path is run inside an open session. Sending from the home surface
  // asks the host for a new session first, and the fixture has no session
  // to create — that step needs the real client, and is recorded as such.
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.session-leaf button, .alpha2-session-row')].find(x => (x.textContent || '').includes('梳理 Alpha.2'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.alpha2-message', 'session')
  await sleep(900)
  const before = await evalJson(`document.querySelectorAll('.alpha2-message').length`)
  await evalJson(`(() => {
    const field = document.querySelector('textarea.alpha2-composer-input');
    if (!field) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(field, '把回归的闭式解写成公式');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  await sleep(400)
  const sent = await evalJson(`(() => { const b = document.querySelector('.alpha2-send'); if (b && !b.disabled) { b.click(); return true } return false })()`)
  await sleep(2600)
  const after = await evalJson(`(() => {
    const msgs = [...document.querySelectorAll('.alpha2-message')];
    const last = msgs[msgs.length - 1];
    return {
      count: msgs.length,
      lastText: last ? (last.innerText || '').trim().slice(0, 60) : null,
      copyable: !!document.querySelector('.alpha2-message-copy'),
      stillStreaming: !!document.querySelector('.alpha2-stop'),
      unsent: !!document.querySelector('.alpha2-message.is-not-sent'),
      sent: [...document.querySelectorAll('.alpha2-message-tag')].map(t => (t.textContent || '').trim()),
    };
  })()`)
  report.checks.everydayPath = { before, sent, after }
  console.log('  everyday path', JSON.stringify(report.checks.everydayPath))
  await snap('16-everyday-path-1440')
  assert.equal(report.checks.everydayPath.sent, true, 'the send button is usable')
  assert.ok(report.checks.everydayPath.after.count > report.checks.everydayPath.before, 'the answer arrives')
  assert.equal(report.checks.everydayPath.after.stillStreaming, false, 'the turn settles')
  assert.equal(report.checks.everydayPath.after.unsent, false, 'the answer is not left as unsent')
  assert.equal(report.checks.everydayPath.after.copyable, true, 'the answer can be taken away')
  assert.equal(report.checks.everydayPath.after.sent.length, 0, 'a settled answer carries no state tag')
  assert.ok(
    (report.checks.everydayPath.after.lastText || '').includes('这是 Alpha.2 统一工作台返回的示例回复。'),
    'the answer on screen is the answer that was sent')

  // The interface comes back after a restart: the session that was open is
  // the session that opens again.
  await setSize(1440, 900)
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&project=1' })
  await waitForSelector('.alpha2-stream', 'session')
  await sleep(1200)
  const beforeRestart = await evalJson(`(document.querySelector('.alpha2-topbar-title')?.textContent || '').trim()`)
  await send('Page.reload', {})
  await waitForSelector('.alpha2-stream', 'session again')
  await sleep(1500)
  const afterRestart = await evalJson(`(document.querySelector('.alpha2-topbar-title')?.textContent || '').trim()`)
  report.checks.restoredAfterRestart = { beforeRestart, afterRestart }
  assert.ok(beforeRestart, 'a session is open')
  assert.equal(afterRestart, beforeRestart, 'the same session is open again after a restart')

  // A preview conversation comes back after a restart too. The host reports
  // no current session (?free=1), so the shell has to restore it from its
  // own hint — the path a session of no project takes.
  await send('Page.navigate', { url: origin + '/harness/index.html?view=session&free=1&project=' })
  await waitForSelector('#home-agent', 'home')
  await sleep(700)
  await evalJson(`(() => {
    const b = [...document.querySelectorAll('.session-leaf button, .alpha2-session-row')].find(x => (x.textContent || '').includes('DeepSeek Harness'));
    if (b) b.click();
    return !!b;
  })()`)
  await waitForSelector('.alpha2-stream', 'preview session')
  await sleep(1200)
  const previewBefore = await evalJson(`(document.querySelector('.alpha2-topbar-title')?.textContent || '').trim()`)
  await send('Page.reload', {})
  await waitForSelector('.alpha2-stream', 'preview session again')
  await sleep(1600)
  const previewAfter = await evalJson(`(document.querySelector('.alpha2-topbar-title')?.textContent || '').trim()`)
  report.checks.restoredPreview = { previewBefore, previewAfter }
  assert.ok(previewBefore, 'a preview conversation is open')
  assert.equal(previewAfter, previewBefore, 'the preview conversation comes back after a restart')

  // 3. Settings general check
  await setTheme('dark')
  await evalJson(`document.querySelector('#agent-dock-profile')?.click()`)
  await sleep(150)
  await evalJson(`document.querySelector('.alpha2-dock-profile-settings')?.click()`)
  await sleep(220)
  report.checks.settingsGeneralDark = await evalJson(layoutProbeCode)
  report.checks.contrastSettingsDark = await measureContrast('.alpha2-settings-body')
  await snap('05-settings-general-dark-1440')
  await setTheme('light')
  report.checks.settingsGeneralLight = await evalJson(layoutProbeCode)
  report.checks.contrastSettingsLight = await measureContrast('.alpha2-settings-body')
  await snap('05b-settings-general-light-1440')
  await setTheme('dark')

  // 4. The entry state of a fresh install: no Agent is admitted, so the
  //    guide answers instead of the composer.
  await setTheme('dark')
  await setSize(1440, 900)
  await send('Page.navigate', { url: `${origin}/harness/index.html?agents=blocked` })
  let entryReady = false
  for (let i = 0; i < 80; i++) {
    try {
      const ok = await evalJson(`Boolean(document.querySelector('.workbench-entry'))`)
      if (ok) { entryReady = true; break }
    } catch (err) {
      if (!String(err).includes('navigated or closed')) throw err
    }
    await sleep(150)
  }
  assert.equal(entryReady, true, 'The entry state did not render on /harness/index.html?agents=blocked')
  report.checks.entryStateDark = await evalJson(entryProbeCode)
  await snap('06-entry-state-dark-1440')
  await setTheme('light')
  report.checks.entryStateLight = await evalJson(entryProbeCode)
  await snap('07-entry-state-light-1440')

  // 5. The text a person reads for a long time, measured in both
  //    themes. The light theme was never measured for contrast before, and
  //    a theme that is easy on the eyes is not the same as a theme that can
  //    be read.
  const readingSurfaces = [
    { name: 'home', url: '/harness/index.html', ready: '#home-agent', scope: '.alpha2-home' },
    { name: 'session', url: '/harness/index.html?view=session&turns=14', ready: '.alpha2-stream', scope: '.alpha2-stream' },
  ]
  await setSize(1440, 900)
  let readingShot = 8
  for (const surface of readingSurfaces) {
    await send('Page.navigate', { url: origin + surface.url })
    await waitForSelector(surface.ready, surface.name)
    await setTheme('dark')
    const key = surface.name[0].toUpperCase() + surface.name.slice(1)
    report.checks['contrast' + key + 'Dark'] = await measureContrast(surface.scope)
    await setTheme('light')
    report.checks['contrast' + key + 'Light'] = await measureContrast(surface.scope)
    await snap('0' + readingShot + '-' + surface.name + '-light-1440')
    readingShot += 1
    await setTheme('dark')
  }

  // 6. The rest of the workbench surfaces. Each one is opened the way a
  //    person opens it, and its text is measured in both themes.
  const workbenchSurfaces = [
    {
      name: 'inbox',
      url: '/harness/index.html',
      open: `(() => { const b = [...document.querySelectorAll('.alpha2-side-actions-row button')].find(x => x.textContent.includes('收件箱')); if (b) b.click(); return !!b })()`,
      ready: '.alpha2-overlay',
      scope: '.alpha2-palette',
    },
    {
      name: 'quota',
      open: `(() => { const b = [...document.querySelectorAll('nav.workbench-links button')].find(x => x.getAttribute('aria-label') === '额度中心'); if (b) b.click(); return !!b })()`,
      ready: '.quota-dialog',
      scope: '.quota-dialog',
    },
    {
      name: 'resources',
      open: `(() => { const b = [...document.querySelectorAll('nav.workbench-links button')].find(x => x.getAttribute('aria-label') === '本机资源'); if (b) b.click(); return !!b })()`,
      ready: '.local-resources',
      scope: '.local-resources',
    },
    {
      name: 'agents',
      open: `(() => { const b = [...document.querySelectorAll('nav.workbench-links button')].find(x => x.getAttribute('aria-label') === 'Agent 与账户'); if (b) b.click(); return !!b })()`,
      ready: '.agent-account-card',
      scope: '.alpha2-content',
    },
    {
      name: 'activity',
      url: '/harness/index.html?view=session',
      open: `(() => { const b = document.querySelector('.alpha2-activity-pill'); if (b) b.click(); return !!b })()`,
      ready: '.alpha2-drawer',
      scope: '.alpha2-drawer',
    },
    {
      name: 'search',
      url: '/harness/index.html?view=session',
      open: `(() => { const b = [...document.querySelectorAll('.alpha2-side-actions-row button')].find(x => x.textContent.includes('搜索')); if (b) b.click(); return !!b })()`,
      ready: '.session-search',
      scope: '.session-search',
    },
    {
      name: 'organization',
      url: '/harness/index.html?view=session',
      open: `(() => { const b = document.querySelector('.session-leaf button[aria-label^="管理会话"]'); if (b) b.click(); return !!b })()`,
      ready: 'dialog.session-organization',
      scope: '.session-organization',
    },
    {
      name: 'workflow',
      open: `(async () => { if (!document.querySelector('.workflow-panel')) { const b = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' }); if (!b) return false; b.click(); await new Promise(r => setTimeout(r, 700)); } const toggle = document.querySelector('.workflow-panel .wf-toggle'); if (!toggle) return false; if (toggle.getAttribute('aria-expanded') !== 'true') { toggle.click(); await new Promise(r => setTimeout(r, 800)); } return true; })()`,
      ready: '.workflow-panel .wf-toggle[aria-expanded="true"]',
      scope: '.workflow-panel',
    },
    {
      name: 'workflowScale',
      url: '/harness/index.html?workflow_scale=32',
      // The scaled fixture fills the flow of one saved workflow, so the run
      // view of that workflow is what carries the scale. The library on
      // its own looks the same at any scale.
      open: `(async () => { if (!document.querySelector('.workflow-panel')) { const b = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' }); if (!b) return false; b.click(); await new Promise(r => setTimeout(r, 700)); } const toggle = document.querySelector('.workflow-panel .wf-toggle'); if (!toggle) return false; if (toggle.getAttribute('aria-expanded') !== 'true') { toggle.click(); await new Promise(r => setTimeout(r, 800)); } const row = [...document.querySelectorAll('.workflow-panel .lr-row')].find(x => ((x.querySelector('strong') || {}).textContent || '').includes('通用交付')); if (row) { row.click(); await new Promise(r => setTimeout(r, 1200)); } return true; })()`,
      ready: '.workflow-panel .wf-columns',
      scope: '.workflow-panel',
    },
    {
      name: 'macProject',
      url: '/harness/index.html?host=mac',
      open: `(async () => { const b = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' }); if (!b) return false; b.click(); await new Promise(r => setTimeout(r, 1000)); return true; })()`,
      ready: '.human-terminal',
      scope: '.alpha2-project-panel',
    },
    {
      name: 'macTerminal',
      url: '/harness/index.html?host=mac',
      open: `(async () => { const b = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' }); if (!b) return false; b.click(); await new Promise(r => setTimeout(r, 1000)); const t = document.querySelector('.human-terminal-toggle'); if (t && t.getAttribute('aria-expanded') !== 'true') { t.click(); await new Promise(r => setTimeout(r, 1000)); } return true; })()`,
      ready: '.human-terminal',
      scope: '.human-terminal',
    },
    {
      name: 'macRepository',
      url: '/harness/index.html?host=mac',
      open: `(async () => { const b = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' }); if (!b) return false; b.click(); await new Promise(r => setTimeout(r, 1000)); return true; })()`,
      ready: '.project-repository',
      scope: '.project-repository',
    },
    {
      name: 'settingsSecurity',
      url: '/harness/index.html',
      open: `(async () => {\n  const profile = document.querySelector('#agent-dock-profile');\n  if (!profile) return false;\n  profile.click();\n  await new Promise(r => setTimeout(r, 450));\n  const settings = document.querySelector('.alpha2-dock-profile-settings');\n  if (!settings) return false;\n  settings.click();\n  await new Promise(r => setTimeout(r, 700));\n  const tab = [...document.querySelectorAll('.alpha2-settings-nav button')].find(b => ((b.querySelector('span') || {}).textContent || '').trim() === "安全与权限");\n  if (!tab) return false;\n  tab.click();\n  await new Promise(r => setTimeout(r, 700));\n  return true;\n})()`,
      ready: '.alpha2-settings-body',
      scope: '.alpha2-settings-body',
    },
    {
      name: 'settingsDiagnostics',
      url: '/harness/index.html',
      open: `(async () => {\n  const profile = document.querySelector('#agent-dock-profile');\n  if (!profile) return false;\n  profile.click();\n  await new Promise(r => setTimeout(r, 450));\n  const settings = document.querySelector('.alpha2-dock-profile-settings');\n  if (!settings) return false;\n  settings.click();\n  await new Promise(r => setTimeout(r, 700));\n  const tab = [...document.querySelectorAll('.alpha2-settings-nav button')].find(b => ((b.querySelector('span') || {}).textContent || '').trim() === "诊断（开发者）");\n  if (!tab) return false;\n  tab.click();\n  await new Promise(r => setTimeout(r, 700));\n  return true;\n})()`,
      ready: '.alpha2-settings-body',
      scope: '.alpha2-settings-body',
    },
    {
      name: 'macResources',
      url: '/harness/index.html?host=mac',
      open: `(async () => {\n  const b = [...document.querySelectorAll('nav.workbench-links button')].find(x => x.getAttribute('aria-label') === '本机资源');\n  if (!b) return false;\n  b.click();\n  await new Promise(r => setTimeout(r, 1100));\n  return true;\n})()`,
      ready: '.local-resources',
      scope: '.local-resources',
    },
    {
      name: 'localWorkbench',
      url: '/harness/index.html?agents=blocked',
      open: `(async () => {\n  const skip = [...document.querySelectorAll('.entry-connect-actions button')].find(x => (x.textContent || '').includes('暂时跳过'));\n  if (!skip) return false;\n  skip.click();\n  await new Promise(r => setTimeout(r, 900));\n  return true;\n})()`,
      ready: '.entry-local',
      scope: '.workbench-entry',
    },
    {
      name: 'relay',
      url: '/harness/index.html',
      open: `(async () => {\n  const project = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' });\n  if (!project) return false;\n  project.click();\n  await new Promise(r => setTimeout(r, 1000));\n  const toggle = document.querySelector('.workflow-panel .wf-toggle');\n  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') { toggle.click(); await new Promise(r => setTimeout(r, 900)); }\n  const relay = [...document.querySelectorAll('.workflow-panel button')].find(b => (b.textContent || '').includes('任务接续卡'));\n  if (!relay) return false;\n  relay.click();\n  await new Promise(r => setTimeout(r, 1100));\n  return true;\n})()`,
      ready: 'section[aria-label="任务接续卡"]',
      scope: '.workflow-panel',
    },
    {
      name: 'stopReview',
      url: '/harness/index.html',
      open: `(async () => {\n  const project = [...document.querySelectorAll('.alpha2-project-row')].find(x => { const t = x.getAttribute('title'); return t && t !== '独立会话' });\n  if (!project) return false;\n  project.click();\n  await new Promise(r => setTimeout(r, 1000));\n  const toggle = document.querySelector('.workflow-panel .wf-toggle');\n  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') { toggle.click(); await new Promise(r => setTimeout(r, 900)); }\n  const row = [...document.querySelectorAll('.workflow-panel .lr-row')].find(x => ((x.querySelector('strong') || {}).textContent || '').includes('通用交付'));\n  if (!row) return false;\n  row.click();\n  await new Promise(r => setTimeout(r, 1400));\n  const stop = [...document.querySelectorAll('.workflow-panel button')].find(b => (b.textContent || '').trim() === '停止工作流');\n  if (!stop || stop.disabled) return false;\n  stop.click();\n  await new Promise(r => setTimeout(r, 700));\n  return true;\n})()`,
      ready: '.workflow-panel .wf-note.wf-stack',
      scope: '.workflow-panel',
    },
    {
      name: 'engineering',
      url: '/harness/index.html?view=session',
      ready: '.alpha2-stream',
      open: `(() => { const b = [...document.querySelectorAll('.alpha2-topbar-right button')].find(x => x.textContent.includes('工程')); if (b) b.click(); return !!b })()`,
      scope: '.eng-panel',
    },
  ]
  for (const surface of workbenchSurfaces) {
    const key = surface.name[0].toUpperCase() + surface.name.slice(1)
    for (const theme of ['dark', 'light']) {
      const themeKey = theme[0].toUpperCase() + theme.slice(1)
      if (surface.url) {
        await send('Page.navigate', { url: origin + surface.url })
        await sleep(2200)
      }
      await setTheme(theme)
      const opened = await evalJson(surface.open)
      if (!opened) {
        report.checks['contrast' + key + themeKey] = { scope: surface.scope, found: false, opened: false, total: 0, below: 0 }
        continue
      }
      await waitForSelector(surface.ready, surface.name)
      // A surface that reads its own list needs a moment before its text
      // is on the page.
      await sleep(700)
      report.checks['contrast' + key + themeKey] = await measureContrast(surface.scope)
      if (theme === 'light') await snap('contrast-' + surface.name + '-light-1440')
      await pressKey('Escape', 'Escape', 27)
      await sleep(220)
    }
  }

  // The overlays are read at a narrow window too. A palette, a side panel
  // and a dialog are laid out against the window they open in, and the
  // narrow window is the one that squeezes them.
  const narrowNames = ['activity', 'search', 'organization', 'workflow', 'workflowScale', 'macProject']
  await setSize(800, 560)
  for (const name of narrowNames) {
    const surface = workbenchSurfaces.find(item => item.name === name)
    if (!surface) continue
    const key = surface.name[0].toUpperCase() + surface.name.slice(1)
    if (surface.url) {
      await send('Page.navigate', { url: origin + surface.url })
      await sleep(1500)
    }
    await setTheme('dark')
    const opened = await evalJson(surface.open)
    if (!opened) {
      report.checks['narrow' + key] = { opened: false, overflowX: false }
      continue
    }
    await waitForSelector(surface.ready, surface.name)
    await sleep(700)
    report.checks['narrow' + key] = { opened: true, ...await evalJson(layoutProbeCode) }
    await snap('narrow-' + surface.name + '-800')
    await pressKey('Escape', 'Escape', 27)
    await sleep(220)
  }

  assert.equal(report.consoleErrors.length, 0, `Console errors: ${report.consoleErrors.join('; ')}`)
  assert.equal(report.checks.homeDark1695.theme, 'dark')
  assert.equal(report.checks.homeDark1440.theme, 'dark')
  assert.equal(report.checks.homeDark800.theme, 'dark')
  assert.equal(report.checks.entryStateDark.theme, 'dark')
  assert.equal(report.checks.entryStateLight.theme, 'light')
  assert.equal(report.checks.homeDark1440.overflowX, false)
  assert.equal(report.checks.homeDark1440.sendRightDiff, 0)
  assert.equal(report.checks.homeDark800.overflowX, false)
  assert.equal(report.checks.homeDark800.sendRightDiff, 0)
  assert.equal(report.checks.settingsGeneralDark.staleCobalt, false)
  assert.equal(report.checks.entryStateDark.entryPresent, true, 'The entry state has to show the guide')
  assert.equal(report.checks.entryStateDark.composerPresent, false, 'The entry state must not offer a composer that cannot send')
  assert.equal(report.checks.entryStateDark.overflowX, false)
  assert.equal(report.checks.entryStateLight.overflowX, false)
  assert.deepEqual(report.checks.entryStateDark.leakedTerms, [])
  assert.deepEqual(report.checks.entryStateLight.leakedTerms, [])
  assert.match(report.checks.entryStateDark.primaryText, /连接 Agent/)
  assert.equal(report.checks.entryStateDark.primaryVisible, true)
  assert.deepEqual(report.checks.entryStateDark.cards, ['创建项目', '查找会话', '额度中心'])
  const contrastKeys = [
    'contrastHomeDark', 'contrastHomeLight', 'contrastSessionDark', 'contrastSessionLight',
    'contrastSettingsDark', 'contrastSettingsLight', 'contrastInboxDark', 'contrastInboxLight',
    'contrastQuotaDark', 'contrastQuotaLight', 'contrastResourcesDark', 'contrastResourcesLight',
    'contrastAgentsDark', 'contrastAgentsLight', 'contrastEngineeringDark', 'contrastEngineeringLight',
    'contrastWorkflowDark', 'contrastWorkflowLight', 'contrastWorkflowScaleDark', 'contrastWorkflowScaleLight',
    'contrastActivityDark', 'contrastActivityLight', 'contrastSearchDark', 'contrastSearchLight',
    'contrastMacProjectDark', 'contrastMacProjectLight', 'contrastMacTerminalDark', 'contrastMacTerminalLight',
    'contrastRelayDark', 'contrastRelayLight', 'contrastStopReviewDark', 'contrastStopReviewLight',
    'contrastLocalWorkbenchDark', 'contrastLocalWorkbenchLight',
    'contrastSettingsSecurityDark', 'contrastSettingsSecurityLight',
    'contrastSettingsDiagnosticsDark', 'contrastSettingsDiagnosticsLight',
    'contrastMacResourcesDark', 'contrastMacResourcesLight',
    'contrastMacRepositoryDark', 'contrastMacRepositoryLight',
    'contrastOrganizationDark', 'contrastOrganizationLight',
  ]
  for (const key of ['narrowActivity', 'narrowSearch', 'narrowOrganization', 'narrowWorkflow', 'narrowWorkflowScale', 'narrowMacProject']) {
    assert.equal(report.checks[key].opened, true, key + ': the surface did not open in a narrow window')
    assert.equal(report.checks[key].overflowX, false, key + ': the window overflows sideways')
  }
  for (const key of ['ossTopologydark', 'ossTopologylight']) {
    const reading = report.checks[key]
    assert.equal(reading.found, true, key + ': the topology did not render')
    assert.equal(reading.below, 0, key + ': text below 4.5:1 -> ' +
      JSON.stringify(reading.worst.filter(row => row.ratio < 4.5)))
  }
  assert.equal(report.checks.ossTopologyNarrow.overflowX, false, 'the topology overflows a narrow window sideways')
  for (const key of contrastKeys) {
    const reading = report.checks[key]
    assert.equal(reading.found, true, key + ': the reading surface was not on the page')
    assert.equal(reading.below, 0, key + ': text below 4.5:1 -> ' +
      JSON.stringify(reading.worst.filter(row => row.ratio < 4.5)))
    if (reading.placeholder) {
      assert.ok(reading.placeholder.ratio >= 4.5, key + ': the composer placeholder at ' +
        reading.placeholder.ratio + ':1 (' + reading.placeholder.color + ')')
    }
  }

  writeFileSync(path.join(outDir, 'audit-report.json'), JSON.stringify(report, null, 2))
  console.log(`WS03B_AUDIT_PASS out=${outDir} screenshots=${report.screenshots.length} consoleErrors=${report.consoleErrors.length} kbOptions=${kbBefore.portalOptions.length}`)
} finally {
  stop()
  await server.close()
}
