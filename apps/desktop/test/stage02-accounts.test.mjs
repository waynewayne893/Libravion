import { transportFixture } from './providerFixture.mjs'
import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { previewNotSentUserCopy } from '../src/nativePreviewModel.ts'
import { describeConnection } from '../src/accountConnection.ts'
import { reconnectPreviewAccount } from '../src/accountReconnect.ts'
import { buildQuickStatuses } from '../src/quickStatusModel.ts'
import { buildGrokManifest, isAgentSelectable } from '../src/agentCapability.ts'
import {
  buildAccountRows, codexQuotaLines, codexUsageLines, dshBillingView,
  mergeCodexSnapshot, parseAgentAuthSnapshot, parseCodexSnapshot,
} from '../src/agentAccountModel.ts'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

// All snapshots and IPC replies below are synthetic. Never start a native host.
const now = 1_800_000_000
const nowMs = now * 1000
const nativeAgent = (overrides = {}) => ({
  connected: true, connecting: false, blocked: false, safeToStart: true,
  authState: 'unknown', install: { available: true }, catalog: { models: [{ value: 'fixture' }] },
  ...overrides,
})
const manifest = agentId => ({
  agentId, availability: 'ready', models: [{ label: 'Fixture' }], capabilities: { plainTextChat: true },
})
const host = (agents = {}) => ({
  previewSnapshot: { agents, sessions: [], noProviderMode: false },
  noProviderMode: false, codexDiscovered: true,
  codexRuntime: { connected: true, hasModels: true, epoch: 2, blocked: false },
  manifests: ['codex', 'deepseek-harness', 'antigravity', 'minimax-code', 'grok-build'].map(manifest),
})
const credential = (key, fields, state = 'idle') => ({
  schema: 1, noProviderMode: false,
  agents: { [key]: { auth: { status: 'signedIn', billingSource: 'unknown', checkedAt: now, ...fields }, flow: { state } } },
})
const read = (fields = {}) => parseCodexSnapshot({
  schema: 1, connection: 'connected', catalogEpoch: 2, readAt: now,
  account: { status: 'signedIn', type: 'chatgpt' },
  quota: { status: 'ok', ordinaryUsageAllowed: true, buckets: [] },
  usage: { status: 'ok', lifetimeTokens: 0 }, ...fields,
})
function status(id, props, auth = null, snapshot = null) {
  const row = buildAccountRows({ preview: props.previewSnapshot, auth, snapshot, nowMs }).find(item => item.id === id)
  return describeConnection(row, props, auth, snapshot, nowMs)
}

test('damaged preview history stays read-only without disabling the separate Codex store or echoing errors', () => {
  const props = host({ dsh: nativeAgent(), 'cursor-agent': nativeAgent(), 'minimax-code': nativeAgent(), antigravity: nativeAgent() })
  props.previewSnapshot.storeError = '本机会话记录已变化 [sensitive fixture]'
  for (const key of ['deepseek-harness', 'minimax-code', 'antigravity', 'grok-build']) {
    const view = status(key, props)
    assert.match(view.reason, /只读.*保留.*备份/)
    assert.doesNotMatch(view.reason, /sensitive/)
    assert.equal(view.lockConnection, true)
    assert.deepEqual(view.models, [])
  }
  const copy = previewNotSentUserCopy(props.previewSnapshot.storeError)
  assert.match(copy, /未发送.*只读/)
  assert.doesNotMatch(copy, /sensitive/)
  assert.equal(status('codex', props, null, read()).run, '可运行')
})

