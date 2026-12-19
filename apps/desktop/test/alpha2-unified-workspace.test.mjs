// Alpha.2 unified workspace regression. Migrated from the retired DSH Native
// page tests: the cross-vendor session list, the capability driven composer
// and the inline boundary states now live in one surface.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import { buildCodexManifest, buildDshManifest } from '../src/agentCapability.ts'
import { groupUnifiedSessions } from '../src/unifiedSession.ts'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.dispatchEvent = () => true
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
const { Alpha2App } = await loadDesktopModule('/src/Alpha2App.tsx')
after(closeComponentServer)

const capabilityState = {
  status: 'ready',
  capabilities: {
    version: 1,
    profiles: [
      { profile: 'chatOnly', available: true },
      { profile: 'engineeringReadOnly', available: false },
      { profile: 'controlledWorkspaceWrite', available: false },
      { profile: 'controlledToolExecution', available: false },
    ],
    nativeApproval: false,
    fileAccess: false,
    tools: false,
    engineeringDispatch: false,
    cancelActiveTurn: true,
    strictMediumVerified: false,
  },
}

const codexModel = {
  id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'gpt-6.3-astra',
  reasoningCapability: 'supported',
  supportedReasoningEfforts: [{ value: 'low', description: 'Low' }, { value: 'high', description: 'High' }],
  defaultReasoningEffort: 'high',
}
const plainModel = {
  id: 'gpt-5-codex', model: 'gpt-5-codex', displayName: 'gpt-5-codex',
  reasoningCapability: 'unsupported',
  supportedReasoningEfforts: [],
  defaultReasoningEffort: null,
}

const dshCatalog = {
  modelConfigId: 'model', effortConfigId: 'effort',
  models: [{ group: 'deepseek', groupName: 'DeepSeek', value: 'deepseek-r1', name: 'DeepSeek-R1' }],
  efforts: [{ value: 'medium', name: '中' }, { value: 'high', name: '高' }],
  currentModel: 'deepseek-r1', currentEffort: 'high',
}

function dshState(extra = {}) {
  return {
    label: 'DeepSeek Harness', connected: true, blocked: false, reason: null, runtime: 'rt', transport: 'acp',
    hello: null, jobActive: 1, connecting: false, lastError: null, safeToStart: true, startAttempts: 1,
    autoReconnectUsed: false, manualDisconnect: false, next: 'dsh-1',
    install: { available: true, detail: 'fixture' },
    quota: { status: 'unknown', detail: '', buckets: [] },
    ...extra,
  }
}

const codexSession = {
  key: 'codex:11', agentId: 'codex', sourceId: '11', title: 'Codex 会话',
  status: 'idle', updatedAt: null, projectId: null, pinned: false,
}
const dshSession = {
  key: 'dsh:dsh-s1', agentId: 'deepseek-harness', sourceId: 'dsh-s1', title: 'DeepSeek 会话',
  status: 'idle', updatedAt: 1, projectId: null, pinned: false,
}

function baseProps(overrides = {}) {
  const codexManifest = buildCodexManifest({
    models: [codexModel, plainModel],
    capabilityState,
    adapterBlocked: false,
    adapterWarning: null,
    connected: true,
  })
  const dshManifest = buildDshManifest({ state: dshState(), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' })
  const sessions = [codexSession, dshSession]
  return {
    light: true,
    onToggleTheme() {},
    manifests: [codexManifest, dshManifest],
    sessions,
    groups: groupUnifiedSessions(sessions),
    activeSessionKey: null,
    onSelectSession() {},
    projects: [],
    activeProjectId: null,
    onSelectProject() {},
    onCreateProject() {},
    onSendCodex: async () => true,
    onSendDsh: async () => true,
    onStartCodexSession: async () => true,
    onStartDshSession: async () => true,
    onStopCodex() {},
    onStopDsh() {},
    onDshConnect() {},
    onDshDisconnect() {},
    onDshResume() {},
    onDshReconcile() {},
    onCheckStatus() {},
    onReconnect() {},
    onOpenDiagnostics() {},
    codexView: null,
    dshView: null,
    onCodexDraftChange() {},
    onDshDraftChange() {},
    onCodexModelChange() {},
    onDshModelChange() {},
    pendingDecisions: [],
    onCopyDiagnosticBundle() {},
    diagnosticCopyState: '',
    agentAccountPanel: null,
    diagnosticsPanel: null,
    projectPanel: null,
    capabilityState,
    previewSnapshot: null,
    projectName: null,
    ...overrides,
  }
}

async function mount(props) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Alpha2App, props), {
      createNodeMock: () => ({ focus() {}, scrollIntoView() {} }),
    })
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  return renderer
}

function enterEvent(extra = {}) {
  return { key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false }, preventDefault() {}, ...extra }
}

test('the unified list mixes Codex and DeepSeek Harness sessions with their badges', async () => {
  let picked = null
  const r = await mount(baseProps({ onSelectSession: session => { picked = session } }))
  const rows = sessionRows(r)
  assert.equal(rows.length, 2)
  const text = textOf(r.root)
  assert.match(text, /Codex 会话/)
  assert.match(text, /DeepSeek 会话/)
  assert.match(text, /CX/)
  assert.match(text, /DS/)
  await act(async () => { rows[1].props.onClick() })
  assert.equal(picked.agentId, 'deepseek-harness')
  assert.equal(picked.sourceId, 'dsh-s1')
  await act(async () => { r.unmount() })
})

