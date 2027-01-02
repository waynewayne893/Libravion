import { transportFixture } from './providerFixture.mjs'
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
let previewPeer = null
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
// These cases start after a successful connection. Leave the disconnected
// fixture untouched for cases that exercise an absent process or handshake.
function connectedDshSnapshot() {
  const snapshot = previewSnapshot()
  Object.assign(snapshot.agents.dsh, {
    connected: true, runtime: 'rt-dsh', transport: 'acp', next: 'rt-dsh-1',
    jobActive: 1, hello: { protocolVersion: 1 }, safeToStart: true, install: { available: true, kind: 'dsh' },
  })
  return snapshot
}
const previewCalls = []
let capabilityCalls = 0
let adapterCalls = 0
globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    ;[cmd, args] = transportFixture(cmd, args)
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
    if (cmd === 'provider_access') return { noProvider: false, starts: { codex: 0, dsh: 0, antigravity: 0 } }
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
      if (previewPeer) return previewPeer(args)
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
    assert.equal(buttonByText(root, '停止').props.disabled, true, 'no stop before native binding')
    await act(async () => { emit('turn.started', event) })
    const beforeApproval = buttonByText(root, '停止')
    assert.equal(beforeApproval.props.disabled, false)
    const retainedStop = beforeApproval.props.onClick
    const detail = () => root.findByProps({ 'aria-label': '执行过程' })
    const approvalSeq = seq + 1
    await act(async () => {
      emit('approval.requested', { ...event, data: { action: 'write', available: true, source: 'fixture' } })
    })
    assert.match(textOf(detail()), /等待审批/)
    assert.equal(buttonByText(root, '停止').props.disabled, true)
    await act(async () => { retainedStop() })
    assert.equal(cancelledBindings.length, 0, 'a callback captured before approval no longer owns a control')
    await act(async () => {
      emit('approval.resolved', { ...event, data: { source: 'fixture', requestSeq: approvalSeq, decision: 'denied' } })
      emit('tool.ended', { ...event, data: { kind: 'fileChange', source: 'fixture', changeCount: 2,
        status: 'declined', text: 'HIDDEN-PATCH', authorized: true } })
      emit('text.delta', { ...event, data: { text: 'HIDDEN-REASON', itemType: 'reasoning' } })
      emit('text.delta', { ...event, data: { text: '可见一<system-rem' } })
    })
    assert.doesNotMatch(textOf(root), /HIDDEN-|system-rem/)
    await act(async () => {
      emit('text.delta', { ...event, data: { text: 'inder>HIDDEN-MARKER</system-reminder>可见二' } })
      emit('tool.ended', { ...event, turnId: 'wrong-turn', data: { kind: 'fileChange', changeCount: 777 } })
    })
    assert.equal(textOf(root).split('可见一可见二').length, 2, 'the full answer renders once, including later deltas')
    assert.match(textOf(detail()), /审批结果.*拒绝/)
    assert.match(textOf(detail()), /报告 2 项变更.*明细不可用/)
    assert.doesNotMatch(textOf(root), /HIDDEN-|system-reminder|777 项变更/)
    assert.equal(buttonByText(root, '停止').props.disabled, false)

    await act(async () => { buttonByText(root, 'Project Birch').props.onClick() })
    assert.equal(data.project, 42, 'a pending send does not block project navigation')
    await act(async () => { buttonByText(root.findByProps({ 'aria-label': '主导航' }), 'Birch Chat').props.onClick() })
    assert.equal(data.session, 12)
    await act(async () => { emit('text.delta', { ...event, data: { text: 'Cedar-only delta' } }) })
    assert.doesNotMatch(textOf(root), /Cedar-only delta/, 'a background delta is never echoed in the selected session')

    const activity = root.findAll(node => node.type === 'button' &&
      String(node.props['aria-label'] ?? '').startsWith('全局 Agent 活动'))[0]
    await act(async () => { activity.props.onClick() })
    const drawer = root.findByProps({ 'aria-label': '全局 Agent 活动' })
    assert.match(textOf(drawer), /Cedar Chat/)
    assert.doesNotMatch(textOf(drawer), /Birch Chat/)
    assert.doesNotMatch(textOf(root), /可见一|审批结果|报告 2 项变更/)
    assert.match(textOf(drawer), /Project Cedar/)
    await act(async () => { buttonByText(drawer, '打开').props.onClick() })
    assert.equal(data.project, 41)
    assert.equal(data.session, 11)
    assert.match(textOf(root), /可见一可见二Cedar-only delta/)
    assert.match(textOf(detail()), /审批结果/)
    await act(async () => { buttonByText(root, 'Project Birch').props.onClick() })
    await act(async () => { buttonByText(root.findByProps({ 'aria-label': '主导航' }), 'Birch Chat').props.onClick() })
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

