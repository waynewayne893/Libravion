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
      await send('Page.navigate', { url: origin + '/harness/index.html' })
      let ready = false
      for (let i = 0; i < 80; i++) {
        try {
          if (await evalJson("Boolean(document.querySelector('#home-agent'))")) { ready = true; break }
        } catch (err) {
          // The document may still be swapping; keep waiting for the shell.
        }
        await sleep(150)
      }
      if (!ready) throw new Error('App did not hydrate at ' + width + 'x' + height)
      await sleep(350)
      const probe = await evalJson(probeCode)
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      const file = width + 'x' + height + '_' + theme + '.png'
      writeFileSync(path.join(outDir, file), Buffer.from(data, 'base64'))
      report.shots.push({
        file,
        width, height, theme,
        probe,
        sha256: createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex'),
      })
    }
  }
  writeFileSync(path.join(outDir, 'visual-matrix.json'), JSON.stringify(report, null, 2))
  const bad = report.shots.filter(s => s.probe.overflowX || s.probe.dockOverlaps > 0 || s.probe.dockPaintedLabels > 0 || s.probe.leakedTerms.length)
  console.log('VISUAL_MATRIX shots=' + report.shots.length + ' problems=' + bad.length + ' consoleErrors=' + report.consoleErrors.length + ' out=' + outDir)
  for (const shot of report.shots) {
    console.log('  ' + shot.file + ' theme=' + shot.probe.theme + ' overflowX=' + shot.probe.overflowX +
      ' dockOverlaps=' + shot.probe.dockOverlaps + ' dockPaintedLabels=' + shot.probe.dockPaintedLabels +
      ' leaked=' + shot.probe.leakedTerms.length +
      ' headline=' + JSON.stringify(shot.probe.headline))
  }
  if (bad.length) process.exitCode = 1
} finally {
  stop()
  await server.close()
}

