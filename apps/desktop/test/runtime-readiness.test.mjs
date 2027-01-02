// Synthetic snapshot and protocol receipts only. Never run installed agents.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AGENT_STATUS_WORDS } from '../src/agentStatusWords.ts'
import { describeConnection } from '../src/accountConnection.ts'
import { macConnectionIssue, macRecovery } from '../src/macRuntimeRecovery.ts'
import { previewQuota } from '../src/quotaModel.ts'
import { buildAccountRows } from '../src/agentAccountModel.ts'
import { confirmedPreviewDisconnect, reconnectPreviewAccount } from '../src/accountReconnect.ts'

const agent = 'antigravity'
const revision = 'b'.repeat(16)
function snapshot(runtime, overrides = {}, sessions = []) {
  const connected = !!runtime
  return {
    schema: 1, closed: false, noProviderMode: false, storeError: null, sessions,
    agents: { [agent]: {
      connected, connecting: false, blocked: false, safeToStart: true,
      runtime, transport: runtime && runtime + '-transport', manualDisconnect: !connected,
      next: runtime && runtime + '-1', jobActive: connected ? 1 : null,
      hello: connected ? { protocolVersion: 1, agentName: 'Antigravity ACP Server', agentVersion: '1.6.6' } : null,
      install: { available: true, kind: agent, isolation: { safe: true, verifiedCliVersion: '1.6.6' } },
      macLifecycle: { phase: connected ? 'connected' : 'idle', authorized: true,
        profile: 'personal', approvedVersion: '1.6.6', bindingRevision: revision },
      ...overrides,
    } },
  }
}
const prior = snapshot('prior')
const stopped = snapshot(null)
const fresh = snapshot('fresh')
async function reconnect(stop = stopped, next = fresh, initial = prior) {
  const ops = []
  const result = await reconnectPreviewAccount(agent, initial, op => {
    ops.push(op.op)
    assert.equal(op.agent, agent)
    return Promise.resolve(op.op === 'disconnect' ? stop : next)
  }, new AbortController().signal)
  return [result, ops]
}

test('an older retry cannot consume a renewed grant or another verified installation', async () => {
  const unchanged = ['disconnect', 'connect']
  assert.deepEqual(await reconnect(), ['connected', unchanged])
  for (const base of [stopped, fresh]) {
    const { macLifecycle, install } = base.agents[agent]
    for (const fields of [
      { macLifecycle: { ...macLifecycle, bindingRevision: 'a'.repeat(16) } },
      { macLifecycle: { ...macLifecycle, bindingRevision: 'invalid' } },
      { macLifecycle: { ...macLifecycle, bindingRevision: undefined } },
      { macLifecycle: { ...macLifecycle, profile: 'isolated' } },
      { install: { ...install, isolation: { ...install.isolation, verifiedCliVersion: '1.6.5' } } },
      { install: { ...install, verifiedProduct: 'other' } },
    ]) {
      if (base === stopped) {
        assert.deepEqual(await reconnect(snapshot(null, fields)), ['disconnectUnknown', ['disconnect']])
      } else {
        assert.deepEqual(await reconnect(stopped, snapshot('fresh', fields)), ['connectUnknown', unchanged])
      }
    }
  }
})

test('a fresh channel needs a live peer and protocol proof, independent of login or billing', async () => {
  for (const fields of [{ jobActive: 0 }, { jobActive: null }, { jobActive: -1 }, { jobActive: 1.5 },
    { hello: undefined }, { hello: null }, { hello: { protocolVersion: 2 } }, { runtime: 'prior' }]) {
    assert.equal((await reconnect(stopped, snapshot('fresh', fields)))[0], 'connectUnknown')
  }
  assert.equal((await reconnect(stopped, snapshot('fresh', { authState: 'needsLogin', next: null })))[0], 'connected')
})

test('stale open, partial or unresolved sessions survive a stop and veto retry for their owner only', async () => {
  const closed = { agent, id: 'id', open: false, history: [], locked: false }
  for (const session of [
    { ...closed, open: true }, { ...closed, locked: true },
    { ...closed, open: undefined }, { ...closed, locked: undefined },
    { ...closed, locked: null }, { ...closed, open: null },
    ...['unknown', 'pending', 'newState'].map(state => ({ ...closed, history: [{ state }] })),
    { ...closed, history: [null] },
  ]) {
    const old = snapshot(null, {}, [session])
    assert.equal(confirmedPreviewDisconnect(old, agent), false)
    assert.deepEqual(await reconnect(old), ['disconnectUnknown', ['disconnect']])
    assert.deepEqual((await reconnect(stopped, fresh, old))[1], [])
    const separate = snapshot(null, {}, [{ ...session, agent: 'dsh' }])
    assert.equal((await reconnect(separate))[0], 'connected')
  }
})