test('current Codex catalog, admission, account and explicit quota evidence are all required', () => {
  const codex = (snapshot, props = host()) => status('codex', props, null, snapshot)
  assert.equal(codex(read()).run, '可运行')
  assert.equal(codex(read()).hasUsage, true, 'an observed zero is real')
  const blocked = host()
  blocked.manifests[0].availability = 'blocked_by_gate'
  assert.equal(codex(read(), blocked).lockAuth, true)
  assert.equal(codex(read(), blocked).lockRead, true)
  assert.equal(codex(read(), blocked).run, '受限')
  for (const fields of [{ catalogEpoch: 1 }, { readAt: now - 901 }, { readAt: now + 1 }, { readAt: null }]) {
    const result = codex(read(fields))
    assert.equal(result.authorization, '未知')
    assert.equal(result.historical, true)
    assert.notEqual(result.run, '可运行')
  }
  for (const fields of [
    { account: { status: 'signedIn', type: 'apiKey' } },
    { quota: { status: 'ok', buckets: [] } },
    { quota: { status: 'ok', ordinaryUsageAllowed: false, buckets: [] } },
    { quota: { status: 'ok', ordinaryUsageAllowed: true, buckets: [], failure: { kind: 'timeout' } } },
  ]) assert.notEqual(codex(read(fields)).run, '可运行')
  const prior = read()
  assert.equal(mergeCodexSnapshot(prior, read({ catalogEpoch: 1, readAt: now + 5 })), prior)
  assert.equal(mergeCodexSnapshot(prior, read({ readAt: now - 1 })), prior)
})

test('resource lines reject contradictory windows, unverified credits and invalid counts', () => {
  const quota = { status: 'ok', resetCreditsAvailable: -1, buckets: [{
    primary: { usedPercent: 90, remainingPercent: 99 }, secondary: { usedPercent: 70, remainingPercent: 30 },
    credits: { balance: 'unverified' },
  }] }
  const result = read({ quota, usage: { status: 'ok', lifetimeTokens: -100, peakDailyTokens: 2.5 } })
  const lines = codexQuotaLines(result, nowMs).join(' ')
  assert.match(lines, /30%/)
  assert.doesNotMatch(lines, /99%|unverified|Credits|重置次数/)
  assert.deepEqual(codexUsageLines(result), [])
  for (const account of [{ status: 'signedOut' }, { status: 'signedIn', failure: { kind: 'timeout' } }]) {
    assert.deepEqual(codexQuotaLines(read({ quota, account }), nowMs), [])
    assert.deepEqual(codexUsageLines(read({ account })), [])
  }
  const bad = credential('codex', { emailMasked: 'unexpected@example.invalid' })
  assert.equal(parseAgentAuthSnapshot(bad).agents.codex.auth.emailMasked, null)
  const malformed = read({ account: { status: 'signedIn', type: 'chatgpt', failure: {}, emailMasked: 'unexpected@example.invalid' } })
  assert.equal(malformed.account.emailMasked, null)
  assert.equal(status('codex', host(), null, malformed).authorization, '未知')
  assert.equal(parseAgentAuthSnapshot({ ...bad, revision: -1 }), null)
  assert.equal(parseAgentAuthSnapshot({ ...bad, noProviderMode: 'false' }), null)
})

test('DSH installation, discovery and billing are distinct and missing catalog groups stay unknown', () => {
  const dsh = nativeAgent({ connected: false, install: { available: false, probe: { installed: true } } })
  const result = status('deepseek-harness', host({ dsh }))
  assert.equal(result.installation, '已安装')
  assert.equal(result.discovered, '未发现')
  assert.equal(result.connection, '未连接')
  assert.equal(result.authorization, '未知')
  assert.equal(result.lockConnection, true)
  const session = group => ({
    open: true, locked: false, agent: 'dsh', history: [], model: '["deepseek-account","fixture"]',
    config: { models: [{ value: '["deepseek-account","fixture"]', group }] },
  })
  const account = session('deepseek-account')
  assert.equal(dshBillingView({ sessions: [account] }).state, 'account_wallet')
  for (const sessions of [
    [session(null)], [{ ...account, config: null }], [{ ...account, configRecheckNeeded: true }],
    [account, session('deepseek-official')], [{ ...account, open: false }],
  ]) assert.equal(dshBillingView({ sessions }).state, 'unknown')
})

