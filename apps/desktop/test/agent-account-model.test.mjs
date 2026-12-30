import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACCOUNT_AGENT_FACTS,
  ACCOUNT_CENTER_NOTICE,
  AGY_BILLING_VIEW,
  AGY_LOGIN_VIEW,
  BILLING_SOURCE_LABELS,
  DSH_QUOTA_VIEW,
  buildAccountRows,
  agentReadiness,
  codexBillingSource,
  codexBillingView,
  codexFailureDetail,
  codexLoginView,
  codexQuotaLines,
  codexQuotaView,
  codexUsageLines,
  countdown,
  dshBillingView,
  dshLoginView,
  formatPercent,
  isStale,
  mergeCodexSnapshot,
  parseCodexSnapshot,
  windowLabel,
} from '../src/agentAccountModel.ts'

// A host projection shaped exactly like `agent_account.rs`, with the numbers
// from the public Codex app-server protocol examples.
const READ_AT = 1700000000
const connected = () => ({
  schema: 1,
  readAt: READ_AT,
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
    resetCreditsAvailable: 2,
    failure: null,
    buckets: [
      {
        limitId: 'codex',
        limitName: null,
        planType: 'pro',
        primary: { usedPercent: 25, remainingPercent: 75, windowMinutes: 300, resetsAt: 1700007200 },
        secondary: null,
        credits: { hasCredits: true, unlimited: false, balance: '12.5' },
        limitReached: null,
        spendControlReached: null,
      },
      {
        limitId: 'codex_other',
        limitName: 'codex_other',
        planType: null,
        primary: { usedPercent: 42, remainingPercent: 58, windowMinutes: 60, resetsAt: 1700003600 },
        secondary: { usedPercent: 33.333, remainingPercent: 66.667, windowMinutes: 10080, resetsAt: 1700604000 },
        credits: null,
        limitReached: null,
        spendControlReached: null,
      },
    ],
  },
  usage: {
    status: 'ok',
    lifetimeTokens: 1234567,
    peakDailyTokens: 45678,
    longestRunningTurnSec: 540,
    currentStreakDays: 8,
    longestStreakDays: 14,
    failure: null,
  },
})
const idle = (connection, kind) => ({
  schema: 1,
  readAt: READ_AT,
  connection,
  account: { status: 'unconfirmed', type: null, planType: null, emailMasked: null, workspaceName: null, failure: { kind, code: null } },
  quota: { status: 'notRead', ordinaryUsageAllowed: null, resetCreditsAvailable: null, buckets: [], failure: { kind, code: null } },
  usage: { status: 'notRead', lifetimeTokens: null, peakDailyTokens: null, longestRunningTurnSec: null, currentStreakDays: null, longestStreakDays: null, failure: { kind, code: null } },
})
const NOW = READ_AT * 1000

const catalog = group => ({
  modelConfigId: 'model',
  effortConfigId: 'reasoning_effort',
  models: [
    {
      group,
      groupName: group === 'deepseek-account' ? 'DeepSeek Account' : 'DeepSeek API',
      value: JSON.stringify([group, 'deepseek-flash']),
      name: 'DeepSeek-V4.1-Flash',
    },
  ],
  efforts: [],
  currentModel: JSON.stringify([group, 'deepseek-flash']),
  currentEffort: 'high',
})
const dshSession = (group, overrides = {}) => ({
  id: 's1',
  agent: 'dsh',
  title: 'DeepSeek Harness 会话 1',
  nativeSessionId: 'native-1',
  cwd: 'C:/workspace',
  createdAt: 1,
  model: JSON.stringify([group, 'deepseek-flash']),
  effort: 'high',
  config: catalog(group),
  open: true,
  present: true,
  locked: false,
  history: [],
  ...overrides,
})
const previewWith = (sessions, quotaAllowed = false) => ({
  schema: 1,
  mode: 'persistent-preview',
  productionAdmission: false,
  autoDispatch: false,
  strongIsolation: false,
  stopConfirmed: false,
  storeError: null,
  agents: {
    dsh: { connected: true, blocked: false, install: {} },
    antigravity: { connected: true, blocked: false, install: { isolation: { safe: true, quotaAllowed } } },
  },
  sessions,
})

