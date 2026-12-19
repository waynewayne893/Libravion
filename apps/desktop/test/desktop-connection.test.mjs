import { test, after, afterEach } from 'node:test'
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
let sendHold = null
let crossProject = false
const cancelledBindings = []
const projectSnapshot = (project, session) => ({
  projects: [{ id: 41, name: 'Project Cedar' }, { id: 42, name: 'Project Birch' }],
  sessions: [project === 42 ? { id: 12, name: 'Birch Chat' } : { id: 11, name: 'Cedar Chat' }],
  resources: [], project, session, turns: [],
})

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
      if (args?.edit?.kind === 'select') data = crossProject
        ? projectSnapshot(args.edit.project, args.edit.session)
        : sessionSnapshot(args.edit.session ?? data.session)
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
    if (cmd === 'send_text') {
      sendCalls += 1
      if (sendHold) {
        sendHold.args = args
        await sendHold.promise
      }
      return null
    }
    if (cmd === 'cancel_turn') {
      cancelledBindings.push(args.binding)
      return null
    }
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

// The host keeps a polling timer alive. Unmounting in every case keeps a failed
// assertion from hanging the whole test process.
let mounted = null
afterEach(async () => {
  if (mounted) {
    await act(async () => { mounted.unmount() })
    mounted = null
  }
})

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

test('Alpha.2 Codex auto-connects once, survives session switches, reconnects once after a confirmed exit and never resends', async () => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  mounted = renderer
  await waitFor(() => connectCalls === 1, 'startup auto connect')
  assert.equal(sendCalls, 0, 'startup must not send any message')
  await waitFor(() => previewCalls.includes('autoStart'), 'host auto start requested')
  assert.equal(previewCalls[0], 'status')

  // The Alpha.2 shell has no four mode switch and no manual connect button.
  assert.doesNotMatch(textOf(renderer.root), /Native Preview/)
  assert.doesNotMatch(textOf(renderer.root), /DSH Native/)
  assert.equal(
    renderer.root.findAll(node => node.type === 'button' && textOf(node).includes('断开 Codex')).length,
    0,
    'the manual Codex disconnect button stays out of the default interface',
  )

  // The agent status strip reports the live connection.
  const codexChip = () =>
    renderer.root.findAll(
      node => node.type === 'button' && String(node.props['aria-label'] || '').startsWith('Codex 状态'),
    )[0]
  await waitFor(() => {
    const chip = codexChip()
    const dot =
      chip &&
      chip.findAll(
        node => typeof node.props.className === 'string' && node.props.className.includes('status-dot'),
      )[0]
    return Boolean(dot && dot.props.className.includes('is-ready'))
  }, 'codex agent status is ready')

  // Switching the selected session must not release the connected runtime.
  await act(async () => { buttonByText(renderer.root, 'Session B').props.onClick() })
  await tick(40)
  assert.equal(connectCalls, 1)
  assert.equal(disconnectCalls,  0)

  // Confirmed abnormal exit with no pending turn: one automatic reconnect, no resend.
  await act(async () => {
    emit('runtime.closing', { data: { reason: 'exit' } })
    emit('process.exit', { data: { pid: 4301, code: 17, forced: false, treeConfirmed: true } })
    emit('runtime.disconnected')
  })
  await waitFor(() => connectCalls === 2, 'one limited automatic reconnect')
  assert.equal(sendCalls, 0)

  // A second confirmed exit must not start an endless reconnect loop.
  await act(async () => {
    emit('runtime.closing', { data: { reason: 'exit' } })
    emit('process.exit', { data: { pid: 4302, code: 17, forced: false, treeConfirmed: true } })
    emit('runtime.disconnected')
  })
  await waitFor(
    () => textOf(renderer.root).includes('本地 Agent 进程已意外退出'),
    'the exit card stays in the unified session view',
  )
  await tick(80)
  assert.equal(connectCalls, 2, 'second exit needs manual recovery')
  assert.equal(sendCalls, 0)

  // Manual recovery is offered inside the unified session view.
  const recover = buttonByText(renderer.root, '重新连接 Codex')
  assert.notEqual(recover.props.disabled, true)
  assert.equal(capabilityCalls >= 1 && adapterCalls >= 1, true)
})

test('Codex activity and the exact stop target survive a project switch during a turn', async () => {
  crossProject = true
  data = projectSnapshot(41, 11)
  const initialConnections = connectCalls
  const initialSends = sendCalls
  let settle
  sendHold = { promise: new Promise(resolve => { settle = resolve }), args: null }
  try {
    await act(async () => {
      mounted = TestRenderer.create(React.createElement(Desktop), {
        createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
      })
    })
    const root = mounted.root
    await waitFor(() => connectCalls === initialConnections + 1, 'new desktop connection')
    await act(async () => { buttonByText(root, 'Cedar Chat').props.onClick() })
    const box = () => root.findAllByType('textarea')[0]
    await waitFor(() => Boolean(box()), 'Cedar session composer')
    await act(async () => { box().props.onChange({ target: { value: 'fixture only' } }) })
    const send = () => root.findAll(node => node.type === 'button' && textOf(node) === '发送')[0]
    await waitFor(() => Boolean(send() && !send().props.disabled), 'send enabled')
    await act(async () => { send().props.onClick() })
    await waitFor(() => sendCalls === initialSends + 1 && sendHold.args, 'fake turn registered')
    const requestId = sendHold.args.requestId
    const event = { sessionId: 11, requestId, threadId: 'thread-cedar', turnId: 'turn-cedar' }
    await act(async () => { emit('turn.started', event) })

    await act(async () => { buttonByText(root, 'Project Birch').props.onClick() })
    assert.equal(data.project, 42, 'a pending send does not block project navigation')
    await act(async () => { buttonByText(root, 'Birch Chat').props.onClick() })
    assert.equal(data.session, 12)
    await act(async () => { emit('text.delta', { ...event, data: { text: 'Cedar-only delta' } }) })
    assert.doesNotMatch(textOf(root), /Cedar-only delta/, 'a background delta is never echoed in the selected session')

    const activity = root.findAll(node => node.type === 'button' &&
      String(node.props['aria-label'] ?? '').startsWith('全局 Agent 活动'))[0]
    await act(async () => { activity.props.onClick() })
    const drawer = root.findByProps({ 'aria-label': '全局 Agent 活动' })
    assert.match(textOf(drawer), /Cedar Chat/)
    assert.doesNotMatch(textOf(drawer), /Birch Chat/)
    await act(async () => { buttonByText(drawer, '停止').props.onClick() })
    assert.equal(cancelledBindings.length, 1)
    assert.deepEqual(cancelledBindings[0], { runtimeId: activeRuntime, ...event })

    await act(async () => { emit('turn.completed', event); settle(); await sendHold.promise })
    assert.equal(data.session, 12, 'completion does not jump back to the origin session')
    assert.match(textOf(drawer), /Cedar Chat/, 'terminal origin remains in recent activity')
    assert.equal(drawer.findAll(node => node.type === 'button' && textOf(node) === '停止').length, 0)
  } finally {
    settle()
    sendHold = null
    crossProject = false
  }
})