test('Grok Build shows installation evidence without inheriting a legacy connection', () => {
  const cursor = (install, accountLabel) => status('grok-build',
    host({ 'cursor-agent': nativeAgent({ install, authState: 'verified' }) }),
    credential('cursor-agent', { accountLabel }))
  const ide = cursor({ available: false, ideDetected: true }, 'Cursor Agent CLI')
  assert.equal(ide.installation, '已安装编辑器')
  assert.equal(ide.lockAuth, true)
  assert.equal(ide.authorization, '未知')
  const grok = { available: true, cliKind: 'grok' }
  assert.doesNotMatch(cursor(grok, 'Grok Build CLI').discoveryNote, /已登录/)
  const grokCard = status('grok-build', host({ 'cursor-agent': nativeAgent({ install: grok }) }),
    credential('cursor-agent', { accountLabel: 'Grok Build CLI' }))
  assert.match(grokCard.discoveryNote, /已发现命令行工具/)
  assert.equal(grokCard.lockAuth, true)
  assert.equal(grokCard.lockConnection, true)
  assert.equal(grokCard.connection, '未知')
  assert.deepEqual(grokCard.models, [])
  assert.equal(grokCard.authorization, '未知')
  assert.equal(cursor(grok, 'Grok Build CLI').run, '受限')
  assert.equal(cursor(grok, 'Cursor Agent CLI').authorization, '未知')
  assert.equal(cursor({ available: true, cliKind: 'cursor-agent' }, 'Cursor Agent CLI').run, '受限')
  assert.equal(cursor({ available: true }, 'Cursor Agent CLI').run, '受限')
  assert.equal(cursor({ available: true }, 'Cursor Agent CLI').lockAuth, true)
})

test('MiniMax requires current subscription evidence and Antigravity keeps its isolation gate', () => {
  const mini = 'minimax-code'
  const check = (fields, state = {}) => status(mini, host({ [mini]: nativeAgent(state) }),
    credential(mini, { billingSource: 'subscription', ...fields }))
  assert.equal(check({}).run, '可运行')
  assert.notEqual(check({ billingSource: 'payg_api' }).run, '可运行')
  assert.notEqual(check({ checkedAt: now - 901 }).run, '可运行')
  assert.equal(check({}, { authState: 'needsLogin' }).authorization, '未授权')
  for (const safe of [false, undefined]) {
    const agy = nativeAgent({ authState: 'verified', install: { available: true, isolation: { safe } } })
    const result = status('antigravity', host({ antigravity: agy }))
    assert.equal(result.lockAuth, true)
    assert.equal(result.lockConnection, true)
    assert.equal(result.run, '受限')
  }
  for (const id of ['deepseek-harness', 'antigravity', mini, 'grok-build']) {
    const result = status(id, host())
    assert.equal(result.discovered, '未知')
    assert.equal(result.connection, '未知')
    assert.equal(result.run, id === 'grok-build' ? '受限' : '未知')
  }
})

globalThis.window = globalThis
globalThis.innerWidth = 1280
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.document = { documentElement: { dataset: {} }, title: '' }
const calls = []
let reply
globalThis.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    ;[command, args] = transportFixture(command, args)
    calls.push([command, args?.request?.op])
    return reply?.(command, args)
  },
  transformCallback: () => 1, unregisterCallback() {},
}
const { AgentAccountCenter } = await loadDesktopModule('/src/AgentAccountCenter.tsx')
const { commitAgentAuth, commitCodexSnapshot } = await loadDesktopModule('/src/agentAccountStore.ts')
const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
const h = React.createElement
let mounted
const root = () => mounted.root
const find = id => root().findByProps({ id })
const click = button => act(async () => { button.props.onClick() })
async function mount(element) {
  await act(async () => {
    mounted = TestRenderer.create(element, {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {}, focus() {} }),
    })
  })
}
async function update(props) {
  await act(async () => { mounted.update(h(AgentAccountCenter, props)) })
}
afterEach(async () => {
  if (mounted) await act(async () => { mounted.unmount() })
  mounted = null
  calls.length = 0
  reply = undefined
  commitAgentAuth(null)
  commitCodexSnapshot(null)
})
after(closeComponentServer)