// Drive the real shell, Desktop and both channel handlers. Only the two Tauri
// execution endpoints are held open. Neither peer runs a provider process.
for (const first of ['codex', 'dsh']) {
  test(`dual IPC: stop ${first} in the background while the other agent finishes`, async () => {
    const codexFirst = first === 'codex'
    const initialConnections = connectCalls
    const initialSends = sendCalls
    const initialCancels = cancelledBindings.length
    const codex = Promise.withResolvers()
    const dsh = Promise.withResolvers()
    sendHold = codex
    crossProject = true
    data = codexFirst ? projectSnapshot(41, 11) : projectSnapshot(42, null)
    const snapshot = connectedDshSnapshot()
    const owner = { agent: 'dsh', id: '11', request: 'rt-dsh-1' }
    const session = {
      agent: 'dsh', id: '11', projectId: 42, title: 'Birch DSH', nativeSessionId: 'native-11',
      open: true, locked: false, history: [], model: 'ds', effort: 'high',
      config: {
        currentModel: 'ds', currentEffort: 'high', modelConfigId: 'model', effortConfigId: 'effort',
        models: [{ group: 'ds', groupName: 'DS', value: 'ds', name: 'DS' }],
        efforts: [{ value: 'high', name: 'High' }],
      },
    }
    snapshot.sessions.push(session)
    const sends = []
    const stops = []
    previewPeer = async args => {
      if (args.request.op === 'send') {
        sends.push(args)
        await dsh.promise
      }
      if (args.request.op === 'cancel') {
        stops.push(args.request)
        return { queued: true, stopConfirmed: false }
      }
      return structuredClone(snapshot)
    }
    try {
      await act(async () => {
        mounted = TestRenderer.create(React.createElement(Desktop), {
          createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
        })
      })
      const root = mounted.root
      await waitFor(() => connectCalls === initialConnections + 1, 'fixture connection')
      const click = label => act(async () => {
        const nav = root.findByProps({ 'aria-label': '主导航' })
        buttonByText(nav, label).props.onClick()
      })
      const start = async title => {
        await click(title)
        await act(async () => {
          root.findAllByType('textarea')[0].props.onChange({ target: { value: title } })
        })
        const send = root.findAll(node => node.type === 'button' && textOf(node) === '发送')[0]
        assert.equal(send.props.disabled, false, title + ' must have its own send gate')
        await act(async () => { send.props.onClick(); send.props.onClick() })
      }
      const startCodex = async () => {
        await start('Cedar Chat')
        assert.equal(codex.args.session, 11)
        assert.equal(codex.args.runtimeId, activeRuntime)
        await act(async () => { emit('turn.started', binding()) })
      }
      const binding = () => ({
        sessionId: 11, requestId: codex.args.requestId, threadId: 'thread-11', turnId: 'turn-11',
      })
      const frame = (sequence, payload, overrides = {}) => sends[0].events.onmessage({
        agent: 'dsh', runtime: 'rt-dsh', transport: 'acp', nativeSession: 'native-11',
        session: '11', request: owner.request, sequence, kind: 'delta', payload, ...overrides,
      })
      const startDsh = async () => {
        await start('Birch DSH')
        assert.deepEqual(sends[0].request, {
          op: 'send', ...owner, text: 'Birch DSH', selection: { model: 'ds', effort: 'high' },
        })
        await act(async () => { frame(1, null, { kind: 'registered' }) })
        assert.match(textOf(root.findByProps({ 'aria-label': '执行过程' })), /请求已登记/)
        assert.equal(buttonByText(root, '停止').props.disabled, true, 'a registered request is not yet a cancellable reply')
      }
      await (codexFirst ? startCodex() : startDsh())
      await click(codexFirst ? 'Project Birch' : 'Project Cedar')
      await (codexFirst ? startDsh() : startCodex())
      assert.equal(sendCalls - initialSends, 1)
      assert.equal(sends.length, 1)
      await act(async () => {
        emit('turn.completed', { ...binding(), requestId: 'previous' })
        emit('turn.started', { ...binding(), sessionId: 12 })
        emit('text.delta', { ...binding(), data: { text: 'only-CX' } })
        frame(2, 'wrong-agent', { agent: 'antigravity' })
        frame(2, 'wrong-session', { session: '12' })
        frame(2, 'wrong-native', { nativeSession: 'native-12' })
        frame(2, 'wrong-runtime', { runtime: 'retired' })
        frame(2, 'wrong-request', { request: 'rt-dsh-0' })
        frame(2, 'only-DS')
      })
      assert.match(textOf(root), codexFirst ? /only-DS/ : /only-CX/)
      assert.match(textOf(root.findByProps({ 'aria-label': '执行过程' })), /执行中/)
      assert.doesNotMatch(textOf(root), codexFirst ? /wrong-|only-CX/ : /wrong-|only-DS/)
      await act(async () => {
        root.findAll(node => node.type === 'button' &&
          String(node.props['aria-label'] ?? '').startsWith('全局 Agent 活动'))[0].props.onClick()
      })
      const drawer = root.findByProps({ 'aria-label': '全局 Agent 活动' })
      // A background task of unknown outcome now also appears under attention.
      const cards = () => drawer.findByProps({ 'aria-label': '进行中' }).findAll(node => node.props.className === 'alpha2-activity-card')
      assert.equal(cards().length, 2)
      const origin = cards().find(card => textOf(card).includes(codexFirst ? 'Cedar Chat' : 'Birch DSH'))
      const stop = buttonByText(origin, '停止').props.onClick
      await act(async () => { stop(); stop() })
      assert.deepEqual(cancelledBindings.slice(initialCancels), codexFirst ? [{ runtimeId: activeRuntime, ...binding() }] : [])
      assert.deepEqual(stops, codexFirst ? [] : [{ op: 'cancel', ...owner }])
      assert.equal(cards().length, 2, 'a cancel receipt is not terminal')
      const finishCodex = () => act(async () => {
        emit(codexFirst ? 'turn.unknown' : 'turn.completed', binding())
        if (!codexFirst) data = { ...data, turns: [{ id: 11, ...binding(), state: 'completed',
          runtimeId: codex.args.runtimeId, model: codex.args.model, prompt: codex.args.prompt, reply: 'CX done' }] }
        codex.resolve()
        await codex.promise
      })
      const finishDsh = () => act(async () => {
        session.history.push({
          request: owner.request, prompt: 'Birch DSH', state: 'completed',
          outcome: {
            runtimeId: 'rt-dsh', sessionId: 'native-11', requestId: owner.request,
            stopReason: codexFirst ? 'end_turn' : 'cancelled', stopConfirmed: false,
            businessResult: codexFirst ? 'text' : 'cancelled', text: codexFirst ? 'DS done' : '',
          },
        })
        snapshot.agents.dsh.next = 'rt-dsh-2'
        dsh.resolve()
        await dsh.promise
      })
      await (codexFirst ? finishCodex() : finishDsh())
      await act(async () => {
        stop()
        if (codexFirst) {
          emit('turn.started', binding())
          frame(3, 'DS continues')
        } else {
          frame(3, 'late-DS')
          emit('text.delta', { ...binding(), data: { text: 'CX continues' } })
        }
      })
      assert.equal(cards().length, 1)
      if (codexFirst) assert.match(textOf(drawer), /Cedar Chat」存在尚未确认的指令结果/)
      if (!codexFirst) assert.match(textOf(drawer), /Birch DSH · DeepSeek Harness · 原生轮次已取消/)
      assert.match(textOf(root), codexFirst ? /DS continues/ : /CX continues/)
      assert.doesNotMatch(textOf(root), /late-DS/)
      assert.equal(stops.length + cancelledBindings.length - initialCancels, 1)
      await (codexFirst ? finishDsh() : finishCodex())
      assert.equal(cards().length, 0)
      assert.match(textOf(drawer), codexFirst ? /Birch DSH · DeepSeek Harness · 已完成/ : /Cedar Chat · Codex · 已完成/)
      assert.equal(data.project, codexFirst ? 42 : 41)
    } finally {
      codex.resolve()
      dsh.resolve()
      sendHold = previewPeer = null
      crossProject = false
    }
  })
}
for (const mode of ['rejected IPC', 'unknown snapshot', 'retyped', 'new session', 'not sent']) {
  test('DSH result gate: ' + mode, async () => {
    crossProject = true
    data = projectSnapshot(42, null)
    const snapshot = connectedDshSnapshot()
    const owner = { agent: 'dsh', id: '11', request: 'rt-dsh-1' }
    const session = {
      agent: 'dsh', id: '11', projectId: 42, title: 'Birch DSH', nativeSessionId: 'native-11',
      open: true, locked: false, history: [], model: 'ds', effort: 'high',
      config: {
        currentModel: 'ds', currentEffort: 'high', modelConfigId: 'model', effortConfigId: 'effort',
        models: [{ group: 'ds', groupName: 'DS', value: 'ds', name: 'DS' }],
        efforts: [{ value: 'high', name: 'High' }],
      },
    }
    snapshot.sessions.push(session)
    snapshot.sessions.push({ ...session, id: '12', nativeSessionId: 'native-12', title: 'DSH sibling' })
    if (mode === 'new session') {
      snapshot.sessions.shift()
      session.projectId = null
    }
    const calls = []
    const delayed = Promise.withResolvers()
    let read = 0
    previewPeer = async ({ request }) => {
      calls.push(request)
      if (request.op === 'new') {
        snapshot.sessions.push(session)
        return { ...structuredClone(snapshot), createdSessionId: session.id }
      }
      const result = structuredClone(snapshot)
      if (request.op === 'send') {
        if (mode === 'not sent') return { notSent: owner }
        if (mode === 'rejected IPC' || mode === 'new session') throw Error('transport closed')
        result.sessions[0].locked = true
        result.sessions[0].history.push({ request: owner.request, prompt: 'keep draft', state: 'unknown' })
      }
      if (request.op === 'reconcile') {
        assert.deepEqual(request, { op: 'reconcile', ...owner })
        if (++read === 1) throw Error('offline')
        if (read === 2) return result
        if (read === 3) await delayed.promise
        result.agents.dsh.next = 'rt-dsh-2'
        result.sessions[0].history.push({
          request: owner.request, prompt: 'keep draft', state: 'completed',
          outcome: { runtimeId: read === 3 ? 'other' : 'rt-dsh', sessionId: 'native-11',
            requestId: owner.request, stopReason: 'end_turn', businessResult: 'text', text: 'saved reply' },
        })
      }
      return result
    }
    try {
      await act(async () => {
        mounted = TestRenderer.create(React.createElement(Desktop), {
          createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
        })
      })
      const root = mounted.root
      const click = label => act(async () => { buttonByText(root, label).props.onClick() })
      const input = () => root.findAllByType('textarea')[0]
      const write = value => act(async () => { input().props.onChange({ target: { value } }) })
      const send = () => root.findAll(n => n.type === 'button' && textOf(n) === '发送')[0]
      if (mode !== 'new session') await click('Birch DSH')
      await write('keep draft')
      await act(async () => { send().props.onClick() })
      assert.equal(input().props.value, 'keep draft')
      if (mode === 'not sent') {
        assert.equal(send().props.disabled, false)
        assert.match(textOf(root), /未发送/)
        return
      }
      const locked = () => {
        assert.equal(send().props.disabled, true)
        assert.match(textOf(root), /结果待核对/)
        assert.equal(input().props.value, 'keep draft')
      }
      locked()
      if (mode === 'new session') {
        assert.equal(calls.filter(c => c.op === 'send').length, 1)
        return
      }
      for (let i = 0; i < 3; ++i) {
        await click('只读核对结果')
        locked()
      }
      const stale = input().props
      await click('DSH sibling')
      assert.equal(input().props.value, '')
      await write('independent')
      await act(async () => { stale.onChange({ target: { value: 'stale suffix' } }) })
      assert.equal(input().props.value, 'independent')
      assert.equal(send().props.disabled, false)
      assert.doesNotMatch(textOf(root), /只有本次请求/)
      await act(async () => { delayed.resolve() })
      await click('Birch DSH')
      locked()
      if (mode === 'retyped') { await write(''); await write('keep draft') }
      await click('只读核对结果')
      assert.equal(input().props.value, mode === 'retyped' ? 'keep draft' : '', 'only remove the original revision')
      assert.equal(send().props.disabled, mode !== 'retyped')
      assert.match(textOf(root), /saved reply/)
      assert.equal(root.findByProps({ 'data-stage': 'reconciled' }).children.join(''), '已核对')
      await click('DSH sibling')
      assert.equal(input().props.value, 'independent')
      assert.equal(calls.filter(c => c.op === 'send').length, 1)
    } finally {
      delayed.resolve()
      previewPeer = null
      crossProject = false
    }
  })
}

