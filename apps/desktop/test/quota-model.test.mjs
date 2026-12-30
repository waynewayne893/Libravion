import { antigravityRestriction } from '../src/antigravityQuota.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  codexOrdinaryQuota, countdown, formatPercent, parseCodexSnapshot, codexFailureDetail,
} from '../src/agentAccountModel.ts'
import {
  AUTO_REFRESH_MS, LIVE_MS, QUOTA_AGENTS, codexQuota, currentAccount, mayAutoRefresh,
  measured, previewQuota, quotaSummary, readBlock, sameAccount,
} from '../src/quotaModel.ts'

// Synthetic account projections only. No credentials, native host or model calls.
const at = 1_850_000_000
const nowMs = at * 1000
const manifests = QUOTA_AGENTS.map(agent => ({
  agentId: agent.id, availability: 'ready',
  models: [{ id: 'fixture', label: 'Fixture' }, { id: 'fixture-x', label: 'Fixture X' }],
}))
const host = {
  manifests, noProviderMode: false, previewSnapshot: null, codexBusy: false, codexDiscovered: true,
  codexRuntime: { connected: true, hasModels: true, epoch: 3, blocked: false },
}
const windowSample = (usedPercent = 26, windowMinutes = 300, resetsAt = at + 7200) => ({
  usedPercent, remainingPercent: Math.max(0, 100 - usedPercent), windowMinutes, resetsAt,
})
const sample = (overrides = {}, quota = {}) => parseCodexSnapshot({
  schema: 1, readAt: at, catalogEpoch: 3, accountRevision: 12, connection: 'connected',
  account: { type: 'chatgpt', status: 'signedIn', emailMasked: 'q***@example.invalid', planType: 'plus' },
  quota: {
    status: 'ok', ordinaryUsageAllowed: true, accountMatched: true,
    buckets: [
      { limitId: 'codex', primary: windowSample(), secondary: windowSample(51, 10080, at + 36000) },
      { limitId: 'other', normalModelSlug: 'fixture-x', primary: windowSample(80, 60) },
    ],
    ...quota,
  },
  usage: { status: 'ok', lifetimeTokens: 0 }, ...overrides,
})
const view = (snapshot, extra = {}) => codexQuota({
  auth: null, host, nowMs, snapshot, previous: null, live: snapshot, error: '', ...extra,
})

test('five independent sources reject invented balances, IDE identity, and mixed-product credentials', () => {
  assert.deepEqual(QUOTA_AGENTS.map(item => item.name),
    ['Codex', 'Antigravity', 'DeepSeek Harness', 'MiniMax Code', 'Grok Build'])
  const state = {
    connected: true, safeToStart: true, blocked: false, authState: 'verified',
    install: { available: true, cliKind: 'grok', ideDetected: true },
    quota: { status: 'ok', buckets: [{ remainingPercent: 99 }] },
  }
  const agents = Object.fromEntries(['dsh', 'antigravity', 'minimax-code', 'cursor-agent', 'grok-build']
    .map(id => [id, state]))
  const input = { ...host, previewSnapshot: { agents, sessions: [] } }
  const auth = {
    noProviderMode: false, agents: {
      'cursor-agent': { auth: { status: 'signedIn', accountLabel: 'Grok Build CLI', emailMasked: 'x***@example.invalid' },
        flow: { state: 'idle' } },
      'minimax-code': { auth: { status: 'signedIn', checkedAt: at, billingSource: 'subscription' }, flow: { state: 'idle' } },
    },
  }
  for (const { id } of QUOTA_AGENTS.slice(1)) {
    const result = previewQuota(id, input, auth, nowMs)
    assert.equal(result.receipt, null)
    assert.equal(result.allowed, null)
    assert.doesNotMatch(JSON.stringify(result), /99|x\*\*\*/)
    assert.equal(result.state, id === 'antigravity' ? 'unavailable' : 'unsupported')
    if (id === 'grok-build') {
      assert.notEqual(result.connection, '已连接')
      assert.equal(result.account, '未确认')
      assert.deepEqual(result.models, [])
      assert.doesNotMatch(result.hint, /Cursor/)
    }
    if (id === 'minimax-code') assert.equal(result.billing, '订阅套餐')
  }
})