test('Desktop → profile → settings reaches one Google identity and five native cards without account or provider starts', async () => {
  reply = command => {
    switch (command) {
      case 'workspace': return { projects: [], sessions: [], resources: [], project: null, session: null, turns: [] }
      case 'adapter': return { executable: 'fixture', warning: null, blocked: false }
      case 'harness_capabilities': return { version: 1, profiles: [{ profile: 'chatOnly', available: true }] }
      case 'provider_access': return { noProvider: true, starts: {} }
      case 'google_identity_status': return { status: 'offline' }
      case 'native_preview_request': return {
        schema: 1, mode: 'persistent-preview', noProviderMode: true, autoStartDone: true, providerStarts: {},
        agents: { dsh: nativeAgent({ connected: false }), antigravity: nativeAgent({ connected: false }) }, sessions: [],
      }
      default: throw new Error('Unexpected synthetic request')
    }
  }
  await mount(h(Desktop))
  await click(find('agent-dock-profile'))
  await click(buttonByText(find('agent-dock-profile-panel'), '设置'))
  await click(buttonByText(root().findByProps({ className: 'alpha2-settings-nav' }), 'Agents 与额度'))
  const panel = root().findByProps({ 'aria-label': '账号、计费来源与额度' })
  const copy = textOf(panel)
  assert.equal(panel.findAllByType('article').length, 5)
  assert.equal(copy.match(/Libravion 主账户（Google）/g)?.length, 1)
  for (const label of ['Codex', 'DeepSeek Harness', 'Antigravity', 'MiniMax Code', 'Grok Build',
    '离线验收模式已禁用登录', '入口可发现', '已暂停登录']) assert.ok(copy.includes(label), label)
  assert.equal(find('agent-account-reconnect-codex').props.disabled, true)
  assert.equal(calls.some(([cmd, op]) => ['connect', 'send_text', 'disconnect', 'agent_account_request',
    'agent_auth_request', 'google_identity_start', 'google_identity_clear'].includes(cmd) ||
    (cmd === 'native_preview_request' && !['autoStart', 'status'].includes(op))), false)
})

test('Google identity and Antigravity sign-in remain independent, with failed and cancelled responses checked', async () => {
  let google = 0
  let reconnects = 0
  const props = {
    ...host({ antigravity: nativeAgent({ install: { available: true, isolation: { safe: true } } }) }),
    googleIdentity: { view: { status: 'failed', reason: 'timeout' }, start: () => google++, clear: () => google-- },
    onReconnectAgent: () => reconnects++,
  }
  await mount(h(AgentAccountCenter, props))
  assert.match(textOf(root()), /登录等待超时/)
  assert.deepEqual(calls, [])
  await click(buttonByText(root(), '使用 Google 登录'))
  assert.equal(google, 1)
  await update({ ...props, googleIdentity: { ...props.googleIdentity, view: { status: 'signed_in', email: 'demo@example.invalid' } } })
  assert.doesNotMatch(textOf(root()), /已授权|可运行/)
  await click(root().findByProps({ 'aria-label': '更多操作（Antigravity）' }))
  const login = () => find('agent-account-login-antigravity')
  reply = () => credential('antigravity', { status: 'unconfirmed' }, 'failed')
  await act(async () => { login().props.onClick(); login().props.onClick() })
  assert.deepEqual(calls, [['agent_auth_request', 'startLogin']])
  assert.match(textOf(root()), /登录未完成/)
  assert.doesNotMatch(textOf(root()), /请在系统浏览器中完成/)
  reply = () => credential('antigravity', { status: 'unconfirmed' }, 'waiting')
  await click(login())
  reply = () => credential('minimax-code', { status: 'unconfirmed' })
  await click(find('agent-account-cancel-antigravity'))
  assert.match(textOf(root()), /未能核对该 Agent/)
  assert.doesNotMatch(textOf(root()), /已取消 Antigravity/)
  reply = () => credential('antigravity', { status: 'unconfirmed' }, 'succeeded')
  await click(find('agent-account-cancel-antigravity'))
  assert.match(textOf(root()), /取消结果未确认/)
  assert.equal(reconnects, 0)
  assert.equal(google, 1)
  await click(buttonByText(root(), '退出 Libravion 账号'))
  assert.equal(google, 0)
})

