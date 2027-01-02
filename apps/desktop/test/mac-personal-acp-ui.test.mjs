import { transportFixture } from './providerFixture.mjs'
import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.document = { documentElement: { dataset: {} }, title: '' }
const events = new EventTarget()
for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[key] = events[key].bind(events)

const calls = []
const callbacks = new Map()
let onRequest
let nextCb = 1
globalThis.__TAURI_INTERNALS__ = {
  transformCallback(fn) {
    const id = nextCb++
    callbacks.set(id, fn)
    return id
  },
  unregisterCallback(id) {
    callbacks.delete(id)
  },
  async invoke(cmd, args) {
    if (cmd === 'enable_mac_agent_runtime' || cmd === 'disable_mac_agent_runtime') {
      calls.push([cmd, args?.agent, args?.personalProfile])
      return { agents: {} }
    }
    const [mappedCmd, mappedArgs] = transportFixture(cmd, args)
    calls.push([mappedCmd, mappedArgs?.request?.op, mappedArgs?.request?.agent])
    return onRequest ? onRequest(mappedArgs?.request) : { ok: true }
  },
}

const { AgentAccountCenter } = await loadDesktopModule('/src/AgentAccountCenter.tsx')
let screen
afterEach(async () => {
  if (screen) await act(async () => screen.unmount())
  screen = null
  calls.length = 0
  onRequest = undefined
})
after(closeComponentServer)

const makePreview = (agyExtra = {}) => ({
  schema: 1,
  mode: 'persistent-preview',
  productionAdmission: false,
  autoDispatch: false,
  strongIsolation: false,
  stopConfirmed: false,
  storeError: null,
  agents: {
    antigravity: {
      label: 'Antigravity',
      connected: false,
      blocked: true,
      safeToStart: false,
      connecting: false,
      authState: 'unknown',
      install: { available: false, detail: 'closed' },
      quota: { status: 'notRead', buckets: [] },
      ...agyExtra,
    },
  },
  sessions: [],
})

const baseProps = (previewSnapshot, onAfterAuthProbe) => ({
  macHost: true,
  macB1Chat: false,
  previewSnapshot,
  codexDiscovered: false,
  noProviderMode: false,
  onAfterAuthProbe,
  macEnvironment: {
    refresh() {},
    report: { personal: true, offline: false, enabled: true, approved: true, permitted: true, package: 'missing', antigravity: 'bound' },
  },
  manifests: [],
})

test('MacAgentCard exposes enable -> connect -> disconnect/disable and refreshes preview snapshot', async () => {
  let refreshes = 0
  const onAfterAuthProbe = async () => { refreshes += 1 }

  await act(async () => {
    screen = TestRenderer.create(React.createElement(AgentAccountCenter, baseProps(makePreview(), onAfterAuthProbe)))
  })
  const enableBtn = screen.root.findByProps({ id: 'agent-account-enableRuntime-antigravity' })
  await act(async () => { enableBtn.props.onClick() })
  assert.deepEqual(calls, [['enable_mac_agent_runtime', 'antigravity', true]])
  assert.equal(refreshes, 1)

  calls.length = 0
  await act(async () => {
    screen.update(React.createElement(
      AgentAccountCenter,
      baseProps(makePreview({ safeToStart: true, blocked: false, install: { available: true } }), onAfterAuthProbe),
    ))
  })
  assert.match(textOf(screen.root), /可连接/)
  const connectBtn = screen.root.findByProps({ id: 'agent-account-connectPreview-antigravity' })
  await act(async () => { connectBtn.props.onClick() })
  assert.ok(calls.some(([, op, agent]) => op === 'connect' && agent === 'antigravity'))
  assert.equal(calls.filter(([, op]) => op === 'quota').length, 0, 'host prefetches once, UI must not launch a second CLI')
  assert.equal(refreshes, 2)

  calls.length = 0
  await act(async () => {
    screen.update(React.createElement(
      AgentAccountCenter,
      baseProps(makePreview({ safeToStart: true, blocked: false, connected: true, install: { available: true } }), onAfterAuthProbe),
    ))
  })
  assert.match(textOf(screen.root), /已连接/)
  const disconnectBtn = buttonByText(screen.root, '断开连接')
  await act(async () => { disconnectBtn.props.onClick() })
  assert.ok(calls.some(([, op, agent]) => op === 'disconnect' && agent === 'antigravity'))
  assert.equal(refreshes, 3)

  calls.length = 0
  const disableBtn = screen.root.findByProps({ id: 'agent-account-disableRuntime-antigravity' })
  await act(async () => { disableBtn.props.onClick() })
  assert.ok(calls.some(([, op, agent]) => op === 'disconnect' && agent === 'antigravity'))
  assert.ok(calls.some(([cmd, agent]) => cmd === 'disable_mac_agent_runtime' && agent === 'antigravity'))
  assert.equal(refreshes, 4)
})

