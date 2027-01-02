// Wave A / FE-05: GlobalActivityDrawer 5-section partition & direct jump targeting.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { partitionActivityDrawer, resolvePendingTarget } from '../src/globalActivityModel.ts'
import { buildAgyManifest, buildCodexManifest, buildDshManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.document = { documentElement: { dataset: {} }, title: '', addEventListener() {}, removeEventListener() {} }
globalThis.dispatchEvent = () => true

const { GlobalActivityDrawer } = await loadDesktopModule('/src/GlobalActivityDrawer.tsx')
after(closeComponentServer)

const capabilityState = {
  status: 'ready',
  capabilities: {
    version: 1, profiles: [{ profile: 'chatOnly', available: true }],
    nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
    cancelActiveTurn: true, strictMediumVerified: false,
  },
}

const dshState = {
  label: 'DeepSeek Harness', connected: true, blocked: false, reason: null,
  runtime: 'rt', transport: 'acp', hello: null, jobActive: null, connecting: false,
  lastError: null, safeToStart: true, autoReconnectUsed: false, manualDisconnect: false, next: null,
  install: { available: true }, quota: { status: 'unknown', detail: '', buckets: [] },
}

test('FE-05: partitionActivityDrawer classifies anomalies, completed results, and observed resources without polling', () => {
  const manifests = [
    buildCodexManifest({ models: [], capabilityState, adapterBlocked: false, adapterWarning: null, connected: true }),
    buildDshManifest({ state: dshState, catalog: null, installedVersion: '0.3.0-rc.4' }),
    buildAgyManifest({ state: undefined, catalog: null, isolation: { safe: false } }),
  ]
  const sErr = { key: 'codex:1', sourceId: '1', agentId: 'codex', title: 'Failed task', projectId: 10, status: 'error', updatedAt: 1, stopToken: null }
  const sOk = { key: 'dsh:2', sourceId: '2', agentId: 'deepseek-harness', title: 'Done task', projectId: 20, status: 'idle', updatedAt: 2, stopToken: null, activity: { requestId: 'r1', stage: 'completed', startedAt: 1000, finishedAt: 4000 } }
  const sRun = { key: 'dsh:3', sourceId: '3', agentId: 'deepseek-harness', title: 'Running task', projectId: 10, status: 'running', updatedAt: 3, stopToken: 'tok', activity: { requestId: 'r2', stage: 'replying', startedAt: 1000, finishedAt: null } }

  const out = partitionActivityDrawer({
    manifests,
    sessions: [sErr, sOk, sRun],
    running: [sRun],
    pending: [],
    recent: [sErr, sOk],
    projects: [{ id: 10, name: 'Alpha' }, { id: 20, name: 'Beta' }],
    composerBlock: agent => agent === 'codex' ? '额度已用完' : '',
  })

  assert.equal(out.anomalies.length, 3)
  assert.deepEqual(out.anomalies.map(a => a.kind), ['agent_quota', 'agent_blocked', 'session_error'])
  assert.deepEqual(out.completedRecent.map(s => s.key), ['dsh:2'])
  assert.deepEqual(out.resourceSummary, {
    connectedAgents: 2, totalAgents: 3, runningTasks: 1, projectCount: 2, sessionCount: 3,
  })
  assert.deepEqual(
    resolvePendingTarget({ id: 'dsh:3', agentId: 'deepseek-harness' }, [sErr, sOk, sRun]),
    { kind: 'session', session: sRun, projectId: 10 },
  )
  assert.deepEqual(
    resolvePendingTarget({ id: 'missing', agentId: 'codex' }, [sErr, sOk, sRun]),
    { kind: 'inbox' },
  )
})

test('FE-05: GlobalActivityDrawer renders 5 ordered sections and dispatches direct jump targets', () => {
  const navigated = []
  const manifests = [
    buildCodexManifest({ models: [], capabilityState, adapterBlocked: false, adapterWarning: null, connected: true }),
    buildAgyManifest({ state: undefined, catalog: null, isolation: { safe: false } }),
  ]
  const sPending = { key: 'codex:1', sourceId: '1', agentId: 'codex', title: 'Pending approval', projectId: 1, status: 'needs_human', updatedAt: 1, stopToken: null }
  const sRun = { key: 'codex:2', sourceId: '2', agentId: 'codex', title: 'Active job', projectId: 2, status: 'running', updatedAt: 2, stopToken: 't', activity: { requestId: 'r2', stage: 'replying', startedAt: Date.now() - 2000, finishedAt: null } }
  const sErr = { key: 'codex:3', sourceId: '3', agentId: 'codex', title: 'Broken job', projectId: 1, status: 'error', updatedAt: 3, stopToken: null }
  const sDone = { key: 'codex:4', sourceId: '4', agentId: 'codex', title: 'Finished artifact', projectId: 2, status: 'idle', updatedAt: 4, stopToken: null, activity: { requestId: 'r4', stage: 'completed', startedAt: 1000, finishedAt: 5000 } }

  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(GlobalActivityDrawer, {
      open: true,
      onClose() {},
      sessions: [sPending, sRun, sErr, sDone],
      projects: [{ id: 1, name: 'Project One' }, { id: 2, name: 'Project Two' }],
      manifests,
      workbench: { bySession: new Map(), canStop: () => false, stillOwnsStop: () => false },
      running: [sRun],
      pending: [{ id: sPending.key, agentId: 'codex', typeLabel: '待确认', risk: '高', title: 'Approve step', source: 'Project One' }],
      recent: [sErr, sDone],
      onOpenSession() {},
      onStopSession() {},
      onOpenInbox() {},
      onNavigateTarget: target => navigated.push(target),
    }))
  })
  try {
    const sections = renderer.root.findAllByType('section').map(s => s.props['aria-label']).filter(Boolean)
    assert.deepEqual(sections.slice(-5), [
      '待我确认',
      '进行中',
      '连接与额度异常',
      '最近已完成成果',
      '本机资源摘要',
    ])
    const drawer = renderer.root.findByType('aside')
    const txt = textOf(drawer)
    assert.ok(txt.includes('1 / 2'))
    assert.ok(txt.includes('按需读取，无后台高频轮询'))

    act(() => { buttonByText(drawer, '直达确认').props.onClick() })
    act(() => { buttonByText(drawer, '打开').props.onClick() })
    act(() => { buttonByText(drawer, '前往处理').props.onClick() })
    act(() => { buttonByText(drawer, '前往定位').props.onClick() })
    act(() => { buttonByText(drawer, 'Finished artifact').props.onClick() })

    assert.deepEqual(navigated, [
      { kind: 'session', session: sPending, projectId: 1 },
      { kind: 'session', session: sRun, projectId: 2 },
      { kind: 'agent', agentId: 'antigravity' },
      { kind: 'session', session: sErr, projectId: 1 },
      { kind: 'session', session: sDone, projectId: 2 },
    ])
  } finally {
    act(() => renderer.unmount())
  }
})
