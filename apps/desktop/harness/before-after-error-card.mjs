// Before and after, as pictures.
//
// The error card fix is the one a reviewer may want to backport, so the
// delivery record needs the two states side by side. This script captures
// them: the surface as it behaves now, and the same surface with the one
// line that brings the card into view removed.
//
// The source is restored in a finally block and verified byte for byte, so
// a run that fails halfway cannot leave the product patched.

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
const sourcePath = path.join(desktopRoot, 'src', 'UnifiedSessionView.tsx')
const original = readFileSync(sourcePath, 'utf8')
const BRING_INTO_VIEW = "    exitNotice.current?.scrollIntoView?.({ block: 'nearest' })"
const PATCHED = "    // fault injection: the card is left where it is"
assert.ok(original.includes(BRING_INTO_VIEW), 'the fix is not where this script expects it')

const args = process.argv.slice(2)
const outFlag = args.indexOf('--out')
const outDir = outFlag >= 0 && args[outFlag + 1]
  ? path.resolve(args[outFlag + 1])
  : mkdtempSync(path.join(tmpdir(), 'libravion-before-after-'))
mkdirSync(outDir, { recursive: true })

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

async function launch() {
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-before-after-'))
  const child = spawn(process.env.LIBRAVION_CHECK_BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=1',
    '--window-size=1024,768', 'about:blank',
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
  const stop = () => {
    try { client.ws.close() } catch {}
    child.kill()
    for (let i = 0; i < 50 && existsSync(profile); i++) {
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
    }
  }
  return { client, stop }
}

async function capture(name) {
  const server = await createServer({
    root: desktopRoot,
    configLoader: 'native',
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  })
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const { client, stop } = await launch()
  try {
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => client.send(m, p, sessionId)
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false })
    const evalJson = async expr => {
      const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
      if (res.exceptionDetails) throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
      return res.result.value
    }
    await send('Page.navigate', { url: origin + '/harness/index.html?view=session&turns=40' })
    for (let i = 0; i < 80; i++) {
      if (await evalJson('Boolean(document.querySelector(".alpha2-stream"))')) break
      await sleep(150)
    }
    await sleep(1500)
    // The reader is reading older messages.
    await evalJson('(() => { const p = document.querySelector(".alpha2-stream"); if (!p) return false; const room = Math.max(0, p.scrollHeight - p.clientHeight); p.scrollTop = Math.floor(room / 3); return true })()')
    await send('Page.captureScreenshot', { format: 'png' })
    await sleep(400)
    const reading = await evalJson('(() => { const p = document.querySelector(".alpha2-stream"); return p ? Math.round(p.scrollTop) : -1 })()')
    // The local process exits.
    await evalJson('(() => { try { return String(window.__harness.exitProcess(1)) } catch (error) { return "error" } })()')
    await sleep(1600)
    const card = await evalJson('(() => { const c = document.querySelector(".alpha2-inline-error"); const p = document.querySelector(".alpha2-stream"); if (!c || !p) return { present: false }; const r = c.getBoundingClientRect(); const s = p.getBoundingClientRect(); return { present: true, top: Math.round(r.top), bottom: Math.round(r.bottom), paneTop: Math.round(s.top), paneBottom: Math.round(s.bottom), visible: r.height > 0 && r.top < s.bottom && r.bottom > s.top, text: (c.innerText || "").trim().slice(0, 40) } })()')
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, name + '.png'), Buffer.from(data, 'base64'))
    return { reading, card }
  } finally {
    stop()
    await server.close()
  }
}

const report = { generatedAt: new Date().toISOString(), shots: [] }
try {
  writeFileSync(sourcePath, original)
  report.shots.push({ state: 'after', ...await capture('after-error-card-in-view') })
  writeFileSync(sourcePath, original.replace(BRING_INTO_VIEW, PATCHED))
  report.shots.push({ state: 'before', ...await capture('before-error-card-out-of-view') })
} finally {
  writeFileSync(sourcePath, original)
  const restored = readFileSync(sourcePath, 'utf8')
  assert.equal(restored, original, 'the source was not restored')
}
writeFileSync(path.join(outDir, 'before-after-report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 1))
const after = report.shots.find(shot => shot.state === 'after')
const before = report.shots.find(shot => shot.state === 'before')
assert.equal(after.card.visible, true, 'after: the card is in view')
assert.equal(before.card.visible, false, 'before: the card is out of view')
console.log('before/after captured in ' + outDir)
