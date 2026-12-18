import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, buttonByText, React, TestRenderer, act } from './componentHarness.mjs'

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

const sessionSnapshot = (session = 1) => ({
  projects: [],
  sessions: [{ id: 1, name: 'Session A' }, { id: 2, name: 'Session B' }],
  resources: [],
  project: null,
  session,
  turns: [],
})
let data = sessionSnapshot(1)
let connectCalls = 0
let disconnectCalls = 0
let sendCalls = 0
let activeRuntime = 'rt-auto-1'
let seq = 0
let connectEvents = null

function emit(kind, extra = {}) {
  connectEvents.onmessage({
    version: 1, runtimeId: activeRuntime, seq: ++seq, kind,
    sessionId: null, requestId: null, threadId: null, turnId: null, data: null, ...extra,
  })
}

const modelSpec = {
  id: 'gpt-fixture', model: 'gpt-fixture', displayName: 'GPT Fixture',
  reasoningCapability: 'supported',
  supportedReasoningEfforts: [{ value: 'high', description: 'High' }],
  defaultReasoningEffort: 'high',
}

function previewAgent(label) {
  return {
    label, connected: false, blocked: false, reason: null, runtime: null, transport: null, hello: null,
    jobActive: null, connecting: false, lastError: null, safeToStart: false, autoReconnectUsed: false,
    manualDisconnect: false, next: null,
    install: { available: false, detail: 'test' },
    quota: { status: 'unknown', detail: '', buckets: [] },
  }
}
const previewSnapshot = () => ({
  schema: 1, mode: 'persistent-preview', autoStartDone: true, productionAdmission: false, autoDispatch: false,
  strongIsolation: false, stopConfirmed: false, storeError: null,
  agents: { dsh: previewAgent('DeepSeek Harness'), antigravity: previewAgent('Antigravity') },
  sessions: [],
})
const previewCalls = []
let capabilityCalls = 0
let adapterCalls = 0
globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    if (cmd === 'workspace') {
      if (args?.edit?.kind === 'select') data = sessionSnapshot(args.edit.session ?? data.session)
      return data
    }
    if (cmd === 'harness_capabilities') {
      capabilityCalls += 1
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
    if (cmd === 'adapter') {
      adapterCalls += 1
      return { executable: 'C:/fixture/codex.exe', warning: null, blocked: false }
    }
    if (cmd === 'connect') {
      connectCalls += 1
      activeRuntime = `rt-auto-${connectCalls}`
      seq = 0
      connectEvents = args.events
      emit('runtime.connecting')
      emit('process.started', { data: { pid: 4300 + connectCalls, host: null, child: null, contained: true } })
      emit('connection.initialized')
      emit('runtime.ready')
      return { runtimeId: activeRuntime, epoch: connectCalls, models: [modelSpec] }
    }
    if (cmd === 'gui_test_mode') return { noProvider: false, starts: { codex: 0, dsh: 0, antigravity: 0 } }
    if (cmd === 'disconnect') { disconnectCalls += 1; return null }
    if (cmd === 'send_text') { sendCalls += 1; return null }
    if (cmd === 'native_preview_request') {
      const op = args.request.op
      previewCalls.push(op)
      return previewSnapshot()
    }
    throw new Error('unhandled Tauri command in Desktop connection test: ' + cmd)
  },
  transformCallback: () => 1,
  unregisterCallback: () => {},
}

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
after(closeComponentServer)

async function tick(ms = 10) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}
async function waitFor(predicate, label) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return
    await tick(10)
  }
  assert.fail('timed out waiting for ' + label)
}

test('Codex auto-connects once, persists across switches, reconnects once after confirmed exit and never resends', async () => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  await waitFor(() => connectCalls === 1, 'startup auto connect')
  await waitFor(() => textOf(renderer.root).includes('断开 Codex'), 'connected header')
  assert.equal(sendCalls, 0, 'startup must not send any message')
  await waitFor(() => previewCalls.includes('autoStart'), 'NativePreview AutoStart requested while hidden')
  assert.equal(previewCalls[0], 'status')

  // Switching the selected session must not release the connected Codex runtime.
  await act(async () => { buttonByText(renderer.root, 'Session B').props.onClick() })
  await tick(40)
  assert.equal(connectCalls, 1)
  assert.equal(disconnectCalls, 0)
  assert.match(textOf(renderer.root), /断开 Codex/)

  // Switching Agent / top-level views must not release it either.
  await act(async () => { buttonByText(renderer.root, 'Native Preview').props.onClick() })
  await tick(20)
  await act(async () => { buttonByText(renderer.root, 'Workspace').props.onClick() })
  await tick(20)
  assert.equal(disconnectCalls, 0)
  assert.match(textOf(renderer.root), /断开 Codex/)

  // Confirmed abnormal exit with no pending turn: one automatic reconnect, no message resend.
  await act(async () => {
    emit('runtime.closing', { data: { reason: 'exit' } })
    emit('process.exit', { data: { pid: 4301, code: 17, forced: false, treeConfirmed: true } })
    emit('runtime.disconnected')
  })
  await waitFor(() => connectCalls === 2, 'one limited automatic reconnect')
  await waitFor(() => textOf(renderer.root).includes('断开 Codex'), 'reconnected header')
  assert.equal(sendCalls, 0)

  // A second confirmed exit must not start an endless reconnect loop.
  await act(async () => {
    emit('runtime.closing', { data: { reason: 'exit' } })
    emit('process.exit', { data: { pid: 4302, code: 17, forced: false, treeConfirmed: true } })
    emit('runtime.disconnected')
  })
  await waitFor(() => textOf(renderer.root).includes('异常退出已断开'), 'second exit stays stopped')
  await tick(80)
  assert.equal(connectCalls, 2, 'second exit needs manual recovery')
  assert.equal(sendCalls, 0)

  // Manual recovery entry remains available.
  const recover = buttonByText(renderer.root, '连接 Codex')
  assert.equal(recover.props.disabled, false)
  await act(async () => { recover.props.onClick() })
  await waitFor(() => textOf(renderer.root).includes('确认连接'), 'manual recovery dialog')
  assert.equal(capabilityCalls >= 1 && adapterCalls >= 1, true)
  await act(async () => { renderer.unmount() })
})