test('current connection, catalog, online mode, authorization flow and idle host guard reads', () => {
  const snapshot = sample()
  assert.equal(readBlock(host, null), null)
  assert.equal(currentAccount(host, null, snapshot, nowMs), snapshot)
  assert.equal(view(null).state, 'unread')
  for (const changes of [
    { noProviderMode: null }, { noProviderMode: true }, { previewSnapshot: { noProviderMode: true } },
    { codexDiscovered: undefined }, { codexRuntime: undefined }, { manifests: [] },
    { codexRuntime: { ...host.codexRuntime, blocked: true } },
    { codexRuntime: { ...host.codexRuntime, connected: false } },
    { codexRuntime: { ...host.codexRuntime, epoch: null } },
    { manifests: [{ agentId: 'codex', availability: 'blocked_by_gate' }] },
  ]) {
    const changed = { ...host, ...changes }
    assert.ok(readBlock(changed, null))
    assert.equal(view(snapshot, { host: changed }).receipt, null)
    assert.equal(mayAutoRefresh(changed, null, snapshot, nowMs), false)
  }
  for (const auth of [
    { noProviderMode: true, agents: {} },
    { agents: { codex: { flow: { state: 'waiting' } } } },
    { agents: { codex: { flow: { state: 'cancelling' } } } },
  ]) {
    assert.ok(readBlock(host, auth))
    assert.equal(view(snapshot, { auth }).receipt, null)
  }
  for (const codexBusy of [true, undefined]) {
    assert.ok(readBlock({ ...host, codexBusy }, null))
  }
  assert.equal(view(sample({ catalogEpoch: 2 })).receipt, null)
  assert.equal(view(sample({ catalogEpoch: undefined })).receipt, null)
  assert.equal(view(snapshot, { auth: { agents: { codex: { flow: { state: 'succeeded', finishedAt: at + 1 } } } } }).receipt, null)
})

test('a historical model catalog alone cannot supply currently offered preview models', () => {
  const state = { connected: true, safeToStart: true, blocked: false }
  const session = { agent: 'dsh', open: true, present: true, locked: false, config: { models: [{ value: 'fixture-x' }] } }
  const input = changes => ({
    ...host, previewSnapshot: { agents: { dsh: state }, sessions: [{ ...session, ...changes }] },
  })
  for (const invalid of [{ open: false }, { present: false }, { archived: true }, { locked: true }, { configRecheckNeeded: true }]) {
    assert.deepEqual(previewQuota('deepseek-harness', input(invalid), null, nowMs).models, [])
  }
  const current = previewQuota('deepseek-harness', input({}), null, nowMs)
  assert.deepEqual(current.models.map(item => item.id), ['fixture-x'])
  assert.equal(current.account, '未确认')
  assert.equal(current.receipt, null)
})

test('live receipt ages to cache, reset or expiry without automatically restoring availability', () => {
  const snapshot = sample()
  assert.equal(view(snapshot).state, 'live')
  assert.equal(view(snapshot, { live: null }).state, 'cached')
  assert.equal(view(snapshot, { nowMs: nowMs + LIVE_MS }).state, 'cached')
  assert.equal(view(snapshot, { nowMs: nowMs + 901_000 }).state, 'expired')
  assert.equal(view(snapshot, { nowMs: nowMs - 1 }).receipt, null)
  const spent = sample({}, { ordinaryUsageAllowed: false, buckets: [{ limitId: 'codex', primary: windowSample(100, 300, at + 25) }] })
  assert.equal(quotaSummary(view(spent)), '额度用尽')
  assert.equal(countdown(nowMs + 25_000, nowMs), '不到 1 分钟后')
  assert.equal(codexOrdinaryQuota(spent, nowMs + 24_999), false)
  assert.equal(codexOrdinaryQuota(spent, nowMs + 25_000), null)
  assert.equal(view(spent, { nowMs: nowMs + 25_000 }).state, 'expired')
  assert.equal(quotaSummary(view(spent, { nowMs: nowMs + 25_001 })), '额度过期')
  assert.equal(formatPercent(0.0001), '<0.1%')
  assert.equal(formatPercent(99.999), '>99.9%')
})

test('only verified subscription readings on this account can be refreshed automatically', () => {
  assert.equal(AUTO_REFRESH_MS, 600_000)
  assert.equal(mayAutoRefresh(host, null, sample(), nowMs), true)
  for (const bad of [
    null, sample({ accountRevision: null }), sample({ catalogEpoch: 1 }), sample({ readAt: at - 901 }),
    sample({ readAt: at + 1 }), sample({ readAt: null }), sample({}, { accountMatched: false }),
    sample({ account: { status: 'signedIn', type: 'apiKey' } }),
    sample({ account: { status: 'signedOut' } }), sample({}, { failure: { kind: 'rpc' } }),
    sample({}, { ordinaryUsageAllowed: null, buckets: [] }),
  ]) assert.equal(mayAutoRefresh(host, null, bad, nowMs), false)
  assert.equal(mayAutoRefresh({ ...host, codexBusy: true }, null, sample(), nowMs), false)
})