test('stale handlers cannot start a login or reconnect after offline, busy or unresolved state changes', async () => {
  const key = 'minimax-code'
  const reconnected = []
  const props = { ...host({ [key]: nativeAgent() }), onReconnectAgent: id => reconnected.push(id) }
  await mount(h(AgentAccountCenter, props))
  await click(root().findByProps({ 'aria-label': '更多操作（MiniMax Code）' }))
  const login = () => find('agent-account-login-minimax-code')
  const reconnect = () => find('agent-account-reconnect-minimax-code')
  const staleLogin = login().props.onClick
  const staleReconnect = reconnect().props.onClick
  assert.equal(reconnect().props.disabled, false)
  for (const change of [
    { noProviderMode: true }, { noProviderMode: null }, { previewBusy: true, codexBusy: true },
    { previewSnapshot: { ...props.previewSnapshot, noProviderMode: true } },
    { previewSnapshot: { ...props.previewSnapshot, sessions: [{ agent: key, history: [{ state: 'unknown' }] }] } },
    host({ [key]: nativeAgent({ safeToStart: false }) }), host({ [key]: nativeAgent({ safeToStart: undefined }) }),
  ]) {
    await update({ ...props, ...change })
    assert.equal(login().props.disabled, true)
    const gateClosed = change.previewSnapshot?.agents[key].safeToStart === false
    if (gateClosed) assert.equal(root().findAllByProps({ id: 'agent-account-reconnect-minimax-code' }).length, 0)
    else assert.equal(reconnect().props.disabled, true)
    if (change.codexBusy) assert.equal(find('agent-account-read-codex').props.disabled, true)
    await act(async () => {
      staleLogin()
      staleReconnect()
      login().props.onClick()
      if (!gateClosed) reconnect().props.onClick()
    })
  }
  assert.deepEqual(calls, [])
  assert.deepEqual(reconnected, [])
})

test('unavailable CLI refresh rechecks host discovery only and non-Windows native controls stay closed', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  let refreshed = 0
  const props = {
    ...host({ 'cursor-agent': nativeAgent({ connected: false, install: { available: false, ideDetected: true } }) }),
    onAfterAuthProbe: () => refreshed++,
    googleIdentity: { view: { status: 'ready' }, start: () => assert.fail('no sign-in') },
  }
  await mount(h(AgentAccountCenter, props))
  await click(find('agent-account-refresh-grok-build'))
  assert.equal(refreshed, 1)
  assert.deepEqual(calls, [])
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform: 'MacIntel' } })
    globalThis.isTauri = true
    await update(props)
    assert.match(textOf(root()), /当前系统上不支持 Google 登录/)
    assert.equal(find('agent-account-read-codex').props.disabled, true)
    assert.equal(find('agent-account-refresh-grok-build').props.disabled, true)
    await update({ ...props, macB1Chat: true })
    assert.equal(find('agent-account-read-codex').props.disabled, false)
    await click(root().findByProps({ 'aria-label': '更多操作（Codex）' }))
    assert.equal(find('agent-account-login-codex').props.disabled, false)
    assert.equal(find('agent-account-refresh-grok-build').props.disabled, true)
    assert.match(textOf(root()), /不支持 Google 登录/)
    await update({ ...props, macB1Chat: true, noProviderMode: true })
    assert.equal(find('agent-account-login-codex').props.disabled, true)
    assert.deepEqual(calls, [])
  } finally {
    delete globalThis.isTauri
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else delete globalThis.navigator
  }
})

test('isolated post-login verification requires an explicit reconnect, not a chat grant', () => {
  const agy = nativeAgent({ authState: 'needsLogin', install: { available: true, isolation: { safe: true } } })
  const props = host({ antigravity: agy })
  props.manifests.find(item => item.agentId === 'antigravity').availability = 'blocked_by_gate'
  const auth = credential('antigravity', { status: 'unconfirmed', reason: 'loginCompletedReconnectToVerify' }, 'succeeded')
  const check = () => status('antigravity', props, auth)
  assert.equal(check().lockConnection, true)
  auth.agents.antigravity.flow.finishedAt = now
  assert.equal(check().lockConnection, false)
  assert.equal(check().authorization, '待核对')
  assert.equal(check().run, '受限')
  assert.equal(check().lockAuth, true)
  props.previewBusy = true
  assert.equal(check().lockConnection, true)
  props.previewBusy = false
  agy.install.isolation.safe = false
  assert.equal(check().lockConnection, true)
  agy.install.isolation.safe = true
  auth.agents.antigravity.flow.finishedAt = now - 901
  assert.equal(check().lockConnection, true)
})

test('pending probes cannot trigger follow-up host work after going offline', async () => {
  let refreshed = 0
  const props = {
    ...host({ 'minimax-code': nativeAgent() }),
    onAfterAuthProbe: () => refreshed++,
  }
  let finish
  reply = () => new Promise(resolve => { finish = resolve })
  await mount(h(AgentAccountCenter, props))
  await click(find('agent-account-probe-minimax-code'))
  await update({ ...props, noProviderMode: true })
  await act(async () => { finish(credential('minimax-code', { billingSource: 'subscription' })) })
  assert.deepEqual(calls, [['agent_auth_request', 'probe']])
  assert.equal(refreshed, 0)
})

