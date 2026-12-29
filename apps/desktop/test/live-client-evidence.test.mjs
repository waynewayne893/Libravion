import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAgyManifest } from '../src/agentCapability.ts'
import { agentReadiness, buildAccountRows } from '../src/agentAccountModel.ts'
import { describeConnection } from '../src/accountConnection.ts'

import { currentPreviewCatalog } from '../src/nativePreviewModel.ts'

const now = 1_800_000_000_000
const catalog = { models: [{ value: 'm', name: 'Model' }] }
const makeState = overrides => ({
  connected: true, connecting: false, safeToStart: true, blocked: false, authState: 'verified',
  install: { available: true, isolation: { safe: true } }, catalog, ...overrides,
})
const makeSnapshot = (fields, extra) => ({ agents: { antigravity: makeState(fields) }, sessions: [], ...extra })
const observe = preview => {
  const state = preview.agents.antigravity
  const manifest = buildAgyManifest({ state, catalog, isolation: state.install.isolation })
  const row = buildAccountRows({ preview, snapshot: null, nowMs: now }).find(r => r.id === 'antigravity')
  return {
    ready: agentReadiness(row.id, undefined, null, null, preview, now, 5),
    status: describeConnection(row, { previewSnapshot: preview, manifests: [manifest], noProviderMode: false,
      activeProjectId: 5 }, null, null, now),
    login: row.login.state, manifest,
  }
}

test('sending restriction survives a verified login, installed program, live catalog and connection', () => {
  const happy = observe(makeSnapshot())
  assert.equal(happy.ready.chat, 'preflightPassed')
  assert.equal(happy.status.run, '可运行')
  const held = observe(makeSnapshot({ sendBlockedReason: 'PRIVATE_NATIVE_DETAIL' }))
  assert.equal(held.ready.chat, 'unconfirmed')
  assert.equal(held.ready.auth, 'authorized')
  assert.equal(held.manifest.capabilities.plainTextChat, false)
  assert.equal(held.status.run, '受限')
  assert.doesNotMatch(JSON.stringify(held), /PRIVATE_NATIVE_DETAIL/)
})

test('a previous catalog cannot authorize an offline, reconnecting or uncertain runtime', () => {
  for (const preview of [
    makeSnapshot({ connected: false }), makeSnapshot({ connecting: true }),
    makeSnapshot({ blocked: true }), makeSnapshot({ safeToStart: false }),
    makeSnapshot({ macLifecycle: { phase: 'unconfirmed', authorized: true } }),
    makeSnapshot({}, { closed: true }), makeSnapshot({}, { storeError: 'PRIVATE_STORAGE' }),
    makeSnapshot({}, { noProviderMode: true }),
  ]) {
    const view = observe(preview)
    assert.equal(view.ready.chat, 'unconfirmed')
    assert.equal(view.ready.models, 'unknown')
    assert.notEqual(view.login, 'signed_in')
    assert.notEqual(view.status.run, '可运行')
    assert.deepEqual(view.status.models, [])
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE_STORAGE/)
  }
})

test('only one open, settled session from the selected project can stand in for a live catalog', () => {
  const active = { agent: 'antigravity', open: true, present: true, config: catalog, projectId: 5, history: [] }
  const withSessions = sessions => makeSnapshot({ catalog: null }, { sessions })
  const current = sessions => currentPreviewCatalog(withSessions(sessions), 'antigravity', 5)
  assert.deepEqual(current([active]), catalog)
  assert.equal(observe(withSessions([active])).ready.models, 'available')
  for (const change of [{ projectId: 6 }, { projectId: null }, { agent: 'dsh' }, { open: false },
    { present: false }, { archived: true }, { configRecheckNeeded: true }, { lifecycleBlocked: true },
    { locked: true }, { history: [{ state: 'pending' }] }, { history: [{ state: 'unrecognized' }] },
    { history: [{ state: 'unknown' }] }]) {
    const other = { ...active, ...change, config: { models: [{ value: 'OTHER_PRIVATE' }] } }
    assert.equal(current([other]), null)
    assert.deepEqual(current([other, active]), catalog)
    assert.equal(observe(withSessions([other])).ready.models, 'unknown')
    assert.deepEqual(observe(withSessions([other])).status.models, [])
  }
  assert.equal(current([active, { ...active, id: 'other' }]), null)
  assert.equal(currentPreviewCatalog(withSessions([active]), 'antigravity'), null)
  const empty = { models: [] }
  assert.equal(currentPreviewCatalog(makeSnapshot({ catalog: empty }, { sessions: [active] }), 'antigravity', 5), empty)
})

test('a fresh MiniMax subscription record cannot override the native send restriction', () => {
  const id = 'minimax-code'
  const auth = { agents: { [id]: { auth: { status: 'signedIn', billingSource: 'subscription', checkedAt: now / 1000 },
    flow: { state: 'idle' } } } }
  const ready = fields => agentReadiness(id, undefined, null, auth, { agents: { [id]: makeState(fields) }, sessions: [] }, now)
  assert.equal(ready({}).chat, 'preflightPassed')
  assert.equal(ready({ sendBlockedReason: 'PRIVATE_NATIVE_DETAIL' }).chat, 'unconfirmed')
  assert.equal(ready({ blocked: undefined }).chat, 'unconfirmed')
})