test('formatters stay coarse and honest', () => {
  assert.equal(windowLabel(300), '5 小时')
  assert.equal(windowLabel(60), '1 小时')
  assert.equal(windowLabel(10080), '7 天')
  assert.equal(windowLabel(90), '90 分钟')
  assert.equal(windowLabel(null), '窗口长度未提供')
  assert.equal(formatPercent(75), '75%')
  assert.equal(formatPercent(66.667), '66.7%')
  assert.equal(countdown(READ_AT * 1000 + 200 * 60000, NOW), '约 3 小时 20 分后')
  assert.equal(countdown(READ_AT * 1000 + 45 * 60000, NOW), '约 45 分钟后')
  assert.equal(countdown(READ_AT * 1000 - 60000, NOW), '已到重置时间')
  assert.equal(isStale(READ_AT, NOW), false)
  assert.equal(isStale(READ_AT - 16 * 60, NOW), true)
  assert.equal(isStale(null, NOW), true)
})

test('Codex login: only a read turns 未确认登录 into 已登录, and never names the address', () => {
  const before = codexLoginView(null)
  assert.equal(before.state, 'unconfirmed')
  assert.match(before.detail, /进程已启动不等于已登录/)
  const signedIn = codexLoginView(connected())
  assert.equal(signedIn.state, 'signed_in')
  assert.equal(signedIn.label, '已登录')
  assert.match(signedIn.detail, /ChatGPT 账号登录/)
  assert.match(signedIn.detail, /套餐类型 pro/)
  assert.match(signedIn.detail, /u\*\*\*@example\.com/)
  assert.match(signedIn.detail, /工作区 Acme/)
  assert.match(signedIn.detail, /服务端已验证/)
  const snapshot = connected()
  snapshot.account = { ...snapshot.account, status: 'signedOut', type: null, planType: null, emailMasked: null, workspaceName: null }
  assert.equal(codexLoginView(snapshot).state, 'signed_out')
  assert.equal(codexLoginView(idle('notConnected', 'notConnected')).state, 'unconfirmed')
  assert.equal(codexLoginView(idle('notConnected', 'notConnected')).detail, 'Codex 运行时未连接，未读取')
})

test('Codex billing source comes from the reported account type only', () => {
  assert.equal(codexBillingSource(null), 'unknown')
  assert.equal(codexBillingSource(connected()), 'subscription')
  assert.equal(codexBillingView(connected()).label, BILLING_SOURCE_LABELS.subscription)
  const apiKey = connected()
  apiKey.account = { ...apiKey.account, type: 'apiKey', planType: null, emailMasked: null, workspaceName: null }
  assert.equal(codexBillingSource(apiKey), 'payg_api')
  assert.match(codexBillingView(apiKey).detail, /不会在额度不足时切换/)
  const bedrock = connected()
  bedrock.account = { ...bedrock.account, type: 'amazonBedrock' }
  assert.equal(codexBillingSource(bedrock), 'unknown', 'an unverified credential type is not guessed')
  assert.equal(codexBillingSource(idle('busy', 'busy')), 'unknown')
})

test('Codex quota lines keep every window separate and are never added up', () => {
  const snapshot = connected()
  const lines = codexQuotaLines(snapshot, NOW)
  assert.ok(lines.some(line => /^codex · 主窗口 5 小时：剩余 75% · /.test(line)), lines.join('\n'))
  assert.ok(lines.some(line => /^codex_other · 主窗口 1 小时：剩余 58% · /.test(line)), lines.join('\n'))
  assert.ok(lines.some(line => /^codex_other · 次窗口 7 天：剩余 66\.7% · /.test(line)), lines.join('\n'))
  assert.ok(lines.includes('Credits：有（余额 12.5）'))
  assert.ok(lines.includes('普通额度可用：是'))
  assert.ok(lines.some(line => line.startsWith('可用额度重置次数：2')))
  assert.ok(!lines.some(line => /合计|总计|共享/.test(line)), 'no total line')
  const view = codexQuotaView(snapshot, NOW)
  assert.equal(view.state, 'ok')
  assert.match(view.detail, /更新于 \d\d:\d\d:\d\d/)
  assert.match(codexQuotaView(snapshot, NOW + 16 * 60000).detail, /超过 15 分钟/)
  assert.deepEqual(codexUsageLines(snapshot), ['Token 用量：1,234,567 tokens（累计） · 45,678 tokens（单日峰值） · 8 天（连续使用）'])
})