test('failed read can display only a labelled cache from the same native revision, never a matching masked address', () => {
  const previous = sample({ readAt: at - 120 })
  const bad = fields => sample(fields, { status: 'error', failure: { kind: 'rpc' } })
  const current = bad({})
  assert.equal(sameAccount(previous, current), true)
  const result = view(current, { previous })
  assert.equal(result.receipt, previous)
  assert.equal(result.state, 'failed')
  assert.equal(result.allowed, null)
  assert.equal(quotaSummary(result), '读取失败')
  for (const fields of [
    { catalogEpoch: 4 }, { accountRevision: 13 }, { accountRevision: null },
    { account: { ...previous.account, planType: 'free' } },
    { account: { ...previous.account, workspaceName: 'other' } },
    { readAt: at - 180 }, { readAt: at + 1 },
    { account: { status: 'signedOut' } }, { account: { status: 'signedIn', type: 'amazonBedrock' } },
    { account: { status: 'unconfirmed', failure: { kind: 'accountMismatch' } } },
  ]) {
    const blocked = view(bad(fields), { previous })
    assert.equal(blocked.receipt, null)
    assert.equal(blocked.allowed, null)
  }
})

test('only an exact model id can select a model window, account and model limits are never summed', () => {
  const result = view(sample())
  assert.equal(quotaSummary(result, 'fixture-x'), '模型 1h 20%')
  assert.equal(quotaSummary(result, 'fixture'), '套餐 5h 74%')
  assert.equal(quotaSummary(result, 'Fixture X'), '套餐 5h 74%')
  assert.equal(quotaSummary(result, 'fixture-x-unrelated'), '套餐 5h 74%')
  const ambiguous = sample({}, { buckets: [
    { normalModelSlug: 'fixture', primary: windowSample() },
    { normalModelSlug: 'fixture', primary: windowSample(99) },
  ] })
  assert.equal(quotaSummary(view(ambiguous), 'fixture'), '套餐可用')
  for (const quota of [{ spendControlReached: true }, { buckets: [{ spendControlReached: true }] }]) {
    const capped = sample({}, quota)
    assert.equal(codexOrdinaryQuota(capped, nowMs), false)
    assert.equal(quotaSummary(view(capped)), '消费受限')
  }
})

test('malformed or incomplete values cannot appear as money, a free plan, an unknown window of zero, or a fake reset', () => {
  for (const value of ['unverified', '1e9999', '..3', '1.2.3', '0x12', 'NaN', 'USD 5']) {
    const bad = sample({}, { ordinaryUsageAllowed: 'yes', resetCreditsAvailable: -1, buckets: [{
      normalModelSlug: 'private\nnotification', limitName: 'bad\ncopy', limitId: 'unsafe data',
      primary: { usedPercent: 99, remainingPercent: 81, resetsAt: 0 },
      credits: { balance: value },
    }] })
    const bucket = bad.quota.buckets[0]
    assert.equal(bucket.normalModelSlug, null)
    assert.equal(bucket.limitName, null)
    assert.equal(bucket.credits.balance, null)
    assert.equal(bucket.primary, null)
    assert.equal(measured(bad), false)
    assert.equal(view(bad).receipt, null)
    assert.equal(view(bad).allowed, null)
  }
  const sparse = sample({}, { ordinaryUsageAllowed: undefined, buckets: [{ primary: windowSample(100, 0, -1) }] })
  assert.equal(sparse.quota.buckets[0].primary.resetsAt, null)
  assert.equal(sparse.quota.buckets[0].primary.windowMinutes, null)
  assert.equal(sparse.quota.buckets[0].primary.remainingPercent, 0)
  assert.equal(view(sparse).allowed, null)
  assert.equal(codexFailureDetail({ kind: '__proto__' }), '未取得结果')
})

