import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
  getElementById() { return null },
}

const { AgentBottomDock, AccountRuntimeContext } = await loadDesktopModule('/src/AgentBottomDock.tsx')
const { commitCodexSnapshot, commitAgentAuth } = await loadDesktopModule('/src/agentAccountStore.ts')
after(closeComponentServer)

const manifests = [
  {
    agentId: 'codex', displayName: 'Codex', badgeCode: 'CX', availability: 'ready', executionScope: 'local',
    models: [{ id: 'm', label: 'M', supportsThinkingEffort: false, thinkingLevels: [], effortOptions: [] }],
    capabilities: {
      plainTextChat: true, attachments: false, workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'unknown',
    },
  },
  {
    agentId: 'deepseek-harness', displayName: 'DeepSeek Harness', badgeCode: 'DS',
    availability: 'disconnected', executionScope: 'local', models: [],
    capabilities: {
      plainTextChat: false, attachments: false, workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'unknown',
    },
  },
]

const snapshot = {
  schema: 1, readAt: Math.floor(Date.now() / 1000), catalogEpoch: 7, connection: 'connected',
  account: {
    status: 'signedIn', type: 'chatgpt', planType: 'plus', emailMasked: 'u***@example.com',
    workspaceName: null, failure: null,
  },
  quota: {
    status: 'ok', ordinaryUsageAllowed: true, resetCreditsAvailable: null, failure: null,
    buckets: [{
      limitId: 'codex', limitName: null, planType: 'plus',
      primary: { usedPercent: 25, remainingPercent: 75, windowMinutes: 300, resetsAt: 1900003600 },
      secondary: null, credits: null, limitReached: null, spendControlReached: null,
    }],
  },
  usage: {
    status: 'notRead', lifetimeTokens: null, peakDailyTokens: null, longestRunningTurnSec: null,
    currentStreakDays: null, longestStreakDays: null, failure: { kind: 'signedOut', code: null },
  },
}

test('the dock quick card subscribes to real Codex quota snapshots and keeps missing states honest', async () => {
  commitCodexSnapshot(null)
  commitAgentAuth(null)
  let renderer
  await act(async () => {
    const value = { noProviderMode: false, codexDiscovered: true,
      codexRuntime: { connected: true, blocked: false, hasModels: true, epoch: 7 } }
    renderer = TestRenderer.create(React.createElement(AccountRuntimeContext.Provider, { value },
      React.createElement(AgentBottomDock, {
      manifests,
      onSettings() {},
      onAgentSettings() {},
      sessions: [],
      pendingDecisions: [],
    })))
  })
  const codex = () => renderer.root.findByProps({ id: 'agent-dock-codex' })
  assert.match(codex().props['aria-label'], /^Codex 状态：/)
  // The chip names its fields: a reader of the chip alone has to know what
  // "未读取" is about.
  assert.match(codex().props['aria-label'], /账号未确认登录，额度未读取/)

  await act(async () => codex().props.onClick())
  const card = () => renderer.root.findByProps({ id: 'agent-dock-details' })
  assert.match(textOf(card()), /未确认登录/)
  assert.match(textOf(card()), /未读取/)
  assert.match(textOf(card()), /暂无运行中的任务/)
  assert.doesNotMatch(textOf(card()), /剩余 75%/)

  await act(async () => commitCodexSnapshot(snapshot))
  assert.match(codex().props['aria-label'], /账号上次核对时已登录，额度已读取/)
  assert.match(textOf(card()), /剩余 75%/)
  assert.match(textOf(card()), /ChatGPT/)

  await act(async () => renderer.unmount())
})
