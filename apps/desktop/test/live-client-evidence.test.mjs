import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAgyManifest } from '../src/agentCapability.ts'
import { agentReadiness, buildAccountRows } from '../src/agentAccountModel.ts'
import { describeConnection } from '../src/accountConnection.ts'

import { currentPreviewCatalog } from '../src/nativePreviewModel.ts'

import { macClientFacts } from '../src/macClientFacts.ts'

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

test('project history separates a native resume candidate, local history, and a new manual handoff', () => {
  const agent = 'antigravity'
  const state = makeState({
    runtime: 'PRIVATE_RUNTIME',
    hello: { sessionList: true, sessionResume: true, agentVersion: 'untrusted' },
    install: { available: true, isolation: { safe: true, verifiedCliVersion: '1.6.3', quotaAllowed: true } },
  })
  const session = { agent, projectId: 7, id: 'PRIVATE_ID', title: 'PRIVATE_TITLE',
    nativeSessionId: 'PRIVATE_NATIVE', present: true, open: false, locked: false, history: [] }
  const snapshot = {
    agents: { [agent]: state },
    sessions: [session, { ...session, open: true }, { ...session, projectId: 9 }, { ...session, archived: true },
      { ...session, agent: 'dsh' }, { ...session, locked: true }, { ...session, configRecheckNeeded: true },
      { ...session, history: [{ state: 'unknown' }] }, { ...session, present: false }],
  }
  const status = { run: '可运行', authorization: '已授权' }
  const host = { noProviderMode: false, activeProjectId: 7, projectHistory: { id: 7 }, previewSnapshot: snapshot }
  const view = (extra = {}, s = status) => Object.fromEntries(macClientFacts(agent, s, { ...host, ...extra }, false, '已绑定 CLI'))
  const ready = view()
  assert.equal(ready['安装与核验'], '已核验 CLI 1.6.3')
  assert.equal(ready['当前项目'], '6 条本地会话，3 条待核对，1 条可申请恢复')
  assert.equal(ready['人工交接'], '新会话中预览并确认')
  assert.doesNotMatch(JSON.stringify(ready), /PRIVATE|untrusted/)
  assert.equal(view({ activeProjectId: 9 })['当前项目'], '请先打开项目')
  assert.equal(view({ activeProjectId: 9 })['人工交接'], '请先打开项目')
  assert.deepEqual(view({ noProviderMode: true }), {})
  assert.doesNotMatch(view({ previewBusy: true })['当前项目'], /申请恢复/)
  for (const patch of [{ connected: false }, { sendBlockedReason: 'PRIVATE_DETAIL' }, { connecting: true },
    { macLifecycle: { phase: 'unknown', authorized: true } }, { runtime: null }, { safeToStart: false }]) {
    const limited = view({ previewSnapshot: { ...snapshot, agents: { [agent]: { ...state, ...patch } } } })
    assert.doesNotMatch(JSON.stringify(limited), /申请恢复|PRIVATE|新会话中预览/)
  }
  state.hello.sessionResume = false
  assert.doesNotMatch(view()['当前项目'], /申请恢复/)
  state.install.isolation.verifiedCliVersion = 'PRIVATE_PATH'
  assert.equal(view()['安装与核验'], '已绑定 CLI')
  assert.equal(view({}, { ...status, authorization: '待核对' })['人工交接'], '暂不能接收')
})

test('a permitted program and a connected legacy client do not imply a paid login or a transferable session', () => {
  const status = { run: '可运行', authorization: '已授权' }
  const host = { noProviderMode: false, activeProjectId: 3,
    projectHistory: { id: 3, codex: [{ projectId: 3 }, { projectId: 5 }, { projectId: 3, archived: true }] },
    codexRuntime: { connected: true } }
  const codex = Object.fromEntries(macClientFacts('codex', status, host, true, '独立版 0.179.0'))
  assert.match(codex['当前项目'], /^1 条.*临时线程结束后需新建/)
  assert.equal(codex['人工交接'], '新会话中预览并确认')
  assert.equal(Object.fromEntries(macClientFacts('codex', status, host, false, '未核验'))['人工交接'], '暂不能接收')
  for (const [product, key] of [['deepseek-harness', 'dsh'], ['minimax-code', 'minimax-code'], ['grok-build', 'cursor-agent']]) {
    const state = makeState({ install: { available: true, verifiedProduct: key }, hello: { sessionResume: true, sessionList: true } })
    const previewSnapshot = { agents: { [key]: state }, sessions: [
      { projectId: 3, agent: key, model: 'm', present: true, open: false, history: [], nativeSessionId: 'PRIVATE_SESSION' },
    ] }
    const facts = Object.fromEntries(macClientFacts(product, status, { ...host, previewSnapshot }, false, '已发现'))
    assert.equal(facts['连接'], '仅已握手')
    assert.equal(facts['厂商账户'], '待核对')
    assert.equal(facts['人工交接'], '暂不能接收')
    assert.doesNotMatch(JSON.stringify(facts), /申请恢复|PRIVATE|检查通过/)
    if (product === 'grok-build') {
      delete state.install.verifiedProduct
      const stale = Object.fromEntries(macClientFacts(product, status, { ...host, previewSnapshot }, false, '已发现'))
      assert.equal(stale['连接'], '未确认连接')
    }
  }
})

test('ACP login is scoped to the current process and cannot authorize a paid turn', () => {
  const fields = { loginAtConnect: true, authState: 'unknown', catalog: null, sendBlockedReason: 'blocked',
    install: { available: true }, macLifecycle: { phase: 'connected', authorized: true } }
  const facts = overrides => Object.fromEntries(macClientFacts('minimax-code', { authorization: '已授权', run: '可运行' },
    { noProviderMode: false, previewSnapshot: { agents: { 'minimax-code': makeState({ ...fields, ...overrides }) },
      sessions: [] } }, false, 'CLI'))
  assert.match(facts({})['厂商账户'], /连接时已登录/)
  assert.match(facts({})['对话'], /发送受限/)
  assert.equal(facts({ authState: 'needsLogin' })['厂商账户'], '未登录')
  for (const changed of [{ connected: false }, { blocked: true }, { connecting: true }, { loginAtConnect: null },
    { macLifecycle: { phase: 'orphan' } }]) assert.equal(facts(changed)['厂商账户'], '待核对')
})