test('native login refresh is explicit and does not interrupt an open session', async () => {
  const calls = []
  const snap = makePreview({
    safeToStart: true, blocked: false, connected: true, authState: 'needsLogin',
    install: { available: true }, macLifecycle: { phase: 'connected', authorized: true },
  })
  const render = (sessions = []) => React.createElement(AgentAccountCenter, {
    ...baseProps({ ...snap, sessions }, async () => {}),
    onReconnectAgent: async agent => { calls.push(agent); return 'connected' },
  })
  await act(async () => { screen = TestRenderer.create(render()) })
  assert.match(textOf(card()), /需要登录/)
  assert.deepEqual(calls, [])
  await press('reconnect')
  assert.deepEqual(calls, ['antigravity'])
  await act(async () => screen.update(render([{agent:'antigravity',open:true,history:[]}])) )
  assert.equal(button('reconnect'), undefined)
})

test('MiniMax login targets the authorized ACP profile', async () => {
  const observed = []
  const listen = event => observed.push(event.detail)
  window.addEventListener('libravion:login-cli', listen)
  try {
    for (const profile of ['isolated', 'personal']) {
      const preview = makePreview()
      preview.agents['minimax-code'] = { ...preview.agents.antigravity, connected: false,
        blocked: false, safeToStart: true, install: { available: true },
        macLifecycle: { phase: 'idle', authorized: true, profile } }
      const render = () => React.createElement(AgentAccountCenter, baseProps(preview, async () => {}))
      await act(async () => { screen = TestRenderer.create(render()) })
      const card = screen.root.findByProps({ 'aria-label': 'MiniMax Code 连接管理' })
      const label = profile === 'isolated' ? '登录隔离账户…' : '登录原生 CLI…'
      await act(async () => buttonByText(card, label).props.onClick())
      assert.deepEqual(observed.at(-1), profile === 'isolated'
        ? {agent:'minimax-code',isolatedLogin:true} : 'minimax-code')
      await act(async () => screen.unmount())
      screen = null
    }
  } finally {
    window.removeEventListener('libravion:login-cli', listen)
  }
})

test('MacAgentCard exposes MiniMax isolated login copy command without touching ~/.minimax', async () => {
  await act(async () => {
    screen = TestRenderer.create(React.createElement(AgentAccountCenter, baseProps(makePreview(), async () => {})))
  })
  const btn = screen.root.findByProps({ id: 'agent-account-copyMinimaxLogin-minimax-code' })
  assert.ok(btn, 'MiniMax isolated login copy button should exist')
  await act(async () => { btn.props.onClick() })
  assert.match(textOf(screen.root), /mcode --profile libravion-iso login/)
})