test('AGY quota needs a current personal connection, timestamp and unexpired window', () => {
  const data = { ...host, previewSnapshot: { sessions: [], agents: { antigravity: {
    connected: true, blocked: false, safeToStart: true, install: { isolation: { quotaAllowed: true } },
    runtime: 'agy-fixture',
    quota: { status: 'ok', sampledAt: at, runtimeId: 'agy-fixture', detail: 'private stale text', buckets: [
      { group: 'Gemini Models', bucketId: 'weekly', window: 'weekly', disabled: false,
        remainingPercent: 60, usedPercent: 40, resetTime: new Date(nowMs + 20000).toISOString() },
    ] },
  } } } }
  const project = (offset = 0) => previewQuota('antigravity', data, null, nowMs + offset)
  assert.match(project().hint, /weekly 重置于/)
  assert.match(project().title, /60%/)
  assert.doesNotMatch(project().title, /private/)
  const agent = data.previewSnapshot.agents.antigravity
  const reading = agent.quota
  for (const bad of [{ runtimeId: 'old' }, { runtimeId: undefined }, { buckets: [] }, { status: 'partial' },
    { buckets: [...reading.buckets, ...reading.buckets] },
    { buckets: [{ ...reading.buckets[0], usedPercent: 2 }] }, { buckets: [{ ...reading.buckets[0], disabled: true }] }]) {
    agent.quota = { ...reading, ...bad }
    assert.equal(project().state, 'failed')
    assert.doesNotMatch(project().title, /60%|private/)
  }
  agent.quota = reading
  for (const offset of [-1, 20000, LIVE_MS]) {
    assert.equal(project(offset).state, 'expired')
    assert.doesNotMatch(project(offset).title, /60%/)
  }
  data.previewSnapshot.agents.antigravity.install.isolation.quotaAllowed = false
  assert.equal(project().state, 'unavailable')
  assert.ok(project().readBlock)
})

test('previewQuota surfaces opted-in live AGY quota and verified handshake without inferring an account', () => {
  const agyLive = previewQuota('antigravity', {
    ...host,
    previewSnapshot: {
      schema: 1, mode: 'persistent-preview', closed: false, storeError: null,
      agents: {
        antigravity: {
          label: 'Antigravity', connected: true, connecting: false, blocked: false, safeToStart: true,
          install: { isolation: { quotaAllowed: true } },
          runtime: 'agy-session',
          quota: { status: 'ok', sampledAt: at, runtimeId: 'agy-session', buckets: [
            { group: 'Gemini Models', bucketId: 'w', window: 'weekly', disabled: false, remainingPercent: 75, usedPercent: 25 },
            { group: 'Gemini Models', bucketId: '5h', window: '5h', disabled: false, remainingPercent: 0.01, usedPercent: 99.99 },
            { group: 'Claude and GPT models', bucketId: 'w', window: 'weekly', disabled: true, remainingPercent: null, usedPercent: null },
            { group: 'Claude and GPT models', bucketId: '5h', window: '5h', disabled: false, remainingPercent: 0, usedPercent: 100 },
          ] },
        },
      },
      sessions: [],
    },
    manifests: [{ agentId: 'antigravity', availability: 'ready', models: [] }],
  }, null, nowMs)
  assert.equal(agyLive.state, 'live')
  assert.equal(agyLive.status, '已核对（分组保护）')
  assert.match(agyLive.title, /75%/)
  assert.match(agyLive.title, /<0\.1%/)
  assert.match(agyLive.title, /已禁用/)
  assert.match(agyLive.title, /额度已耗尽/)
  assert.equal(agyLive.allowed, null)

  const cursorVerified = previewQuota('grok-build', {
    ...host,
    previewSnapshot: {
      schema: 1, mode: 'persistent-preview', closed: false, storeError: null,
      agents: {
        'cursor-agent': {
          label: 'Cursor', connected: true, connecting: false, blocked: false, safeToStart: true,
          install: { available: true, verifiedProduct: 'cursor-agent' },
          quota: { status: 'unavailable', buckets: [] },
        },
      },
      sessions: [],
    },
    manifests: [{ agentId: 'grok-build', availability: 'ready', models: [] }],
  }, null, nowMs)
  assert.equal(cursorVerified.connection, '已握手')
  assert.equal(cursorVerified.status, '不支持查询')

  const cursorLegacy = previewQuota('grok-build', {
    ...host,
    previewSnapshot: {
      schema: 1, mode: 'persistent-preview', closed: false, storeError: null,
      agents: {
        'cursor-agent': {
          label: 'Cursor', connected: true, connecting: false, blocked: false, safeToStart: true,
          install: { available: true },
          quota: { status: 'unavailable', buckets: [] },
        },
      },
      sessions: [],
    },
    manifests: [],
  }, null, nowMs)
  assert.equal(cursorLegacy.connection, '未确认独立连接')
})
test('a zero, disabled or stale model group is local to its runtime, window and exact model family', () => {
  const bucket = { group: 'Claude and GPT models', bucketId: 'weekly', window: 'weekly',
    disabled: false, remainingPercent: 0, usedPercent: 100, resetTime: new Date(nowMs + 9000).toISOString() }
  const state = { connected: true, connecting: false, blocked: false, safeToStart: true, runtime: 'one',
    install: { isolation: { quotaAllowed: true } },
    quota: { status: 'ok', runtimeId: 'one', sampledAt: at, buckets: [bucket] } }
  const hint = (model = 'gpt-sample', time = nowMs) => antigravityRestriction(state, model, time)
  assert.match(hint(), /额度已耗尽/)
  assert.match(hint('claude-sample'), /额度已耗尽/)
  assert.equal(hint('gemini-sample'), '')
  assert.equal(hint('claude'), '')
  assert.equal(hint(undefined, nowMs + 9000), '')
  assert.equal(hint(undefined, nowMs - 1), '')
  state.quota.runtimeId = 'other'
  assert.equal(hint(), '')
  state.quota.runtimeId = 'one'
  Object.assign(bucket, { disabled: true, usedPercent: null, remainingPercent: null, resetTime: null })
  assert.match(hint(), /已禁用/)
  assert.equal(hint(undefined, nowMs + LIVE_MS), '')
  state.install.isolation.quotaAllowed = false
  assert.equal(hint(), '')
})