test('synchronous refusal and cancellation after stop can never trigger a second invocation', async () => {
  for (const reject of [true, false]) {
    const abort = new AbortController()
    const calls = []
    const result = await reconnectPreviewAccount(agent, prior, ({ op }) => {
      calls.push(op)
      if (reject) throw new Error('refused')
      abort.abort()
      return Promise.resolve(stopped)
    }, abort.signal)
    assert.equal(result, 'disconnectUnknown')
    assert.deepEqual(calls, ['disconnect'])
  }
})

function card(fields, root = {}, which = agent, auth = null) {
  const preview = { ...snapshot('current', { authState: 'verified', catalog: { models: [{ value: 'm' }] }, ...fields }), ...root }
  if (which !== agent) {
    const name = which === 'deepseek-harness' ? 'dsh' : which
    const state = preview.agents[agent]
    preview.agents = { [name]: { ...state, install: { ...state.install, kind: name } } }
  }
  const nowMs = 1_800_000_000_000
  const row = buildAccountRows({ preview, nowMs, auth }).find(item => item.id === which)
  const manifest = { agentId: which, availability: 'ready', models: [{ label: 'm' }], capabilities: { plainTextChat: true } }
  return describeConnection(row, { previewSnapshot: preview, manifests: [manifest], noProviderMode: false }, auth, null, nowMs)
}

test('account cards distinguish a live handshake, a lost child, a login challenge and a verified model', () => {
  const ok = card({})
  assert.equal(ok.run, '可运行')
  assert.match(ok.discoveryNote, /ACP 1.*未确认原生会话恢复/)
  for (const fields of [
    { jobActive: 0 }, { jobActive: null }, { hello: null }, { hello: { protocolVersion: 0 } },
    { runtime: null }, { transport: '' }, { macLifecycle: { phase: 'owned', authorized: true } },
  ]) {
    const stale = card(fields)
    assert.equal(stale.connection, '未知')
    assert.equal(stale.authorization, '未知')
    assert.equal(stale.lockConnection, true)
    assert.equal(stale.run, '受限')
    assert.deepEqual(stale.models, [])
  }
  const challenge = card({ loginAtConnect: false })
  assert.equal(challenge.authorization, '未授权')
  assert.match(challenge.reason, /厂商登录/)
  assert.notEqual(challenge.run, '可运行')
  assert.deepEqual(challenge.models, [])
  const denied = card({ authState: 'needsLogin', sendBlockedReason: 'PRIVATE_BILLING' })
  assert.match(denied.reason, /厂商登录/)
  assert.doesNotMatch(denied.reason, /PRIVATE/)
  assert.equal(card({}, { noProviderMode: true }).connection, '未知')
  const flash = card({ catalog: { models: [] }, sendBlockedReason: 'PRIVATE_BILLING' }, {}, 'deepseek-harness')
  assert.match(flash.reason, /账户版 V4.1 Flash/)
  assert.doesNotMatch(flash.reason, /PRIVATE/)
  assert.deepEqual(flash.models, [])
  assert.equal(flash.run, '受限')
})

test('a contradictory Mac owner invalidates the same connection across account, composer and quota', async () => {
  const live = fresh.agents[agent]
  const grant = live.macLifecycle
  for (const patch of [
    { jobActive: 0 }, { runtime: '' }, { transport: null }, { hello: null },
    { blocked: true }, { safeToStart: false }, { install: { ...live.install, available: false } },
    { hello: { ...live.hello, agentName: 'PRIVATE_OTHER' } },
    { hello: { ...live.hello, agentVersion: '1.6.4' } },
    { macLifecycle: { ...grant, authorized: false } },
    { macLifecycle: { ...grant, profile: 'PRIVATE_PROFILE' } },
    { macLifecycle: { ...grant, bindingRevision: 'PRIVATE' } },
  ]) {
    const view = snapshot('fresh', patch)
    const state = view.agents[agent]
    assert.equal((await reconnect(stopped, view))[0], 'connectUnknown')
    assert.equal(card(patch).connection, '未知')
    const recovery = macRecovery(state)
    assert.equal(recovery?.label, AGENT_STATUS_WORDS.pending)
    assert.equal(recovery?.disconnect, '断开并核对')
    assert.ok(macConnectionIssue(state))
    const quota = previewQuota(agent, { previewSnapshot: view, noProviderMode: false, manifests: [] }, null, Date.now())
    assert.equal(quota.state, 'unavailable')
    assert.equal(quota.allowed, null)
    assert.deepEqual(quota.models, [])
    assert.equal(quota.readBlock, macConnectionIssue(state))
    assert.doesNotMatch(JSON.stringify([recovery, quota]), /PRIVATE/)
  }
  const challenge = { ...live, authState: 'needsLogin', next: null }
  assert.equal(macRecovery(challenge), null)
  assert.equal(macConnectionIssue(challenge), '')
  assert.equal(macRecovery({ ...live, connected: false })?.disconnect, undefined)
  assert.ok(macConnectionIssue({ ...live, connected: false }))
})

