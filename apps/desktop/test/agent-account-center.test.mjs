import { transportFixture } from './providerFixture.mjs'
import { test, after, afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}
globalThis.document = { documentElement: { dataset: {} }, title: '' }

const calls = []
let answer = undefined
let authAnswer = undefined
globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    ;[cmd, args] = transportFixture(cmd, args)
    calls.push({ cmd, args })
    if (cmd === 'agent_auth_request') {
      if (authAnswer instanceof Error) throw authAnswer
      return authAnswer
    }
    if (cmd !== 'agent_account_request') {
      throw new Error('unexpected Tauri command in account center test: ' + cmd)
    }
    if (answer instanceof Error) throw answer
    return answer
  },
  transformCallback: () => 1,
  unregisterCallback: () => {},
}

const { AgentAccountCenter, AgentAccountDiagnostics, READ_CODEX_LABEL, NO_PROVIDER_REASON } = await loadDesktopModule(
  '/src/AgentAccountCenter.tsx',
)
const { commitAgentAuth, commitCodexSnapshot, peekCodexSnapshot } = await loadDesktopModule('/src/agentAccountStore.ts')
after(closeComponentServer)

let mounted = null
beforeEach(() => {
  calls.length = 0
  answer = undefined
  authAnswer = undefined
  commitCodexSnapshot(null)
  commitAgentAuth(null)
})
async function unmount() {
  if (!mounted) return
  await act(async () => {
    mounted.unmount()
  })
  mounted = null
}
afterEach(unmount)

async function mount(props) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(AgentAccountCenter, props))
  })
  mounted = renderer
  return renderer
}
const readButton = root =>
  root.findAll(node => node.type === 'button' && node.props['aria-label'] === READ_CODEX_LABEL)[0]
const copyButtons = root =>
  root.findAll(node => node.type === 'button' && String(node.props['aria-label'] ?? '').startsWith('复制官方登录命令'))
