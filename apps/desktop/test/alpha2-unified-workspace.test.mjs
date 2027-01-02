import { transportFixture } from './providerFixture.mjs'
// Alpha.2 unified workspace regression. Migrated from the retired DSH Native
// page tests: the cross-vendor session list, the capability driven composer
// and the inline boundary states now live in one surface.
//
// The triple-Agent round adds the Antigravity agent to the same surface: it
// joins one session list, one model and thinking contract and one turn
// policy. The quota read stays disabled for it in every state.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buttonByText, closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import {
  AGENT_BADGE_CODES,
  AGY_BLOCK_REASON,
  buildAgyManifest,
  buildCodexManifest,
  buildDshManifest,
  defaultThinkingFor,
} from '../src/agentCapability.ts'
import { codexFailureNotice, codexSessionsToUnified, codexTurnsToMessages, verifiedCodexReceipt, groupUnifiedSessions, previewSessionsToUnified, firstMessageTitle, verifiedNewCodexSession, verifiedNewPreviewSession } from '../src/unifiedSession.ts'
import { createActivityState } from '../src/runtime.ts'
import { decidePreviewTurn, preparePreviewSelection, previewSelectionRequired, PREVIEW_BLOCK_COPY } from '../src/previewPolicy.ts'
import { isPreviewSnapshot, matchesPreviewTurn, resolveCancelReceipt } from '../src/nativePreviewModel.ts'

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

const agyCatalog = {
  modelConfigId: 'model', effortConfigId: 'thought_level',
  models: [{ group: 'gemini', groupName: 'Gemini', value: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
  efforts: [{ value: 'low', name: '低' }, { value: 'high', name: '高' }],
  currentModel: 'gemini-4-neon', currentEffort: 'high',
}

const agyIsolation = { safe: true, proven: true, quotaAllowed: false, verifiedCliVersion: '1.5.32' }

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

function agyState(extra = {}) {
  return dshState({
    label: 'Antigravity',
    next: 'antigravity-1',
    install: { available: true, isolation: agyIsolation },
    ...extra,
  })
}

const codexSession = {
  key: 'codex:11', agentId: 'codex', sourceId: '11', title: 'Codex 会话',
  status: 'idle', updatedAt: null, projectId: null, pinned: false,
}
const dshSession = {
  key: 'dsh:dsh-s1', agentId: 'deepseek-harness', sourceId: 'dsh-s1', title: 'DeepSeek 会话',
  status: 'idle', updatedAt: 1, projectId: null, pinned: false,
}
const agySession = {
  key: 'antigravity:antigravity-s1', agentId: 'antigravity', sourceId: 'antigravity-s1',
  title: 'Antigravity 会话', status: 'idle', updatedAt: 2, projectId: null, pinned: false,
}

// The component receives eligibility from Desktop, which verifies the full
// runtime binding. This fixture exercises routing once eligibility is granted.
function eligibleStops(...tokens) {
  const permits = session => !!session.stopToken && tokens.includes(session.stopToken)
  return { bySession: new Map(), canStop: permits, stillOwnsStop: permits }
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
  const agyManifest = buildAgyManifest({ state: agyState(), catalog: agyCatalog, isolation: agyIsolation })
  const sessions = [codexSession, dshSession, agySession]
  return {
    light: true,
    onToggleTheme() {},
    manifests: [codexManifest, dshManifest, agyManifest],
    sessions,
    groups: groupUnifiedSessions(sessions),
    activeSessionKey: null,
    onSelectSession() {},
    projects: [],
    activeProjectId: null,
    onSelectProject() {},
    onCreateProject() {},
    onSendCodex: async () => true,
    onSendPreview: async () => true,
    onStartCodexSession: async () => true,
    onStartPreviewSession: async () => true,
    onStopCodex() {},
    onStopPreview() {},
    onPreviewConnect() {},
    onPreviewDisconnect() {},
    onPreviewResume() {},
    onPreviewReconcile() {},
    onCheckStatus() {},
    onReconnect() {},
    onOpenDiagnostics() {},
    codexView: null,
    previewView: null,
    previewNotice: null,
    onCodexDraftChange() {},
    onPreviewDraftChange() {},
    onCodexModelChange() {},
    onPreviewModelChange() {},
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
      createNodeMock: () => ({ focus() {}, scrollIntoView() {}, showModal() {}, close() {} }),
    })
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  return renderer
}

function enterEvent(extra = {}) {
  return { key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false }, preventDefault() {}, ...extra }
}

function sessionRows(renderer) {
  return renderer.root.findAll(
    node =>
      node.props &&
      typeof node.props.className === 'string' &&
      node.props.className.includes('alpha2-session-row'),
  )
}

test('the unified list mixes Codex, DeepSeek Harness and Antigravity sessions with their badges', async () => {
  let picked = null
  const r = await mount(baseProps({ onSelectSession: session => { picked = session } }))
  const rows = sessionRows(r)
  assert.equal(rows.length, 3)
  const text = textOf(r.root)
  assert.match(text, /Codex 会话/)
  assert.match(text, /DeepSeek 会话/)
  assert.match(text, /Antigravity 会话/)
  assert.equal(AGENT_BADGE_CODES.codex, 'CX')
  assert.equal(AGENT_BADGE_CODES['deepseek-harness'], 'DS')
  assert.equal(AGENT_BADGE_CODES.antigravity, 'AG')
  await act(async () => { rows[2].props.onClick() })
  assert.equal(picked.agentId, 'antigravity')
  assert.equal(picked.sourceId, 'antigravity-s1')
  await act(async () => { r.unmount() })
})

