// Wave A / FE-04: Unified per-Agent native capability capsule and CloudPanel advanced folding.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { buildDshManifest } from '../src/agentCapability.ts'

const storage = new Map()
globalThis.window = globalThis
globalThis.localStorage = {
  getItem: k => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: k => storage.delete(k),
}
globalThis.document = {
  documentElement: { dataset: {} },
  activeElement: null,
  title: '',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.dispatchEvent = () => true

const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const { CloudPanel } = await loadDesktopModule('/src/studio/cloud/index.ts')
after(closeComponentServer)

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

const baseState = {
  label: 'DeepSeek Harness', connected: true, blocked: false, reason: null,
  runtime: 'rt', transport: 'acp', hello: null, jobActive: null, connecting: false,
  lastError: null, safeToStart: true, autoReconnectUsed: false, manualDisconnect: false, next: null,
  install: { available: true }, quota: { status: 'unknown', detail: '', buckets: [] },
}

test('FE-04: HomeComposer and UnifiedSessionView share one native capability capsule with zero decoys', () => {
  const withEffort = buildDshManifest({
    state: baseState,
    catalog: {
      modelConfigId: 'model', effortConfigId: 'effort',
      models: [{ group: '', groupName: '', value: 'deepseek-r1', name: 'DeepSeek R1' }],
      efforts: [{ value: 'low', name: 'low' }, { value: 'high', name: 'high' }],
      currentModel: 'deepseek-r1', currentEffort: 'high',
    },
    installedVersion: '0.3.0-rc.4',
  })
  const noEffortNoModels = buildDshManifest({
    state: baseState,
    catalog: { modelConfigId: 'model', effortConfigId: null, models: [], efforts: [], currentModel: null, currentEffort: null },
    installedVersion: '0.3.0-rc.4',
  })

  let homeR, sessionR
  act(() => {
    homeR = TestRenderer.create(React.createElement(HomeComposer, {
      manifests: [withEffort], agentId: 'deepseek-harness', modelId: 'deepseek-r1', thinking: 'high',
      onAgentChange() {}, onModelChange() {}, onThinkingChange() {},
      text: '', onTextChange() {}, onSubmit() {}, canSubmit: false, submitHint: '',
      projects: [], projectId: null, onProjectChange() {}, light: false,
    }))
    sessionR = TestRenderer.create(React.createElement(UnifiedSessionView, {
      manifest: withEffort, title: 'S', messages: [], modelId: 'deepseek-r1', thinking: 'high',
      onModelChange() {}, onThinkingChange() {}, agentId: 'deepseek-harness',
      draft: '', onDraftChange() {}, onSend() {}, canSend: false, sendHint: '',
    }))
  })
  try {
    const homeCapsule = homeR.root.findByProps({ className: 'agent-capability-capsule' })
    const sessionCapsule = sessionR.root.findByProps({ className: 'agent-capability-capsule' })
    assert.equal(homeCapsule.props['data-locked'], 'false')
    assert.equal(sessionCapsule.props['data-locked'], 'true')
    assert.equal(homeCapsule.findAllByProps({ 'aria-label': '模型' }).length, 1)
    assert.equal(homeCapsule.findAllByProps({ 'aria-label': '思考强度' }).length, 1)
    assert.equal(sessionCapsule.findAllByProps({ 'aria-label': '模型' }).length, 1)
    assert.equal(sessionCapsule.findAllByProps({ 'aria-label': '思考强度' }).length, 1)

    act(() => {
      sessionR.update(React.createElement(UnifiedSessionView, {
        manifest: noEffortNoModels, title: 'S', messages: [], modelId: '', thinking: '',
        onModelChange() {}, onThinkingChange() {}, agentId: 'deepseek-harness',
        draft: '', onDraftChange() {}, onSend() {}, canSend: false, sendHint: '',
      }))
    })
    const emptyCapsule = sessionR.root.findByProps({ className: 'agent-capability-capsule' })
    assert.equal(emptyCapsule.findAllByProps({ 'aria-label': '模型' }).length, 0)
    assert.equal(emptyCapsule.findAllByProps({ 'aria-label': '思考强度' }).length, 0)
  } finally {
    act(() => { homeR.unmount(); sessionR.unmount() })
  }
})

test('FE-04: CloudPanel switches local/cloud cleanly and folds env/project IDs and receipt details', async () => {
  const lockedReceipt = {
    receiptId: 'cr-1', idempotencyKey: 'k1', provider: 'codex-cloud', projectId: 1,
    repository: 'org/repo', environment: 'env-abc', nativeTaskId: 'task-99',
    workflowOrTarget: 'run', branch: 'main', commitSha: null, prNumber: null,
    status: 'submission_outcome_unknown', statusDetail: '结果未知',
    evidenceSource: 'local_receipt_store', webUrl: null,
    billableAuthorized: false, resubmitBlocked: true, recoveredAfterExit: true,
    createdAtMs: 1, updatedAtMs: 2, lastQueriedAtMs: 2,
  }
  const transport = async action => {
    if (action.op === 'recoverSession') {
      return {
        evidenceSource: 'local_receipt_store', liveRemote: false, notice: '已恢复 1 条',
        payload: { recoveredCount: 1, blockedReceipts: [lockedReceipt], receipts: [lockedReceipt] },
      }
    }
    throw new Error('unexpected op')
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(CloudPanel, {
      project: 1, launch() {}, reference() {}, transport,
    }))
  })
  await flush()

  try {
    const advanced = renderer.root.findAllByProps({ className: 'studio-cloud-advanced' })
    assert.ok(advanced.length >= 2)
    for (const block of advanced) {
      assert.equal(Boolean(block.props.open), false)
    }
    // Environment ID & remote project ID live inside collapsed advanced <details>.
    assert.equal(advanced[0].findAllByProps({ 'aria-label': 'Codex Cloud 环境' }).length, 1)
    assert.equal(advanced[0].findAllByProps({ 'aria-label': 'Antigravity 项目' }).length, 1)

    // Safety alert remains visible in L1 while raw metadata lives in collapsed details.
    assert.ok(textOf(renderer.root).includes('防重发锁定'))
    const meta = renderer.root.findByProps({ className: 'studio-cloud-receipt-meta' })
    assert.equal(Boolean(meta.props.open), false)
    assert.ok(textOf(meta).includes('env-abc'))

    // Local/Cloud mode switcher works.
    const modeBar = renderer.root.findByProps({ className: 'studio-cloud-mode' })
    await act(async () => { buttonByText(modeBar, '本机执行').props.onClick() })
    assert.ok(textOf(renderer.root).includes('本机执行（默认）'))
    await act(async () => { buttonByText(modeBar, '云端执行').props.onClick() })
    assert.ok(textOf(renderer.root).includes('云端会话'))
  } finally {
    await act(async () => renderer.unmount())
  }
})