test('session switch discards detached inputs and late sends without losing same-text edits', async () => {
  data = sessionSnapshot(1)
  const before = sendCalls
  const wait = Promise.withResolvers()
  sendHold = { promise: wait.promise, args: null }
  try {
    await act(async () => {
      mounted = TestRenderer.create(React.createElement(Desktop), {
        createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
      })
    })
    const root = mounted.root
    const click = name => act(async () => { buttonByText(root, name).props.onClick() })
    const box = () => root.findAllByType('textarea')[0].props
    const write = value => act(async () => { box().onChange({ target: { value } }) })
    await click('Session A')
    await write('A额度')
    const old = box()
    const staleClick = buttonByText(root, '发送').props.onClick
    await click('Session B')
    assert.equal(box().value, '')
    await write('B')
    await act(async () => { old.onChange({ target: { value: '残留' } }); staleClick() })
    assert.equal(sendCalls, before)
    assert.equal(box().value, 'B')
    await click('Session A')
    assert.equal(box().value, 'A额度')
    await act(async () => { box().onCompositionStart(); buttonByText(root, '发送').props.onClick(); box().onCompositionEnd() })
    assert.equal(sendCalls, before)
    await click('发送')
    assert.equal(sendHold.args.prompt, 'A额度')
    assert.equal(sendHold.args.session, 1)
    await write('')
    await write('A额度')
    await act(async () => { wait.resolve(); await wait.promise })
    assert.equal(box().value, 'A额度')
    await click('Session B')
    assert.equal(box().value, 'B')
    assert.equal(sendCalls, before + 1)
  } finally { wait.resolve(); sendHold = null }
})