test('an unreadable local row shows a recovery notice without hiding healthy conversations', async () => {
  let selected
  const r = await mount(baseProps({ partialWorkspace: true, onSelectSession: item => { selected = item } }))
  try {
    assert.match(textOf(r.root), /已保留原数据/)
    const rows = sessionRows(r)
    assert.ok(rows.length)
    await act(async () => { rows[0].props.onClick() })
    assert.equal(selected.agentId, 'codex')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('the Antigravity manifest follows the host isolation gate and never reports a quota', () => {
  const ready = buildAgyManifest({ state: agyState(), catalog: agyCatalog, isolation: agyIsolation })
  assert.equal(ready.availability, 'ready')
  assert.equal(ready.badgeCode, 'AG')
  assert.equal(ready.capabilities.quotaReporting, 'disabled_by_gate')
  assert.ok(ready.models.length > 0, 'a verified agent offers its catalog')

  // The isolation proof belongs to the host. Without it the agent stays
  // blocked and offers no model at all.
  const blocked = buildAgyManifest({ state: agyState(), catalog: agyCatalog, isolation: { safe: false } })
  assert.equal(blocked.availability, 'blocked_by_gate')
  assert.equal(blocked.blockReasonUserCopy, AGY_BLOCK_REASON)
  assert.equal(blocked.models.length, 0)
  assert.equal(blocked.capabilities.quotaReporting, 'disabled_by_gate')

  // A verified but not connected agent stays selectable and reconnects by hand.
  const disconnected = buildAgyManifest({
    state: agyState({ connected: false }),
    catalog: agyCatalog,
    isolation: agyIsolation,
  })
  assert.equal(disconnected.availability, 'disconnected')
  assert.equal(disconnected.blockReasonUserCopy, undefined)
})

test('host and adapter blocks take precedence over a stale connected flag', () => {
  const blockedAgy = buildAgyManifest({ state: agyState({ connected: true, blocked: true }), catalog: agyCatalog, isolation: agyIsolation })
  assert.equal(blockedAgy.availability, 'blocked_by_gate')
  assert.equal(blockedAgy.capabilities.plainTextChat, false)
  const blockedCodex = buildCodexManifest({
    models: [codexModel], capabilityState, connected: true, adapterBlocked: true, adapterWarning: 'raw host error',
  })
  assert.equal(blockedCodex.availability, 'blocked_by_gate')
  assert.equal(blockedCodex.capabilities.plainTextChat, false)
  const missingDsh = buildDshManifest({ state: undefined, catalog: null, installedVersion: null })
  assert.equal(missingDsh.availability, 'blocked_by_gate')
  assert.equal(missingDsh.capabilities.plainTextChat, false)
})
test('Agent picker, sidebar and settings report the same honest connection state', async () => {
  const props = baseProps()
  props.manifests = props.manifests.map(m => m.agentId === 'antigravity'
    ? { ...m, availability: 'disconnected', connecting: false } : m)
  const r = await mount(props)
  const buttons = () => r.root.findAllByType('button')
  const picker = buttons().find(n => n.props.id === 'home-agent')
  assert.ok(picker)
  await act(async () => picker.props.onClick())
  const choice = buttons().find(n => n.props.role === 'option' && textOf(n).includes('Antigravity'))
  assert.ok(choice)
  assert.match(textOf(choice), /未连接/)
  assert.equal(choice.props.disabled, true)
  assert.equal(choice.findAll(n => n.type === 'span' && n.props.className === 'status-dot is-ready').length, 0)
  const badge = buttons().find(n => n.props.id === 'agent-dock-antigravity')
  assert.match(badge.props.title, /未连接/)
  await act(async () => buttons().find(n => n.props.id === 'agent-dock-profile').props.onClick())
  await act(async () => r.root.findByProps({ id: 'agent-dock-profile-panel' }).findByProps({ 'aria-label': '设置' }).props.onClick())
  await act(async () => r.root.findByProps({ className: 'alpha2-settings-nav' }).findAllByType('button').find(n => textOf(n) === 'Agents 与额度').props.onClick())
  const card = r.root.findAllByType('article').find(n => textOf(n).includes('Antigravity'))
  assert.match(textOf(card), /未连接/)
  assert.doesNotMatch(textOf(card), /已连接|未启动|额度/)
  await act(async () => { r.unmount() })
})

test('a Quick Start draft stays assigned to the Agent the card explicitly selected', async () => {
  const destinations = []
  const r = await mount(baseProps({
    onStartCodexSession: async () => { destinations.push('codex'); return true },
    onStartPreviewSession: async () => { destinations.push('preview'); return true },
  }))
  const quick = () => r.root.findAllByType('button').find(n => textOf(n).includes('审阅技术方案与契约'))
  await act(async () => quick().props.onClick())
  assert.deepEqual(destinations, [], 'quick start only writes a draft')
  const input = () => r.root.findByType('textarea')
  await act(async () => input().props.onChange({ target: { value: '保留我实际编辑的内容' } }))
  await act(async () => quick().props.onClick())
  assert.equal(input().props.value, '保留我实际编辑的内容')
  assert.deepEqual(destinations, [])
  await act(async () => r.root.findAllByType('textarea')[0].props.onKeyDown(enterEvent()))
  assert.deepEqual(destinations, ['codex'])
  await act(async () => { r.unmount() })
})
test('the search overlay opens a project with no sessions and never restores or sends implicitly', async () => {
  const picked = []
  const props = { ...baseProps(), sessions: [], groups: [],
    projects: [{ id: 9, name: '实验 数据', archived: true }, { id: 4, name: '实验 数据' }, { id: 3, name: 'Café' }],
    onSelectProject: id => picked.push(id), onSelectSession: () => assert.fail(),
    onStartCodexSession: () => assert.fail(), onStartPreviewSession: () => assert.fail(),
  }
  const r = await mount(props)
  try {
    const root = r.root
    const input = () => root.findByProps({ role: 'combobox' })
    const options = () => root.findAllByProps({ role: 'option' })
    await act(async () => root.findAllByType('button').find(n => textOf(n).includes('搜索')).props.onClick())
    await act(async () => input().props.onChange({ target: { value: '数据 实验' } }))
    assert.equal(options().length, 0)
    await act(async () => buttonByText(root.findByType('dialog'), '项目').props.onClick())
    assert.equal(input().props['aria-label'], '搜索项目')
    assert.equal(options().length, 2)
    assert.match(textOf(options()[0]), /实验 数据 · 2已归档项目/)
    assert.match(textOf(options()[1]), /实验 数据 · 1项目/)
    const enter = extra => act(async () => input().props.onKeyDown({
      key: 'Enter', nativeEvent: {}, currentTarget: { value: '数据 实验' }, preventDefault() {}, ...extra,
    }))
    await enter({ nativeEvent: { isComposing: true } })
    assert.deepEqual(picked, [])
    await act(async () => r.update(React.createElement(Alpha2App, { ...props, projects: [...props.projects].reverse() })))
    assert.equal(options()[1].props['aria-selected'], true)
    await act(async () => r.update(React.createElement(Alpha2App, { ...props, projects: props.projects.slice(1) })))
    await enter({})
    assert.deepEqual(picked, [])
    await act(async () => options()[0].props.onClick())
    assert.deepEqual(picked, [4])
    assert.equal(root.findAllByType('dialog').length, 0)
  } finally {
    await act(async () => r.unmount())
  }
})

test('search and inbox are one viewport overlay at a time and Escape dismisses it', async () => {
  const css = readFileSync(new URL('../src/alpha2.css', import.meta.url), 'utf8')
  assert.match(css, /\.alpha2-overlay\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;/s)
  assert.match(css, /\.alpha2-palette-list\s*\{[^}]*overflow-y:\s*auto;/s)
  const r = await mount(baseProps())
  const dialogs = () => r.root.findAll(n => n.type === 'dialog' || (n.type === 'div' && n.props.className === 'alpha2-overlay'))
  const nav = label => r.root.findAllByType('button').find(n => textOf(n).includes(label))
  await act(async () => nav('搜索').props.onClick())
  assert.equal(dialogs().length, 1)
  assert.equal(dialogs()[0].props['aria-label'], '搜索会话')
  await act(async () => nav('收件箱').props.onClick())
  assert.equal(dialogs().length, 1)
  assert.equal(dialogs()[0].props['aria-label'], '收件箱')
  assert.match(textOf(dialogs()[0]), /当前没有需要你处理的事项/)
  assert.doesNotMatch(textOf(dialogs()[0]), /后续版本/)
  await act(async () => dialogs()[0].props.onKeyDown({ key: 'Escape', stopPropagation() {} }))
  assert.equal(dialogs().length, 0)
  await act(async () => { r.unmount() })
})
test('both host agents join one session list', () => {
  const snapshot = {
    agents: {},
    sessions: [
      { id: 'dsh-s1', agent: 'dsh', title: 'DeepSeek 会话', createdAt: 1, history: [], open: true, present: true, locked: false, config: null, cwd: '', model: null, effort: null, nativeSessionId: null },
      { id: 'antigravity-s1', agent: 'antigravity', title: 'Antigravity 会话', createdAt: 2, history: [], open: true, present: true, locked: false, config: null, cwd: '', model: null, effort: null, nativeSessionId: null },
    ],
  }
  const unified = previewSessionsToUnified(snapshot, null)
  assert.equal(unified.length, 2)
  assert.equal(unified[0].agentId, 'deepseek-harness')
  assert.equal(unified[1].agentId, 'antigravity')
  assert.equal(unified[0].key, 'dsh:dsh-s1')
  assert.equal(unified[1].key, 'antigravity:antigravity-s1')
})

test('a cancel receipt is not a workspace snapshot', () => {
  assert.equal(isPreviewSnapshot({ queued: true, stopConfirmed: false }), false)
  assert.equal(isPreviewSnapshot(null), false)
  assert.equal(isPreviewSnapshot('cancel'), false)
  assert.equal(isPreviewSnapshot({ agents: {}, sessions: [] }), true)
})

test('the cancel arm commits a snapshot and never the receipt', () => {
  const snapshot = { agents: { dsh: {}, antigravity: {} }, sessions: [] }
  const receipt = { queued: true, stopConfirmed: false }
  // The re-read snapshot is what the workspace keeps.
  assert.equal(resolveCancelReceipt(receipt, snapshot), snapshot)
  // A receipt alone is never committed.
  assert.equal(resolveCancelReceipt(receipt, null), null)
  assert.equal(resolveCancelReceipt(receipt, { nonsense: true }), null)
  // A receipt that looks like a snapshot is refused all the same.
  assert.equal(resolveCancelReceipt(snapshot, null), null)
})

test('the turn policy refuses a turn that may not run', () => {
  const facts = {
    agentName: 'Antigravity',
    connected: true,
    hasRequest: true,
    sessionOpen: true,
    sessionLocked: false,
    hasCatalog: true,
    selectionRequired: false,
  }
  assert.equal(decidePreviewTurn(facts).ok, true)

  const disconnected = decidePreviewTurn({ ...facts, connected: false })
  assert.equal(disconnected.ok, false)
  assert.match(disconnected.reason, /Antigravity 尚未连接本地运行时/)

  const noRequest = decidePreviewTurn({ ...facts, hasRequest: false })
  assert.equal(noRequest.ok, false)
  assert.match(noRequest.reason, /请求标识/)

  const locked = decidePreviewTurn({ ...facts, sessionLocked: true })
  assert.equal(locked.ok, false)
  assert.match(locked.reason, /只读核对结果/)

  const notOpen = decidePreviewTurn({ ...facts, sessionOpen: false })
  assert.equal(notOpen.ok, false)
  assert.match(notOpen.reason, /恢复原会话或新建会话/)

  // A chosen model that the session cannot apply stops the turn.
  const noCatalog = decidePreviewTurn({
    ...facts,
    hasCatalog: false,
    selectionRequired: true,
  })
  assert.equal(noCatalog.ok, false)
  assert.equal(noCatalog.reason, PREVIEW_BLOCK_COPY.noCatalog)

  // Without a pending selection a session without a catalog may still run.
  const allowed = decidePreviewTurn({
    ...facts,
    hasCatalog: false,
    selectionRequired: false,
  })
  assert.equal(allowed.ok, true)
})

test('a selection is only required when the session carries another value', () => {
  const catalog = {
    modelConfigId: 'model',
    effortConfigId: 'thought_level',
    currentModel: 'gemini-4-neon',
    currentEffort: 'high',
  }
  assert.equal(previewSelectionRequired(catalog, 'gemini-4-neon', 'high'), false)
  assert.equal(previewSelectionRequired(catalog, 'gemini-4-carbon', 'high'), true)
  assert.equal(previewSelectionRequired(catalog, 'gemini-4-neon', 'low'), true)
  assert.equal(previewSelectionRequired(null, 'gemini-4-neon', ''), true)
  assert.equal(previewSelectionRequired(null, '', ''), false)
})

test('the default surface copy carries no engineering identifier', () => {
  const forbidden = [
    'ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'Pool',
    'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN',
  ]
  const copy = Object.values(PREVIEW_BLOCK_COPY).join(' ') + ' ' + AGY_BLOCK_REASON
  for (const token of forbidden) {
    assert.equal(copy.includes(token), false, 'the default surface must not contain ' + token)
  }
})

test('Enter does not send while an IME composition is active and never sends twice', async () => {
  let sent = 0
  const r = await mount(baseProps({
    onStartPreviewSession: async () => { sent += 1; return true },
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

test('a failed send keeps the text and reports the blocked reason', async () => {
  const r = await mount(baseProps({
    onStartPreviewSession: async () => false,
    previewNotice: { agent: 'deepseek-harness', text: PREVIEW_BLOCK_COPY.modelFailed },
  }))
  assert.doesNotMatch(textOf(r.root), /所选模型未能应用/)
  const textarea = r.root.findAllByType('textarea')[0]
  await act(async () => { textarea.props.onChange({ target: { value: '保留这条输入' } }) })
  assert.doesNotMatch(textOf(r.root), /所选模型未能应用/)
  await act(async () => { textarea.props.onKeyDown(enterEvent()) })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  const current = r.root.findAllByType('textarea')[0]
  assert.equal(current.props.value, '保留这条输入')
  assert.match(textOf(r.root), /你的下一个创造，从这里开始/)
  assert.match(textOf(r.root), /所选模型未能应用，已停止发送。/)
  await act(async () => { r.unmount() })
})

test('new chat defaults to an available Agent when the preferred local Agent is disconnected', async () => {
  const destinations = []
  const props = baseProps({
    onStartCodexSession: async () => { destinations.push('codex'); return true },
    onStartPreviewSession: async () => { destinations.push('preview'); return true },
  })
  props.manifests = props.manifests.map(m => m.agentId === 'deepseek-harness' ? { ...m, availability: 'disconnected' } : m)
  const r = await mount(props)
  const input = r.root.findAllByType('textarea')[0]
  await act(async () => { input.props.onChange({ target: { value: 'A local test draft' } }) })
  await act(async () => { input.props.onKeyDown(enterEvent()) })
  assert.deepEqual(destinations, ['codex'])
  await act(async () => { r.unmount() })
})
test('an unverified account cannot own a quick start, menu selection or standalone draft', async () => {
  const props = baseProps({ codexAccountRequired: true })
  const r = await mount(props)
  const buttons = () => r.root.findAllByType('button')
  assert.equal(buttons().some(n => textOf(n).includes('审阅技术方案与契约')), false)
  await act(async () => buttons().find(n => n.props.id === 'home-agent').props.onClick())
  const codex = buttons().find(n => n.props.role === 'option' && textOf(n).includes('Codex'))
  assert.equal(codex.props.disabled, true)
  assert.match(textOf(codex), /核对 Codex 账号/)
  const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
  const active = r.root.findByType(HomeComposer).props
  let sent = 0
  const stale = { ...active, agentId: 'codex', text: '保留原文', onSubmit: () => { sent++ }, canSubmit: true }
  await act(async () => r.update(React.createElement(HomeComposer, stale)))
  const field = r.root.findByType('textarea')
  assert.equal(field.props.disabled, true)
  assert.ok(buttons().find(n => n.props.className === 'primary alpha2-send').props.disabled)
  await act(async () => field.props.onKeyDown(enterEvent()))
  assert.equal(sent, 0)
  await act(async () => r.unmount())
})

test('a temporary block prefers another ready host but never redirects a draft in progress', async () => {
  const props = baseProps({ composerBlock: agent => agent === 'deepseek-harness' ? '使用中' : '' })
  const r = await mount(props)
  const active = () => r.root.findByProps({ id: 'home-agent' }).props['aria-label']
  assert.match(active(), /Codex/)
  await act(async () => r.root.findByType('textarea').props.onChange({target:{value:'只给 Codex'}}))
  await act(async () => r.update(React.createElement(Alpha2App, { ...props, composerBlock: () => '' })))
  assert.match(active(), /Codex/)
  await act(async () => r.update(React.createElement(Alpha2App, { ...props, codexAccountRequired: true })))
  assert.equal(r.root.findAllByType('textarea').length, 0)
  assert.match(textOf(r.root), /草稿已保留/)
  await act(async () => r.update(React.createElement(Alpha2App, props)))
  assert.equal(r.root.findByType('textarea').props.value, '只给 Codex')
  await act(async () => r.unmount())
})

test('the send entry stays closed while the Agent is not connected', async () => {
  let sent = 0
  const props = baseProps({ onStartPreviewSession: async () => { sent += 1; return true } })
  const disconnected = buildDshManifest({
    state: dshState({ connected: false }),
    catalog: dshCatalog,
    installedVersion: '0.3.0-rc.4',
  })
  props.manifests = props.manifests.map(manifest =>
    manifest.agentId === 'deepseek-harness' ? disconnected : { ...manifest, availability: 'disconnected' },
  )
  const r = await mount(props)
  assert.equal(r.root.findAllByType('textarea').length, 0)
  assert.equal(r.root.findAllByType('button').some(b => textOf(b).includes('发送')), false)
  const entry = r.root.findByProps({ 'aria-label': '开始工作' })
  assert.match(textOf(entry), /连接 Agent/)
  await act(async () => entry.findAllByType('button').find(b => textOf(b).includes('暂时跳过')).props.onClick())
  assert.match(textOf(entry), /本地工作台/)
  assert.equal(sent, 0)
  await act(async () => { r.unmount() })
})

async function openSession(renderer, index) {
  const rows = sessionRows(renderer)
  await act(async () => { rows[index].props.onClick() })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
}

test('the DeepSeek Harness session view offers connect, resume and read-only reconcile', async () => {
  const calls = []
  const wireModel = JSON.stringify({ model: 'r1', vendor: 'dsh' })
  const catalog = { ...dshCatalog, models: [{ ...dshCatalog.models[0], value: wireModel }] }
  const previewView = {
    agentId: 'deepseek-harness',
    id: 'dsh-s1',
    stopToken: 'dsh-r1',
    title: 'DeepSeek 会话',
    draft: '',
    messages: [],
    modelId: wireModel,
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
    manifest: buildDshManifest({ state: dshState({ connected: false }), catalog, installedVersion: '0.3.0-rc.4' }),
  }
  const r = await mount(
    baseProps({
      previewView,
      activeSessionKey: 'dsh:dsh-s1',
      onPreviewConnect: agent => calls.push('connect:' + agent),
      onPreviewResume: agent => calls.push('resume:' + agent),
      onPreviewReconcile: agent => calls.push('reconcile:' + agent),
    }),
  )
  await openSession(r, 1)
  const header = r.root.findByType('header')
  const selected = r.root.findAll(node => node.type === 'option' && node.props.value === wireModel)[0]
  assert.equal(textOf(selected), 'DeepSeek-R1')
  assert.ok(textOf(header).includes(textOf(selected)), 'header and model picker share the exact catalog label')
  assert.ok(!textOf(header).includes(wireModel), 'provider wire model details stay out of the primary UI')
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('恢复原会话'))[0].props.onClick() })
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('只读核对结果'))[0].props.onClick() })
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('连接 DeepSeek Harness'))[0].props.onClick() })
  assert.deepEqual(calls, ['resume:deepseek-harness', 'reconcile:deepseek-harness', 'connect:deepseek-harness'])
  await act(async () => { r.unmount() })
})