test('opted-in macOS Antigravity reports live quota and exposes workflow destination while Grok and historical host keys remain excluded', async () => {
  const { buildAgyManifest, buildGrokManifest, agyIsolationGate } =
    await loadDesktopModule('/src/agentCapability.ts')
  const { destinations } = await loadDesktopModule('/src/workflow/destination.ts')

  const snap = makePreview({
    safeToStart: true,
    blocked: false,
    connected: true,
    runtime: 'rt-agy-1',
    next: 'rt-agy-1-1',
    authState: 'verified',
    install: {
      available: true,
      isolation: {
        mode: 'mac-personal-opt-in',
        safe: true,
        proven: true,
        verifiedCliVersion: '1.6.4',
        quotaAllowed: true,
        stateFileContention: false,
        blockedReason: null,
      },
    },
    quota: {
      status: 'ok',
      runtimeId: 'rt-agy-1',
      sampledAt: 1798480000,
      buckets: [
        { group: 'Gemini Models', bucketId: 'g-week', bucketName: 'Weekly Limit Remaining', remainingPercent: 75, usedPercent: 25, disabled: false },
      ],
    },
  })
  snap.sessions = [{
    id: 'agy-s1',
    agent: 'antigravity',
    projectId: 1,
    title: 'AGY Review',
    nativeSessionId: 'native-agy-1',
    cwd: '/tmp/p',
    createdAt: 1,
    model: 'gemini-4-neon',
    effort: null,
    config: {
      modelConfigId: 'model',
      effortConfigId: null,
      models: [{ group: 'gemini', groupName: 'Gemini', value: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
      efforts: [],
      currentModel: 'gemini-4-neon',
      currentEffort: null,
    },
    open: true,
    present: true,
    locked: false,
    archived: false,
    configRecheckNeeded: false,
    history: [],
  }]

  const gate = agyIsolationGate(snap)
  const agyManifest = buildAgyManifest({
    state: snap.agents.antigravity,
    catalog: snap.sessions[0].config,
    isolation: gate.isolation,
    authStatus: 'signedIn',
  })
  assert.equal(agyManifest.availability, 'ready')
  assert.equal(agyManifest.capabilities.plainTextChat, true)
  assert.equal(agyManifest.capabilities.quotaReporting, 'known')
  const stale = buildAgyManifest({ state: { ...snap.agents.antigravity, runtime: 'rt-agy-2' },
    catalog: null, isolation: gate.isolation, authStatus: 'signedIn' })
  assert.notEqual(stale.capabilities.quotaReporting, 'known')

  const grokManifest = buildGrokManifest({
    state: {
      ...snap.agents.antigravity,
      label: 'Cursor',
      install: { available: true, verifiedProduct: 'cursor-agent' },
      authState: 'needsLogin',
    },
    catalog: null,
    authStatus: null,
  })
  assert.equal(grokManifest.agentId, 'grok-build')
  assert.equal(grokManifest.capabilities.plainTextChat, false)

  const list = destinations({
    projectId: 1,
    manifests: [agyManifest, grokManifest],
    sessions: [
      { projectId: 1, sourceId: 'agy-s1', agentId: 'antigravity', title: 'AGY Review', status: 'idle', lifecycle: { archived: false, blocked: false } },
      { projectId: 1, sourceId: 'cur-s1', agentId: 'cursor-agent', title: 'Cursor Legacy', status: 'idle', lifecycle: { archived: false, blocked: false } },
      { projectId: 1, sourceId: 'grok-s1', agentId: 'grok-build', title: 'Grok', status: 'idle', lifecycle: { archived: false, blocked: false } },
    ],
    snapshot: snap,
    host: () => 'antigravity',
    codex: () => null,
    blocked: () => '',
  })
  assert.equal(list.length, 1)
  assert.equal(list[0].agent, 'antigravity')
  assert.equal(list[0].available, true)
  assert.equal(list[0].target.model, 'gemini-4-neon')
})

const lifecycle = (phase, more = {}) => makePreview({
  macLifecycle: { phase, authorized: true, ...more },
})
const mount = async (preview, refresh = async () => {}) => act(async () => {
  const tree = React.createElement(AgentAccountCenter, baseProps(preview, refresh))
  if (screen) screen.update(tree)
  else screen = TestRenderer.create(tree)
})
const button = (action, key = 'antigravity') =>
  screen.root.findAllByProps({ id: 'agent-account-' + action + '-' + key })[0]
const press = async (action, key) => act(async () => button(action, key).props.onClick())
const card = () => screen.root.findByProps({ 'aria-label': 'Antigravity 连接管理' })

test('rejected handshake reads back the retained owner and suppresses a second launch or quota probe', async () => {
  let refreshes = 0
  const refresh = async () => {
    refreshes++
    screen.update(React.createElement(AgentAccountCenter, baseProps(lifecycle('owned', {
      failure: 'ACP 初始化失败：ACP 等待超时',
    }), refresh)))
  }
  onRequest = request => {
    assert.equal(request.op, 'connect')
    throw 'FAKE_PRIVATE stderr'
  }
  await mount(makePreview({ safeToStart: true, blocked: false, install: { available: true } }), refresh)
  const staleConnect = button('connectPreview').props.onClick
  await press('connectPreview')
  assert.equal(refreshes, 1)
  assert.match(textOf(card()), /进程仍在运行/)
  assert.match(textOf(card()), /ACP 初始化失败：ACP 等待超时/)
  assert.doesNotMatch(textOf(card()), /FAKE_PRIVATE|对话未启用|已连接|授权启用|读取模型与额度/)
  for (const id of ['enableRuntime','disableRuntime','autoBind','select','connectPreview','inspectClient']) {
    assert.equal(button(id), undefined, id)
  }
  await act(async () => { staleConnect() })
  await press('refreshExit')
  assert.equal(refreshes, 2)
  assert.deepEqual(calls.map(([,op]) => op), ['connect'])
  onRequest = request => { assert.equal(request.op, 'disconnect'); throw 'FAKE_PRIVATE' }
  await press('disconnectPreview')
  assert.equal(refreshes, 3)
  assert.deepEqual(calls.map(([,op]) => op), ['connect','disconnect'])
  assert.doesNotMatch(textOf(card()), /FAKE_PRIVATE|已断开/)
  assert.ok(button('disconnectPreview'))
})

test('status never issues an exit command and a stale witness cannot apply to another snapshot', async () => {
  let reads = 0
  const refresh = async () => { reads++ }
  const ticket = 'a'.repeat(64)
  let request
  onRequest = r => { request = r; return {} }
  await mount(lifecycle('witness', { ticket }), refresh)
  const stale = button('reconcileExit').props.onClick
  assert.match(textOf(card()), /旧版退出待核对/)
  assert.equal(button('disconnectPreview'), undefined)
  await press('refreshExit')
  assert.equal(request, undefined)
  await press('reconcileExit')
  assert.deepEqual(request, { op: 'reconcileExit', agent: 'antigravity', ticket })
  await mount(lifecycle('reboot'), refresh)
  assert.equal(button('reconcileExit'), undefined)
  assert.match(textOf(card()), /等待重启 Mac/)
  await act(async () => { stale() })
  assert.equal(calls.length, 1)
  await mount(lifecycle('ready', { ticket: 'b'.repeat(64) }), refresh)
  assert.match(textOf(card()), /归档已核对记录/)
  await press('reconcileExit')
  assert.equal(request.ticket, 'b'.repeat(64))
  assert.equal(reads, 3)
  assert.equal(calls.length, 2)
})

test('unknown, orphaned and invalid records only expose status, retained owners expose disconnect', async () => {
  for (const phase of ['unknown','orphan','connecting','future','witness','ready']) {
    await mount(lifecycle(phase, { ticket: 'bad-ticket' }))
    const actions = card().findAllByType('button').map(b => b.props.id)
    assert.deepEqual(actions, ['agent-account-refreshExit-antigravity'], phase)
    assert.doesNotMatch(textOf(card()), /对话未启用|已连接|可对话/)
  }
  for (const phase of ['owned','unconfirmed','settled']) {
    await mount(lifecycle(phase))
    assert.ok(button('disconnectPreview'))
    assert.ok(button('refreshExit'))
    assert.equal(button('enableRuntime'), undefined)
  }
  assert.deepEqual(calls, [])
})

test('a clean failed handshake is distinct from opt-out and allows only explicit reconnect', async () => {
  const error = 'ACP 版本核验失败，Antigravity CLI 未在已核验清单内。'
  const snap = makePreview({ safeToStart:true, blocked:false, install:{available:true},
    macLifecycle: { phase: 'failed', authorized:true, failure:error } })
  await mount(snap)
  assert.match(textOf(card()),/连接失败/)
  assert.match(textOf(card()),/版本核验失败/)
  assert.equal(button('disconnectPreview'), undefined)
  assert.equal(button('enableRuntime'), undefined)
  assert.deepEqual(calls, [])
  const { macConnectionIssue } = await loadDesktopModule('/src/macRuntimeRecovery.ts')
  assert.match(macConnectionIssue(snap.agents.antigravity), /上次连接失败/)
  assert.match(macConnectionIssue(lifecycle('unconfirmed').agents.antigravity), /退出待核对/)
  assert.equal(macConnectionIssue(lifecycle('connected').agents.antigravity), '')
  await press('connectPreview')
  assert.deepEqual(calls.map(([,op]) => op), ['connect'])
})

test('Grok Build recovery uses its only public identity and never opens a session', async () => {
  const snap = makePreview()
  snap.agents['cursor-agent'] = { ...snap.agents.antigravity, label:'Grok Build',
    macLifecycle: {phase:'ready',ticket:'c'.repeat(64),authorized:true} }
  await mount(snap)
  await press('reconcileExit','grok-build')
  assert.deepEqual(calls, [['native_preview_request','reconcileExit','cursor-agent']])
})

test('a missing, stale or billing-blocked snapshot cannot present an enabled chat', async () => {
  const snapshot = makePreview()
  delete snapshot.agents.antigravity
  await mount(snapshot)
  assert.equal(button('enableRuntime'), undefined)
  assert.match(textOf(card()), /待核对/)
  await mount(makePreview({ reason: '无法确认 ACP 进程已退出，保留所有权并暂停重连与更新。' }))
  assert.equal(button('enableRuntime'), undefined)
  assert.ok(button('refreshExit'))
  const blocked = makePreview()
  blocked.agents.dsh = { ...blocked.agents.antigravity, label:'DeepSeek Harness', connected:true, blocked:false,
    safeToStart:true, sendBlockedReason:'订阅未核实，按量付费未获授权。',
    macLifecycle:{ phase:'connected', authorized:true } }
  await mount(blocked)
  const dsh = screen.root.findByProps({ 'aria-label': 'DeepSeek Harness 连接管理' })
  assert.match(textOf(dsh), /仅已握手/)
  assert.match(textOf(dsh), /按量付费未获授权/)
  assert.doesNotMatch(textOf(dsh), /可对话|开始对话/)
})

test('Mac cards separate launcher consent, vendor login and current project continuity without probing on expand', async () => {
  const snapshot = makePreview({ safeToStart: true, blocked: false, connected: true,
    install: { available: true, isolation: { safe: true, verifiedCliVersion: '1.6.2', quotaAllowed: true } },
    authState: 'verified', catalog: { models: [{ value: 'm' }] }, runtime: 'PRIVATE_RUNTIME',
    hello: { sessionList: true, sessionResume: true, agentVersion: 'PRIVATE_RELEASE' } })
  snapshot.sessions = [{ agent: 'antigravity', projectId: 4, title: 'PRIVATE_TITLE', present: true,
    nativeSessionId: 'PRIVATE_NATIVE', open: false, locked: false, history: [] }]
  const props = { ...baseProps(snapshot), activeProjectId: 4, projectHistory: { id: 4 },
    manifests: [{ agentId: 'antigravity', availability: 'ready',
      models: [{ id: 'm', label: 'model' }], capabilities: { plainTextChat: true } }] }
  const render = extra => React.createElement(AgentAccountCenter, { ...props, ...extra })
  await act(async () => { screen = TestRenderer.create(render({})) })
  const card = () => screen.root.findByProps({ 'aria-label': 'Antigravity 连接管理' })
  const details = () => card().findByProps({ 'aria-label': 'Antigravity 能力与限制' }).parent
  assert.equal(screen.root.findAllByType('summary').filter(s => textOf(s) === '能力与限制').length, 5)
  assert.match(textOf(details()), /已核验 CLI 1.6.2/)
  assert.match(textOf(details()), /1 条可申请恢复/)
  assert.match(textOf(details()), /新会话中预览并确认/)
  assert.doesNotMatch(textOf(details()), /PRIVATE/)
  await act(async () => { screen.update(render({ activeProjectId: 6 })) })
  assert.doesNotMatch(textOf(details()), /可申请恢复|新会话中预览并确认/)
  await act(async () => { screen.update(render({ noProviderMode: true })) })
  assert.doesNotMatch(textOf(screen.root), /能力与限制|可申请恢复|PRIVATE/)
  assert.equal(calls.length, 0)
})

test('signed 1.6.6 first replaces the 1.6.4 binding, then offers separate native reauthorization', async () => {
  const changed = makePreview({
    reason: '程序版本或摘要已变化，请在「Agent 与账户」重新核验并授权。',
    macLifecycle: { phase: 'idle', authorized: true, profile: 'personal', approvedVersion: '1.6.4' },
  })
  let refreshes = 0
  const props = baseProps(changed, async () => { refreshes++ })
  const environment = (binding) => ({
    ...props, macEnvironment: { ...props.macEnvironment, report: {
      ...props.macEnvironment.report, agyCandidate: true, antigravity: binding, agyVerifiedVersion: '1.6.6',
    } },
  })
  await act(async () => { screen = TestRenderer.create(React.createElement(AgentAccountCenter, environment('changed'))) })
  assert.match(textOf(card()), /重新核验本机程序/)
  assert.match(textOf(card()), /1\.6\.4.*1\.6\.6/)
  assert.ok(button('autoBind'))
  assert.equal(button('enableRuntime'), undefined)
  assert.equal(button('connectPreview'), undefined)
  await act(async () => screen.update(React.createElement(AgentAccountCenter, environment('bound'))))
  assert.match(textOf(card()), /重新核验并授权/)
  assert.equal(button('connectPreview'), undefined)
  assert.deepEqual(calls, [])
  await press('enableRuntime')
  assert.deepEqual(calls, [['enable_mac_agent_runtime', 'antigravity', true]])
  assert.equal(refreshes, 1)
})

test('unverified installations do not offer consent or expose raw host errors', async () => {
  const state = makePreview({
    reason: 'private/path/raw-secret',
    macLifecycle: { phase: 'idle', authorized: true, profile: 'personal', approvedVersion: 'private/path' },
  })
  await act(async () => { screen = TestRenderer.create(React.createElement(AgentAccountCenter, baseProps(state))) })
  assert.match(textOf(card()), /程序核验未通过/)
  assert.doesNotMatch(textOf(card()), /private|raw-secret/)
  assert.equal(button('enableRuntime'), undefined)
  assert.equal(button('connectPreview'), undefined)
  assert.ok(button('refreshExit'))
  assert.deepEqual(calls, [])
})

test('renewing an isolated grant never upgrades it to personal', async () => {
  const snap = makePreview({
    reason: '程序版本或摘要已变化，请在「Agent 与账户」重新核验并授权。',
    macLifecycle: { phase: 'idle', authorized: true, profile: 'isolated' },
  })
  await act(async () => { screen = TestRenderer.create(React.createElement(AgentAccountCenter, baseProps(snap))) })
  await press('enableRuntime')
  assert.deepEqual(calls, [['enable_mac_agent_runtime', 'antigravity', false]])
})

test('an empty account Flash directory remains distinct from a subscription block', async () => {
  const snap = makePreview()
  snap.agents.dsh = { ...snap.agents.antigravity, label: 'DeepSeek Harness', connected: true, blocked: false,
    safeToStart: true, authState: 'verified', catalog: { models: [] }, sendBlockedReason: 'private',
    macLifecycle: { phase: 'connected', authorized: true, profile: 'isolated' } }
  await mount(snap)
  const target = screen.root.findByProps({ 'aria-label': 'DeepSeek Harness 连接管理' })
  assert.match(textOf(target), /未确认账户版 V4\.1 Flash/)
  assert.match(textOf(target), /按量付费未获授权/)
  assert.doesNotMatch(textOf(target), /private|已登录|可对话/)
  assert.deepEqual(calls, [])
})

test('a login challenge guides an explicit disconnect and a missing receipt cannot confirm it', async () => {
  for (const [id, key, label] of [['minimax-code', 'minimax-code', '登录隔离账户'], ['grok-build', 'cursor-agent', '登录原生 CLI']]) {
    const snap = makePreview()
    snap.agents[key] = { ...snap.agents.antigravity, connected: true, blocked: false,
      safeToStart: true, authState: 'needsLogin', install: { available: true, verifiedProduct: 'cursor-agent' },
      macLifecycle: { phase: 'connected', authorized: true, profile: 'isolated' } }
    await mount(snap)
    const control = button('disconnectPreview', id)
    assert.equal(control.props.className, 'control-chip')
    assert.equal(button('inspectClient', id), undefined)
    assert.match(textOf(screen.root), new RegExp('断开连接后，点「' + label))
    assert.equal(calls.length, 0)
    onRequest = () => ({ ok: true })
    await press('disconnectPreview', id)
    assert.deepEqual(calls, [['native_preview_request', 'disconnect', key]])
    assert.match(textOf(screen.root), /未确认操作结果/)
    assert.doesNotMatch(textOf(screen.root), /已断开该本机运行时连接/)
    const stopped = { ...snap.agents[key], manualDisconnect: true, connected: false,
      runtime: null, transport: null, jobActive: null, next: null,
      macLifecycle: { ...snap.agents[key].macLifecycle, phase: 'idle' } }
    onRequest = () => ({ ...snap, noProviderMode: false, closed: false, agents: { [key]: stopped } })
    await press('disconnectPreview', id)
    assert.match(textOf(screen.root), /已断开该本机运行时连接/)
    calls.length = 0
  }
})
