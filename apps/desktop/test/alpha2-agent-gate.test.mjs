// Migrated from the retired Native Preview page to the Alpha.2 unified
// workspace. The host model helpers keep their assertions, and the Antigravity
// gate is now verified where it actually lives: the agent picker and the
// capability manifest.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import {
  PREVIEW_NOTICE,
  previewModelLabel,
  previewNotSentUserCopy,
  previewQuotaLabel,
  previewSendGuard,
  previewSessionStateLabel,
  previewTurnStatus,
  providerStartAccessibleName,
} from '../src/nativePreviewModel.ts'
import { AGY_BLOCK_REASON, DSH_BLOCK_REASON, buildAgyManifest, buildDshManifest, buildGrokManifest, buildPendingAcpManifests } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.dispatchEvent = () => true
const { AgentPicker } = await loadDesktopModule('/src/AgentPicker.tsx')
after(closeComponentServer)

const catalog = {
  modelConfigId: 'model', effortConfigId: 'thought_level',
  models: [
    { group: '', groupName: '', value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { group: '', groupName: '', value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  ],
  efforts: [{ value: 'low', name: 'low' }, { value: 'high', name: 'high' }],
  currentModel: 'gemini-4-neon', currentEffort: 'high',
}
function agentState(label, extra = {}) {
  return {
    label, connected: false, blocked: false, reason: null, runtime: null, transport: null, hello: null,
    jobActive: null, connecting: false, lastError: null, safeToStart: true,
    autoReconnectUsed: false, manualDisconnect: false, next: null,
    install: { available: true, detail: 'synthetic install', probe: { state: 'version_drift', packageVersion: '0.3.0-rc.3' } },
    quota: { status: 'unknown', detail: 'DSH 无已核验额度接口', buckets: [] },
    ...extra,
  }
}
function snapshot(sessions = [], dsh = {}, agy = {}) {
  return {
    schema: 1, mode: 'persistent-preview', productionAdmission: false, autoDispatch: false, strongIsolation: false,
    stopConfirmed: false, storeError: null,
    agents: { dsh: agentState('DeepSeek Harness', dsh), antigravity: agentState('Antigravity', agy) },
    sessions,
  }
}
function makeSession(extra = {}) {
  return {
    id: 'dsh-s1', agent: 'dsh', title: 'DeepSeek Harness 会话 1', nativeSessionId: 'native-dsh-1', cwd: 'C:/fixture/workspace',
    createdAt: 1, model: 'gemini-4-neon', effort: 'high', config: catalog, open: true, present: true, locked: false, history: [], ...extra,
  }
}
const settle = async (ms = 0) => { await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) }) }

test('Native Preview model helpers stay honest about locks, quota and send guards', () => {
  assert.match(PREVIEW_NOTICE, /自动初始化/)
  assert.match(PREVIEW_NOTICE, /有限重连一次/)
  assert.match(PREVIEW_NOTICE, /不继承生产准入/)
  assert.match(PREVIEW_NOTICE, /不设置 GEMINI_HOME/)
  assert.match(PREVIEW_NOTICE, /额度读取保持禁用/)
  assert.equal(previewModelLabel(catalog.models[0]), 'Gemini 4 Neon')
  assert.equal(previewQuotaLabel({ status: 'unknown', buckets: [] }), 'UNKNOWN · 无已核验接口')
  const completed = { request: 'r1', prompt: 'hi', state: 'completed', cancelRegistered: false, reconciled: false,
    outcome: { runtimeId: 'rt', sessionId: 's', requestId: 'r1', jsonRpcId: 2, text: 'ok', messageId: 'm', stopReason: 'end_turn', businessResult: 'text', usageUpdates: [], textChunks: 1, permissionRequested: false, stopConfirmed: false } }
  assert.equal(previewTurnStatus(completed), '文本回复 · end_turn · 已保存')
  assert.equal(previewTurnStatus({ ...completed, state: 'unknown', outcome: null, reconciled: true }), 'UNKNOWN · 已人工核对（不代表成功或停止）')
  assert.equal(previewSessionStateLabel(makeSession({ open: false, present: true })), '待恢复')
  assert.equal(previewSessionStateLabel(makeSession({ locked: true })), 'UNKNOWN 锁')
  const base = snapshot()
  assert.match(previewSendGuard(base, 'dsh', null, 'hi'), /先连接/)
  const connected = snapshot([makeSession()], { connected: true, runtime: 'rt', transport: 'tr', next: 'rt-1' })
  assert.equal(previewSendGuard(connected, 'dsh', connected.sessions[0], 'hi'), null)
  assert.match(previewSendGuard(connected, 'dsh', { ...connected.sessions[0], locked: true }, 'hi'), /UNKNOWN/)
  assert.match(previewSendGuard(connected, 'dsh', { ...connected.sessions[0], open: false }, 'hi'), /尚未打开/)
  assert.match(previewSendGuard(connected, 'dsh', connected.sessions[0], ''), /请输入文本/)
})

