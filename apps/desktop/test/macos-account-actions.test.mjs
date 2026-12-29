import { transportFixture } from './providerFixture.mjs'
// Synthetic state and IPC only. No local inventory, AppKit, credentials,
// browser, network, provider process or model is used by these tests.
import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.document = { documentElement: { dataset: {} }, title: '' }
const events = new EventTarget()
for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[key] = events[key].bind(events)
const calls = []
let answer
globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    ;[cmd, args] = transportFixture(cmd, args)
    calls.push([cmd, args?.request?.op, args?.request?.agent])
    return answer(cmd, args)
  },
}
const { AgentAccountCenter } = await loadDesktopModule('/src/AgentAccountCenter.tsx')
const { invalidateCodexAccount, commitAgentAuth, commitCodexSnapshot, peekCodexSnapshot } = await loadDesktopModule('/src/agentAccountStore.ts')
const { parseCodexSnapshot, parseAgentAuthSnapshot, agentReadiness } = await loadDesktopModule('/src/agentAccountModel.ts')

const now = () => Math.floor(Date.now() / 1000)
const account = (epoch, name = 'a') => ({
  schema: 1, connection: 'connected', catalogEpoch: epoch, readAt: now(), accountRevision: epoch,
  account: { status: 'signedIn', type: 'chatgpt', emailMasked: name + '***@example.invalid', planType: 'plus' },
  quota: { status: 'ok', ordinaryUsageAllowed: true, buckets: [] },
  usage: { status: 'notRead' },
})
const auth = (state, revision, reason = null) => ({
  schema: 1, revision, noProviderMode: false,
  // This mirrors AuthRecord::initial and finish_codex in agent_auth.rs.
  // Only a fresh account/read can prove authorization after the browser flow.
  agents: { codex: { auth: { status: 'unconfirmed', billingSource: 'unknown', reason: 'notChecked' },
    flow: { state, reason, finishedAt: state === 'waiting' ? null : now() } } },
  codexReadback: state === 'succeeded' ? account(1, 'b') : null,
})
const props = (epoch = 1, overrides = {}) => ({
  macHost: true, macB1Chat: true, previewSnapshot: null, codexDiscovered: true, noProviderMode: false,
  macEnvironment: { refresh() {}, report: { personal: true, offline: false, enabled: true, approved: true, permitted: true, package: 'verified' } },
  codexRuntime: { connected: !!epoch, hasModels: !!epoch, blocked: false, epoch },
  manifests: [{ agentId: 'codex', availability: epoch ? 'ready' : 'disconnected',
    capabilities: { plainTextChat: !!epoch }, models: epoch ? [{ label: 'Fixture' }] : [] }],
  ...overrides,
})
let screen
const root = () => screen.root
const click = node => act(async () => { assert.ok(!node.props.disabled); node.props.onClick() })
const byId = id => root().findByProps({ id })
const byText = label => buttonByText(root(), label)
async function mount(options = props()) {
  await act(async () => {
    const node = React.createElement(AgentAccountCenter, options)
    if (screen) screen.update(node)
    else screen = TestRenderer.create(node)
  })
}
afterEach(async () => {
  if (screen) await act(async () => screen.unmount())
  screen = null
  commitAgentAuth(null)
  commitCodexSnapshot(null)
  answer = null
  assert.ok(calls.every(([cmd]) => ['agent_account_request', 'agent_auth_request'].includes(cmd)))
  calls.length = 0
})
after(closeComponentServer)

test('a login receipt never grants chat, while a new epoch-bound account read handles the real generic notChecked probe', () => {
  const result = parseAgentAuthSnapshot(auth('succeeded', 2))
  const entry = result.codexReadback
  assert.equal(entry.catalogEpoch, undefined)
  const readiness = (read, status = result) => agentReadiness('codex', props(2).codexRuntime, read, status, null, Date.now())
  assert.equal(readiness(entry).auth, 'unknown')
  assert.equal(readiness(parseCodexSnapshot(account(1))).chat, 'unconfirmed')
  const current = parseCodexSnapshot(account(2))
  assert.equal(readiness(current).chat, 'preflightPassed')
  assert.equal(readiness(current, parseAgentAuthSnapshot(auth('waiting', 3))).chat, 'unconfirmed')
  assert.equal(readiness({ ...current, readAt: now() - 901 }).chat, 'unconfirmed')
  assert.equal(readiness({ ...current, quota: { ...current.quota, spendControlReached: true } }).chat, 'unconfirmed')
})

test('switch requires a fresh confirmation, forgets the old receipt and waits for explicit reconnect', async () => {
  let connects = 0
  const callbacks = { onReconnectAgent: async id => { assert.equal(id, 'codex'); connects++; return 'connected' } }
  commitCodexSnapshot(parseCodexSnapshot(account(1)))
  answer = cmd => cmd === 'agent_auth_request' ? auth('succeeded', 2) : account(2, 'b')
  await mount(props(1, callbacks))
  assert.match(textOf(root()), /a\*\*\*@example.invalid/)
  await click(byText('更多操作'))
  await click(byText('切换账号'))
  const stale = byText('继续官方登录').props.onClick
  await click(byText('取消'))
  await act(async () => stale())
  assert.equal(calls.length, 0)
  await click(byText('切换账号'))
  const confirm = byText('继续官方登录').props.onClick
  await act(async () => { confirm(); confirm() })
  assert.deepEqual(calls, [['agent_auth_request', 'startLogin', 'codex']])
  assert.equal(connects, 0)
  assert.equal(peekCodexSnapshot().catalogEpoch, undefined)
  assert.doesNotMatch(textOf(root()), /a\*\*\*@example.invalid|可对话/)
  await mount(props(null, callbacks))
  await click(byId('agent-account-reconnect-codex'))
  assert.equal(connects, 1)
  assert.deepEqual(calls[1], ['agent_account_request', 'read', undefined])
  await mount(props(2, callbacks))
  assert.match(textOf(root()), /可对话/)
  assert.match(textOf(root()), /b\*\*\*@example.invalid/)
})

