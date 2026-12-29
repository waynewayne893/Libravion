// Dev-only visual acceptance matrix for the Meridian Atelier upgrade.
//
// Renders the real desktop shell (the same /harness/index.html the WS-03B
// audit uses) in headless Chromium and records, for every requested window
// width and both themes:
//
//   * a screenshot,
//   * the measured overflow of the document and of the shell,
//   * whether any two controls in the bottom Agent dock overlap,
//   * whether engineering terms leaked into the visible copy.
//
// The theme is set through the app's own preference key, so the screenshot
// shows the shipped theme switch, not a stylesheet override.
//
//   node harness/visual-matrix.mjs --out <dir> [--sizes 1440x900,1280x800,900x700]
//
// Engine note: Chromium headless over CDP. This is NOT the native macOS
// WKWebView and NOT WebView2; native acceptance stays pending.

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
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
const outDir = path.resolve(argOf('out', path.join(tmpdir(), 'libravion-visual-matrix-')))
// The surface the matrix captures. The home surface keeps the delivered
// baseline; the session surface opens a real conversation.
const view = argOf('view', 'home')
// The state the shell is in. The default harness reports a connected Agent.
// 'firstrun' reports an environment that admits no Agent at all, and 'mac'
// reports the macOS host, whose admission gate has its own user copy.
const state = argOf('state', 'default')
// The length of the conversation. The turns belong to the selected session,
// the only session the host reports turns for.
const turns = Math.max(0, Number(argOf('turns', '0')) || 0)
const sizes = argOf('sizes', '1440x900,1280x800,900x700').split(',')
  .map(item => item.split('x').map(Number))
  .filter(([w, h]) => Number.isFinite(w) && Number.isFinite(h))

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
  const profile = mkdirSync(path.join(tmpdir(), 'libravion-visual-matrix-'), { recursive: true })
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