test('unresolved personal ACP owners quarantine even a stale ready receipt across all four slots', () => {
  for (const [id,key] of [['antigravity','antigravity'],['minimax-code','minimax-code'],
    ['deepseek-harness','dsh'],['grok-build','cursor-agent']]) {
    const previewSnapshot = { sessions:[], agents:{ [key]: {
      connected:true, connecting:false, blocked:false, safeToStart:true, authState:'verified',
      runtime:'old', install:{ available:true, isolation:{ quotaAllowed:true } },
      macLifecycle:{ authorized:true, phase:'unconfirmed' },
    } } }
    const view = previewQuota(id, { noProviderMode:false, previewSnapshot, manifests }, null, nowMs)
    assert.equal(view.connection, '退出待核对')
    assert.equal(view.allowed, null)
    assert.equal(view.status, '额度未知')
    assert.match(view.readBlock, /Agent 与账户/)
    assert.deepEqual(view.models, [])
    assert.equal(previewQuota(id, { noProviderMode:true, previewSnapshot, manifests }, null, nowMs).connection, '离线')
  }
})

test('optional runtime quota evidence passes through when present and stays absent when missing', () => {
  const sampleEvidence = {
    observed: true,
    revision: 2,
    refreshing: false,
    runtime: { version: '1.6.6', fingerprint: 'a'.repeat(64), verified: true, evidence: 'measured', source: 'host' },
    account: { status: 'unknown', evidence: 'absent' },
    quota: { status: 'ok', evidence: 'measured', source: 'agy usage' },
    reset: { evidence: 'measured', resetCredits: null },
    updatedAt: { sampledAt: Math.floor(nowMs / 1000), ageSecs: 1, fresh: true, evidence: 'measured' },
  }
  const withoutEv = {
    sessions: [],
    agents: {
      antigravity: {
        connected: true, connecting: false, blocked: false, safeToStart: true, authState: 'verified',
        runtime: 'agy-1', install: { available: true, isolation: { quotaAllowed: true } },
        quota: { status: 'ok', runtimeId: 'agy-1', sampledAt: Math.floor(nowMs / 1000), buckets: [] },
      },
    },
  }
  assert.equal(previewQuota('antigravity', { noProviderMode: false, previewSnapshot: withoutEv, manifests }, null, nowMs).evidence, undefined)

  const withEv = {
    sessions: [],
    agents: {
      antigravity: {
        ...withoutEv.agents.antigravity,
        quota: { ...withoutEv.agents.antigravity.quota, evidence: sampleEvidence },
      },
    },
  }
  const parsed = previewQuota('antigravity', { noProviderMode: false, previewSnapshot: withEv, manifests }, null, nowMs)
  assert.equal(parsed.evidence?.runtime.version, '1.6.6')
  assert.equal(parsed.evidence?.quota.evidence, 'measured')
  assert.equal(parsed.evidence?.updatedAt.fresh, true)
})