test('the Antigravity manifest keeps the host gate text out of the default interface', () => {
  const agy = buildAgyManifest({
    state: undefined,
    blockedReason:
      'AGY 已独立阻断：官方 --gemini-dir 隔离尚未实机证明 hooks 不被加载（LIBRAVION_AGY_ISOLATION_PROVEN != 1）',
    installAvailable: true,
  })
  assert.equal(agy.availability, 'blocked_by_gate')
  assert.equal(agy.blockReasonUserCopy, AGY_BLOCK_REASON)
  assert.doesNotMatch(agy.blockReasonUserCopy, /LIBRAVION_AGY_ISOLATION_PROVEN/)
  assert.doesNotMatch(agy.blockReasonUserCopy, /--gemini-dir/)
  assert.equal(agy.capabilities.quotaReporting, 'disabled_by_gate')
  assert.equal(agy.capabilities.plainTextChat, false)
  assert.equal(agy.models.length, 0)
})

test('the DeepSeek Harness manifest mirrors the host catalog', () => {
  const dsh = buildDshManifest({
    state: agentState('DeepSeek Harness', { connected: true }),
    catalog,
    installedVersion: '0.3.0-rc.4',
  })
  assert.equal(dsh.availability, 'ready')
  assert.equal(dsh.badgeCode, 'DS')
  assert.equal(dsh.models.length, 2)
  assert.equal(dsh.models[0].supportsThinkingEffort, true)
  assert.deepEqual(dsh.models[0].thinkingLevels, ['low', 'high'])
  assert.equal(dsh.capabilities.workspaceWriteAdmitted, false)
  assert.equal(dsh.capabilities.cloudRelayAdmitted, false)
  assert.equal(dsh.capabilities.autoDispatchAdmitted, false)
  const withoutEfforts = buildDshManifest({
    state: agentState('DeepSeek Harness', { connected: true }),
    catalog: { ...catalog, effortConfigId: null, efforts: [] },
    installedVersion: '0.3.0-rc.4',
  })
  assert.equal(withoutEfforts.models[0].supportsThinkingEffort, false)
  assert.equal(withoutEfforts.models[0].thinkingLevels.length, 0)
})

test('a blocked DeepSeek Harness manifest keeps the host protocol text out of the default interface', () => {
  const dsh = buildDshManifest({
    state: agentState('DeepSeek Harness', {
      connected: false,
      blocked: true,
      reason: 'ACP 身份、选项或协议异常 · UNKNOWN · 未取得原连接可核验终态，禁止自动重发',
    }),
    catalog: null,
    installedVersion: '0.3.0-rc.4',
  })
  assert.equal(dsh.availability, 'blocked_by_gate')
  assert.equal(dsh.blockReasonUserCopy, DSH_BLOCK_REASON)
  assert.doesNotMatch(dsh.blockReasonUserCopy, /ACP/)
  assert.doesNotMatch(dsh.blockReasonUserCopy, /UNKNOWN/)
  assert.doesNotMatch(dsh.blockReasonUserCopy, /Runtime ID|PID/)
})

