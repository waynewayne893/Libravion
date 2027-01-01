// Synthetic snapshot and protocol receipts only. Never run installed agents.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeConnection } from '../src/accountConnection.ts'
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
      hello: connected ? { protocolVersion: 1, agentVersion: '1.6.6' } : null,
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

function card(fields, root = {}, which = agent) {
  const preview = { ...snapshot('current', { authState: 'verified', catalog: { models: [{ value: 'm' }] }, ...fields }), ...root }
  if (which === 'deepseek-harness') preview.agents = { dsh: preview.agents[agent] }
  const nowMs = 1_800_000_000_000
  const row = buildAccountRows({ preview, nowMs }).find(item => item.id === which)
  const manifest = { agentId: which, availability: 'ready', models: [{ label: 'm' }], capabilities: { plainTextChat: true } }
  return describeConnection(row, { previewSnapshot: preview, manifests: [manifest], noProviderMode: false }, null, null, nowMs)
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