test('a partial stop or a stale handshake cannot admit a new owner', async () => {
  for (const patch of [
    { macLifecycle: 'invalid' }, { macLifecycle: { phase: 'failed', authorized: true, bindingRevision: 7 } },
    { hello: fresh.agents[agent].hello }, { blocked: true },
  ]) {
    const partial = snapshot(null, patch)
    assert.equal(confirmedPreviewDisconnect(partial, agent), false)
    assert.deepEqual(await reconnect(partial), ['disconnectUnknown', ['disconnect']])
  }
  for (const patch of [{ jobActive: 0 }, { hello: null }, { macLifecycle: 'unknown' }]) {
    const calls = []
    const outcome = await reconnectPreviewAccount(agent, snapshot('prior', patch), async ({ op }) => {
      calls.push(op)
      return op === 'disconnect' ? stopped : fresh
    }, new AbortController().signal)
    assert.equal(outcome, 'disconnectUnknown')
    assert.deepEqual(calls, [])
  }
})

test('a Windows job exit invalidates a fresh quota and blocks input without Mac-only recovery', async () => {
  const now = 1700000000000
  const live = snapshot('windows-job', {
    macLifecycle: null, jobActive: 2, authState: 'verified',
    install: { available: true, kind: agent, isolation: { safe: true, quotaAllowed: true } },
    quota: { status: 'ok', runtimeId: 'windows-job', sampledAt: now / 1000, buckets: [
      { group: 'Gemini Models', bucketId: 'weekly', window: 'weekly', disabled: false,
        remainingPercent: 60, usedPercent: 40, resetTime: new Date(now + 20000).toISOString() },
    ] },
  })
  const state = live.agents[agent]
  const view = () => previewQuota(agent, { noProviderMode: false, previewSnapshot: live,
    manifests: [{ agentId: agent, availability: 'ready', models: [] }] }, null, now)
  assert.match(view().title, /60%/)
  assert.equal(macConnectionIssue(state), '')
  for (const patch of [{ jobActive: 0 }, { jobActive: null }, { jobActive: 2, hello: { protocolVersion: 0 } }]) {
    Object.assign(state, patch)
    assert.equal(view().state, 'unavailable')
    assert.doesNotMatch(view().title, /60%/)
    assert.equal(view().connection, AGENT_STATUS_WORDS.pending)
    assert.ok(view().readBlock)
    assert.ok(macConnectionIssue(state))
    assert.equal(macRecovery(state), null)
    assert.deepEqual(await reconnect(stopped, fresh, live), ['disconnectUnknown', []])
  }
})

test('a first or changed Windows program has a manual path, independent of login or chat readiness', () => {
  const stopped = { ...snapshot(null).agents[agent], macLifecycle: null, authState: 'unknown', manualDisconnect: false,
    lastError: '本机程序尚未确认或已变更，请在「Agent 与账户」手动重新连接。', catalog: null }
  for (const key of [agent, 'minimax-code', 'deepseek-harness']) {
    const model = (fields = {}) => card({ ...stopped, ...fields }, {}, key)
    const pending = model()
    assert.match(pending.reason, /重新连接运行时.*核对程序/)
    if (key === 'minimax-code') assert.match(pending.reason, /更多操作.*重新连接运行时/)
    assert.equal(pending.lockConnection, false)
    assert.equal(pending.connection, AGENT_STATUS_WORDS.disconnected)
    assert.notEqual(pending.authorization, '已授权')
    assert.notEqual(pending.run, '可运行')
    assert.deepEqual(pending.models, [])
    assert.doesNotMatch(model({ lastError: 'PRIVATE' }).reason, /PRIVATE|核对程序/)
    assert.equal(model({ blocked: true }).lockConnection, true)
    assert.doesNotMatch(model({ blocked: true }).reason, /重新连接运行时/)
  }
})

test('a declined Windows MiniMax program probe does not send users through Codex login', () => {
  const key = 'minimax-code'
  const agents = { [key]: {
    auth: { status: 'blocked', reason: 'programUnconfirmed', billingSource: 'unknown' },
    flow: { state: 'idle' },
  } }
  const login = buildAccountRows({ auth: { agents }, nowMs: 1_800_000_000_000 }).find(row => row.id === key).login
  assert.doesNotMatch(login.detail, /Codex/)
  const result = card({ ...snapshot(null).agents[agent], lastError: null, macLifecycle: null }, {}, key, { agents })
  assert.match(result.reason, /更多操作.*重新连接运行时/)
  assert.equal(result.lockConnection, false)
  assert.notEqual(result.authorization, '已授权')
  assert.notEqual(result.run, '可运行')
})