async function click(node) {
  await act(async () => {
    node.props.onClick()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
}
async function expandMore(root, displayName) {
  const toggle = root.findAll(node =>
    node.type === 'button' && node.props['aria-label'] === `更多操作（${displayName}）`)[0]
  assert.ok(toggle, `missing more-actions toggle for ${displayName}`)
  await click(toggle)
}

// Shaped like the host projection (`agent_account.rs`, schema 1).
function readSnapshot() {
  return {
    schema: 1,
    readAt: Math.floor(Date.now() / 1000),
    connection: 'connected',
    account: {
      status: 'signedIn',
      type: 'chatgpt',
      planType: 'pro',
      emailMasked: 'u***@example.com',
      workspaceName: 'Acme',
      failure: null,
    },
    quota: {
      status: 'ok',
      ordinaryUsageAllowed: true,
      resetCreditsAvailable: null,
      failure: null,
      buckets: [
        {
          limitId: 'codex',
          limitName: null,
          planType: 'pro',
          primary: { usedPercent: 25, remainingPercent: 75, windowMinutes: 300, resetsAt: Math.floor(Date.now() / 1000) + 7200 },
          secondary: null,
          credits: null,
          limitReached: null,
          spendControlReached: null,
        },
      ],
    },
    usage: {
      status: 'notRead',
      lifetimeTokens: null,
      peakDailyTokens: null,
      longestRunningTurnSec: null,
      currentStreakDays: null,
      longestStreakDays: null,
      failure: { kind: 'signedOut', code: null },
    },
  }
}
const idleSnapshot = (connection, kind) => ({
  schema: 1,
  readAt: 1700000000,
  connection,
  account: { status: 'unconfirmed', type: null, planType: null, emailMasked: null, workspaceName: null, failure: { kind, code: null } },
  quota: { status: 'notRead', ordinaryUsageAllowed: null, resetCreditsAvailable: null, buckets: [], failure: { kind, code: null } },
  usage: { status: 'notRead', lifetimeTokens: null, peakDailyTokens: null, longestRunningTurnSec: null, currentStreakDays: null, longestStreakDays: null, failure: { kind, code: null } },
})
const dshPreview = group => ({
  schema: 1,
  mode: 'persistent-preview',
  productionAdmission: false,
  autoDispatch: false,
  strongIsolation: false,
  stopConfirmed: false,
  storeError: null,
  agents: {
    dsh: { connected: true, blocked: false, install: {} },
    antigravity: { connected: true, blocked: false, install: { isolation: { safe: true, quotaAllowed: false } } },
  },
  sessions: [
    {
      id: 's1',
      agent: 'dsh',
      title: 'DeepSeek Harness 会话 1',
      nativeSessionId: 'native-1',
      cwd: 'C:/workspace',
      createdAt: 1,
      model: JSON.stringify([group, 'deepseek-flash']),
      effort: 'high',
      config: {
        modelConfigId: 'model',
        effortConfigId: 'reasoning_effort',
        models: [{ group, groupName: group === 'deepseek-account' ? 'DeepSeek Account' : 'DeepSeek API', value: JSON.stringify([group, 'deepseek-flash']), name: 'DeepSeek-V4.1-Flash' }],
        efforts: [],
        currentModel: JSON.stringify([group, 'deepseek-flash']),
        currentEffort: 'high',
      },
      open: true,
      present: true,
      locked: false,
      history: [],
    },
  ],
})

test('opening the Agent & Account tab reads nothing and claims nothing', async () => {
  const root = await mount({ previewSnapshot: null, noProviderMode: false })
  assert.equal(calls.length, 0, 'no host call without an explicit click')
  const text = textOf(root.root)
  assert.equal(root.root.findAll(node => node.type === 'article').length, 5)
  for (const name of ['Codex', 'DeepSeek Harness', 'Antigravity', 'MiniMax Code', 'Grok Build']) {
    assert.ok(text.includes(name), name)
  }
  assert.match(text, /未确认登录/)
  assert.match(text, /未知/)
  assert.match(text, /未读取/)
  assert.match(text, /未接入/)
  assert.match(text, /不做汇总/)
})

test('one click reads once and shows the masked account, the billing source and each window', async () => {
  answer = readSnapshot()
  const root = await mount({ previewSnapshot: null, noProviderMode: false })
  await click(readButton(root.root))
  assert.deepEqual(calls, [{ cmd: 'agent_account_request', args: { request: { op: 'read' } } }])
  const text = textOf(root.root)
  assert.match(text, /已登录/)
  assert.match(text, /ChatGPT 账号登录/)
  assert.match(text, /订阅套餐/)
  assert.match(text, /已读取/)
  assert.match(text, /u\*\*\*@example\.com/)
  assert.match(text, /codex · 主窗口 5 小时：剩余 75% · /)
  assert.match(text, /普通额度可用：是/)
  assert.ok(!text.includes('user@example.com'), 'the address itself never reaches the UI')
  for (const token of ['ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN', 'Pool']) {
    assert.ok(!text.includes(token), 'default interface copy must not contain ' + token)
  }
  assert.equal(peekCodexSnapshot()?.connection, 'connected')
  // The read stays available after the tab is left and reopened.
  await unmount()
  const again = await mount({ previewSnapshot: null, noProviderMode: false })
  assert.match(textOf(again.root), /codex · 主窗口 5 小时：剩余 75% · /)
  assert.equal(calls.length, 1, 'remounting does not read again')
})

test('no-provider mode disables the read and says why', async () => {
  const root = await mount({ previewSnapshot: null, noProviderMode: true })
  const button = readButton(root.root)
  assert.equal(button.props.disabled, true)
  assert.equal(button.props.title, NO_PROVIDER_REASON)
  assert.match(textOf(root.root), new RegExp(NO_PROVIDER_REASON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await click(button)
  assert.equal(calls.length, 0, 'a disabled read never reaches the host')
})

test('an idle answer keeps the previous read on screen and explains itself', async () => {
  answer = readSnapshot()
  let root = await mount({ previewSnapshot: null, noProviderMode: false })
  await click(readButton(root.root))
  answer = idleSnapshot('busy', 'busy')
  await click(readButton(root.root))
  let text = textOf(root.root)
  assert.match(text, /Codex 正忙（对话进行中），稍后再读取；下方保留的是上次读取的结果。/)
  assert.match(text, /codex · 主窗口 5 小时：剩余 75% · /)
  assert.match(text, /已登录/)
  assert.equal(peekCodexSnapshot().connection, 'connected')
  // Without a previous read the idle answer is shown as such.
  await act(async () => {
    commitCodexSnapshot(null)
  })
  await unmount()
  root = await mount({ previewSnapshot: null, noProviderMode: false })
  answer = idleSnapshot('notConnected', 'notConnected')
  await click(readButton(root.root))
  text = textOf(root.root)
  assert.match(text, /Codex 运行时未连接，未读取/)
  assert.match(text, /未确认登录/)
})

test('an unreadable or interrupted answer updates nothing', async () => {
  answer = { queued: true, stopConfirmed: false }
  let root = await mount({ previewSnapshot: null, noProviderMode: false })
  await click(readButton(root.root))
  let text = textOf(root.root)
  assert.match(text, /未取得可识别的账号与额度结果，显示未更新。/)
  assert.equal(peekCodexSnapshot(), null)
  answer = new Error('Codex 正忙')
  await click(readButton(root.root))
  text = textOf(root.root)
  assert.match(text, /账号读取未完成，显示未更新。/)
  assert.ok(!text.includes('Codex 正忙'), 'a raw host error string stays out of the default interface')
  assert.equal(peekCodexSnapshot(), null)
})

test('DeepSeek Harness billing follows the preview snapshot without any host call', async () => {
  let root = await mount({ previewSnapshot: dshPreview('deepseek-account'), noProviderMode: false })
  let text = textOf(root.root)
  assert.match(text, /账号钱包（按量扣减）/)
  assert.match(text, /未确认登录/)
  assert.match(text, /不可读取/)
  assert.match(text, /阻断/, 'Antigravity quota stays blocked by the isolation gate')
  await unmount()
  root = await mount({ previewSnapshot: dshPreview('deepseek-official'), noProviderMode: false })
  text = textOf(root.root)
  assert.match(text, /按量付费 API/)
  assert.equal(calls.length, 0)
})

test('the copy button offers the official login command and never signs in', async () => {
  const root = await mount({ previewSnapshot: null, noProviderMode: false })
  assert.equal(root.root.findAllByProps({ 'aria-label': '更多操作（Grok Build）' }).length, 0)
  for (const displayName of ['Codex', 'Antigravity', 'MiniMax Code']) {
    await expandMore(root.root, displayName)
  }
  const buttons = copyButtons(root.root)
  assert.equal(buttons.length, 3, 'Grok has no generic login command and DSH uses its own app')
  // No clipboard in this environment: the honest fallback is shown.
  await click(buttons[0])
  assert.match(textOf(root.root), /当前宿主不允许访问剪贴板，请手动复制登录命令。/)
  assert.equal(calls.length, 0, 'copying a command is not a host operation')
  const text = textOf(root.root)
  assert.ok(!text.includes('mcode login'), 'official commands stay out of the default account cards')
  assert.ok(!text.includes('grok login'), 'official commands stay out of the default account cards')
  let diagnostics
  await act(async () => {
    diagnostics = TestRenderer.create(React.createElement(AgentAccountDiagnostics, { previewSnapshot: null }))
  })
  const diagnosticText = textOf(diagnostics.root)
  assert.match(diagnosticText, /在 DeepSeek Harness 应用内登录 DeepSeek 账号/)
  assert.match(diagnosticText, /mcode login/)
  assert.doesNotMatch(diagnosticText, /cursor-agent login/)
  assert.match(diagnosticText, /不继承旧登录/)
  await act(async () => diagnostics.unmount())
})

test('explicit probe, browser login, cancel and reconnect invoke the matching host operations', async () => {
  const reconnected = []
  let refreshedPreview = 0
  const preview = dshPreview('deepseek-account')
  // The native snapshot explicitly proves discovery and launch safety before
  // either login or reconnect. Missing proof is covered in stage02-accounts.
  preview.agents.antigravity.safeToStart = true
  preview.agents.antigravity.install.available = true
  preview.agents['minimax-code'] = { connected: true, blocked: false, safeToStart: true, install: { available: true } }
  preview.agents['cursor-agent'] = { connected: false, blocked: false, install: { available: false, ideDetected: true } }

  const makeAuth = (overrides = {}) => ({
    schema: 1,
    noProviderMode: false,
    agents: {
      codex: { auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null }, flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null } },
      'deepseek-harness': { auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null }, flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null } },
      antigravity: { auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null }, flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null } },
      'minimax-code': { auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null }, flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null } },
      'cursor-agent': { auth: { status: 'blocked', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'standaloneCliMissing', ideDetected: true, checkedAt: 1700000000 }, flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null } },
      ...overrides,
    },
  })

  const root = await mount({
    previewSnapshot: preview,
    noProviderMode: false,
    onReconnectAgent: agent => reconnected.push(agent),
    onAfterAuthProbe: () => { refreshedPreview += 1 },
  })
  assert.equal(calls.length, 0, 'mounting never probes or starts login')

  const btnByLabel = label =>
    root.root.findAll(node => node.type === 'button' && node.props['aria-label'] === label)[0]

  // 1. Probe MiniMax Code
  authAnswer = makeAuth({
    'minimax-code': {
      auth: { status: 'signedIn', billingSource: 'subscription', accountLabel: 'MiniMax OAuth (Token Plan)', emailMasked: null, reason: null, ideDetected: null, checkedAt: 1700000000 },
      flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null },
    },
  })
  await click(btnByLabel('刷新状态（MiniMax Code）'))
  assert.deepEqual(calls.at(-1), { cmd: 'agent_auth_request', args: { request: { op: 'probe', agent: 'minimax-code' } } })
  assert.equal(refreshedPreview, 1)
  assert.match(textOf(root.root), /已登录/)
  assert.match(textOf(root.root), /订阅套餐/)

  // 2. Start and cancel Antigravity official Google login
  await expandMore(root.root, 'Antigravity')
  authAnswer = makeAuth({
    'minimax-code': {
      auth: { status: 'signedIn', billingSource: 'subscription', accountLabel: 'MiniMax OAuth (Token Plan)', emailMasked: null, reason: null, ideDetected: null, checkedAt: 1700000000 },
      flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null },
    },
    antigravity: {
      auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null },
      flow: { state: 'waiting', reason: null, startedAt: 1700000000, finishedAt: null },
    },
  })
  await click(btnByLabel('使用 Google 登录（Antigravity）'))
  assert.deepEqual(calls.at(-1), { cmd: 'agent_auth_request', args: { request: { op: 'startLogin', agent: 'antigravity' } } })
  assert.match(textOf(root.root), /等待浏览器登录/)

  authAnswer = makeAuth({
    antigravity: {
      auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null },
      flow: { state: 'cancelled', reason: 'userCancelled', startedAt: 1700000000, finishedAt: 1700000001 },
    },
  })
  await click(btnByLabel('取消登录（Antigravity）'))
  assert.deepEqual(calls.at(-1), { cmd: 'agent_auth_request', args: { request: { op: 'cancelLogin', agent: 'antigravity' } } })
  assert.match(textOf(root.root), /已取消登录/)

  // 3. Reconnect MiniMax Code runtime
  await expandMore(root.root, 'MiniMax Code')
  await click(btnByLabel('重新连接运行时（MiniMax Code）'))
  assert.deepEqual(reconnected, ['minimax-code'])

  // 4. An IDE installation never enables a legacy install, login or reconnect action
  assert.equal(btnByLabel('使用官方账号登录（Cursor）'), undefined)
  assert.equal(btnByLabel('重新连接运行时（Cursor）'), undefined)
  assert.equal(btnByLabel('复制 CLI 安装命令（Cursor）'), undefined)
  assert.equal(btnByLabel('更多操作（Cursor）'), undefined)
  assert.equal(btnByLabel('使用官方账号登录（Grok Build）'), undefined)
  assert.equal(btnByLabel('重新连接运行时（Grok Build）'), undefined)
  assert.equal(btnByLabel('复制 CLI 安装命令（Grok Build）'), undefined)

  // 5. No forbidden engineering tokens in default UI copy
  const text = textOf(root.root)
  for (const token of ['ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN', 'Pool']) {
    assert.ok(!text.includes(token), 'default interface copy must not contain ' + token)
  }

  // 6. Unconfirmed cancel exit keeps cancel button visible for retry and never claims cancelled
  authAnswer = makeAuth({
    antigravity: {
      auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null },
      flow: { state: 'waiting', reason: null, startedAt: 1700000002, finishedAt: null },
    },
  })
  await click(btnByLabel('使用 Google 登录（Antigravity）'))
  authAnswer = makeAuth({
    antigravity: {
      auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null },
      flow: { state: 'cancelling', reason: 'exitUnconfirmed', startedAt: 1700000002, finishedAt: null },
    },
  })
  await click(btnByLabel('取消登录（Antigravity）'))
  const cancellingText = textOf(root.root)
  assert.match(cancellingText, /正在确认退出/)
  assert.match(cancellingText, /正在等待登录进程退出确认/)
  assert.ok(btnByLabel('取消登录（Antigravity）'), 'cancel button stays visible for retry')
  assert.equal(btnByLabel('使用 Google 登录（Antigravity）'), undefined)
})