// C1. Discovery and the login probe are independent of the already-running process.
test('fresh matching probes, product switches, stale credentials and offline cannot identify the shared runtime', () => {
  for (const [cliKind, accountLabel, checkedAt, offline] of [
    ['grok', 'Cursor Agent CLI', now, false],
    ['cursor-agent', 'Grok Build CLI', now, false],
    ['grok', 'Grok Build CLI', now, false],
    ['cursor-agent', 'Cursor Agent CLI', now, false],
    ['grok', 'Grok Build CLI', now - 901, false],
    ['grok', 'Grok Build CLI', now, true],
  ]) {
    const state = nativeAgent({
      runtime: 'previous-runtime', transport: 'previous-channel',
      install: { available: true, cliKind }, authState: 'verified',
    })
    const props = host({ 'cursor-agent': state })
    props.previewSnapshot.noProviderMode = offline
    const auth = credential('cursor-agent', { accountLabel, checkedAt, billingSource: 'subscription' })
    const manifests = [buildGrokManifest({ state, catalog: state.catalog, authStatus: 'signedIn' })]
    assert.equal(isAgentSelectable(manifests[0]), false)
    assert.equal(manifests[0].capabilities.plainTextChat, false)
    assert.deepEqual(manifests[0].models, [])
    const card = status('grok-build', { ...props, manifests }, auth)
    assert.equal(card.authorization, '未知')
    assert.equal(card.connection, '未知')
    assert.equal(card.run, '受限')
    assert.deepEqual(card.models, [])
    // An older caller can supply an already-ready generic manifest. Its model
    // list must not leak back into either application status surface.
    for (const source of [manifests, props.manifests]) {
      const quick = buildQuickStatuses({
        manifests: source, accountHost: props, preview: props.previewSnapshot, auth, nowMs,
      })['grok-build']
      assert.equal(quick.accountLabel, '未确认登录')
      assert.equal(quick.connectionLabel, card.connection)
      assert.equal(quick.billingLabel, '未知')
      assert.equal(quick.modelCount, 0)
      assert.doesNotMatch(quick.accountDetail, /已登录|沿用|订阅套餐/)
    }
  }
})

test('Codex historical reads are excluded from quick status when the host, epoch or timestamp changes', () => {
  const props = host()
  const snapshot = read({ quota: { status: 'ok', ordinaryUsageAllowed: true,
    buckets: [{ primary: { usedPercent: 25, remainingPercent: 75 } }] } })
  const quick = (accountHost, at = nowMs) =>
    buildQuickStatuses({ manifests: props.manifests, accountHost, snapshot, nowMs: at }).codex
  assert.equal(quick(props).accountLabel, '已登录')
  assert.match(quick(props).quotaLines.join(' '), /75%/)
  for (const result of [
    quick(undefined), quick({ ...props, noProviderMode: true }), quick(props, nowMs + 901000),
    quick({ ...props, codexRuntime: { ...props.codexRuntime, epoch: 3 } }),
    quick({ ...props, codexRuntime: { ...props.codexRuntime, connected: false } }),
  ]) {
    assert.equal(result.accountLabel, '未确认登录')
    assert.equal(result.billingLabel, '未知')
    assert.equal(result.quotaLabel, '未知')
    assert.deepEqual(result.quotaLines, [])
  }
})

const mini = 'minimax-code'
function connectionSnapshot(connected, fields = {}, root = {}) {
  return {
    schema: 1, closed: false, storeError: null, noProviderMode: false, sessions: [],
    agents: { [mini]: nativeAgent({
      connected, runtime: connected ? 'old' : null, transport: connected ? 'channel' : null,
      jobActive: connected ? 1 : null, next: connected ? 'old-1' : null,
      manualDisconnect: !connected, ...fields,
    }) }, ...root,
  }
}
const restored = () => connectionSnapshot(true, { runtime: 'new', transport: 'new-channel', next: 'new-1' })
const reconnectMini = (initial, run, signal = new AbortController().signal) =>
  reconnectPreviewAccount(mini, initial, run, signal)