test('the Alpha.2 agent picker keeps Antigravity visible but locked and offers no bypass', async () => {
  const dsh = buildDshManifest({
    state: agentState('DeepSeek Harness', { connected: true }),
    catalog,
    installedVersion: '0.3.0-rc.4',
  })
  const agy = buildAgyManifest({ state: undefined, blockedReason: null, installAvailable: true })
  let picked = null
  let r
  await act(async () => {
    r = TestRenderer.create(
      React.createElement(AgentPicker, {
        manifests: [dsh, agy, ...buildPendingAcpManifests()],
        agentId: 'deepseek-harness',
        modelId: 'gemini-4-neon',
        thinking: 'high',
        onAgentChange: id => { picked = id },
        onModelChange() {},
        onThinkingChange() {},
        idPrefix: 'test',
      }),
    )
  })
  const trigger = r.root.findAll(node => node.type === 'button' && node.props.id === 'test-agent')[0]
  assert.ok(trigger, 'agent trigger')
  await act(async () => { trigger.props.onClick() })
  await settle(5)
  const text = textOf(r.root)
  assert.match(text, /可用/)
  assert.match(text, /暂不可用/)
  assert.match(text, /Antigravity/)
  assert.match(text, /MiniMax Code/)
  assert.doesNotMatch(text, /Cursor/)
  assert.match(text, /Grok Build/)
  assert.doesNotMatch(text, /Cursor \/ Grok Build/)
  assert.match(text, /独立目录隔离尚未通过安全验证/)
  assert.doesNotMatch(text, /LIBRAVION_AGY_ISOLATION_PROVEN/)
  // The blocked agent can never be picked.
  const options = r.root.findAll(node => node.props && node.props.role === 'option')
  assert.equal(options.length, 1)
  assert.equal(options[0].props['aria-selected'], true)
  await act(async () => { options[0].props.onClick() })
  assert.equal(picked, 'deepseek-harness')
  // No control can force, skip or bypass the gate.
  assert.equal(
    r.root.findAll(node => node.type === 'button' && /启用|强制|跳过|绕过/.test(textOf(node))).length,
    0,
  )
  await act(async () => { r.unmount() })
})

test('buildGrokManifest separates verified macOS handshake from billing and chat admission', () => {
  const legacy = buildGrokManifest({
    state: agentState('Cursor', { connected: true, install: { available: true } }),
    catalog,
    authStatus: 'signedIn',
  })
  assert.equal(legacy.availability, 'blocked_by_gate')
  assert.equal(legacy.capabilities.plainTextChat, false)
  assert.equal(legacy.models.length, 0)

  const verifiedDisconnected = buildGrokManifest({
    state: agentState('Cursor', {
      connected: false,
      install: { available: true, verifiedProduct: 'cursor-agent' },
    }),
    catalog,
    authStatus: 'signedIn',
  })
  assert.equal(verifiedDisconnected.availability, 'disconnected')
  assert.equal(verifiedDisconnected.capabilities.plainTextChat, false)

  const verifiedConnected = buildGrokManifest({
    state: agentState('Cursor', {
      connected: true,
      authState: 'verified',
      install: { available: true, verifiedProduct: 'cursor-agent' },
    }),
    catalog,
    authStatus: 'signedIn',
  })
  assert.equal(verifiedConnected.availability, 'blocked_by_gate')
  assert.equal(verifiedConnected.capabilities.plainTextChat, false)
  assert.match(verifiedConnected.blockReasonUserCopy, /计费/)
  assert.equal(verifiedConnected.models.length, 0)
})

test('previewNotSentUserCopy maps Antigravity quota exhaustion and binary drift cleanly', () => {
  const unknown = previewNotSentUserCopy('无法核对 Antigravity 的分组额度，已阻止发送。')
  assert.match(unknown, /无法核对/)
  assert.doesNotMatch(unknown, /耗尽/)
  assert.match(
    previewNotSentUserCopy('Claude and GPT models 额度已耗尽（Weekly Limit Remaining 剩余 0%），已阻止发送以免动用额外 AI Credits。'),
    /额度已耗尽或受限/,
  )
  assert.match(
    previewNotSentUserCopy('程序版本或摘要已变化，请在「Agent 与账户」重新核验并授权。'),
    /版本或摘要已变化/,
  )
})
