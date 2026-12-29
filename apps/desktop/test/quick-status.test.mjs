import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildQuickStatuses } from '../src/quickStatusModel.ts'

const manifests = [
  {
    agentId: 'codex',
    displayName: 'Codex',
    badgeCode: 'CX',
    availability: 'ready',
    executionScope: 'local',
    models: [{ id: 'm', label: 'M', supportsThinkingEffort: false, thinkingLevels: [], effortOptions: [] }],
    capabilities: {
      plainTextChat: true, attachments: false, workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'unknown',
    },
  },
  {
    agentId: 'deepseek-harness',
    displayName: 'DeepSeek Harness',
    badgeCode: 'DS',
    availability: 'disconnected',
    executionScope: 'local',
    models: [],
    capabilities: {
      plainTextChat: false, attachments: false, workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'unknown',
    },
  },
]

const snapshot = {
  schema: 1,
  catalogEpoch: 7,
  readAt: 1900000000,
  connection: 'connected',
  account: {
    status: 'signedIn', type: 'chatgpt', planType: 'plus', emailMasked: 'u***@example.com',
    workspaceName: null, failure: null,
  },
  quota: {
    status: 'ok', ordinaryUsageAllowed: true, resetCreditsAvailable: null, failure: null,
    buckets: [{
      limitId: 'codex', limitName: null, planType: 'plus',
      primary: { usedPercent: 25, remainingPercent: 75, windowMinutes: 300, resetsAt: 1900003600 },
      secondary: { usedPercent: 10, remainingPercent: 90, windowMinutes: 10080, resetsAt: 1900600000 },
      credits: null, limitReached: null, spendControlReached: null,
    }],
  },
  usage: {
    status: 'notRead', lifetimeTokens: null, peakDailyTokens: null, longestRunningTurnSec: null,
    currentStreakDays: null, longestStreakDays: null, failure: { kind: 'signedOut', code: null },
  },
}

test('quick status never invents an account or quota before the user reads them', () => {
  const status = buildQuickStatuses({
    manifests, snapshot: null, preview: null, auth: null, sessions: [], pendingDecisions: [], nowMs: 1900000000,
  })
  assert.equal(status.codex.accountLabel, '未确认登录')
  assert.equal(status.codex.quotaLabel, '未读取')
  assert.deepEqual(status.codex.quotaLines, [])
  assert.equal(status.codex.readAt, null)
  assert.match(status.codex.accountDetail, /尚未确认登录状态|尚未读取/)
  assert.equal(status.codex.connectionLabel, '已连接')
  assert.equal(status['deepseek-harness'].connectionLabel, '未连接')
  assert.equal(status['deepseek-harness'].accountLabel, '未确认登录')
})

test('quick status mirrors the existing Codex quota windows without adding them together', () => {
  const status = buildQuickStatuses({
    manifests, snapshot, preview: null, auth: null, sessions: [], pendingDecisions: [], nowMs: 1900000000 * 1000,
    accountHost: { noProviderMode: false, codexDiscovered: true,
      codexRuntime: { connected: true, blocked: false, hasModels: true, epoch: 7 } },
  })
  assert.equal(status.codex.accountLabel, '已登录')
  assert.equal(status.codex.billingLabel, '订阅套餐')
  assert.equal(status.codex.quotaLabel, '已读取')
  assert.equal(status.codex.readAt, 1900000000)
  const lines = status.codex.quotaLines.join('\n')
  assert.match(lines, /主窗口 5 小时：剩余 75%/)
  assert.match(lines, /次窗口 7 天：剩余 90%/)
  assert.doesNotMatch(lines, /165|合计/)
})

test('quick task counts come from known sessions and pending decisions', () => {
  const status = buildQuickStatuses({
    manifests,
    snapshot: null,
    sessions: [
      { agentId: 'codex', status: 'running' },
      { agentId: 'codex', status: 'running' },
      { agentId: 'codex', status: 'needs_human' },
      { agentId: 'deepseek-harness', status: 'idle' },
    ],
    pendingDecisions: [{ agentId: 'codex' }],
    nowMs: 1900000000,
  })
  assert.equal(status.codex.tasks.known, true)
  assert.equal(status.codex.tasks.running, 2)
  assert.equal(status.codex.tasks.attention, 1)
  assert.match(status.codex.tasks.label, /2 个运行中 · 1 项待处理/)
  assert.equal(status['deepseek-harness'].tasks.label, '暂无运行中的任务')
  const unknown = buildQuickStatuses({ manifests, nowMs: 1900000000 })
  assert.equal(unknown.codex.tasks.known, false)
  assert.equal(unknown.codex.tasks.label, '任务状态暂不可用')
})

test('the Mac dock names unresolved owners and cannot reuse a prior ready catalog or balance', () => {
  const id = 'antigravity'
  const manifest = { ...manifests[0], agentId: id, displayName: 'Antigravity' }
  for (const [phase, label] of [
    ['owned', '进程仍在运行'], ['unknown', '退出状态未知'], ['failed', '连接失败'], ['unconfirmed', '退出待核对'],
  ]) {
    const status = buildQuickStatuses({
      accountHost: { macConnection:'available', noProviderMode:false },
      manifests:[manifest], sessions:[], pendingDecisions:[], nowMs:1900000000,
      preview: { sessions:[], agents: { [id]: {
        connected:false, safeToStart:phase === 'failed', blocked:phase !== 'failed',
        install:{ available:true }, macLifecycle:{ phase, authorized:true },
      } } },
    }).antigravity
    assert.equal(status.connectionLabel, label)
    assert.equal(status.connectionTone, 'is-blocked')
    assert.match(status.connectionReason, /Agent 与账户/)
    assert.equal(status.quotaLabel, '未知')
    assert.deepEqual(status.quotaLines, [])
    assert.equal(status.modelCount, 0)
    assert.equal(status.tasks.running, 0)
  }
})
