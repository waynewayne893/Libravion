#!/usr/bin/env node
// Independent Chromium overflow probe for MAC-WK-002.
// Measures document/dock/strip geometry at five widths. Does not modify candidate files.
// Run from apps/desktop so Vite HTML proxy resolution matches the repo harness.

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
const outDir = path.resolve(arg('out', path.join(tmpdir(), 'qa-layout-out')))
const label = arg('label', 'run')
const sizes = (arg('sizes', '800x560,1024x768,1280x800,1440x900,1512x895')).split(',').map(item => {
  const [width, height] = item.split('x').map(Number)
  return { width, height }
})

function findBrowser() {
  const candidates = [
    process.env.LIBRAVION_CHECK_BROWSER,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error('Chrome not found')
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
  const profile = mkdtempSync(path.join(tmpdir(), 'qa-layout-chrome-'))
  const child = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--window-size=1512,895', 'about:blank',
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
    try { rmSync(profile, { recursive: true, force: true }) } catch {}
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
const report = { label, origin, browser: null, sizes: [] }

try {
  report.browser = (await client.send('Browser.getVersion')).product
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  const evalJson = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  await send('Page.navigate', { url: `${origin}/harness/index.html` })
  let ready = false
  for (let i = 0; i < 80; i++) {
    try {
      if (await evalJson(`Boolean(document.querySelector('.alpha2-agent-chip'))`)) { ready = true; break }
    } catch (err) {
      if (!String(err).includes('navigated or closed')) throw err
    }
    await sleep(150)
  }
  if (!ready) throw new Error('Harness did not hydrate agent chips')

  const measure = `(() => {
    const doc = document.documentElement
    const dock = document.querySelector('.alpha2-agent-dock, footer.alpha2-agent-dock, .alpha2-dock')
    const strip = document.querySelector('.alpha2-agent-strip')
    const chips = [...document.querySelectorAll('.alpha2-agent-chip')]
    const chipBox = chips[0] ? chips[0].getBoundingClientRect() : null
    const last = chips.at(-1) ? chips.at(-1).getBoundingClientRect() : null
    return {
      innerWidth: window.innerWidth,
      clientWidth: doc.clientWidth,
      scrollWidth: doc.scrollWidth,
      overflowX: doc.scrollWidth - doc.clientWidth,
      dockClient: dock ? dock.clientWidth : null,
      dockScroll: dock ? dock.scrollWidth : null,
      dockOverflow: dock ? dock.scrollWidth - dock.clientWidth : null,
      stripWidth: strip ? Math.round(strip.getBoundingClientRect().width) : null,
      chipCount: chips.length,
      chipWidth: chipBox ? Math.round(chipBox.width) : null,
      lastChipRight: last ? Math.round(last.right) : null,
      lastChipClipped: last ? last.right > window.innerWidth + 0.5 : null,
    }
  })()`

  for (const size of sizes) {
    await send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false })
    await sleep(220)
    const m = await evalJson(measure)
    report.sizes.push({ requested: size, ...m })
  }
  writeFileSync(path.join(outDir, `${label}.json`), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally {
  stop()
  await server.close()
}
