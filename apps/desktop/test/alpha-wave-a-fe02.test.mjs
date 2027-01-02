// Wave A / FE-02: Converged navigation shell, Settings tabs, and Chat First auto-restore.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { buildCodexManifest, buildDshManifest } from '../src/agentCapability.ts'

const listeners = new Map()
globalThis.window = globalThis
globalThis.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set())
  listeners.get(type).add(fn)
}
globalThis.removeEventListener = (type, fn) => listeners.get(type)?.delete(fn)
globalThis.dispatchEvent = event => {
  for (const fn of [...(listeners.get(event.type) ?? [])]) fn(event)
  return true
}
globalThis.document = {
  documentElement: { dataset: {} },
  activeElement: null,
  title: '',
  addEventListener: globalThis.addEventListener,
  removeEventListener: globalThis.removeEventListener,
}
const stored = new Map()
globalThis.localStorage = {
  getItem: k => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, String(v)),
  removeItem: k => stored.delete(k),
}

const { Alpha2App } = await loadDesktopModule('/src/Alpha2App.tsx')
const { Alpha2Sidebar } = await loadDesktopModule('/src/Alpha2Sidebar.tsx')
const { SETTINGS_TABS } = await loadDesktopModule('/src/SettingsView.tsx')
after(closeComponentServer)

const capabilityState = {
  status: 'ready',
  capabilities: {
    version: 1,
    profiles: [{ profile: 'chatOnly', available: true }],
    nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
    cancelActiveTurn: true, strictMediumVerified: false,
  },
}

const dshCatalog = {
  modelConfigId: 'model', effortConfigId: 'effort',
  models: [{ group: '', groupName: '', value: 'deepseek-r1', name: 'DeepSeek R1' }],
  efforts: [{ value: 'high', name: 'high' }],
  currentModel: 'deepseek-r1', currentEffort: 'high',
}
const codexModels = [{
  model: 'gpt-6-astra', displayName: 'GPT-6 Astra',
  reasoningCapability: 'supported',
  supportedReasoningEfforts: [{ value: 'high', description: '高' }],
  defaultReasoningEffort: 'high',
}]

function makeManifests({ dshConnected = true, codexConnected = true } = {}) {
  return [
    buildCodexManifest({ models: codexModels, capabilityState, adapterBlocked: false, adapterWarning: null, connected: codexConnected }),
    buildDshManifest({
      state: {
        label: 'DeepSeek Harness', connected: dshConnected, blocked: false, reason: null,
        runtime: 'rt', transport: 'acp', hello: null, jobActive: null, connecting: false,
        lastError: null, safeToStart: true, autoReconnectUsed: false, manualDisconnect: false, next: null,
        install: { available: true }, quota: { status: 'unknown', detail: '', buckets: [] },
      },
      catalog: dshCatalog, installedVersion: '0.3.0-rc.4',
    }),
  ]
}

function baseProps(overrides = {}) {
  return {
    light: false, onToggleTheme() {}, manifests: makeManifests(),
    sessions: [], groups: [], activeSessionKey: null,
    workbench: { bySession: new Map(), canStop: () => false, stillOwnsStop: () => false },
    execution: null,
    onSelectSession() {}, projects: [], activeProjectId: null,
    onSelectProject() {}, onCreateProject() {},
    onSendCodex: async () => true, onSendPreview: async () => true,
    onStartCodexSession: async () => true, onStartPreviewSession: async () => true,
    onStopCodex() {}, onStopPreview() {}, onPreviewConnect() {},
    onPreviewDisconnect() {}, onPreviewResume() {}, onPreviewReconcile() {},
    onPreviewRecheckConfig() {}, onCheckStatus() {}, onReconnect() {},
    onOpenDiagnostics() {}, codexView: null, previewView: null, previewNotice: null,
    onCodexDraftChange() {}, onPreviewDraftChange() {},
    onCodexModelChange() {}, onPreviewModelChange() {},
    pendingDecisions: [], onCopyDiagnosticBundle() {}, diagnosticCopyState: '',
    agentAccountPanel: React.createElement('div', null, 'agent-account-fixture'),
    diagnosticsPanel: React.createElement('div', null, 'diagnostics-fixture'),
    updatePanel: React.createElement('div', null, 'update-fixture'),
    projectPanel: null, capabilityState, previewSnapshot: null, projectName: null,
    ...overrides,
  }
}

