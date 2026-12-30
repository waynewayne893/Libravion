// Dev-only engine-cost probe driver.
//
// Loads harness/perf-probe.html (the real <Desktop/> shell with a stubbed IPC
// layer and the shipped provider transport, so the shell connects and its
// one-second clock really starts) twice: once with the clock running and once
// with that clock suppressed. Both runs see the same view and the same data,
// so the difference is what the clock's own re-render costs in the engine.
//
//   node harness/perf-probe.mjs --out <dir> [--sample-ms 6000]
//
// The numbers come from the browser engine's own Performance metrics
// (scripting, style recalculation, layout). React 19 removed the Profiler
// timer from the regular react-dom build, so engine metrics are used instead
// of a React callback.
//
// Engine note: Chromium headless over CDP. NOT the native macOS WKWebView;
// native acceptance stays pending.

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
const outDir = path.resolve(argOf('out', path.join(tmpdir(), 'libravion-perf-probe-')))
const sampleMs = Number(argOf('sample-ms', '6000')) || 6000
const settleMs = Number(argOf('settle-ms', '2500')) || 2500
const repeat = Math.max(1, Number(argOf('repeat', '1')) || 1)
const perf = Math.max(0, Number(argOf('perf', '0')) || 0)
const turns = Math.max(0, Number(argOf('turns', '0')) || 0)
// The surface the probe measures. The conversation surface is the default,
// because a long conversation is what the shell re-renders every second.
const view = argOf('view', 'session')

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
const round = value => Math.round(value * 1000) / 1000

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
  const profile = mkdirSync(path.join(tmpdir(), 'libravion-perf-probe-'), { recursive: true })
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
  sampleMs,
  settleMs,
  perf,
  turns,
  view,
  consoleErrors: [],
  runs: [],
}

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Performance.enable')
  client.ws.addEventListener('message', ev => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      report.consoleErrors.push('exception: ' + (msg.params?.exceptionDetails?.text || 'unknown'))
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      report.consoleErrors.push('console.error')
    } else if (msg.method === 'Log.entryAdded') {
      const entry = msg.params?.entry
      if (entry && entry.level === 'error' && !String(entry.url || '').includes('favicon')) {
        report.consoleErrors.push('log: ' + entry.text + ' ' + (entry.url || ''))
      }
    }
  })
  const evalJson = async expression => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) {
      throw new Error('Eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'unknown'))
    }
    return res.result.value
  }
  const metrics = async () => {
    const res = await send('Performance.getMetrics')
    const map = {}
    for (const metric of res.metrics) map[metric.name] = metric.value
    return map
  }
  const delta = (before, after, name) => round((after[name] ?? 0) - (before[name] ?? 0))

  for (let pass = 0; pass < repeat; pass += 1) {
   for (const clock of ['off', 'on']) {
    const url = origin + '/harness/perf-probe.html?transport=provider&clock=' + clock +
      (view === 'session' ? '&view=session' : '') +
      (perf > 0 ? '&perf=' + perf : '') + (turns > 0 ? '&turns=' + turns : '')
    await send('Page.navigate', { url })
    let ready = false
    let lastError = ''
    for (let i = 0; i < 160; i++) {
      try {
        const seen = await evalJson("({ mounted: !!(window.__perf && window.__perf.mounted), shell: !!document.querySelector('.alpha2'), transport: window.__harness ? window.__harness.transport() : null, href: location.href })")
        if (seen && seen.mounted && seen.shell && seen.transport && seen.transport.connected) { ready = true; break }
        lastError = 'seen=' + JSON.stringify(seen)
      } catch (err) { lastError = 'eval: ' + String(err).slice(0, 200) }
      await sleep(150)
    }
    if (!ready) {
      let detail = ''
      try { detail = await evalJson("(document.body.innerText || '').slice(0, 300)") } catch (err) { detail = 'unreadable' }
      throw new Error('The shell did not connect (clock=' + clock + ') · consoleErrors=' +
        JSON.stringify(report.consoleErrors.slice(0, 6)) +
        ' · body=' + JSON.stringify(detail) + ' · last=' + lastError)
    }

    await sleep(settleMs)
    const suppressed = await evalJson("window.__perf.suppressedIntervals")
    const domNodes = await evalJson("document.querySelectorAll('*').length")
    const before = await metrics()
    await sleep(sampleMs)
    const after = await metrics()

    const seconds = sampleMs / 1000
    const scriptDelta = delta(before, after, 'ScriptDuration')
    const layoutDelta = delta(before, after, 'LayoutDuration')
    const recalcDelta = delta(before, after, 'RecalcStyleDuration')
    const taskDelta = delta(before, after, 'TaskDuration')
    report.runs.push({
      pass,
      clock,
      perf,
      turns,
      view,
      sampleMs,
      suppressedIntervals: suppressed,
      domNodes,
      scriptDurationSeconds: scriptDelta,
      layoutDurationSeconds: layoutDelta,
      recalcStyleDurationSeconds: recalcDelta,
      taskDurationSeconds: taskDelta,
      layoutCount: delta(before, after, 'LayoutCount'),
      recalcStyleCount: delta(before, after, 'RecalcStyleCount'),
      scriptMsPerSecond: round((scriptDelta * 1000) / seconds),
      recalcStyleMsPerSecond: round((recalcDelta * 1000) / seconds),
      taskMsPerSecond: round((taskDelta * 1000) / seconds),
    })
   }
  }

  // The clock cost is the difference between the two runs of the same round.
  // The median over the rounds is reported: a single pair is too small to
  // separate the signal from the engine's own noise.
  const median = values => {
    if (!values.length) return 0
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
  }
  const costs = []
  for (let pass = 0; pass < repeat; pass += 1) {
    const off = report.runs.find(run => run.pass === pass && run.clock === 'off')
    const on = report.runs.find(run => run.pass === pass && run.clock === 'on')
    costs.push({
      pass,
      scriptMsPerSecond: round(on.scriptMsPerSecond - off.scriptMsPerSecond),
      recalcStyleMsPerSecond: round(on.recalcStyleMsPerSecond - off.recalcStyleMsPerSecond),
      taskMsPerSecond: round(on.taskMsPerSecond - off.taskMsPerSecond),
    })
  }
  report.clockCost = {
    rounds: costs,
    medianScriptMsPerSecond: round(median(costs.map(cost => cost.scriptMsPerSecond))),
    medianRecalcStyleMsPerSecond: round(median(costs.map(cost => cost.recalcStyleMsPerSecond))),
    medianTaskMsPerSecond: round(median(costs.map(cost => cost.taskMsPerSecond))),
  }

  writeFileSync(path.join(outDir, 'perf-probe.json'), JSON.stringify(report, null, 2))
  for (const run of report.runs) {
    console.log('PERF_PROBE clock=' + run.clock +
      ' scriptMsPerSecond=' + run.scriptMsPerSecond +
      ' recalcStyleMsPerSecond=' + run.recalcStyleMsPerSecond +
      ' taskMsPerSecond=' + run.taskMsPerSecond +
      ' domNodes=' + run.domNodes +
      ' suppressedIntervals=' + run.suppressedIntervals)
  }
  console.log('PERF_PROBE clockCost medianScriptMsPerSecond=' + report.clockCost.medianScriptMsPerSecond +
    ' medianTaskMsPerSecond=' + report.clockCost.medianTaskMsPerSecond +
    ' rounds=' + JSON.stringify(costs.map(cost => cost.scriptMsPerSecond)) +
    ' consoleErrors=' + report.consoleErrors.length +
    ' out=' + outDir)
  if (report.consoleErrors.length) {
    console.error('console errors: ' + JSON.stringify(report.consoleErrors.slice(0, 6)))
    process.exitCode = 1
  }
  const intercepted = report.runs.filter(run => run.clock === 'off')
    .every(run => run.suppressedIntervals >= 1)
  if (!intercepted) {
    console.error('the one-second clock was not intercepted; the A/B baseline is not comparable')
    process.exitCode = 1
  }
} finally {
  stop()
  await server.close()
}