for (const outcome of ['saved', 'edited', 'different turn']) {
  const edited = outcome === 'edited'
  test('Codex first-turn unknown leaves no home replay and recovery respects edits: ' + outcome, async () => {
    const api = globalThis.__TAURI_INTERNALS__
    const invoke = api.invoke
    const calls = []
    data = sessionSnapshot(1)
    api.invoke = async (cmd, args) => {
      ;[cmd, args] = transportFixture(cmd, args)
      // Home clears SQLite selection, not the session directory or its ledger.
      // The generic two-session fixture does not know about session 3.
      if (cmd === 'workspace' && args?.edit?.kind === 'select') {
        if (args.edit.session === null) return { ...data, session: null, turns: [] }
        if (args.edit.session === 3) return data
      }
      if (cmd === 'workspace' && args?.edit?.kind === 'session') {
        data = { ...sessionSnapshot(3), sessions: [{ id: 3, name: 'Unknown turn' }] }
        return data
      }
      if (cmd === 'send_text') {
        calls.push(args)
        data = { ...data, turns: [{ id: 1, requestId: args.requestId, runtimeId: args.runtimeId,
          threadId: 'thread-3', turnId: 'turn-3',
          state: 'unknown', prompt: args.prompt, reply: null, model: args.model }] }
        throw Error('fixture response lost')
      }
      if (cmd === 'reconcile') {
        data = { ...data, turns: [{ ...data.turns[0], state: 'completed', reply: 'saved result',
          turnId: outcome === 'different turn' ? 'other-turn' : 'turn-3' }] }
        return null
      }
      return invoke(cmd, args)
    }
    try {
      await act(async () => {
        mounted = TestRenderer.create(React.createElement(Desktop), {
          createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
        })
      })
      const root = mounted.root
      const click = name => act(async () => { buttonByText(root, name).props.onClick() })
      const box = () => root.findAllByType('textarea')[0].props
      const write = value => act(async () => { box().onChange({ target: { value } }) })
      await write('first turn')
      await click('发送')
      assert.equal(calls.length, 1)
      assert.equal(calls[0].session, 3)
      assert.match(textOf(root), /系统不会自动重发/)
      assert.equal(box().value, 'first turn')
      assert.equal(buttonByText(root, '发送').props.disabled, true)
      await click('新建对话')
      assert.equal(box().value, '')
      assert.doesNotMatch(textOf(root), /系统不会自动重发/)
      await click('Unknown turn')
      assert.match(textOf(root), /系统不会自动重发/)
      if (edited) { await write(''); await write('first turn') }
      await click('检查连接状态')
      if (outcome === 'different turn') {
        assert.equal(root.findByProps({ 'data-stage': 'unknown' }).children.join(''), '状态未知')
        assert.doesNotMatch(textOf(root), /saved result/)
        assert.equal(buttonByText(root, '发送').props.disabled, true)
        assert.equal(box().value, 'first turn')
      } else {
        assert.equal(root.findByProps({ 'data-stage': 'reconciled' }).children.join(''), '已核对')
        assert.equal(box().value, edited ? 'first turn' : '')
      }
      assert.equal(calls.length, 1)
    } finally { api.invoke = invoke; data = sessionSnapshot(1) }
  })
}

