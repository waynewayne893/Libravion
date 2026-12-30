// Dev-only computed-style probe.
//
// Renders harness/style-probe.html (a static fixture carrying the shipped
// class names) and records the full computed style of every probe element,
// for both themes and for the hover and focus-within states. A change to the
// cascade therefore shows up as a diff, not as a screenshot.
//
//   node harness/css-cascade-probe.mjs --out <dir>
//
// Engine note: Chromium headless over CDP. This is NOT the native macOS
// WKWebView; native acceptance stays pending.

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopRoot = path.resolve(here, '..')
const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf('--' + name)
  return index === -1 ? fallback : args[index + 1]
}
const outDir = path.resolve(argOf('out', path.join(tmpdir(), 'libravion-css-probe-')))
const sizes = argOf('sizes', '1440x900,900x700').split(',').map(item => item.split('x').map(Number))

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
  const profile = mkdirSync(path.join(tmpdir(), 'libravion-css-probe-'), { recursive: true })
  const child = spawn(findBrowser(), [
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
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  }
  return { client, stop }
}

// Every element the probe reads, and the state it is read in.
const PROBE_SELECTORS = [
  '.alpha2', '.alpha2-sidebar', '.alpha2-side-scroll', '.alpha2-session-row.is-active',
  '.alpha2-session-title', '.alpha2-project-row.is-active', '.alpha2-side-actions-row',
  '.control-chip', '.alpha2-topbar', '.alpha2-topbar-left', '.alpha2-topbar-title',
  '.alpha2-topbar-right', '.alpha2-dock-profile-settings', '.alpha2-dock-profile-settings kbd',
  '.alpha2-drawer', '.alpha2-drawer-body', '.alpha2-drawer .control-link',
  '.alpha2-activity-risk', '.alpha2-home', '.alpha2-home-inner', '.alpha2-home-head',
  '.alpha2-home-head h1', '.alpha2-home-mark', '.alpha2-quick-grid', '.alpha2-quick-card',
  '.alpha2-quick-card strong', '.alpha2-composer', '.alpha2-composer-input', '.alpha2-send',
  '.alpha2-dock-profile-panel', '.alpha2-dock-profile-account', '.alpha2-dock-profile-email',
  '.alpha2-settings', '.alpha2-settings-nav', '.alpha2-settings-nav button.is-active',
  '.alpha2-diagnostics', '.alpha2-diag-section', '.alpha2-diag-grid', '.alpha2-diag-box',
  '.alpha2-message-body', '.alpha2-context-preview', '.alpha2-context-preview pre',
  '.software-update', '.software-update-row', '.software-update-release-head',
  '.software-update-install-row', '.software-update-rollback', '.software-update-confirm',
  '.software-update-eyebrow', '.software-update-channels .control-chip.is-active',
  '.mac-agent-account', '.agent-account-head', '.agent-account-toolbar',
  '.mac-agent-account .agent-account-notice',
  '.mac-package-guide', '.mac-package-guide p', '.mac-package-guide summary',
  '.eng-panel', '.eng-tool', '.eng-approval',
  '.execution-visibility', '.execution-visibility__heading',
  '.execution-visibility dl > div', '.execution-visibility dd', '.execution-visibility__seq',
  '.local-resources', '.local-resource-header', '.local-resource-filters',
  '.local-resource-filters button', '.local-resource-search', '.local-resource-list',
  '.local-resource-list li', '.local-resource-list summary', '.local-resource-list .local-mark',
  '.local-resource-details', '.local-resource-scope', '.local-resource-scope summary',
  '.local-resource-scope p', '.local-resource-project', '.local-project-choices',
  '.local-mcp-preview', '.local-public-preview',
  '.native', '.native .crumb', '.library',
  '.pc-dialog', '.pc-head', '.pc-open', '.pc-detach', '.pc-row-tools',
  '.project-git', '.pg-row', '.pg-new',
  '.legacy h3', '.legacy > button', '.picker', '.tabs .active', '.badge', '.mark',
  '.projects', '.projects button', '.metrics', '.metrics button',
  '.activity', '.agent-line',
]

