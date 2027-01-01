// scratch: what does the global header rule do to the energy card head?
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { createServer } = await import('vite')

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const port = 5211
const browserPath = process.env.LIBRAVION_CHECK_BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.next = 1
    this.pending = new Map()
    ws.onmessage = (ev) => {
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

const server = await createServer({
  root: desktopRoot,
  configLoader: 'native',
  logLevel: 'error',
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + port

const profile = mkdtempSync(path.join(tmpdir(), 'libravion-head-'))
const child = spawn(browserPath, [
  '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--force-device-scale-factor=1',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' })
const portFile = path.join(profile, 'DevToolsActivePort')
for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100)
let lines = []
for (let i = 0; i < 50; i++) {
  lines = readFileSync(portFile, 'utf8').split(/\r?\n/)
  if (lines.length >= 2 && lines[1]) break
  await sleep(100)
}
const client = await Cdp.connect('ws://127.0.0.1:' + lines[0] + lines[1])

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  const evalJson = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: origin + '/harness/universe.html?multiagent=1' })
  await sleep(2500)
  await evalJson("(function(){ var pod = document.querySelector('.uni-planet[data-agent=deepseek-harness]'); if (pod) { var r = pod.getBoundingClientRect(); var t = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2) || pod; ['pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(k){ t.dispatchEvent(new MouseEvent(k, {bubbles:true, cancelable:true, clientX:r.left+r.width/2, clientY:r.top+r.height/2})); }); } return true; })()")
  await sleep(1200)
  const measured = await evalJson("(function(){ function info(sel){ var n = document.querySelector(sel); if (!n) return null; var cs = getComputedStyle(n); var r = n.getBoundingClientRect(); return { sel: sel, bg: cs.backgroundColor, padRight: cs.paddingRight, borderBottom: cs.borderBottomWidth + ' ' + cs.borderBottomStyle + ' ' + cs.borderBottomColor, width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), text: (n.innerText||'').replace(/\\s+/g,' ').trim().slice(0,20) }; } var card = document.querySelector('.uni-energy'); var head = document.querySelector('.uni-energy-head'); var root = getComputedStyle(document.documentElement); return { head: info('.uni-energy-head'), card: info('.uni-energy'), titlebar: root.getPropertyValue('--lr-surface-titlebar').trim(), inset: root.getPropertyValue('--lr-surface-inset').trim(), headPadLeft: head ? getComputedStyle(head).paddingLeft : '', cardInner: card ? Math.round(card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight)) : 0, headRight: head ? Math.round(head.getBoundingClientRect().right) : 0 }; })()")
  console.log(JSON.stringify(measured, null, 2))
} finally {
  try { client.ws.close() } catch {}
  child.kill()
  for (let i = 0; i < 50 && existsSync(profile); i++) {
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  }
  await server.close()
}
