// Dev-only render-cost probe.
//
// Renders the real <Desktop/> shell through the repository's own React test
// renderer, with the same Tauri IPC fixture the connection tests use, and
// measures what one whole-tree re-render costs.
//
//   node harness/render-cost-probe.mjs --out <dir> [--sessions 60] [--renders 24]
//
// The shell's one-second clock is suppressed during the measurement, so the
// numbers are the cost of a re-render alone. The application under test is
// unchanged; only the measurement harness is.
//
// Engine note: Node plus react-test-renderer. NOT a browser and NOT the
// native macOS WKWebView. Native acceptance stays pending.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { transportFixture } from '../test/providerFixture.mjs'
import { closeComponentServer, loadDesktopModule, React, TestRenderer, act } from '../test/componentHarness.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf('--' + name)
  return index === -1 ? fallback : args[index + 1]
}
const outDir = path.resolve(argOf('out', path.join(process.cwd(), '.render-cost')))
const sessionCount = Number(argOf('sessions', '60')) || 60
const turnsPerSession = Number(argOf('turns', '6')) || 6
const renderCount = Number(argOf('renders', '24')) || 24
// The length of one answer. A real answer is a few kilobytes, and the
// conversation surface scans every answer for control markup on every render,
// so the text length decides what a long conversation really costs.
const replyChars = Number(argOf('reply-chars', '2000')) || 2000
// The surface the probe measures. The session surface is the default: the
// conversation is what the shell re-renders every second. The home surface
// is kept for the comparison against the earlier list measurement.
const view = argOf('view', 'session')

// The shell keeps a one-second clock once a runtime is connected. It is not
// part of the measurement, so the interval is suppressed.
let suppressedIntervals = 0
const realSetInterval = globalThis.setInterval
globalThis.setInterval = (handler, timeout, ...rest) => {
  if (timeout === 1000) {
    suppressedIntervals += 1
    return 0
  }
  return realSetInterval(handler, timeout, ...rest)
}

globalThis.window = globalThis
globalThis.innerWidth = 1280
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}
globalThis.document = { documentElement: { dataset: {} }, title: '' }

const modelSpec = {
  id: 'gpt-fixture', model: 'gpt-fixture', displayName: 'GPT Fixture',
  reasoningCapability: 'supported',
  supportedReasoningEfforts: [{ value: 'high', description: 'High' }],
  defaultReasoningEffort: 'high',
}

const sessions = Array.from({ length: sessionCount }, (_, index) => ({
  id: index + 1, name: '会话 ' + (index + 1), projectId: 1,
}))
// The workspace store reports the turns of the selected session only
// (src-tauri/src/store.rs). The probe follows the host, so the session list
// carries no turns of its own and the conversation holds the turns of the
// selected session. An earlier version of this probe put every session's
// turns into the ledger, which rendered a conversation the host can never
// produce.
const selected = sessions[0]
const answer = '这是一段用于测量的较长回答内容，模拟真实会话中一条 KB 量级的回复。'
const longReply = head => head + answer.repeat(Math.max(1, Math.ceil(replyChars / answer.length)))
const turns = []
for (let t = 0; t < turnsPerSession; t += 1) {
  turns.push({
    id: selected.id * 100 + t,
    prompt: '提示 ' + selected.id + '-' + t,
    reply: longReply('回复 ' + selected.id + '-' + t + ' '),
    model: 'gpt-fixture', requestedEffort: 'high', effectiveEffort: 'high',
    runtimeId: 'rt-probe-1', requestId: 'req-probe-' + selected.id + '-' + t,
    threadId: 'thread-probe-1', turnId: 'turn-probe-' + selected.id + '-' + t,
    state: 'completed',
  })
}
const workspace = {
  projects: [{ id: 1, name: '探针项目' }],
  sessions, resources: [], project: 1, session: 1, turns,
}
// The host always reports the session directory
// (src-tauri/src/session_lifecycle.rs), and the shell reads it to decide
// which surface to open. A probe without it measured the home surface.
if (view === 'session') {
  workspace.sessionDirectory = sessions.map(row => ({
    id: row.id, name: row.name, projectId: 1, archived: false,
    lifecycleRevision: 1, turnCount: row.id === 1 ? turns.length : 0,
    needsReview: false, lifecycleBlocked: false,
  }))
}

const previewAgent = (label, connected) => ({
  label, connected, blocked: false, reason: null, runtime: null, transport: null, hello: null,
  jobActive: null, connecting: false, lastError: null, safeToStart: false, autoReconnectUsed: false,
  manualDisconnect: false, next: null,
  install: { available: false, detail: 'probe' },
  quota: { status: 'unknown', detail: '', buckets: [] },
})
const previewSnapshot = () => ({
  schema: 1, mode: 'persistent-preview', autoStartDone: true, productionAdmission: false, autoDispatch: false,
  strongIsolation: false, stopConfirmed: false, storeError: null,
  agents: { dsh: previewAgent('DeepSeek Harness', false), antigravity: previewAgent('Antigravity', false) },
  sessions: [],
})

let connectCalls = 0
let activeRuntime = 'rt-probe-1'
let seq = 0
let connectEvents = null
const emit = (kind, extra = {}) => {
  if (!connectEvents) return
  connectEvents.onmessage({
    version: 1, runtimeId: activeRuntime, seq: ++seq, kind,
    sessionId: null, requestId: null, threadId: null, turnId: null, data: null, ...extra,
  })
}

globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    ;[cmd, args] = transportFixture(cmd, args)
    if (cmd === 'workspace') return workspace
    if (cmd === 'harness_capabilities') {
      return {
        version: 1,
        profiles: [
          { profile: 'chatOnly', available: true },
          { profile: 'engineeringReadOnly', available: false },
          { profile: 'controlledWorkspaceWrite', available: false },
          { profile: 'controlledToolExecution', available: false },
        ],
        nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
        cancelActiveTurn: true, strictMediumVerified: false,
      }
    }
    if (cmd === 'adapter') return { executable: 'C:/probe/codex.exe', warning: null, blocked: false }
    if (cmd === 'connect') {
      connectCalls += 1
      activeRuntime = 'rt-probe-' + connectCalls
      seq = 0
      connectEvents = args.events
      emit('runtime.connecting')
      emit('process.started', { data: { pid: 4300 + connectCalls, host: null, child: null, contained: true } })
      emit('connection.initialized')
      emit('runtime.ready')
      return { runtimeId: activeRuntime, epoch: connectCalls, models: [modelSpec] }
    }
    if (cmd === 'provider_access') return { noProvider: false, starts: { codex: 0, dsh: 0, antigravity: 0 } }
    if (cmd === 'disconnect') return null
    if (cmd === 'send_text') return null
    if (cmd === 'cancel_turn') return null
    if (cmd === 'native_preview_request') return previewSnapshot()
    throw new Error('unhandled Tauri command in the render-cost probe: ' + cmd)
  },
  transformCallback: () => 1,
  unregisterCallback: () => {},
}

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
const { createActivityState } = await loadDesktopModule('/src/runtime.ts')
const { deriveSessions } = await loadDesktopModule('/src/sessionDerivation.ts')

const tick = async (ms = 10) => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}
const waitFor = async (predicate, label) => {
  for (let i = 0; i < 400; i += 1) {
    if (predicate()) return
    await tick(5)
  }
  throw new Error('timed out waiting for ' + label)
}

const report = {
  generatedAt: new Date().toISOString(),
  engine: 'Node + react-test-renderer (NOT a browser, NOT the native macOS WKWebView)',
  platform: process.platform,
  node: process.version,
  sessionCount,
  turnsPerSession,
  turnCount: turns.length,
  messageCount: turns.length * 2,
  replyChars,
  view,
  renderCount,
  suppressedIntervals,
}

let renderer = null
try {
  const mountStart = performance.now()
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  report.mountMs = Math.round((performance.now() - mountStart) * 1000) / 1000

  await waitFor(() => connectCalls === 1, 'the startup connection')
  await tick(120)

  report.elementCount = renderer.root.findAll(() => true).length

  // Did the conversation rows survive a whole-shell re-render? The shell
  // rebuilds the capability manifest on every clock tick, so a row that is
  // rendered again is a row whose memo did not hold.
  const messageRows = () => renderer.root.findAll(node =>
    node.type === 'article' && typeof node.props.className === 'string' &&
    node.props.className.includes('alpha2-message'))
  const rowsBefore = messageRows().map(node => node.props)
  await act(async () => { renderer.update(React.createElement(Desktop)) })
  const rowsAfter = messageRows().map(node => node.props)
  let rowsKept = 0
  for (let i = 0; i < Math.min(rowsBefore.length, rowsAfter.length); i += 1) {
    if (rowsBefore[i] === rowsAfter[i]) rowsKept += 1
  }
  report.messageRows = rowsBefore.length
  report.messageRowsKept = rowsKept

  // The cost of the derivation the shell used to redo on every clock tick.
  const derivationInput = {
    codexSessions: sessions, codexTurns: turns, selectedSessionId: 1,
    activityState: createActivityState(), codexBusy: false, submittingSessionId: null,
    projectId: 1, previewSnapshot: null, previewStream: null, previewTimings: [],
    activityOrigin: null, codexIssues: {},
  }
  for (let i = 0; i < 5; i += 1) deriveSessions(derivationInput, Date.now())
  const derivationSamples = []
  for (let i = 0; i < 50; i += 1) {
    const start = performance.now()
    deriveSessions(derivationInput, Date.now())
    derivationSamples.push(performance.now() - start)
  }
  const derivationSorted = [...derivationSamples].sort((a, b) => a - b)
  report.derivationMsPerCall = {
    median: Math.round(derivationSorted[Math.floor(derivationSorted.length / 2)] * 1000) / 1000,
    min: Math.round(derivationSorted[0] * 1000) / 1000,
    max: Math.round(derivationSorted[derivationSorted.length - 1] * 1000) / 1000,
  }

  const samples = []
  for (let i = 0; i < renderCount; i += 1) {
    const start = performance.now()
    await act(async () => { renderer.update(React.createElement(Desktop)) })
    samples.push(performance.now() - start)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  report.rerenderMs = {
    count: samples.length,
    median: Math.round(median * 1000) / 1000,
    min: Math.round(sorted[0] * 1000) / 1000,
    max: Math.round(sorted[sorted.length - 1] * 1000) / 1000,
    total: Math.round(samples.reduce((sum, value) => sum + value, 0) * 1000) / 1000,
  }
  report.secondsOfIdleCostPerSecond = Math.round((median / 1000) * 1000) / 1000

  mkdirSync(outDir, { recursive: true })
  writeFileSync(path.join(outDir, 'render-cost-probe.json'), JSON.stringify(report, null, 2))
  console.log('RENDER_COST_PROBE sessions=' + sessionCount +
    ' turns=' + turns.length +
    ' elements=' + report.elementCount +
    ' rowsKept=' + report.messageRowsKept + '/' + report.messageRows +
    ' mountMs=' + report.mountMs +
    ' rerenderMedianMs=' + report.rerenderMs.median +
    ' rerenderMinMs=' + report.rerenderMs.min +
    ' derivationMedianMs=' + report.derivationMsPerCall.median +
    ' out=' + outDir)
} finally {
  if (renderer) await act(async () => { renderer.unmount() })
  await closeComponentServer()
}