const snapshotCode = selectors => `(() => {
  const dump = el => {
    const cs = getComputedStyle(el)
    const out = {}
    for (let i = 0; i < cs.length; i++) { const k = cs[i]; out[k] = cs.getPropertyValue(k) }
    return out
  }
  const result = { root: dump(document.documentElement), body: dump(document.body), nodes: {} }
  for (const selector of ${JSON.stringify(selectors)}) {
    const found = [...document.querySelectorAll(selector)]
    result.nodes[selector] = found.map(dump)
  }
  result.states = {
    quickCardHover: !!document.querySelector('.alpha2-quick-card')?.matches(':hover'),
    composerFocusWithin: !!document.querySelector('.alpha2-composer')?.matches(':focus-within'),
  }
  return result
})()`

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
  engine: 'Chromium headless over CDP (NOT the native macOS WKWebView)',
  browser: (await client.send('Browser.getVersion')).product,
  platform: process.platform,
  sizes,
  snapshots: [],
  consoleErrors: [],
}

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  client.ws.addEventListener('message', ev => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      report.consoleErrors.push('exception: ' + (msg.params?.exceptionDetails?.text || 'unknown'))
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      report.consoleErrors.push('console.error')
    } else if (msg.method === 'Log.entryAdded') {
      const entry = msg.params?.entry
      if (entry && entry.level === 'error') report.consoleErrors.push('log: ' + entry.text + ' ' + (entry.url || ''))
    }
  })
  const evalJson = async expression => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) {
      throw new Error('Eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'unknown'))
    }
    return res.result.value
  }

  for (const [width, height] of sizes) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    for (const theme of ['dark', 'light']) {
      await send('Page.navigate', { url: origin + '/harness/style-probe.html' })
      let ready = false
      let lastError = ''
      for (let i = 0; i < 80; i++) {
        try {
          const seen = await evalJson("({ probes: document.querySelectorAll('[data-probe]').length, card: !!document.querySelector('.alpha2-quick-card'), href: location.href })")
          if (seen && seen.card) { ready = true; break }
          lastError = 'seen=' + JSON.stringify(seen)
        } catch (err) { lastError = 'eval: ' + String(err).slice(0, 200) }
        await sleep(150)
      }
      if (!ready) {
        let detail = ''
        try { detail = await evalJson("(document.body.innerText || '').slice(0, 300)") } catch (err) { detail = 'unreadable' }
        throw new Error('Probe fixture did not render at ' + width + 'x' + height +
          ' · consoleErrors=' + JSON.stringify(report.consoleErrors.slice(0, 6)) +
          ' · body=' + JSON.stringify(detail) + ' · last=' + lastError)
      }
      await evalJson("document.documentElement.dataset.theme = " + JSON.stringify(theme))
      await sleep(250)

      const base = await evalJson(snapshotCode(PROBE_SELECTORS))

      // Hover state: a real pointer move over the quick card.
      const box = await evalJson("(() => { const el = document.querySelector('.alpha2-quick-card'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()")
      if (box) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', clickCount: 0 })
        await sleep(200)
      }
      const hover = await evalJson(snapshotCode(PROBE_SELECTORS))

      // Focus-within state: the composer input takes the focus.
      await evalJson("document.querySelector('.alpha2-composer-input')?.focus()")
      await sleep(200)
      const focus = await evalJson(snapshotCode(PROBE_SELECTORS))

      report.snapshots.push({ width, height, theme, base, hover, focus })
    }
  }

  writeFileSync(path.join(outDir, 'css-cascade-probe.json'), JSON.stringify(report, null, 2))
  const states = report.snapshots.flatMap(s => [s.base.states, s.hover.states, s.focus.states])
  const hoverSeen = states.some(s => s.quickCardHover)
  const focusSeen = states.some(s => s.composerFocusWithin)
  console.log('CSS_CASCADE_PROBE snapshots=' + report.snapshots.length +
    ' hoverSeen=' + hoverSeen + ' focusSeen=' + focusSeen +
    ' consoleErrors=' + report.consoleErrors.length + ' out=' + outDir)
  if (!hoverSeen || !focusSeen) {
    console.error('the probe did not reach the hover or the focus-within state')
    process.exitCode = 1
  }
} finally {
  stop()
  await server.close()
}