test('manual disconnect clears the displayed account only on confirmed success and never retries', async () => {
  commitCodexSnapshot(parseCodexSnapshot(account(1)))
  let success = false
  const disconnects = []
  const onDisconnectAgent = async (id, signal) => { disconnects.push(id); assert.ok(!signal.aborted); return success }
  await mount(props(1, { onDisconnectAgent }))
  await click(byText('更多操作'))
  const button = () => byId('agent-account-disconnect-codex')
  await click(button())
  assert.match(textOf(root()), /断开结果未确认/)
  assert.equal(peekCodexSnapshot().catalogEpoch, 1)
  const stale = button().props.onClick
  await mount(props(1, { onDisconnectAgent, codexBusy: true }))
  assert.ok(button().props.disabled)
  await act(async () => { stale(); button().props.onClick() })
  assert.equal(disconnects.length, 1)
  await mount(props(1, { onDisconnectAgent }))
  success = true
  const disconnect = button().props.onClick
  await act(async () => { disconnect(); disconnect() })
  assert.deepEqual(disconnects, ['codex', 'codex'])
  assert.equal(peekCodexSnapshot(), null)
  await mount(props(null, { onDisconnectAgent }))
  assert.match(textOf(root()), /已断开/)
  assert.deepEqual(calls, [])
})

test('failed login is actionable, never renders a host error, and an untrusted report cannot enable login', async () => {
  answer = () => auth('failed', 1, 'browserFailed')
  await mount()
  await click(byText('更多操作'))
  await click(byId('agent-account-login-codex'))
  assert.match(textOf(root()), /未能打开系统浏览器/)
  answer = () => auth('failed', 2, 'private raw error')
  await click(byId('agent-account-login-codex'))
  assert.doesNotMatch(textOf(root()), /private raw error/)
  const initial = props()
  await mount({ ...initial, macEnvironment: { report: { ...initial.macEnvironment.report, package: 'rejected' } } })
  assert.ok(byId('agent-account-login-codex').props.disabled)
  await act(async () => byId('agent-account-login-codex').props.onClick())
  assert.equal(calls.length, 2)
})

test('a changed runtime, an offline transition or superseding account read invalidates a pending read', async () => {
  let done
  answer = () => new Promise(resolve => { done = resolve })
  await mount()
  await click(byId('agent-account-read-codex'))
  await mount(props(2))
  await act(async () => done(account(1)))
  assert.equal(peekCodexSnapshot(), null)
  await click(byId('agent-account-read-codex'))
  await mount(props(2, { noProviderMode: true }))
  await act(async () => done(account(2)))
  assert.equal(peekCodexSnapshot(), null)
  await mount(props(3))
  await click(byId('agent-account-read-codex'))
  await act(async () => commitCodexSnapshot(parseCodexSnapshot(account(3, 'b'))))
  await act(async () => done(account(3, 'a')))
  assert.equal(peekCodexSnapshot().account.emailMasked, 'b***@example.invalid')
})

test('quota and resources shortcuts only navigate to the corresponding surface', async () => {
  const visits = []
  for (const dest of ['quota', 'resources']) events.addEventListener('libravion:open-' + dest, () => visits.push(dest), { once: true })
  await mount()
  await click(byText('额度中心'))
  await click(byText('本地资源库'))
  assert.deepEqual(visits, ['quota', 'resources'])
  assert.deepEqual(calls, [])
})
test('invalidating an unread account rejects a late response and requires a new connection', async () => {
  let done
  let connects = 0
  answer = () => new Promise(resolve => { done = resolve })
  await mount()
  await click(byId('agent-account-read-codex'))
  await act(async () => invalidateCodexAccount())
  await act(async () => done(account(1)))
  assert.equal(peekCodexSnapshot(), null)
  await mount(props(1, {
    onReconnectAgent: async () => { connects++; return 'disconnectUnknown' },
    codexRuntime: { connected: true, epoch: null, hasModels: false, blocked: false },
  }))
  assert.match(textOf(root()), /连接待核对/)
  assert.equal(connects, 0)
  await click(byText('重新核对连接'))
  assert.equal(connects, 1)
  assert.match(textOf(root()), /无法确认原连接已断开/)
  assert.equal(calls.length, 1, 'no read against the revoked connection')
})
test('a newer status response for the revoked login attempt cannot restore its identity', () => {
  const completed = revision => parseAgentAuthSnapshot({ ...auth('succeeded', revision), codexAttempt: 81 })
  commitAgentAuth(completed(1))
  assert.ok(peekCodexSnapshot())
  invalidateCodexAccount()
  commitAgentAuth(completed(2))
  assert.equal(peekCodexSnapshot(), null)
  commitAgentAuth(parseAgentAuthSnapshot({ ...auth('succeeded', 3), codexAttempt: 82 }))
  assert.ok(peekCodexSnapshot())
})