const probeCode = `(() => {
  const doc = document.documentElement
  const chips = [...document.querySelectorAll('.alpha2-agent-chip')].map(el => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  })
  let overlaps = 0
  for (let i = 0; i < chips.length; i++) {
    for (let j = i + 1; j < chips.length; j++) {
      const a = chips[i], b = chips[j]
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlaps++
    }
  }
  const labels = [...document.querySelectorAll('.alpha2-agent-chip .dock-agent-label')]
    .map(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, w: r.width } })
  const paintedLabels = labels.filter(item => item.w > 4)
  const shell = document.querySelector('.alpha2')
  const terms = ['ACP', 'PID', 'Runtime ID', 'strictMediumVerified', 'SQLite', 'fixture', 'policy=null']
  const text = document.body.innerText || ''
  return {
    theme: doc.dataset.theme || 'dark',
    overflowX: doc.scrollWidth > doc.clientWidth,
    overflowY: doc.scrollHeight > doc.clientHeight,
    scrollW: doc.scrollWidth,
    clientW: doc.clientWidth,
    shellOverflowX: shell ? shell.scrollWidth > shell.clientWidth : null,
    dockOverlaps: overlaps,
    dockPaintedLabels: paintedLabels.length,
    dockLabelWidth: paintedLabels.length ? Math.round(Math.max(...paintedLabels.map(item => item.w))) : 0,
    leakedTerms: terms.filter(term => text.includes(term)),
    headline: document.querySelector('.alpha2-home-head h1')?.textContent?.trim() || null,
    entryTitle: document.querySelector('.alpha2 .entry-inner h1')?.textContent?.trim() || null,
    composer: !!document.querySelector('#home-agent'),
    agentChipLabel: document.querySelector('#home-agent')?.getAttribute('aria-label') || null,
    sendDisabled: document.querySelector('.alpha2-send')?.disabled ?? null,
    sendTitle: document.querySelector('.alpha2-send')?.getAttribute('title') || null,
    sessionOpen: !!document.querySelector('.alpha2-session'),
    messageCount: document.querySelectorAll('.alpha2-message').length,
    // The scroll panes have to be reachable by the keyboard in every engine.
    // Whether a scroll container can take the focus is an engine decision, so
    // the fact is measured here and compared with the native matrix. The
    // focus is restored right away, so the screenshot is not taken from a
    // focused pane.
    panes: (() => {
      const out = {}
      for (const [name, selector] of [['conversation', '.alpha2-stream'], ['rail', '.alpha2-side-scroll'], ['activity', '.alpha2-drawer-body']]) {
        const el = document.querySelector(selector)
        if (!el) { out[name] = null; continue }
        const restore = document.activeElement
        let takesFocus = false
        try {
          el.focus({ preventScroll: true })
          takesFocus = document.activeElement === el
        } catch (error) {
          takesFocus = false
        }
        if (document.activeElement === el) {
          if (restore && restore !== el && restore !== document.body && typeof restore.focus === 'function') {
            restore.focus({ preventScroll: true })
          } else {
            el.blur()
          }
        }
        out[name] = {
          tabIndex: el.tabIndex,
          role: el.getAttribute('role'),
          label: el.getAttribute('aria-label'),
          scrollable: el.scrollHeight > el.clientHeight + 1,
          takesFocus: takesFocus,
        }
      }
      return out
    })(),
  }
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
  view,
  turns,
  sizes,
  shots: [],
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
      report.consoleErrors.push('console.error')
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
    for (const theme of ['dark', 'light']) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: 'try { localStorage.setItem("libravion.theme", "' + theme + '") } catch (e) {}',
      })
      const query = []
      if (view === 'session') query.push('view=session')
      if (state === 'firstrun') query.push('agents=blocked')
      if (state === 'mac') query.push('host=mac')
      if (turns > 0) query.push('turns=' + turns)
      await send('Page.navigate', {
        url: origin + '/harness/index.html' + (query.length ? '?' + query.join('&') : ''),
      })
      let ready = false
      for (let i = 0; i < 80; i++) {
        try {
          // The shell is ready when the workspace root is mounted. The
          // composer is a separate question: the home shows the entry
          // surface until an Agent is connected.
          // The shell is ready when the workspace root is mounted. The
          // session surface also has to be open, or the matrix would
          // photograph the home surface again.
          const surface = await evalJson(
            "Boolean(document.querySelector('.alpha2')) && " +
            (view === 'session' ? "Boolean(document.querySelector('.alpha2-session'))" : "true"),
          )
          if (surface) { ready = true; break }
        } catch (err) {
          // The document may still be swapping; keep waiting for the shell.
        }
        await sleep(150)
      }
      if (!ready) {
        // Report why the shell did not come up instead of a bare timeout.
        let detail = ''
        try {
          detail = await evalJson("(document.body.innerText || '').slice(0, 400)")
        } catch (err) {
          detail = 'body unreadable: ' + String(err)
        }
        throw new Error('App did not hydrate at ' + width + 'x' + height +
          ' · consoleErrors=' + JSON.stringify(report.consoleErrors.slice(0, 5)) +
          ' · body=' + JSON.stringify(detail))
      }
      await sleep(350)
      const probe = await evalJson(probeCode)
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      const file = width + 'x' + height + '_' + theme + '.png'
      writeFileSync(path.join(outDir, file), Buffer.from(data, 'base64'))
      report.shots.push({
        file,
        width, height, theme,
        view,
        state,
        turns,
        probe,
        sha256: createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex'),
      })
    }
  }
  writeFileSync(path.join(outDir, 'visual-matrix.json'), JSON.stringify(report, null, 2))
  // The first-run surface has no composer; every other home state has one.
  const bad = report.shots.filter(s => s.probe.overflowX || s.probe.dockOverlaps > 0 ||
    s.probe.dockPaintedLabels > 0 || s.probe.leakedTerms.length ||
    // The shot has to carry the theme it was asked for, otherwise the
    // evidence of one theme is filed under the name of the other.
    s.probe.theme !== s.theme ||
    (s.view === 'home' && s.probe.composer !== (s.state !== 'firstrun')))
  console.log('VISUAL_MATRIX shots=' + report.shots.length + ' problems=' + bad.length + ' consoleErrors=' + report.consoleErrors.length + ' out=' + outDir)
  for (const shot of report.shots) {
    console.log('  ' + shot.file + ' theme=' + shot.probe.theme + ' overflowX=' + shot.probe.overflowX +
      ' dockOverlaps=' + shot.probe.dockOverlaps + ' dockPaintedLabels=' + shot.probe.dockPaintedLabels +
      ' leaked=' + shot.probe.leakedTerms.length +
      ' headline=' + JSON.stringify(shot.probe.headline) +
      ' state=' + shot.state + ' composer=' + shot.probe.composer)
  }
  if (bad.length) process.exitCode = 1
} finally {
  stop()
  await server.close()
}