test('FE-02: sidebar exposes converged primary entries and bottom low-noise zone', () => {
  let activityToggled = 0
  let settingsOpened = 0
  let workbenchViews = []
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Alpha2Sidebar, {
      collapsed: false, light: false, onToggleCollapsed() {},
      groups: [], activeKey: null, onSelectSession() {}, onNewSession() {},
      onOpenSearch() {}, onOpenInbox() {}, inboxCount: 0,
      onToggleActivity: () => { activityToggled++ }, activityOpen: false, activityCount: 2,
      onOpenSettings: () => { settingsOpened++ },
      projects: [], activeProjectId: null, onSelectProject() {}, onCreateProject() {},
      onManage() {}, onArchiveList() {},
      onWorkbench: v => workbenchViews.push(v),
    }))
  })
  try {
    const aside = renderer.root.findByType('aside')
    const txt = textOf(aside)
    for (const label of ['新建对话', '搜索', '全局活动', '最近对话与项目', 'Agents 与额度', 'Skills 中心', '设置']) {
      assert.ok(txt.includes(label), `expected sidebar to include "${label}"`)
    }
    const footer = aside.findByType('footer')
    const footerText = textOf(footer)
    assert.ok(footerText.includes('Agents 与额度'))
    assert.ok(footerText.includes('Skills 中心'))
    assert.ok(footerText.includes('设置'))
    act(() => buttonByText(aside, '全局活动').props.onClick())
    assert.equal(activityToggled, 1)
    act(() => buttonByText(footer, 'Agents 与额度').props.onClick())
    act(() => buttonByText(footer, 'Skills 中心').props.onClick())
    act(() => buttonByText(footer, '设置').props.onClick())
    assert.deepEqual(workbenchViews, ['agents', 'resources'])
    assert.equal(settingsOpened, 1)
  } finally {
    act(() => renderer.unmount())
  }
})

test('FE-02: legacy identity, updates and diagnostics events redirect into SettingsView tabs', () => {
  assert.deepEqual(
    SETTINGS_TABS.map(t => t.id),
    ['general', 'agents', 'identity', 'updates', 'security', 'diagnostics'],
  )
  let renderer
  act(() => { renderer = TestRenderer.create(React.createElement(Alpha2App, baseProps())) })
  try {
    act(() => { globalThis.dispatchEvent(new globalThis.Event('libravion:open-identity')) })
    assert.ok(textOf(renderer.root).includes('Libravion 主账户'))
    assert.equal(renderer.root.findByProps({ className: 'alpha2-settings-nav' }).findAllByProps({ 'aria-current': true }).length, 1)

    act(() => { globalThis.dispatchEvent(new globalThis.Event('libravion:open-updates')) })
    assert.ok(textOf(renderer.root).includes('update-fixture'))

    act(() => { globalThis.dispatchEvent(new globalThis.Event('libravion:open-diagnostics')) })
    assert.ok(textOf(renderer.root).includes('diagnostics-fixture'))
  } finally {
    act(() => renderer.unmount())
  }
})

test('FE-02: Chat First auto-restores last available Agent and only blocks when none are available', () => {
  stored.set('libravion.composer.last', JSON.stringify({ agent: 'codex', model: 'gpt-6-astra', effort: 'high' }))
  let renderer
  act(() => { renderer = TestRenderer.create(React.createElement(Alpha2App, baseProps())) })
  try {
    assert.equal(renderer.root.findAllByProps({ className: 'alpha2-home' }).length, 1)
    assert.equal(renderer.root.findByProps({ id: 'home-agent' }).props['aria-label'], '选择 Agent，当前为 Codex')
    assert.equal(renderer.root.findAllByProps({ className: 'pending-composer' }).length, 0)

    // When last preferred is disconnected, automatically falls back to another ready agent.
    act(() => { renderer.update(React.createElement(Alpha2App, baseProps({ manifests: makeManifests({ codexConnected: false, dshConnected: true }) }))) })
    assert.equal(renderer.root.findByProps({ id: 'home-agent' }).props['aria-label'], '选择 Agent，当前为 DeepSeek Harness')

    // Only when zero agents are available does WorkbenchEntry appear.
    act(() => { renderer.update(React.createElement(Alpha2App, baseProps({ manifests: makeManifests({ codexConnected: false, dshConnected: false }) }))) })
    assert.equal(renderer.root.findAllByProps({ className: 'alpha2-home' }).length, 0)
    assert.equal(renderer.root.findAllByProps({ 'aria-label': '开始工作' }).length, 1)
  } finally {
    stored.clear()
    act(() => renderer.unmount())
  }
})