test('Codex quota failures keep fixed copy; nothing is asked without an account', () => {
  assert.equal(codexFailureDetail({ kind: 'rpc', code: -32000 }), 'Codex 未完成这次读取（错误码 -32000）')
  assert.equal(codexFailureDetail({ kind: 'timeout', code: null }), 'Codex 未在时限内应答')
  assert.equal(codexFailureDetail({ kind: 'never-seen', code: null }), '未取得结果')
  assert.equal(codexFailureDetail(null), '未取得结果')
  assert.deepEqual(codexQuotaLines(null, NOW), [])
  const notRead = codexQuotaView(idle('connected', 'signedOut'), NOW)
  assert.equal(notRead.state, 'not_read')
  assert.equal(notRead.detail, 'Codex 报告未登录，未请求额度')
  const failed = connected()
  failed.quota = { ...failed.quota, status: 'error', buckets: [], failure: { kind: 'rpc', code: -32001 } }
  assert.equal(codexQuotaView(failed, NOW).state, 'error')
  assert.deepEqual(codexQuotaLines(failed, NOW), [])
  // An exhausted plan is reported, never worked around.
  const exhausted = connected()
  exhausted.quota = { ...exhausted.quota, ordinaryUsageAllowed: false, buckets: [] }
  assert.ok(codexQuotaLines(exhausted, NOW).includes('普通额度可用：否（已达套餐限制）'))
})

test('parseCodexSnapshot accepts only the host projection', () => {
  const parsed = parseCodexSnapshot(connected())
  assert.equal(parsed.connection, 'connected')
  assert.equal(parsed.quota.buckets.length, 2)
  assert.equal(parseCodexSnapshot(null), null)
  assert.equal(parseCodexSnapshot(undefined), null)
  assert.equal(parseCodexSnapshot({ queued: true, stopConfirmed: false }), null, 'a cancel receipt is not an account read')
  assert.equal(parseCodexSnapshot({ ...connected(), schema: 2 }), null)
  const broken = connected()
  broken.quota = { status: 'ok', buckets: 'not-an-array' }
  assert.equal(parseCodexSnapshot(broken), null)
  const partial = connected()
  partial.quota.buckets[0].primary.usedPercent = '25'
  const kept = parseCodexSnapshot(partial)
  assert.equal(kept.quota.buckets.length, 2)
  assert.equal(kept.quota.buckets[0].primary, null, 'a non-numeric window is dropped, not coerced')
})

test('an idle answer never replaces a completed read', () => {
  const read = connected()
  assert.equal(mergeCodexSnapshot(null, idle('busy', 'busy')).connection, 'busy')
  assert.equal(mergeCodexSnapshot(read, idle('busy', 'busy')), read)
  assert.equal(mergeCodexSnapshot(read, idle('pendingTurn', 'pendingTurn')), read)
  const again = connected()
  again.readAt = READ_AT + 60
  assert.equal(mergeCodexSnapshot(read, again), again)
})

test('DeepSeek Harness: login stays unconfirmed; billing follows the vendor catalog group', () => {
  const none = dshLoginView(null)
  assert.equal(none.state, 'unconfirmed')
  assert.match(none.detail, /连接时不提供登录方式/)
  const done = dshSession('deepseek-account', {
    history: [{ request: 'r1', prompt: 'hi', state: 'completed', outcome: { businessResult: 'text' }, cancelRegistered: false, reconciled: false }],
  })
  const evidence = dshLoginView(previewWith([done]))
  assert.equal(evidence.state, 'unconfirmed', 'a past completed turn is evidence, not a login confirmation')
  assert.match(evidence.detail, /DeepSeek Harness 会话 1」曾以账号模型完成对话/)
  assert.equal(dshLoginView(previewWith([dshSession('deepseek-account')])).state, 'unconfirmed')

  const account = dshBillingView(previewWith([dshSession('deepseek-account')]))
  assert.equal(account.state, 'account_wallet')
  assert.equal(account.label, BILLING_SOURCE_LABELS.account_wallet)
  assert.match(account.detail, /DeepSeek Account/)
  assert.equal(dshBillingView(previewWith([dshSession('deepseek-official')])).state, 'payg_api')
  assert.equal(dshBillingView(previewWith([])).state, 'unknown')
  assert.equal(dshBillingView(previewWith([dshSession('deepseek-account', { config: null, model: null })])).state, 'unknown')
  assert.equal(DSH_QUOTA_VIEW.state, 'unavailable')
})