test('disconnect rejection, missing job proof, changed gates and uncertain ownership never reach connect', async () => {
  for (const answer of [
    () => Promise.reject(new Error('denied')), () => Promise.reject(new Error('timeout')), () => null,
    () => ({ agents: {}, sessions: [] }), () => connectionSnapshot(true),
    () => connectionSnapshot(false, { runtime: 'old' }), () => connectionSnapshot(false, { jobActive: 1 }),
    () => connectionSnapshot(false, { manualDisconnect: false }), () => connectionSnapshot(false, { safeToStart: false }),
    () => connectionSnapshot(false, {}, { noProviderMode: true }),
    () => connectionSnapshot(false, {}, { storeError: 'locked' }),
    () => connectionSnapshot(false, {}, { sessions: [{ id: 'unknown', agent: mini, history: [{ state: 'pending' }] }] }),
  ]) {
    const ops = []
    const outcome = await reconnectMini(connectionSnapshot(true), async op => {
      ops.push(op.op)
      return answer()
    })
    assert.equal(outcome, 'disconnectUnknown')
    assert.deepEqual(ops, ['disconnect'])
  }
})

test('already disconnected skips stop; a confirmed manual stop admits one fresh runtime only', async () => {
  for (const connected of [false, true]) {
    const ops = []
    const outcome = await reconnectMini(connectionSnapshot(connected), async op => {
      assert.equal(op.agent, mini)
      ops.push(op.op)
      return op.op === 'disconnect' ? connectionSnapshot(false) : restored()
    })
    assert.equal(outcome, 'connected')
    assert.deepEqual(ops, connected ? ['disconnect', 'connect'] : ['connect'])
  }
  assert.equal(await reconnectMini(connectionSnapshot(true), async op =>
    op.op === 'disconnect' ? connectionSnapshot(false) : connectionSnapshot(true)), 'connectUnknown')
  assert.equal(await reconnectMini(connectionSnapshot(false), async () => { throw new Error('rejected') }), 'connectUnknown')
  assert.equal(await reconnectMini(connectionSnapshot(false, { runtime: 'unexpected' }), async () => {
    assert.fail('must not send a host operation')
  }), 'disconnectUnknown')
})

test('operation lock survives repeated clicks and timeout; a late stop acknowledgement cannot reconnect', async t => {
  const initial = connectionSnapshot(true)
  const ops = []
  let finish
  const event = async ({ op }) => {
    ops.push(op)
    return new Promise(resolve => { finish = resolve })
  }
  await mount(h(AgentAccountCenter, {
    ...host(), previewSnapshot: initial,
    onReconnectAgent: (key, signal) => reconnectPreviewAccount(key, initial, event, signal),
  }))
  await click(root().findByProps({ 'aria-label': '更多操作（MiniMax Code）' }))
  const button = () => find('agent-account-reconnect-minimax-code')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const staleClick = button().props.onClick
  await act(async () => { staleClick(); staleClick() })
  assert.equal(button().props.disabled, true)
  await click(button())
  assert.deepEqual(ops, ['disconnect'])
  await act(async () => { t.mock.timers.tick(15_001) })
  assert.match(textOf(root()), /连接操作超时/)
  assert.equal(button().props.disabled, true)
  await act(async () => { finish(connectionSnapshot(false)) })
  assert.deepEqual(ops, ['disconnect'])
  assert.equal(button().props.disabled, false)
})