test('a verified new Codex conversation opens before settlement and cannot redirect a later selection', async () => {
  const api = globalThis.__TAURI_INTERNALS__
  const invoke = api.invoke
  const wait = Promise.withResolvers()
  const before = connectCalls
  const prefix = '样'.repeat(39)
  const prompt = prefix + '🛰️\n请核对数据'
  let suggested
  sendHold = { promise: wait.promise, args: null }
  data = sessionSnapshot(1)
  api.invoke = async (cmd, args) => {
    ;[cmd, args] = transportFixture(cmd, args)
    if (cmd === 'workspace' && args.edit?.kind === 'session') {
      suggested = args.edit.name
      data = sessionSnapshot(3)
      // The new identity is deliberately not the first item.
      data.sessions.push({ id: 3, name: 'New bound session' })
      return data
    }
    return invoke(cmd, args)
  }
  try {
    await act(async () => {
      mounted = TestRenderer.create(React.createElement(Desktop), {
        createNodeMock: () => ({ focus() {}, scrollIntoView() {} })
      })
    })
    const root = mounted.root
    const editor = () => root.findAllByType('textarea')[0].props
    await waitFor(() => connectCalls === before + 1, 'synthetic connection')
    await act(async () => editor().onChange({ target: { value: prompt } }))
    await act(async () => { buttonByText(root, '发送').props.onClick() })
    await waitFor(() => sendHold.args?.session === 3, 'new session, exact identity')
    assert.equal(suggested, prefix + '🛰️')
    assert.equal(sendHold.args.prompt, prompt)
    assert.equal(buttonByText(root, 'New bound session').props['aria-current'], true)
    assert.ok(buttonByText(root, '停止'), 'first turn visible before settlement')
    await act(async () => buttonByText(root, 'Session B').props.onClick())
    await act(async () => editor().onChange({ target: { value: 'new draft' } }))
    await act(async () => { wait.resolve(); await wait.promise })
    assert.equal(data.session, 2)
    assert.equal(editor().value, 'new draft')
    await act(async () => buttonByText(root, '新建对话').props.onClick())
    assert.equal(editor().value, '')
  } finally {
    wait.resolve()
    sendHold = null
    api.invoke = invoke
    data = sessionSnapshot(1)
  }
})