test('the Antigravity session view uses the same recovery actions', async () => {
  const calls = []
  const manifest = buildAgyManifest({ state: agyState({ connected: false }), catalog: agyCatalog, isolation: agyIsolation })
  const previewView = {
    agentId: 'antigravity',
    id: 'antigravity-s1',
    stopToken: null,
    title: 'Antigravity 会话',
    draft: '',
    messages: [],
    modelId: 'gemini-4-neon',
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
    needsReconcile: false,
    manifest,
  }
  const r = await mount(
    baseProps({
      previewView,
      activeSessionKey: 'antigravity:antigravity-s1',
      onPreviewConnect: agent => calls.push('connect:' + agent),
      onPreviewResume: agent => calls.push('resume:' + agent),
    }),
  )
  await openSession(r, 2)
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('恢复原会话'))[0].props.onClick() })
  await act(async () => { r.root.findAll(node => node.type === 'button' && textOf(node).includes('连接 Antigravity'))[0].props.onClick() })
  assert.deepEqual(calls, ['resume:antigravity', 'connect:antigravity'])
  await act(async () => { r.unmount() })
})

test('a running turn shows the stop control and a registered cancel is not a stop proof', async () => {
  const calls = []
  const manifest = buildDshManifest({ state: dshState(), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' })
  const previewView = {
    agentId: 'deepseek-harness',
    id: 'dsh-s1',
    stopToken: 'dsh-r1',
    title: 'DeepSeek 会话', draft: '', messages: [], modelId: 'deepseek-r1', thinking: 'high',
    canSend: false, sendHint: '', streamingText: '正在生成', streaming: true, cancelPending: false,
    unknownOutcome: null, lockedNotice: '', connected: true, needsResume: false, needsReconcile: false,
    manifest,
  }
  const r = await mount(
    baseProps({ previewView, activeSessionKey: 'dsh:dsh-s1', onStopPreview: () => calls.push('stop'),
      sessions: [codexSession, { ...dshSession, stopToken: 'dsh-r1', status: 'running' }, agySession],
      workbench: eligibleStops('dsh-r1') }),
  )
  await openSession(r, 1)
  const stop = r.root.findAll(node => node.type === 'button' && textOf(node).includes('停止'))[0]
  assert.ok(stop, 'stop control')
  await act(async () => { stop.props.onClick() })
  assert.deepEqual(calls, ['stop'])
  await act(async () => { r.unmount() })

  const registered = { ...previewView, cancelPending: true }
  const r2 = await mount(baseProps({ previewView: registered, activeSessionKey: 'dsh:dsh-s1' }))
  await openSession(r2, 1)
  const pending = r2.root.findAll(node => node.type === 'button' && textOf(node).includes('取消已登记'))[0]
  assert.ok(pending, 'registered cancel state')
  assert.equal(pending.props.disabled, true)
  await act(async () => { r2.unmount() })
})

test('Preview actions retain the displayed or drawer-row session identity after switching', async () => {
  const calls = []
  const view = {
    id: 'dsh-s1',
    agentId: 'deepseek-harness',
    id: 'dsh-s1',
    stopToken: 'dsh-r1',
    title: 'First DSH',
    draft: '', messages: [], modelId: 'deepseek-r1', thinking: 'high',
    canSend: false, sendHint: '', streamingText: null, streaming: false,
    cancelPending: false, unknownOutcome: null, lockedNotice: '',
    connected: true, needsResume: true, needsReconcile: true,
    manifest: buildDshManifest({ state: dshState(), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' }),
  }
  const background = { ...dshSession, key: 'dsh:dsh-s2', sourceId: 'dsh-s2', title: 'Second DSH', status: 'running', stopToken: 'dsh-r2' }
  const unbound = { ...background, key: 'dsh:dsh-s3', sourceId: 'dsh-s3', title: 'Unbound DSH', stopToken: undefined }
  const codexBackground = { ...codexSession, status: 'running', stopToken: 'codex-r3' }
  const sessions = [codexBackground, dshSession, background, unbound, agySession]
  const props = baseProps({
    sessions, groups: groupUnifiedSessions(sessions), previewView: view,
    workbench: eligibleStops('codex-r3', 'dsh-r2'),
    activeSessionKey: 'dsh:dsh-s1',
    onPreviewResume: (...args) => calls.push(['resume', ...args]),
    onPreviewReconcile: (...args) => calls.push(['reconcile', ...args]),
    onStopPreview: (...args) => calls.push(['stop', ...args]),
    onStopCodex: (...args) => calls.push(['stop-codex', ...args]),
  })
  const r = await mount(props)
  try {
    await openSession(r, 1)
    const resume = r.root.findAll(node => node.type === 'button' && textOf(node).includes('恢复原会话'))[0].props.onClick
    const reconcile = r.root.findAll(node => node.type === 'button' && textOf(node).includes('只读核对结果'))[0].props.onClick
    await act(async () => {
      r.update(React.createElement(Alpha2App, { ...props, activeSessionKey: 'dsh:dsh-s2', previewView: { ...view, id: 'dsh-s2', title: 'Second DSH' } }))
      resume()
      reconcile()
    })
    const activity = r.root.findAll(node => node.type === 'button' && node.props['aria-label']?.startsWith('全局 Agent 活动'))[0]
    assert.ok(activity, 'activity drawer toggle')
    await act(async () => { r.update(React.createElement(Alpha2App, props)); activity.props.onClick() })
    const stopButtons = r.root.findAll(node => node.type === 'button' && node.props.className === 'control-link' && textOf(node) === '停止')
    assert.equal(stopButtons.length, 2, 'unbound running history has no Stop button')
    await act(async () => { stopButtons.forEach(button => button.props.onClick()) })
    assert.deepEqual(calls, [
      ['resume', 'deepseek-harness', 'dsh-s1'],
      ['reconcile', 'deepseek-harness', 'dsh-s1'],
      ['stop-codex', '11', 'codex-r3'],
      ['stop', 'deepseek-harness', 'dsh-s2', 'dsh-r2'],
    ])
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('cancel identity rejects a same-session receipt belonging to an earlier request', () => {
  const first = { agent: 'dsh', id: 'session', request: 'r1' }
  assert.equal(matchesPreviewTurn(first, first), true)
  assert.equal(matchesPreviewTurn({ ...first, request: 'r2' }, first), false)
  assert.equal(matchesPreviewTurn({ ...first, id: 'other' }, first), false)
  assert.equal(matchesPreviewTurn({ ...first, agent: 'antigravity' }, first), false)
  assert.equal(matchesPreviewTurn(null, first), false)
})

test('a delayed cancel receipt cannot update a later turn in the same Preview session', async () => {
  const previousTauri = globalThis.__TAURI_INTERNALS__
  const operations = []
  const deferred = new Map()
  const snapshot = {
    agents: { dsh: { runtime: 'rt', transport: 'acp', next: 'first' } },
    sessions: [{ agent: 'dsh', id: 'same', nativeSessionId: 'native', locked: false, history: [] }],
  }
  globalThis.__TAURI_INTERNALS__ = {
    invoke(raw, args) {
      const [command, { request }] = transportFixture(raw, args)
      assert.equal(command, 'native_preview_request')
      operations.push(request)
      if (request.op === 'send' || request.op === 'cancel') {
        return new Promise(resolve => deferred.set(request.op + ':' + request.request, resolve))
      }
      return Promise.resolve(snapshot)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  const { usePreviewHost } = await loadDesktopModule('/src/previewHost.ts')
  let host
  function Fixture() {
    host = usePreviewHost()
    return null
  }
  let renderer
  try {
    await act(async () => { renderer = TestRenderer.create(React.createElement(Fixture)) })
    let first, oldCancel, second
    await act(async () => { first = host.run({ op: 'send', agent: 'dsh', id: 'same', request: 'first', text: 'fixture one' }) })
    await act(async () => { oldCancel = host.cancel('dsh', 'same', 'first') })
    const completed = {
      agents: { dsh: { ...snapshot.agents.dsh, next: 'second' } },
      sessions: [{ ...snapshot.sessions[0], history: [{
        request: 'first', prompt: 'fixture one', state: 'completed',
        outcome: { runtimeId: 'rt', sessionId: 'native', requestId: 'first' },
      }] }],
    }
    await act(async () => { deferred.get('send:first')(completed); await first })
    await act(async () => { second = host.run({ op: 'send', agent: 'dsh', id: 'same', request: 'second', text: 'fixture two' }) })
    const beforeReceipt = operations.length
    await act(async () => {
      deferred.get('cancel:first')({ queued: true, stopConfirmed: false })
      await oldCancel
    })
    assert.equal(host.stream.request, 'second')
    assert.equal(host.stream.cancelRegistered, false)
    assert.equal(operations.length, beforeReceipt, 'stale receipt must not poll or commit a snapshot')
    await act(async () => { assert.equal(await host.cancel('dsh', 'same', 'first'), false) })
    assert.equal(operations.length, beforeReceipt, 'stale click must not make another IPC call')
    await act(async () => {
      deferred.get('send:second')(completed)
      assert.equal(await second, null, 'a stale final snapshot must not acknowledge the new send')
    })
    assert.equal(host.snapshot.sessions[0].locked, true)
    assert.equal(host.snapshot.sessions[0].history.at(-1).request, 'second')
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
    globalThis.__TAURI_INTERNALS__ = previousTauri
  }
})

test('an explicit choice must not be ignored when a selector is absent', () => {
  assert.equal(previewSelectionRequired({ ...agyCatalog, effortConfigId: null }, 'gemini-4-neon', 'high'), true)
  assert.equal(previewSelectionRequired({ ...agyCatalog, modelConfigId: null }, 'gemini-4-neon', ''), true)
})

test('switching models re-reads the selector and re-applies an effort reset by the model switch', async () => {
  const calls = []
  const view = { id: 'agy-a', agent: 'antigravity', nativeSessionId: 'native-a', open: true, locked: false }
  const state = config => ({ agents: { antigravity: agyState() }, sessions: [{ ...view, config }] })
  const initial = { ...agyCatalog, models: [...agyCatalog.models, { value: 'gemini-4-carbon' }] }
  const postModel = { ...initial, currentModel: 'gemini-4-carbon', currentEffort: 'low', effortConfigId: 'replacement-effort' }
  const outcome = await preparePreviewSelection(state(initial), view, 'gemini-4-carbon', 'high', async (key, value) => {
    calls.push([key, value])
    return key === 'model' ? state(postModel) : state({ ...postModel, currentEffort: 'high' })
  })
  assert.deepEqual(calls, [['model', 'gemini-4-carbon'], ['replacement-effort', 'high']])
  assert.deepEqual(outcome.selection, { model: 'gemini-4-carbon', effort: 'high' })
  const wrong = await preparePreviewSelection(state(initial), view, 'gemini-4-carbon', 'high', async () =>
    ({ ...state(postModel), sessions: [{ ...view, nativeSessionId: 'native-b', config: postModel }] }))
  assert.deepEqual(wrong, { ok: false, reason: PREVIEW_BLOCK_COPY.modelFailed })
  const choice = buildAgyManifest({ state: agyState(), isolation: agyIsolation, catalog: {
    ...agyCatalog, currentEffort: 'high-extended',
    efforts: [{ value: 'high', name: 'High' }, { value: 'high-extended', name: 'Extended High' }],
  } }).models[0]
  assert.equal(defaultThinkingFor(choice), 'high-extended')
})


test('activity drawer distinguishes Antigravity from DSH and excludes idle never-run sessions', async () => {
  const running = { ...agySession, status: 'running', title: 'Running Antigravity', stopToken: 'test-only',
    activity: { requestId: 'request-a', stage: 'replying', startedAt: Date.now() - 4200, finishedAt: null } }
  const idle = { ...dshSession, status: 'idle', title: 'Never ran' }
  const recent = { ...codexSession, status: 'idle', title: 'Observed completion',
    activity: { requestId: 'request-c', stage: 'completed', startedAt: 1000, finishedAt: 4000 } }
  const sessions = [running, idle, recent]
  const initial = [idle, recent]
  const r = await mount(baseProps({ sessions: initial, groups: groupUnifiedSessions(initial) }))
  try {
    const drawers = () => r.root.findAll(node => node.type === 'aside' && node.props['aria-label'] === '全局 Agent 活动')
    assert.equal(drawers().length, 0)
    await act(async () => {
      r.update(React.createElement(Alpha2App, baseProps({ sessions, groups: groupUnifiedSessions(sessions) })))
    })
    const activityToggle = () => r.root.findAll(node => node.type === 'button' && node.props['aria-label']?.startsWith('全局 Agent 活动'))[0]
    assert.equal(drawers().length, 0, 'first observed turn does not open the drawer')
    assert.equal(activityToggle().props['aria-expanded'], false)
    assert.match(activityToggle().props['aria-label'], /1 运行中/)
    await act(async () => { activityToggle().props.onClick() })
    assert.equal(drawers().length, 1, 'visible running indicator opens the drawer only when clicked')
    const drawer = r.root.findAll(node => node.type === 'aside' && node.props['aria-label'] === '全局 Agent 活动')[0]
    assert.match(textOf(drawer), /Antigravity/)
    assert.doesNotMatch(textOf(drawer), /DeepSeek Harness|Never ran/)
    assert.match(textOf(drawer), /Observed completion/)
    assert.match(textOf(drawer), /已完成/)
    assert.match(textOf(drawer), /3 秒/)
    await openSession(r, 0)
    assert.equal(drawers().length, 1)
    const close = r.root.findAll(node => node.type === 'button' && node.props['aria-label'] === '收起活动抽屉')[0]
    await act(async () => { close.props.onClick() })
    await act(async () => { r.update(React.createElement(Alpha2App, baseProps({ sessions: initial, groups: groupUnifiedSessions(initial) }))) })
    await act(async () => { r.update(React.createElement(Alpha2App, baseProps({ sessions, groups: groupUnifiedSessions(sessions) }))) })
    assert.equal(drawers().length, 0, 'manual close stays respected when activity changes')
  } finally {
    await act(async () => { r.unmount() })
  }
})


test('activity projection attributes a locally pending Codex send to its origin, not the selected tab', () => {
  const state = createActivityState()
  const result = codexSessionsToUnified({
    sessions: [{ id: 11, name: 'Sending A' }, { id: 12, name: 'Viewing B' }],
    turns: [], selectedSessionId: 12, activityState: state, busy: true, submittingSessionId: 11, projectId: null,
  })
  assert.equal(result[0].status, 'running')
  assert.equal(result[0].activity.stage, 'submitting')
  assert.equal(result[0].stopToken, undefined)
  assert.equal(result[1].status, 'idle')
  assert.equal(result[1].activity, undefined)
})

test('a released failure survives navigation and cannot turn into a reply or a request to resend', () => {
  const expected = { request: 'r', runtimeId: 'owner', session: 1, project: 3, prompt: 'question', model: 'x' }
  const item = { id: 1, prompt: 'question', reply: null, requestId: 'r', model: 'x',
    threadId: 'thread', turnId: 'turn', runtimeId: 'owner', state: 'failed' }
  const receipt = { project: 3, session: 1, turns: [item] }
  for (const state of ['failed', 'interrupted']) {
    const turn = { ...item, state }
    const turns = [turn, { id: 2, state: 'note', prompt: 'note', reply: null }]
    assert.equal(verifiedCodexReceipt({ ...receipt, turns }, expected), state)
    assert.match(codexFailureNotice(turns), /新建会话/)
    const sessions = codexSessionsToUnified({ sessions: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
      turns, selectedSessionId: 1, activityState: createActivityState(), busy: false, projectId: 3 })
    assert.equal(sessions[0].status, 'error')
    assert.equal(sessions[0].activity.stage, 'failed')
    assert.equal(sessions[1].status, 'idle')
    assert.equal(codexTurnsToMessages([{ ...turn, reply: 'stale' }]).length, 1)
  }
  const ok = { ...item, state: 'completed', reply: 'yes' }
  assert.equal(verifiedCodexReceipt({ ...receipt, turns: [ok] }, expected), 'completed')
  assert.equal(verifiedCodexReceipt({ ...receipt, turns: [ok, item] }, expected), undefined)
  for (const change of [{ runtimeId: 'other' }, { model: 'other' }, { prompt: 'other' },
    { requestId: 'other' }, { threadId: null }, { turnId: '' }, { reply: ' ' }]) {
    assert.equal(verifiedCodexReceipt({ ...receipt, turns: [{ ...ok, ...change }] }, expected), undefined)
  }
  for (const change of [{ session: 2 }, { project: null }]) {
    assert.equal(verifiedCodexReceipt({ ...receipt, ...change }, expected), undefined)
  }
})

test('Preview history does not invent elapsed time, running work, or success', () => {
  const sess = { id: 's1', agent: 'antigravity', title: 'AGY', createdAt: 123, locked: false }
  const pending = { ...sess, history: [{ request: 'p', state: 'pending' }] }
  const unobserved = previewSessionsToUnified({ sessions: [pending] }, null)[0]
  assert.equal(unobserved.status, 'needs_human')
  assert.deepEqual(unobserved.activity, { requestId: 'p', stage: 'unknown', startedAt: null, finishedAt: null })
  const declined = { ...sess, history: [{ request: 'p', state: 'completed', outcome: { businessResult: 'refused' } }] }
  const observed = previewSessionsToUnified({ sessions: [declined] }, null, [
    { agent: 'antigravity', id: 's1', request: 'p', startedAt: 1000, finishedAt: 2000 },
  ])[0]
  assert.deepEqual(observed.activity, { requestId: 'p', stage: 'incomplete', startedAt: 1000, finishedAt: 2000 })
})

test('DSH cancellation needs matching terminal evidence, not a registered cancel', () => {
  const outcome = { runtimeId: 'rt', text: '', businessResult: 'cancelled', stopReason: 'cancelled', sessionId: 'native',
    requestId: 'r', stopConfirmed: false }
  function stage(overrides) {
    const session = { id: 's', agent: 'dsh', nativeSessionId: 'native', createdAt: 0, locked: false,
      history: [{ request: 'r', cancelRegistered: true, state: 'completed', outcome: { ...outcome, ...overrides } }] }
    return previewSessionsToUnified({ sessions: [session] }, null)[0].activity.stage
  }
  assert.equal(stage({}), 'cancelled')
  assert.equal(stage({ requestId: 'old' }), 'incomplete')
  assert.equal(stage({ sessionId: 'different' }), 'incomplete')
  assert.equal(stage({ stopReason: 'end_turn' }), 'incomplete')
  assert.equal(stage({ stopReason: 'end_turn', businessResult: 'text' }), 'unknown')
  assert.equal(stage({ stopReason: 'end_turn', businessResult: 'text', text: 'normal reply' }), 'completed')
})

test('project composer starts an explicitly associated conversation and independent home stays unscoped', async () => {
  const calls = []
  const r = await mount(baseProps({
    projects: [{ id: 41, name: 'Project Cedar' }, { id: 42, name: 'Different Project' }],
    activeProjectId: 41,
    onStartPreviewSession: async (...args) => { calls.push(args); return false },
  }))
  try {
    const project = r.root.findAll(node => node.type === 'button' && textOf(node).includes('Project Cedar'))[0]
    await act(async () => { project.props.onClick() })
    const chooser = r.root.findAll(node => node.type === 'select' && node.props['aria-label'] === '项目')[0]
    assert.equal(chooser?.props.value, '41')
    assert.equal(chooser.props.disabled, true)
    const box = r.root.findAllByType('textarea')[0]
    await act(async () => { box.props.onChange({ target: { value: 'project fixture' } }) })
    await act(async () => { r.root.findAllByType('textarea')[0].props.onKeyDown(enterEvent()) })
    assert.equal(calls.length, 1)
    assert.equal(calls[0][3], 'deepseek-harness')
    assert.equal(calls[0][4], 41)
    const different = r.root.findAll(node => node.type === 'button' && textOf(node).includes('Different Project'))[0]
    await act(async () => { different.props.onClick() })
    assert.equal(r.root.findAllByType('textarea').length, 0, 'no composer while project selection is unconfirmed')
    const home = r.root.findAll(node => node.type === 'button' && node.props['aria-label'] === '返回首页')[0]
    await act(async () => { home.props.onClick() })
    await act(async () => { r.root.findAllByType('textarea')[0].props.onChange({ target: { value: 'independent' } }) })
    await act(async () => { r.root.findAllByType('textarea')[0].props.onKeyDown(enterEvent()) })
    assert.equal(calls[1][4], null)
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('new session titles keep graphemes, normalize controls and respect the native byte limit', () => {
  assert.equal(firstMessageTitle('  计划\r\n\t步骤\u0000一   '), '计划 步骤 一')
  assert.equal(firstMessageTitle('e\u0301'.repeat(42)), 'e\u0301'.repeat(40))
  const title = firstMessageTitle('👩🏽‍🔬'.repeat(30))
  assert.equal(title, '👩🏽‍🔬'.repeat(Math.floor(240 / Buffer.byteLength('👩🏽‍🔬'))))
  assert.equal(firstMessageTitle('x' + '\u0301'.repeat(120)), '新会话')
  assert.equal(firstMessageTitle('🛰️\ud800A'), '🛰️ A')
})

test('creation receipts must match exact new session, provider and project', () => {
  const knownCodex = new Set([1])
  const receipt = { project: 41, session: 2, sessions: [{ id: 99 }, { id: 2 }] }
  assert.equal(verifiedNewCodexSession(receipt, 41, knownCodex)?.id, 2)
  assert.equal(verifiedNewCodexSession(receipt, null, knownCodex), undefined)
  assert.equal(verifiedNewCodexSession({ ...receipt, session: 1 }, 41, knownCodex), undefined)
  const preview = { createdSessionId: 'actual', sessions: [
    { id: 'different', agent: 'dsh', projectId: 41 },
    { id: 'actual', agent: 'antigravity', projectId: 41, nativeSessionId: 'agy-1', open: true, locked: false, history: [] },
    { id: 'actual', agent: 'dsh', projectId: 42 },
  ] }
  assert.equal(verifiedNewPreviewSession(preview, 'antigravity', 41, new Set())?.id, 'actual')
  assert.equal(verifiedNewPreviewSession(preview, 'dsh', 41, new Set()), undefined)
  assert.equal(verifiedNewPreviewSession({ ...preview, createdSessionId: undefined }, 'dsh', 41, new Set()), undefined)
  assert.equal(verifiedNewPreviewSession(preview, 'antigravity', 41, new Set(['actual'])), undefined)
})

test('an old or ambiguous session row never serves as a new first-turn target', () => {
  const dir = { id: 8, projectId: 9, lifecycleRevision: 0, turnCount: 0, archived: false,
    needsReview: false, lifecycleBlocked: false }
  const receipt = { project: 9, session: 8, sessions: [{ id: 8 }], sessionDirectory: [dir], turns: [] }
  const known = new Set([5])
  assert.equal(verifiedNewCodexSession(receipt, 9, known)?.id, 8)
  for (const patch of [
    { sessions: [{ id: 8 }, { id: 8 }] }, { turns: [{ state: 'completed' }] },
    { historyUnavailable: true }, { sessionDirectory: [dir, dir] }, { sessionDirectory: [] },
    ...[{ projectId: 7 }, { projectId: null }, { turnCount: 1 }, { archived: true }, { lifecycleRevision: 2 },
        { needsReview: true }, { lifecycleBlocked: true }].map(delta => ({ sessionDirectory: [{ ...dir, ...delta }] })),
  ]) assert.equal(verifiedNewCodexSession({ ...receipt, ...patch }, 9, known), undefined)
  const fresh = { id: 'new', projectId: 9, agent: 'dsh', nativeSessionId: 'peer', open: true, locked: false, history: [] }
  const check = sessions => verifiedNewPreviewSession({ createdSessionId: 'new', sessions }, 'dsh', 9, new Set())
  assert.equal(check([fresh]), fresh)
  assert.equal(check([fresh, { ...fresh, projectId: 8 }]), undefined)
  assert.equal(check([fresh, { ...fresh, id: 'other', projectId: 8 }]), undefined)
  assert.equal(check([fresh, { ...fresh, agent: 'antigravity' }]), fresh)
  for (const patch of [{ open: false }, { archived: true }, { lifecycleRevision: 1 }, { locked: true },
    { configRecheckNeeded: true }, { history: [{ state: 'completed' }] }, { nativeSessionId: '   ' },
    { open: undefined }, { history: undefined }, { locked: undefined }, { nativeSessionId: undefined }]) {
    assert.equal(check([{ ...fresh, ...patch }]), undefined)
  }
})

test('config drift shows only explicit read-only recheck, retaining draft and exact identity', async () => {
  const calls = []
  const manifest = buildDshManifest({ state: dshState(), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' })
  const previewView = {
    id: 'dsh-s1', agentId: 'deepseek-harness', title: 'Needs settings proof',
    draft: 'must stay', messages: [], modelId: 'deepseek-r1', thinking: 'high',
    canSend: false, sendHint: '模型设置待重新核对', streamingText: null, streaming: false,
    cancelPending: false, unknownOutcome: null, lockedNotice: '', connected: true,
    needsResume: true, needsReconcile: false, needsConfigRecheck: true, manifest,
  }
  const r = await mount(baseProps({ previewView, activeSessionKey: 'dsh:dsh-s1',
    onPreviewRecheckConfig: (...args) => calls.push(['settings', ...args]),
    onSendPreview: (...args) => calls.push(['send', ...args]),
    onPreviewResume: (...args) => calls.push(['resume', ...args]),
  }))
  try {
    const actions = text => r.root.findAll(node => node.type === 'button' && textOf(node).includes(text))
    assert.deepEqual(calls, [])
    await act(async () => { actions('打开会话核对设置')[0].props.onClick() })
    assert.equal(actions('恢复原会话').length, 0)
    await act(async () => { actions('重新核对设置')[0].props.onClick() })
    assert.deepEqual(calls, [['settings', 'deepseek-harness', 'dsh-s1']])
    assert.equal(r.root.findByType('textarea').props.value, 'must stay')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('unsent drafts remain isolated between home and two confirmed projects', async () => {
  const calls = []
  const props = baseProps({
    projects: [{ id: 41, name: 'Project Cedar' }, { id: 42, name: 'Project Birch' }],
    activeProjectId: 41,
    onStartPreviewSession: async (...args) => { calls.push(args); return false },
  })
  const r = await mount(props)
  const input = () => r.root.findAllByType('textarea')[0]
  const write = value => act(async () => { input().props.onChange({ target: { value } }) })
  const select = (name, id) => act(async () => {
    r.root.findAll(node => node.type === 'button' && textOf(node).includes(name))[0].props.onClick()
    r.update(React.createElement(Alpha2App, { ...props, activeProjectId: id }))
  })
  try {
    await write('personal scratch')
    await select('Project Cedar', 41)
    assert.equal(input().props.value, '')
    await write('Cedar draft')
    await select('Project Birch', 42)
    assert.equal(input().props.value, '')
    await write('Birch draft')
    await select('Project Cedar', 41)
    assert.equal(input().props.value, 'Cedar draft')
    await act(async () => { input().props.onKeyDown(enterEvent()) })
    assert.deepEqual(calls.map(args => [args[0], args[4]]), [['Cedar draft', 41]])
    assert.equal(input().props.value, 'Cedar draft')
    const home = r.root.findAll(node => node.type === 'button' && node.props['aria-label'] === '返回首页')[0]
    await act(async () => { home.props.onClick() })
    assert.equal(input().props.value, 'personal scratch')
    await select('Project Birch', 42)
    assert.equal(input().props.value, 'Birch draft')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('a late send receipt clears only its original draft and does not navigate another project', async () => {
  let settle
  const receipt = new Promise(resolve => { settle = resolve })
  const props = baseProps({
    projects: [{ id: 41, name: 'Project Cedar' }, { id: 42, name: 'Project Birch' }],
    activeProjectId: 41,
    onStartPreviewSession: () => receipt,
  })
  const r = await mount(props)
  const input = () => r.root.findAllByType('textarea')[0]
  const write = value => act(async () => { input().props.onChange({ target: { value } }) })
  const select = (name, id) => act(async () => {
    r.root.findAll(node => node.type === 'button' && textOf(node).includes(name))[0].props.onClick()
    r.update(React.createElement(Alpha2App, { ...props, activeProjectId: id }))
  })
  try {
    await select('Project Cedar', 41)
    await write('same words')
    await act(async () => { input().props.onKeyDown(enterEvent()) })
    await select('Project Birch', 42)
    await write('same words')
    await act(async () => { settle(true); await receipt })
    assert.equal(input().props.value, 'same words', 'receipt cannot clear another scope even if text equals')
    await select('Project Cedar', 41)
    assert.equal(input().props.value, '')
  } finally {
    settle(false)
    await act(async () => { r.unmount() })
  }
})

test('home admits Codex plus one preview-host agent, serializing other preview agents', async () => {
  const cx = Promise.withResolvers()
  const agy = Promise.withResolvers()
  const calls = []
  const r = await mount(baseProps({
    onStartCodexSession: text => { calls.push(['codex', text]); return cx.promise },
    onStartPreviewSession: (text, _model, _effort, agent) => { calls.push([agent, text]); return agy.promise },
  }))
  const input = () => r.root.findByType('textarea')
  const pick = title => act(async () => {
    r.root.findAllByType('button').find(node => textOf(node).includes(title)).props.onClick()
  })
  const submit = () => act(async () => {
    const enter = input().props.onKeyDown
    enter(enterEvent())
    enter(enterEvent())
  })
  try {
    await pick('审阅技术方案与契约')
    const codexText = input().props.value
    await submit()
    await pick('比较可选方案')
    const agyText = input().props.value
    await submit()
    await pick('梳理工作优先级')
    const dshText = input().props.value
    await submit()
    assert.deepEqual(calls, [['codex', codexText], ['antigravity', agyText]])
    await act(async () => { cx.resolve(true); await cx.promise })
    assert.equal(input().props.value, dshText)
    await submit()
    assert.equal(calls.length, 2, 'one completion must not release the other runtime')
  } finally {
    await act(async () => { cx.resolve(false); agy.resolve(false); await agy.promise })
    await act(async () => { r.unmount() })
  }
})

test('the window bottom dock has a left profile entry and graphic shortcuts for configured agents', async () => {
  const props = baseProps()
  props.manifests = [...props.manifests, { ...props.manifests[0], agentId: 'minimax-code', displayName: 'MiniMax Code' }]
  const r = await mount(props)
  const dock = r.root.findByProps({ 'aria-label': 'Agent 快捷栏' })
  assert.equal(dock.type, 'footer')
  assert.ok(!r.root.findByType('aside').findAll(node => node === dock).length)
  const names = dock.findAllByType('button').map(button => button.props['aria-label'])
  assert.equal(names[0], '账户与设置')
  for (const [index, name] of ['Codex', 'DeepSeek Harness', 'Antigravity', 'MiniMax Code'].entries()) {
    assert.ok(names[index + 1].startsWith(name + ' 状态：'), names[index + 1])
    assert.match(names[index + 1], /已连接/)
  }
  for (const button of dock.findAllByType('button').slice(1, 5)) {
    // One graphic per chip, and it is the Agent's own mark: the name inside
    // the chip is read by assistive technology only.
    assert.equal(button.findAllByType('img').length, 1)
    const mark = button.findByType('img')
    assert.ok(String(mark.props.className || '').includes('agent-logo'),
      'the chip carries the same mark the picker uses')
    const label = button.findByProps({ className: 'dock-agent-label' })
    assert.ok(button.props['aria-label'].startsWith(textOf(label)))
    assert.equal(button.findAll(node => String(node.props.className).startsWith('status-dot') && node.props.className !== 'status-dot is-ready').length, 0)
  }
  const agy = dock.findAllByType('button')[3]
  await act(async () => agy.props.onClick())
  assert.equal(r.root.findByProps({ role: 'group', 'aria-label': 'Antigravity 状态' }).type, 'div')
  await act(async () => { r.unmount() })
})

test('the profile disclosure reports local mode, closes on Escape, and opens existing settings', async () => {
  // Every window listener receives the key, exactly like the browser does.
  // A single slot would only ever see the listener that was registered last.
  const keydowns = []
  let restoredFocus = 0
  const oldAdd = globalThis.addEventListener
  const oldRemove = globalThis.removeEventListener
  globalThis.addEventListener = (name, fn) => { if (name === 'keydown') keydowns.push(fn) }
  globalThis.removeEventListener = (name, fn) => {
    if (name !== 'keydown') return
    const index = keydowns.indexOf(fn)
    if (index >= 0) keydowns.splice(index, 1)
  }
  let r
  try {
    await act(async () => {
      r = TestRenderer.create(React.createElement(Alpha2App, baseProps()), {
        createNodeMock: element => element.props.id === 'agent-dock-profile' ? { focus: () => { restoredFocus++ } } : null,
      })
    })
    const dock = () => r.root.findByProps({ 'aria-label': 'Agent 快捷栏' })
    const trigger = () => r.root.findByProps({ id: 'agent-dock-profile' })
    const menu = () => r.root.findByProps({ id: 'agent-dock-profile-panel' })
    assert.equal(trigger().props['aria-expanded'], false)
    await act(async () => trigger().props.onClick())
    assert.equal(trigger().props['aria-expanded'], true)
    assert.match(textOf(menu()), /本地模式/)
    assert.doesNotMatch(textOf(menu()), /Google/)
    assert.match(textOf(menu()), /Libravion 主账户/)
    const group = () => dock().findByProps({ className: 'alpha2-dock-profile' })
    const surface = { contains: () => false }
    await act(async () => group().props.onBlur({ currentTarget: surface, relatedTarget: null }))
    assert.equal(trigger().props['aria-expanded'], true, 'an unknown WebView2 focus destination is not proof of leaving')
    await act(async () => group().props.onBlur({ currentTarget: surface, relatedTarget: {} }))
    assert.equal(trigger().props['aria-expanded'], false, 'a known outside focus dismisses the disclosure')
    await act(async () => trigger().props.onClick())
    assert.equal(menu().findAllByType('button').length, 3, 'only settings, the identity page and Agent management')
    await act(async () => dock().props.onKeyDown({ key: 'Escape', stopPropagation() {} }))
    assert.equal(trigger().props['aria-expanded'], false)
    assert.equal(restoredFocus, 1)
    await act(async () => trigger().props.onClick())
    assert.equal(menu().findByProps({ 'aria-label': '设置' }).props['aria-label'], '设置')
    const mac = /^Mac/i.test(globalThis.navigator?.platform ?? '')
    assert.equal(menu().findByProps({ 'aria-label': '设置' }).props['aria-keyshortcuts'], mac ? 'Meta+,' : 'Control+,')
    assert.equal(textOf(menu().findByType('kbd')), mac ? '⌘,' : 'Ctrl+,')
    await act(async () => menu().findByProps({ 'aria-label': '设置' }).props.onClick())
    assert.equal(trigger().props['aria-expanded'], false)
    assert.ok(r.root.findAllByType('h2').some(h => textOf(h) === '通用设置'))
    await act(async () => r.unmount())
    r = await mount(baseProps())
    assert.ok(!r.root.findAllByType('h2').some(h => textOf(h) === '通用设置'))
    let prevented = false
    const shortcut = { key: ',', ctrlKey: true, defaultPrevented: false, preventDefault() {
      prevented = true
      shortcut.defaultPrevented = true
    } }
    await act(async () => { keydowns.slice().forEach(listener => listener(shortcut)) })
    assert.ok(prevented)
    assert.ok(r.root.findAllByType('h2').some(h => textOf(h) === '通用设置'))
  } finally {
    if (r) await act(async () => r.unmount())
    globalThis.addEventListener = oldAdd
    globalThis.removeEventListener = oldRemove
  }
})


test('the Google identity entry is optional, explicit, and isolated from Agent actions', async () => {
  const calls = []
  const control = (view, busy = false) => ({
    view, busy, note: '', start: () => calls.push('start'), clear: () => calls.push('clear'),
  })
  const props = baseProps({ googleIdentity: control({ status: 'ready' }) })
  const r = await mount(props)
  const entry = () => r.root.findByProps({ id: 'agent-dock-profile' })
  const panel = () => r.root.findByProps({ id: 'agent-dock-profile-panel' })
  const btn = label => panel().findAllByType('button').find(n => textOf(n) === label)
  const update = googleIdentity => act(async () => r.update(React.createElement(Alpha2App, { ...props, googleIdentity })))
  try {
    await act(async () => entry().props.onClick())
    assert.deepEqual(calls, [])
    assert.match(textOf(panel()), /本地模式/)
    await act(async () => btn('使用 Google 登录').props.onClick())
    assert.deepEqual(calls, ['start'])
    await update(control({ status: 'waiting' }))
    assert.ok(!btn('使用 Google 登录'))
    assert.match(textOf(panel()), /系统浏览器/)
    await act(async () => btn('取消登录').props.onClick())
    await update(control({ status: 'signed_in', email: 'fixture@example.invalid' }))
    assert.match(textOf(panel()), /fixture@example.invalid/)
    assert.ok(!btn('使用 Google 登录'))
    await act(async () => btn('退出 Libravion 账号').props.onClick())
    await update(control({ status: 'failed', reason: 'denied' }))
    assert.match(textOf(panel()), /未同意/)
    assert.doesNotMatch(textOf(panel()), /fixture@example.invalid/)
    assert.ok(btn('使用 Google 登录'))
    await update(control({ status: 'offline' }))
    assert.match(textOf(panel()), /离线验收模式已禁用登录/)
    assert.ok(!btn('使用 Google 登录'))
    assert.deepEqual(calls, ['start', 'clear', 'clear'])
  } finally { await act(async () => r.unmount()) }
})


test('a detached home editor cannot write or submit into a later agent, even after switching back', async () => {
  const sent = []
  const r = await mount(baseProps({ onStartPreviewSession: async text => { sent.push(text); return false } }))
  const input = () => r.root.findByType('textarea')
  const card = title => act(async () => { r.root.findAllByType('button').find(n => textOf(n).includes(title)).props.onClick() })
  try {
    await act(async () => { input().props.onChange({ target: { value: '先前的额度' } }) })
    const old = input().props
    const click = r.root.findAll(n => n.type === 'button' && textOf(n) === '发送')[0].props.onClick
    await card('审阅技术方案与契约')
    const codex = input().props.value
    await act(async () => {
      old.onChange({ target: { value: '迟到输入' } })
      old.onKeyDown(enterEvent())
      click()
    })
    assert.deepEqual(sent, [])
    assert.equal(input().props.value, codex)
    await card('梳理工作优先级')
    const fresh = input().props.value
    await act(async () => { old.onChange({ target: { value: '旧节点' } }); click() })
    assert.equal(input().props.value, fresh)
    assert.deepEqual(sent, [])
  } finally { await act(async () => r.unmount()) }
})

test('IME, held Enter and a changed DOM value cannot submit the last rendered text', async () => {
  const sent = []
  const r = await mount(baseProps({ onStartPreviewSession: async text => { sent.push(text); return false } }))
  const box = () => r.root.findByType('textarea').props
  const click = () => r.root.findAll(n => n.type === 'button' && textOf(n) === '发送')[0].props.onClick()
  try {
    const text = 'CX-C 纯文本，不用任何工具。逐行列出1至48的四倍加一，每行格式为 n × 4 + 1 = x。末行写 CX-C-DONE。'
    assert.equal(text.length, 64)
    await act(async () => { box().onChange({ target: { value: text } }) })
    for (const extra of [{ repeat: true }, { nativeEvent: { keyCode: 229 } }, { shiftKey: true },
      { currentTarget: { value: text + '额度' } }]) {
      await act(async () => { box().onKeyDown(enterEvent(extra)) })
      assert.deepEqual(sent, [])
    }
    await act(async () => { box().onCompositionStart(); box().onKeyDown(enterEvent()); click() })
    assert.deepEqual(sent, [])
    await act(async () => { box().onCompositionEnd() })
    await act(async () => { box().onChange({ target: { value: text + '额度' } }); click() })
    assert.deepEqual(sent, [])
    await act(async () => { box().onKeyDown(enterEvent()) })
    assert.deepEqual(sent, [text + '额度'], 'legitimate suffixes must not be stripped')
  } finally { await act(async () => r.unmount()) }
})

test('late success preserves a newly typed identical home draft', async () => {
  const receipt = Promise.withResolvers()
  const r = await mount(baseProps({ onStartPreviewSession: () => receipt.promise }))
  const box = () => r.root.findByType('textarea').props
  const write = value => act(async () => { box().onChange({ target: { value } }) })
  try {
    await write('额度')
    await act(async () => { box().onKeyDown(enterEvent()) })
    await write('')
    await write('额度')
    await act(async () => { receipt.resolve(true); await receipt.promise })
    assert.equal(box().value, '额度')
  } finally { receipt.resolve(false); await act(async () => r.unmount()) }
})

test('integrated Codex editor admits file preview while idle, then locks it during a send', async () => {
  const receipt = Promise.withResolvers()
  const edits = []
  const props = baseProps({ activeSessionKey: codexSession.key,
    onCodexDraftChange: draft => edits.push(draft), onSendCodex: () => receipt.promise })
  props.codexView = { manifest: props.manifests[0], title: codexSession.title, messages: [],
    modelId: codexModel.id, thinking: 'high', draft: '原稿', canSend: true, streaming: false }
  const r = await mount(props)
  try {
    await openSession(r, 0)
    const button = label => r.root.findAllByType('button').find(b => textOf(b) === label)
    assert.equal(button('导入文件文本').props.disabled, false)
    const picker = r.root.findByProps({ type: 'file' })
    await act(async () => picker.props.onChange({ currentTarget: {
      files: [new File(['预览内容'], 'sample.txt')], value: 'sample.txt',
    } }))
    assert.equal(r.root.findByType('textarea').props.value, '原稿')
    assert.deepEqual(edits, [])
    await act(async () => { button('加入草稿').props.onClick() })
    assert.equal(edits.length, 1)
    assert.match(edits[0], /原稿[\s\S]*预览内容/)
    await act(async () => { button('发送').props.onClick() })
    assert.equal(button('导入文件文本').props.disabled, true)
  } finally {
    await act(async () => { receipt.resolve(true); await receipt.promise })
    await act(async () => r.unmount())
  }
})

test('the bottom dock keeps its window listeners because its settings entry keeps its identity', async () => {
  const r = await mount(baseProps())
  try {
    const dockProps = () => r.root.findAll(node => node.type && node.type.name === 'AgentBottomDock')[0].props
    const first = dockProps().onSettings
    assert.equal(typeof first, 'function')
    await act(async () => { r.update(React.createElement(Alpha2App, baseProps())) })
    assert.equal(dockProps().onSettings, first,
      'a new function on every render took the dock window listeners down and set them up again')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('the inbox overlay keeps the keyboard inside itself', async () => {
  const r = await mount(baseProps())
  try {
    const nav = label => r.root.findAllByType('button').find(n => textOf(n).includes(label))
    await act(async () => nav('收件箱').props.onClick())
    const overlay = r.root.findAll(n => n.type === 'div' && n.props.className === 'alpha2-overlay')[0]
    assert.ok(overlay, 'the inbox is one viewport overlay')
    assert.equal(overlay.props.role, 'dialog')
    assert.equal(overlay.props['aria-modal'], 'true')
    assert.equal(overlay.props.tabIndex, -1)
    const focused = []
    const controls = ['first', 'last'].map(name => ({
      name,
      focus() { focused.push(name) },
      hasAttribute() { return false },
      getAttribute() { return null },
      getClientRects() { return [{}] },
    }))
    const container = { focus() { focused.push('overlay') }, querySelectorAll() { return controls } }
    let prevented = 0
    await act(async () => overlay.props.onKeyDown({
      key: 'Tab', shiftKey: false, preventDefault() { prevented += 1 }, stopPropagation() {},
      currentTarget: container,
    }))
    assert.equal(prevented, 1, 'Tab must not leave a modal overlay')
    assert.deepEqual(focused, ['first'], 'the focus stays on a control of the overlay')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('a session that is still opening says so in a live region', async () => {
  const r = await mount(baseProps({ activeSessionKey: dshSession.key }))
  try {
    await openSession(r, 1)
    const placeholder = r.root.findAll(n => n.type === 'p' && n.props.className === 'alpha2-session-placeholder')[0]
    assert.ok(placeholder, 'the opening placeholder is shown')
    assert.equal(placeholder.props.role, 'status')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('the reply lifecycle is announced without reading the whole answer', async () => {
  const props = baseProps({ activeSessionKey: dshSession.key })
  props.previewView = {
    agentId: 'deepseek-harness', id: 'dsh-s1', stopToken: null, title: 'DeepSeek 会话',
    draft: '', messages: [], modelId: 'r1', thinking: 'high', canSend: true, sendHint: '',
    streamingText: '正在写的第一段', streaming: true, cancelPending: false,
    unknownOutcome: null, lockedNotice: '', connected: true, needsResume: false, needsReconcile: false,
    manifest: buildDshManifest({ state: dshState(), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' }),
  }
  const r = await mount(props)
  try {
    await openSession(r, 1)
    const live = () => r.root.findAll(n => n.type === 'p' && n.props['aria-live'] === 'polite')[0]
    assert.ok(live(), 'the session announces the turn')
    assert.equal(textOf(live()), '正在回复…')
    assert.doesNotMatch(textOf(live()), /正在写的第一段/, 'the answer itself is not read out')
    await act(async () => {
      r.update(React.createElement(Alpha2App, {
        ...props,
        previewView: { ...props.previewView, streaming: false, streamingText: null,
          messages: [{ id: 'new-assistant', role: 'assistant', state: 'normal', text: '正在写的第一段' }] },
      }))
    })
    assert.equal(textOf(live()), '已收到回复')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('the session status actions are one labelled group, not a send control', async () => {
  const props = baseProps({ activeSessionKey: dshSession.key })
  props.previewView = {
    agentId: 'deepseek-harness', id: 'dsh-s1', stopToken: null, title: 'DeepSeek 会话',
    draft: '', messages: [], modelId: 'r1', thinking: 'high', canSend: false, sendHint: '',
    streamingText: null, streaming: false, cancelPending: false, unknownOutcome: null,
    lockedNotice: '', connected: false, needsResume: true, needsReconcile: false,
    manifest: buildDshManifest({ state: dshState({ connected: false }), catalog: dshCatalog, installedVersion: '0.3.0-rc.4' }),
  }
  const r = await mount(props)
  try {
    await openSession(r, 1)
    const group = r.root.findAll(n => n.props.className === 'alpha2-session-actions')[0]
    assert.ok(group, 'the recovery actions are rendered')
    assert.equal(group.props.role, 'group')
    assert.equal(group.props['aria-label'], '会话状态操作')
  } finally {
    await act(async () => { r.unmount() })
  }
})
test('quota handoff chooses another Agent in the same project without copying or submitting a draft', async () => {
  const calls = []
  const sessions = [{ ...codexSession, projectId: 41 }]
  const props = baseProps({ activeSessionKey: codexSession.key, sessions, groups: groupUnifiedSessions(sessions),
    projects: [{ id: 41, name: 'Cedar' }], activeProjectId: 41, codexAccountRequired: true,
    onSelectProject: id => calls.push(id), onStartPreviewSession: async (...args) => { calls.push(args); return false },
    onCodexDraftChange: () => calls.push('edited'), onSendCodex: async () => calls.push('sent'),
    composerBlock: agent => agent === 'deepseek-harness' ? '未连接' : '' })
  props.codexView = { manifest: props.manifests[0], title: codexSession.title, messages: [],
    modelId: codexModel.id, draft: '原会话未发送内容', canSend: false, quotaRestricted: true,
    thinking: 'high', streaming: false, sendHint: '普通额度受限' }
  const r = await mount(props)
  try {
    await openSession(r, 0)
    const buttons = label => r.root.findAllByType('button').filter(b => textOf(b) === label)
    assert.equal(buttons('Codex · 新会话').length, 0)
    assert.equal(buttons('DeepSeek Harness · 新会话').length, 0)
    const pick = () => buttons('Antigravity · 新会话')[0].props.onClick
    const stale = pick()
    for (const changes of [
      { activeProjectId: 42 }, { switching: true }, { noProviderMode: true },
      { codexView: { ...props.codexView, streaming: true } },
      { codexView: { ...props.codexView, unknownOutcome: { detail: '待核对' } } },
      { codexView: { ...props.codexView, quotaRestricted: false } },
    ]) {
      await act(async () => r.update(React.createElement(Alpha2App, { ...props, ...changes })))
      assert.equal(buttons('Antigravity · 新会话').length, 0)
    }
    await act(async () => r.update(React.createElement(Alpha2App, props)))
    await act(async () => stale())
    assert.deepEqual(calls, [])
    const fresh = pick()
    await act(async () => { fresh(); fresh() })
    assert.deepEqual(calls, [41])
    const input = () => r.root.findAllByType('textarea')[0]
    assert.equal(input().props.value, '')
    await act(async () => input().props.onChange({ target: { value: '新会话内容' } }))
    await act(async () => input().props.onKeyDown(enterEvent()))
    assert.equal(calls.length, 2)
    assert.equal(calls[1][0], '新会话内容')
    assert.equal(calls[1][3], 'antigravity')
    assert.equal(calls[1][4], 41)
    assert.equal(calls[1][6], undefined)
  } finally { await act(async () => r.unmount()) }
})


test('Codex local continuation quotes a settled pair only after a click and preserves the draft', async () => {
  const props = baseProps({ activeSessionKey: codexSession.key, onStartCodexSession: () => assert.fail('auto-send') })
  const messages = [
    {id:'codex-user-7',role:'user',state:'normal',text:'fixture question'},
    {id:'codex-assistant-7',role:'assistant',state:'normal',text:'answer line 1\nline 2'},
  ]
  props.codexView = { manifest: props.manifests[0], title: codexSession.title, messages,
    modelId: codexModel.id, thinking: 'high', draft: '', canSend: false, streaming: false }
  const r = await mount(props)
  try {
    await openSession(r, 0)
    const action = () => r.root.findAllByType('button').find(b => textOf(b) === '将末轮问答加入新草稿')
    const prior = action().props.onClick
    await act(async () => r.update(React.createElement(Alpha2App, { ...props, codexView: {
      ...props.codexView, unknownOutcome: {detail:'unsettled'} } })))
    assert.equal(action(), undefined)
    await act(async () => prior())
    assert.equal(r.root.findByType('textarea').props.value, '')
    await act(async () => r.update(React.createElement(Alpha2App, props)))
    await act(async () => action().props.onClick())
    assert.match(r.root.findByType('textarea').props.value, /> fixture question[\s\S]+> answer line 1\n> line 2/)
    await openSession(r, 0)
    assert.equal(action(), undefined)
  } finally { await act(async () => r.unmount()) }
})