test('Enter does not send while an IME composition is active and never sends twice', async () => {
  let sent = 0
  const r = await mount(baseProps({
    onStartDshSession: async () => { sent += 1; return true },
  }))
  const textarea = r.root.findAllByType('textarea')[0]
  await act(async () => { textarea.props.onChange({ target: { value: '你好' } }) })
  await act(async () => { textarea.props.onKeyDown(enterEvent({ nativeEvent: { isComposing: true } })) })
  assert.equal(sent, 0, 'the IME candidate must not be sent')
  await act(async () => { textarea.props.onKeyDown(enterEvent()) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  assert.equal(sent, 1)
  await act(async () => { r.unmount() })
})

test('a failed send keeps the text and stays on the home composer', async () => {
  const r = await mount(baseProps({ onStartDshSession: async () => false }))
  const textarea = r.root.findAllByType('textarea')[0]
  await act(async () => { textarea.props.onChange({ target: { value: '保留这条输入' } }) })
  await act(async () => { textarea.props.onKeyDown(enterEvent()) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  const current = r.root.findAllByType('textarea')[0]
  assert.equal(current.props.value, '保留这条输入')
  assert.match(textOf(r.root), /开始新的对话/)
  await act(async () => { r.unmount() })
})

test('the send entry stays closed while the Agent is not connected', async () => {
  let sent = 0
  const props = baseProps({ onStartDshSession: async () => { sent += 1; return true } })
  const disconnected = buildDshManifest({
    state: dshState({ connected: false }),
    catalog: dshCatalog,
    installedVersion: '0.3.0-rc.4',
  })
  props.manifests = props.manifests.map(manifest =>
    manifest.agentId === 'deepseek-harness' ? disconnected : manifest,
  )
  const r = await mount(props)
  const textarea = r.root.findAllByType('textarea')[0]
  await act(async () => { textarea.props.onChange({ target: { value: 'x' } }) })
  const button = r.root.findAll(node => node.type === 'button' && textOf(node).includes('发送'))[0]
  assert.equal(button.props.disabled, true)
  await act(async () => { textarea.props.onKeyDown(enterEvent()) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  assert.equal(sent, 0)
  assert.match(textOf(r.root), /正在连接本地 Agent 运行时/)
  await act(async () => { r.unmount() })
})

function sessionRows(renderer) {
  return renderer.root.findAll(
    node =>
      node.props &&
      typeof node.props.className === 'string' &&
      node.props.className.includes('alpha2-session-row'),
  )
}

async function openDeepSeekSession(renderer) {
  const rows = sessionRows(renderer)
  assert.equal(rows.length, 2)
  await act(async () => { rows[1].props.onClick() })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
}

test('the DeepSeek Harness session view offers connect, resume and read-only reconcile', async () => {
  const calls = []
  const dshView = {
    title: 'DeepSeek 会话',
    draft: '',
    messages: [],
    modelId: 'deepseek-r1',
    thinking: 'high',
    canSend: false,
    sendHint: '该会话尚未打开，请先恢复原会话或新建会话。',
    streamingText: null,
    streaming: false,
    cancelPending: false,
    unknownOutcome: null,
    lockedNotice: '',
    connected: false,
    needsResume: true,
    needsReconcile: true,
    manifest: buildDshManifest({ state: dshState({ connected: false }), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' }),
  }
  const r = await mount(
    baseProps({
      dshView,
      activeSessionKey: 'dsh:dsh-s1',
      onDshConnect: () => calls.push('connect'),
      onDshResume: () => calls.push('resume'),
      onDshReconcile: () => calls.push('reconcile'),
    }),
  )
  await openDeepSeekSession(r)
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('恢复原会话'))[0].props.onClick() })
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('只读核对并解除本地锁'))[0].props.onClick() })
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('连接 DeepSeek Harness'))[0].props.onClick() })
  assert.deepEqual(calls, ['resume', 'reconcile', 'connect'])
  await act(async () => { r.unmount() })
})

test('a running turn shows the stop control and a registered cancel is not a stop proof', async () => {
  const calls = []
  const manifest = buildDshManifest({ state: dshState(), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' })
  const dshView = {
    title: 'DeepSeek 会话', draft: '', messages: [], modelId: 'deepseek-r1', thinking: 'high',
    canSend: false, sendHint: '', streamingText: '正在生成', streaming: true, cancelPending: false,
    unknownOutcome: null, lockedNotice: '', connected: true, needsResume: false, needsReconcile: false,
    manifest,
  }
  const r = await mount(
    baseProps({ dshView, activeSessionKey: 'dsh:dsh-s1', onStopDsh: () => calls.push('stop') }),
  )
  await openDeepSeekSession(r)
  const stop = r.root.findAll(node => node.type === 'button' && textOf(node).includes('停止'))[0]
  assert.ok(stop, 'stop control')
  await act(async () => { stop.props.onClick() })
  assert.deepEqual(calls, ['stop'])
  await act(async () => { r.unmount() })

  const registered = { ...dshView, cancelPending: true }
  const r2 = await mount(baseProps({ dshView: registered, activeSessionKey: 'dsh:dsh-s1' }))
  await openDeepSeekSession(r2)
  const pending = r2.root.findAll(node => node.type === 'button' && textOf(node).includes('取消已登记'))[0]
  assert.ok(pending, 'registered cancel state')
  assert.equal(pending.props.disabled, true)
  await act(async () => { r2.unmount() })
})