test('real Desktop callback awaits both host phases, handles refusal and skips a redundant stop', async () => {
  let current = connectionSnapshot(true)
  const shared = nativeAgent({
    install: { available: true, cliKind: 'grok' }, authState: 'verified', runtime: 'earlier',
    catalog: { models: [{ value: 'unbound-model' }] },
  })
  const snapshot = () => ({ ...current, mode: 'persistent-preview', autoStartDone: true,
    agents: { ...current.agents, 'cursor-agent': shared } })
  let refuse = true
  let finishStop, finishStart
  const trace = []
  reply = async (command, args) => {
    switch (command) {
      case 'workspace': return { projects: [], sessions: [], resources: [], project: null, session: null, turns: [] }
      case 'adapter': return { executable: null, warning: null, blocked: true }
      case 'harness_capabilities': return { version: 1, profiles: [] }
      case 'provider_access': return { noProvider: false, starts: {} }
      case 'google_identity_status': return { status: 'offline' }
      case 'native_preview_request': {
        const { op, agent } = args.request
        if (op === 'status' || op === 'autoStart') return snapshot()
        trace.push([op, agent])
        if (op === 'disconnect') {
          if (refuse) throw new Error('synthetic-private-detail')
          await new Promise(resolve => { finishStop = resolve })
          current = connectionSnapshot(false)
        } else if (op === 'connect') {
          await new Promise(resolve => { finishStart = resolve })
          if (refuse) throw new Error('synthetic-private-detail')
          current = restored()
        } else throw new Error('Unexpected host request')
        return snapshot()
      }
      default: throw new Error('Unexpected synthetic command')
    }
  }
  commitAgentAuth(credential('cursor-agent', { accountLabel: 'Grok Build CLI', checkedAt: Math.floor(Date.now() / 1000),
    billingSource: 'subscription' }))
  await mount(h(Desktop))
  assert.equal(root().findAllByProps({ id: 'agent-dock-cursor-agent' }).length, 0)
  const chip = find('agent-dock-grok-build')
  const home = root().findByType(HomeComposer).props.manifests.find(item => item.agentId === 'grok-build')
  assert.equal(home.capabilities.plainTextChat, false)
  assert.equal(home.availability, 'blocked_by_gate')
  assert.deepEqual(home.models, [])
  assert.match(chip.props['aria-label'], /未知/)
  assert.doesNotMatch(chip.props['aria-label'], /已登录|已连接/)
  assert.doesNotMatch(textOf(root()), /unbound-model/)
  await click(find('agent-dock-profile'))
  await click(buttonByText(find('agent-dock-profile-panel'), '设置'))
  await click(buttonByText(root().findByProps({ className: 'alpha2-settings-nav' }), 'Agents 与额度'))
  assert.equal(root().findAllByProps({ 'aria-label': 'Cursor 账号、计费来源与额度' }).length, 0)
  const grok = root().findByProps({ 'aria-label': 'Grok Build 账号、计费来源与额度' })
  assert.match(textOf(grok), /已发现命令行工具/)
  assert.doesNotMatch(textOf(grok), /已登录|已授权|可运行|订阅套餐|unbound-model/)
  await click(root().findByProps({ 'aria-label': '更多操作（MiniMax Code）' }))
  const button = () => find('agent-account-reconnect-minimax-code')
  await click(button())
  assert.deepEqual(trace, [['disconnect', mini]])
  assert.match(textOf(root()), /无法确认原连接已断开/)
  assert.doesNotMatch(textOf(root()), /synthetic-private-detail/)
  refuse = false
  await click(button())
  assert.equal(button().props.disabled, true)
  await click(button())
  await act(async () => { finishStop() })
  assert.equal(button().props.disabled, true)
  await click(button())
  assert.deepEqual(trace, [['disconnect', mini], ['disconnect', mini], ['connect', mini]])
  refuse = true
  await act(async () => { finishStart() })
  assert.match(textOf(root()), /未能确认新连接/)
  refuse = false
  await click(button())
  assert.deepEqual(trace.at(-1), ['connect', mini])
  assert.equal(trace.length, 4)
  await act(async () => { finishStart() })
  assert.equal(button().props.disabled, false)
  assert.doesNotMatch(textOf(root()), /未能确认新连接|无法确认原连接已断开/)
})

test('account refresh leaves open sessions intact and does not follow a changed Mac approval', async () => {
  const grant = { phase: 'connected', authorized: true, profile: 'isolated', approvedVersion: '0.9.2' }
  const initial = connectionSnapshot(true, { macLifecycle: grant })
  const opened = { ...initial, sessions: [{ id: 'open-1', agent: mini, open: true, locked: false, history: [] }] }
  const operations = []
  assert.equal(await reconnectMini(opened, op => operations.push(op)), 'busy')
  assert.deepEqual(operations, [])
  for (const change of [{ profile: 'personal' }, { approvedVersion: '0.9.3' }, { authorized: false }, { phase: 'unknown' }]) {
    const result = await reconnectMini(initial, async op => {
      assert.equal(op.op, 'disconnect')
      return connectionSnapshot(false, { macLifecycle: { ...grant, phase: 'idle', ...change } })
    })
    assert.equal(result, 'disconnectUnknown')
  }
})