for (const outcome of ['missing', 'saved', 'pending', 'retyped', 'foreign']) {
  test('a lost Codex send receipt stays with the originating editor: ' + outcome, async () => {
    const api = globalThis.__TAURI_INTERNALS__
    const invoke = api.invoke
    const before = connectCalls
    const gate = Promise.withResolvers()
    let request
    let count = 0
    let returned = false
    data = sessionSnapshot(1)
    api.invoke = async (cmd, args) => {
      ;[cmd, args] = transportFixture(cmd, args)
      if (cmd === 'send_text') {
        count++
        request = args
        await gate.promise
        if (outcome === 'pending') return null
        throw new Error('hidden raw host diagnostic')
      }
      if (cmd === 'workspace' && args.edit?.kind === 'select') {
        data = sessionSnapshot(args.edit.session)
      }
      if (cmd === 'workspace' && request && data.session === 1) {
        const completed = returned && outcome !== 'missing'
        if (completed || outcome === 'pending') {
          data = { ...data, turns: [{ id: 41, requestId: request.requestId, prompt: request.prompt,
            runtimeId: outcome === 'foreign' ? 'different-runtime' : request.runtimeId,
            model: request.model, threadId: 'fixture-thread', turnId: completed ? 'fixture-turn' : null,
            state: completed ? 'completed' : 'pending', reply: completed ? 'saved once' : null }] }
        }
        return data
      }
      return invoke(cmd, args)
    }
    try {
      await act(async () => {
        mounted = TestRenderer.create(React.createElement(Desktop), {
          createNodeMock: () => ({ focus() {}, scrollIntoView() {} }),
        })
      })
      const root = mounted.root
      const click = name => act(async () => { buttonByText(root, name).props.onClick() })
      const box = () => root.findAllByType('textarea')[0].props
      const write = value => act(async () => { box().onChange({ target: { value } }) })
      await waitFor(() => connectCalls === before + 1, 'fixture connection')
      await click('Session A')
      await write('one request')
      await click('发送')
      await waitFor(() => count === 1, 'submitted once')
      if (outcome === 'retyped') {
        await write('')
        await write('one request')
      }
      if (outcome !== 'pending') {
        await click('Session B')
        await write('other draft')
      }
      await act(async () => { gate.resolve(); await gate.promise })
      if (outcome === 'pending') {
        assert.match(textOf(root), /系统不会自动重发/)
        assert.equal(box().value, 'one request')
        assert.equal(buttonByText(root, '发送').props.disabled, true)
      } else {
        assert.equal(box().value, 'other draft')
        assert.doesNotMatch(textOf(root), /未收到发送确认|hidden raw host diagnostic/)
        returned = true
        await click('Session A')
        if (outcome === 'missing' || outcome === 'foreign') {
          assert.match(textOf(root), /未收到发送确认/)
          assert.doesNotMatch(textOf(root), /hidden raw host diagnostic|saved once/)
          assert.equal(box().value, 'one request')
          assert.equal(buttonByText(root, '发送').props.disabled, true)
          assert.equal(root.findByProps({ 'data-stage': 'unknown' }).children.join(''), '状态未知')
          await act(async () => {
            root.findAllByType('button').find(node =>
              node.props['aria-label']?.startsWith('全局 Agent 活动')).props.onClick()
          })
          const drawer = root.findByProps({ 'aria-label': '全局 Agent 活动' })
          assert.match(textOf(drawer), /待我确认 · 1.*Session A/)
        } else {
          assert.match(textOf(root), /saved once/)
          assert.equal(root.findByProps({ 'data-stage': 'completed' }).children.join(''), '已完成')
          assert.doesNotMatch(textOf(root), /未收到发送确认/)
          assert.equal(box().value, outcome === 'retyped' ? 'one request' : '')
        }
      }
      assert.equal(count, 1)
    } finally {
      gate.resolve()
      api.invoke = invoke
      data = sessionSnapshot(1)
    }
  })
}
test('only a current idle account notification revokes the catalog, without automatic recovery or send', async () => {
  const store = await loadDesktopModule('/src/agentAccountStore.ts')
  const old = [connectCalls, disconnectCalls, sendCalls]
  data = sessionSnapshot(1)
  await act(async () => {
    mounted = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  await waitFor(() => connectCalls === old[0] + 1, 'idle connection')
  await tick()
  const before = store.accountGeneration()
  await act(async () => emit('account.checked', { runtimeId: 'prior', data: { reason: 'accountChanged' } }))
  assert.equal(store.accountGeneration(), before)
  await act(async () => emit('account.checked', { data: { reason: 'accountChanged' } }))
  await tick(40)
  assert.equal(store.accountGeneration(), before + 1)
  assert.equal(store.peekCodexSnapshot(), null)
  assert.equal(mounted.root.findAll(n => n.type === 'button' && textOf(n) === '发送' && !n.props.disabled).length, 0)
  assert.deepEqual([connectCalls, disconnectCalls, sendCalls], [old[0] + 1, old[1], old[2]])
})

test('a current idle quota warning invalidates a pending read without reconnecting or dispatching', async () => {
  const store = await loadDesktopModule('/src/agentAccountStore.ts')
  const old = [connectCalls, disconnectCalls, sendCalls]
  data = sessionSnapshot(1)
  await act(async () => {
    mounted = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  await waitFor(() => connectCalls === old[0] + 1, 'quota connection')
  await tick()
  const before = store.accountGeneration()
  const dataChange = { reason: 'quotaChanged' }
  await act(async () => emit('resource.checked', { runtimeId: 'prior', data: dataChange }))
  assert.equal(store.accountGeneration(), before)
  await act(async () => emit('resource.checked', { data: dataChange }))
  await tick()
  assert.equal(store.accountGeneration(), before + 1)
  assert.deepEqual([connectCalls, disconnectCalls, sendCalls], [old[0] + 1, old[1], old[2]])
})

// The Windows choice is made by the native owner. The renderer can request
// a manual connection, never approve a program or retry a cancelled request.
test('Windows Codex installation refresh ignores cancelled discovery and stays manual after decline', async () => {
  const bridge = globalThis.__TAURI_INTERNALS__
  const invoke = bridge.invoke
  const old = { connectCalls, sendCalls, adapterCalls, capabilityCalls, previews: previewCalls.length }
  let attempts = 0
  let installed = false
  let releaseCancelled
  let inventories = 0
  data = sessionSnapshot(1)
  bridge.invoke = async (command, args) => {
    const [op, payload] = transportFixture(command, args)
    if (op === 'desktop_environment') {
      inventories++
      return { platform: 'windows', offline: false, codex: { available: installed, ambiguous: false } }
    }
    if (op === 'adapter') {
      const initial = await invoke(command, args)
      if (inventories === 1) await new Promise(resolve => { releaseCancelled = resolve })
      // The candidate disappeared between the inventory and the host check.
      if (inventories === 2) return { ...initial, macHost: false, executable: null }
      return { ...initial, macHost: false, executable: installed ? 'codex' : null, requiresRuntimeConfirmation: installed }
    }
    if (op === 'agent_auth_request') {
      assert.equal(payload.request.op, 'status')
      const names = ['codex', 'deepseek-harness', 'antigravity', 'minimax-code', 'cursor-agent']
      return { schema: 1, noProviderMode: false, agents: Object.fromEntries(names.map(name => [name, {
        auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null,
          reason: 'notChecked', ideDetected: null, checkedAt: null },
        flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null },
      }])) }
    }
    if (op === 'connect' && ++attempts === 1) throw '未确认运行此程序。你可以在核对安装后重新连接。'
    return invoke(command, args)
  }
  try {
    await act(async () => {
      mounted = TestRenderer.create(React.createElement(Desktop), {
        createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
      })
    })
    await waitFor(() => previewCalls.slice(old.previews).includes('autoStart') &&
      capabilityCalls > old.capabilityCalls && adapterCalls > old.adapterCalls, 'desktop startup')
    await act(async () => { buttonByText(mounted.root, '连接 Agent').props.onClick() })
    const target = () => mounted.root.findAll(n => n.type === 'button' && n.props.id === 'agent-account-reconnect-codex')[0]
    await waitFor(() => target()?.props.disabled === true, 'missing program')
    assert.equal(adapterCalls, old.adapterCalls + 1)
    const click = label => act(async () => { buttonByText(mounted.root, label).props.onClick() })
    await click('安装与修复本机 Agent')
    installed = true
    await click('重新检测安装')
    await waitFor(() => !!releaseCancelled, 'program rediscovery')
    await click('停止检测')
    await act(async () => { releaseCancelled() })
    assert.match(textOf(mounted.root), /已停止检测/)
    assert.equal(target().props.disabled, true)
    await click('重新检测安装')
    await waitFor(() => textOf(mounted.root).includes('未能核对 Codex 程序'), 'changed program')
    assert.equal(target().props.disabled, true)
    await click('重新检测安装')
    await waitFor(() => target() && !target().props.disabled, 'account connect action')
    assert.equal(inventories, 3)
    assert.equal(adapterCalls, old.adapterCalls + 4)
    assert.equal(sendCalls, old.sendCalls)
    assert.equal(textOf(target()), '重新连接运行时')
    assert.equal(attempts, 0)
    await act(async () => { target().props.onClick() })
    await waitFor(() => attempts > 0 && target() && !target().props.disabled, 'retry after a declined prompt')
    assert.equal(attempts, 1)
    assert.equal(connectCalls, old.connectCalls)
    assert.equal(sendCalls, old.sendCalls)
    await act(async () => { target().props.onClick() })
    await waitFor(() => connectCalls > old.connectCalls && textOf(mounted.root).includes('已连接'), 'confirmed retry')
    assert.equal(attempts, 2)
    assert.equal(connectCalls, old.connectCalls + 1)
    await click('重新检测安装')
    assert.equal(inventories, 4)
    assert.equal(adapterCalls, old.adapterCalls + 4, 'a live binding is never refreshed')
    assert.equal(attempts, 2)
    assert.equal(sendCalls, old.sendCalls)
  } finally {
    bridge.invoke = invoke
  }
})