test('Antigravity: quota stays behind the isolation gate, verified catalog reuses Google auth, and billing stays unknown', () => {
  const rows = buildAccountRows({ snapshot: null, preview: previewWith([], false), nowMs: NOW })
  const agy = rows.find(row => row.id === 'antigravity')
  assert.deepEqual(agy.login, AGY_LOGIN_VIEW)
  assert.deepEqual(agy.billing, AGY_BILLING_VIEW)
  assert.equal(agy.quota.state, 'blocked')
  assert.match(agy.quota.detail, /没有隔离参数/)
  const open = buildAccountRows({ snapshot: null, preview: previewWith([], true), nowMs: NOW })
  assert.equal(open.find(row => row.id === 'antigravity').quota.state, 'not_read', 'an open gate is not presented as a read')

  const reusedPreview = previewWith([], false)
  reusedPreview.agents.antigravity.authState = 'verified'
  reusedPreview.agents.antigravity.catalog = {
    modelConfigId: 'model',
    effortConfigId: 'thought_level',
    models: [{ group: '', groupName: '', value: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
    efforts: [],
    currentModel: 'gemini-4-neon',
    currentEffort: 'high',
  }
  const reused = buildAccountRows({ snapshot: null, preview: reusedPreview, nowMs: NOW }).find(r => r.id === 'antigravity')
  assert.equal(reused.login.state, 'signed_in')
  assert.equal(reused.login.label, '已登录')
  assert.match(reused.login.detail, /已沿用本机官方 Google 授权/)
})

// The default interface shows fixed user copy only; engineering identifiers
// stay in developer diagnostics (see docs/delivery/ALPHA2-TRIPLE-AGENT.md §5).
const ENGINEERING_TOKENS = [
  'ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'policy=null',
  'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN', 'Pool',
]

test('default account copy carries no engineering identifiers', () => {
  const completed = dshSession('deepseek-account', {
    history: [{ request: 'r1', prompt: 'hi', state: 'completed', outcome: { businessResult: 'text' }, cancelRegistered: false, reconciled: false }],
  })
  const texts = [
    ...ACCOUNT_AGENT_FACTS.flatMap(facts => [
      facts.loginNote,
      facts.quotaNote,
      ...facts.billingOptions.map(option => option.note),
    ]),
    ACCOUNT_CENTER_NOTICE,
    DSH_QUOTA_VIEW.detail,
    AGY_LOGIN_VIEW.detail,
    AGY_BILLING_VIEW.detail,
    dshLoginView(previewWith([completed])).detail,
    ...[connected(), null].flatMap(snapshot =>
      [previewWith([dshSession('deepseek-account')], true), previewWith([dshSession('deepseek-official')], false), null].flatMap(preview =>
        buildAccountRows({ snapshot, preview, nowMs: NOW }).flatMap(row => [
          row.login.detail,
          row.login.label,
          row.billing.detail,
          row.billing.label,
          row.quota.detail,
          row.quota.label,
          row.vendor,
          ...row.lines,
        ]),
      ),
    ),
  ]
  for (const text of texts) {
    for (const token of ENGINEERING_TOKENS) {
      assert.ok(!text.includes(token), `default copy must not contain ${token}: ${text}`)
    }
  }
})

test('the center lists five Agents; only integrated ones carry live values', () => {
  assert.deepEqual(ACCOUNT_AGENT_FACTS.map(facts => facts.id), ['codex', 'deepseek-harness', 'antigravity', 'minimax-code', 'grok-build'])
  const rows = buildAccountRows({ snapshot: null, preview: null, nowMs: NOW })
  assert.equal(rows.length, 5)
  for (const id of ['minimax-code', 'grok-build']) {
    const row = rows.find(item => item.id === id)
    assert.equal(row.integrated, false)
    assert.equal(row.login.state, id === 'grok-build' ? 'unconfirmed' : 'not_integrated')
    assert.equal(row.billing.state, 'unknown')
    assert.equal(row.quota.state, id === 'grok-build' ? 'unavailable' : 'not_integrated')
    assert.deepEqual(row.lines, [])
    assert.match(row.vendor, /厂商文档列出的计费来源/)
  }
  const codex = rows.find(row => row.id === 'codex')
  assert.equal(codex.loginCommand, 'codex login')
  assert.deepEqual(codex.lines, [], 'nothing is shown before a read')
  const withRead = buildAccountRows({ snapshot: connected(), preview: previewWith([dshSession('deepseek-account')]), nowMs: NOW })
  assert.ok(withRead.find(row => row.id === 'codex').lines.length > 0)
  assert.equal(withRead.find(row => row.id === 'deepseek-harness').lines.length, 0)
  // Every documented login entry is a command the user runs; none is an in-app login.
  for (const row of rows) {
    const text = JSON.stringify(row)
    assert.doesNotMatch(text, /升级|充值入口|购买|BUY|sk-cp-[A-Za-z0-9]/)
  }
  assert.match(ACCOUNT_CENTER_NOTICE, /不做汇总/)
  assert.match(ACCOUNT_CENTER_NOTICE, /不会把任何 Agent 切换到按量付费/)
})

test('multi-agent auth snapshots keep AGY, MiniMax and Cursor states honest and free of engineering tokens', () => {
  const auth = {
    schema: 1,
    noProviderMode: false,
    agents: {
      antigravity: {
        auth: {
          status: 'blocked',
          billingSource: 'unknown',
          accountLabel: null,
          emailMasked: null,
          reason: 'loginStatusOpensUserConfig',
          ideDetected: null,
          checkedAt: READ_AT,
        },
        flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null },
      },
      'minimax-code': {
        auth: {
          status: 'signedIn',
          billingSource: 'subscription',
          accountLabel: 'MiniMax OAuth (Token Plan)',
          emailMasked: null,
          reason: null,
          ideDetected: null,
          checkedAt: READ_AT,
        },
        flow: { state: 'idle', reason: null, startedAt: null, finishedAt: null },
      },
      'cursor-agent': {
        auth: {
          status: 'blocked',
          billingSource: 'unknown',
          accountLabel: null,
          emailMasked: null,
          reason: 'standaloneCliMissing',
          ideDetected: true,
          checkedAt: READ_AT,
        },
        flow: { state: 'cancelled', reason: 'userCancelled', startedAt: READ_AT, finishedAt: READ_AT },
      },
    },
  }
  const preview = previewWith([])
  preview.agents['minimax-code'] = { connected: true, blocked: false, install: { available: true } }
  preview.agents['cursor-agent'] = { connected: false, blocked: false, install: { available: false, ideDetected: true } }
  const rows = buildAccountRows({ snapshot: null, preview, auth, nowMs: NOW })
  const agy = rows.find(r => r.id === 'antigravity')
  assert.equal(agy.login.state, 'blocked')
  assert.equal(agy.canLogin, true)
  const mm = rows.find(r => r.id === 'minimax-code')
  assert.equal(mm.integrated, true)
  assert.equal(mm.login.state, 'signed_in')
  assert.equal(mm.billing.state, 'subscription')
  const cu = rows.find(r => r.id === 'grok-build')
  assert.equal(cu.displayName, 'Grok Build')
  assert.equal(cu.integrated, false)
  assert.equal(cu.canLogin, false)
  assert.equal(cu.installCommand, undefined)
  assert.equal(cu.loginCommand, null)
  assert.equal(cu.login.state, 'unconfirmed', 'a legacy unbound cancellation does not identify Cursor')
  for (const row of [agy, mm, cu]) {
    const joined = [row.login.label, row.login.detail, row.billing.label, row.billing.detail, row.quota.label, row.quota.detail].join(' ')
    for (const token of ['ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN', 'Pool']) {
      assert.ok(!joined.includes(token), `forbidden token ${token} in ${row.id}: ${joined}`)
    }
  }

  // The old candidate can describe an installation only. Never use it to
  // start, reconnect, cancel, authenticate or assign a model to either brand.
  for (const cliKind of ['grok', 'cursor-agent', undefined]) {
    const old = previewWith([])
    old.agents['cursor-agent'] = { connected: true, blocked: false, safeToStart: true,
      install: { available: true, cliKind }, catalog: { models: [{ name: 'private-model' }] } }
    const legacy = { agents: { 'cursor-agent': { auth: { status: 'signedIn', accountLabel: 'Grok Build CLI',
      billingSource: 'subscription' }, flow: { state: 'waiting' } } } }
    const candidates = buildAccountRows({ snapshot: null, preview: old, auth: legacy, nowMs: NOW })
    assert.equal(candidates.find(r => r.id === 'cursor'), undefined)
    for (const id of ['grok-build']) {
      const row = candidates.find(r => r.id === id)
      assert.equal(row.integrated, false)
      assert.equal(row.canLogin, false)
      assert.equal(row.canReconnect, false)
      assert.equal(row.loginWaiting, false)
      assert.equal(row.billing.state, 'unknown')
      assert.equal(row.loginCommand, null)
      const status = agentReadiness(id, undefined, null, legacy, old, NOW)
      assert.equal(status.models, 'unknown')
      assert.equal(status.auth, 'unknown')
      assert.equal(status.runtime, 'unknown')
      assert.equal(status.chat, 'unconfirmed')
    }
  }
})

test('cancelling flow stays retryable and safeToStart=false keeps MiniMax and Cursor non-integrated', () => {
  const auth = {
    schema: 1,
    noProviderMode: false,
    agents: {
      'minimax-code': {
        auth: { status: 'unconfirmed', billingSource: 'unknown', accountLabel: null, emailMasked: null, reason: 'notChecked', ideDetected: null, checkedAt: null },
        flow: { state: 'cancelling', reason: 'exitUnconfirmed', startedAt: READ_AT, finishedAt: null },
      },
    },
  }
  const preview = previewWith([])
  preview.agents['minimax-code'] = { connected: false, blocked: false, safeToStart: false, install: { available: true } }
  preview.agents['cursor-agent'] = { connected: false, blocked: false, safeToStart: false, install: { available: true } }
  const rows = buildAccountRows({ snapshot: null, preview, auth, nowMs: NOW })
  const mm = rows.find(r => r.id === 'minimax-code')
  assert.equal(mm.integrated, false)
  assert.equal(mm.canReconnect, false)
  assert.equal(mm.loginWaiting, true)
  assert.equal(mm.login.state, 'cancelling')
  assert.equal(mm.login.label, '正在确认退出')
  const cu = rows.find(r => r.id === 'grok-build')
  assert.equal(cu.integrated, false)
  assert.equal(cu.canReconnect, false)
  for (const token of ['ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN', 'Pool']) {
    assert.ok(!mm.login.detail.includes(token), `forbidden token ${token}: ${mm.login.detail}`)
  }
})

test('Codex login failures do not erase the account, and stale catalogs never authorize chat', () => {
  const snapshot = connected()
  snapshot.catalogEpoch = 7
  const runtime = {connected:true,epoch:7,hasModels:true,blocked:false}
  const auth = {agents:{codex:{flow:{state:'failed',reason:'runtimeBusy'}}}}
  const nowMs = READ_AT*1000
  const row = buildAccountRows({snapshot,preview:null,auth,nowMs}).find(row=>row.id==='codex')
  assert.equal(row.login.state,'signed_in')
  assert.match(row.lines.join(' '),/登录未完成/)
  const project = (overrides={},now=nowMs) => agentReadiness('codex',{...runtime,...overrides},snapshot,auth,null,now)
  assert.equal(project().auth,'authorized')
  assert.equal(project().loginFlow,'failed')
  assert.equal(project().chat,'preflightPassed')
  assert.equal(project().engineering,'blocked')
  assert.equal(project({epoch:8}).auth,'unknown')
  assert.equal(project({},nowMs+3600000).auth,'unknown')
  assert.equal(project({connected:false}).chat,'unconfirmed')
  snapshot.quota.ordinaryUsageAllowed = false
  assert.equal(project().quota,'exhausted')
  assert.equal(project().chat,'unconfirmed')
  snapshot.quota.ordinaryUsageAllowed = null
  assert.equal(project().quota,'unknown')
  const dsh = agentReadiness('deepseek-harness',undefined,null,null,
    {agents:{dsh:{connected:true}},sessions:[]},nowMs)
  assert.equal(dsh.runtime,'connected')
  assert.equal(dsh.auth,'unknown')
  assert.equal(dsh.chat,'unconfirmed')
})
