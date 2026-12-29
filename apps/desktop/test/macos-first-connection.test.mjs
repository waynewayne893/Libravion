import { transportFixture } from './providerFixture.mjs'
// Synthetic host only. Exercise Desktop's actual discovery, consent, login
// and reconnection callbacks without opening AppKit, a browser or a provider.
import { test, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const events = new EventTarget()
globalThis.window = globalThis
globalThis.isTauri = true
globalThis.innerWidth = 1024
for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[key] = events[key].bind(events)
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.document = { documentElement: { dataset: {} }, title: '' }
const calls = []
let host
globalThis.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    ;[command, args] = transportFixture(command, args)
    calls.push(command)
    return host(command, args)
  },
  transformCallback: () => 1,
  unregisterCallback() {},
}

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
const { AgentAccountCenter } = await loadDesktopModule('/src/AgentAccountCenter.tsx')
const { commitAgentAuth, commitCodexSnapshot, peekCodexSnapshot } = await loadDesktopModule('/src/agentAccountStore.ts')
const { canRequestChat } = await loadDesktopModule('/src/MacConnection.tsx')
let screen
const root = () => screen.root
const byId = id => root().findByProps({ id })
const click = node => act(async () => { assert.equal(!!node.props.disabled, false); node.props.onClick() })
const count = name => calls.filter(c => c === name).length
const now = () => Math.floor(Date.now() / 1000)

function setup({ confirm = () => true, offline = false, action, adapter, report = {}, admitted = true, ticket, completion } = {}) {
  let enabled = false
  let epoch = 0
  let emit
  let loggedIn = false
  const account = () => ({
    schema: 1, connection: 'connected', catalogEpoch: epoch, readAt: now(),
    account: loggedIn ? { status: 'signedIn', type: 'chatgpt' } : { status: 'signedOut' },
    quota: loggedIn ? { status: 'ok', ordinaryUsageAllowed: true, buckets: [] } : { status: 'notRead', buckets: [], failure: { kind: 'signedOut' } },
    usage: { status: 'notRead' },
  })
  host = async (command, args) => {
    switch (command) {
      case 'workspace': return { projects: [], sessions: [], resources: [], project: null, session: null, turns: [] }
      case 'harness_capabilities': return {
        version: 1, nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
        cancelActiveTurn: true, strictMediumVerified: false,
        profiles: ['chatOnly', 'engineeringReadOnly', 'controlledWorkspaceWrite', 'controlledToolExecution']
          .map(profile => ({ profile, available: admitted && profile === 'chatOnly' })),
      }
      case 'adapter': return {
        macHost: true, macB1Chat: enabled, executable: enabled ? 'fixture' : null, warning: null, blocked: !enabled,
        ...(enabled ? adapter : {}),
      }
      case 'provider_access': return { noProvider: offline, starts: {} }
      case 'google_identity_status': return { status: 'not_configured' }
      case 'native_preview_request': {
        const stub = { connected: false, blocked: true, safeToStart: false, install: { available: false } }
        return {
          schema: 1, mode: 'persistent-preview', noProviderMode: offline, autoStartDone: true, providerStarts: {},
          agents: { dsh: stub, antigravity: stub }, sessions: [],
        }
      }
      case 'desktop_environment': return {
        personal: true, permitted: true, offline, package: 'verified', enabled, approved: enabled,
        tools: {
          agents: ['codex', 'deepseek-harness', 'antigravity', 'minimax-code', 'grok-build']
            .map(id => ({ id, app: false, version: null, cli: false, embedded: false })),
          git: true, gh: false, node: false, nvmVersion: null, npm: false, python: false, rust: false,
          localSkills: null, sharedSkills: null, mcpConfig: false, systemProxy: null,
        }, ...report,
      }
      case 'request_mac_chat': {
        const result = await confirm()
        enabled = result === true
        return result
      }
      case 'connect': {
        if (!enabled || offline) throw Error('test gate')
        const runtimeId = 'fixture-' + ++epoch
        let seq = 0
        emit = (kind, data = null) => args.events.onmessage({ version: 1, kind, runtimeId, seq: ++seq, data,
          sessionId: null, requestId: null, threadId: null, turnId: null })
        emit('runtime.connecting')
        emit('connection.initialized')
        emit('runtime.ready')
        return { epoch, runtimeId, models: [{ id: 'fixture', model: 'fixture', displayName: 'Fixture',
          reasoningCapability: 'unsupported', supportedReasoningEfforts: [] }] }
      }
      case 'agent_account_request': return account()
      case 'agent_auth_request': {
        const starting = args.request.op === 'startLogin' && args.request.agent === 'codex'
        if (starting && completion) return {
          schema: 1, noProviderMode: false, revision: 2, codexAttempt: ticket,
          agents: { codex: { auth: { status: 'unconfirmed', billingSource: 'unknown' }, flow: { state: 'waiting' } } },
        }
        if (!starting && !(completion && args.request.op === 'status')) throw Error('unexpected login')
        loggedIn = true
        const codexReadback = account()
        emit('runtime.closing', { reason: 'account-change' })
        emit('process.exit', { code: 0, forced: false, treeConfirmed: false, residuals: 'unknown' })
        emit('runtime.disconnected')
        return {
          schema: 1, noProviderMode: false, revision: 3, codexReadback, codexAttempt: completion ?? ticket,
          agents: { codex: { auth: { status: 'signedIn', billingSource: 'subscription', checkedAt: now() },
            flow: { state: 'succeeded', finishedAt: now() } } },
        }
      }
      default: return action?.(command, args)
    }
  }
}
async function mount(options = {}) {
  setup(options)
  await act(async () => {
    screen = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ focus() {}, showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
}
afterEach(async () => {
  if (screen) await act(async () => screen.unmount())
  screen = null
  commitAgentAuth(null)
  commitCodexSnapshot(null)
  assert.equal(count('send_text'), 0)
  assert.equal(count('google_identity_start'), 0)
  calls.length = 0
})
after(closeComponentServer)

test('fresh Finder entry shares one inspection and only connects after the native confirmation', async () => {
  let release
  await mount({ confirm: () => new Promise(done => { release = done }) })
  assert.equal(count('desktop_environment'), 1)
  assert.equal(count('connect'), 0)
  assert.equal(count('agent_account_request'), 0)
  assert.equal(root().findAllByType(HomeComposer).length, 0)
  assert.equal(root().findAllByType('textarea').length, 0)
  assert.match(textOf(root()), /暂时跳过/)
  const start = buttonByText(root(), '连接 Codex')
  await act(async () => { start.props.onClick(); start.props.onClick() })
  assert.equal(count('request_mac_chat'), 1)
  assert.equal(count('connect'), 0)
  assert.equal(count('desktop_environment'), 1)
  assert.ok(root().findByType(AgentAccountCenter))
  await act(async () => release(true))
  assert.equal(count('connect'), 1)
  assert.equal(count('agent_account_request'), 0)
  assert.equal(count('agent_auth_request'), 0)
  assert.equal(count('desktop_environment'), 2)
  await click(byId('agent-account-read-codex'))
  assert.match(textOf(root()), /尚未登录/)
  await click(byId('agent-account-login-codex'))
  assert.equal(count('agent_auth_request'), 1)
  assert.equal(count('connect'), 1, 'login alone cannot replay the connection')
  assert.match(textOf(root()), /已核对 ChatGPT 账户/)
  await click(buttonByText(root(), '重新连接并核对账号与额度'))
  assert.equal(count('connect'), 2)
  assert.equal(count('agent_account_request'), 2)
  assert.equal(peekCodexSnapshot().catalogEpoch, 2)
  assert.match(textOf(root()), /已授权/)
  await act(async () => events.dispatchEvent(Object.assign(new Event('keydown'), { key: 'n', metaKey: true })))
  assert.equal(root().findByType(HomeComposer).props.agentId, 'codex')
  assert.equal(root().findByType(HomeComposer).props.text, '')
  await act(async () => root().findByType(HomeComposer).props.onTextChange('unsent', 'codex'))
  assert.equal(root().findByType(HomeComposer).props.text, 'unsent')
})

test('cancel, rejection or an unexpected acknowledgement cannot trigger a connection', async () => {
  let reply = false
  await mount({ confirm: () => reply })
  await click(buttonByText(root(), '连接 Codex'))
  assert.match(textOf(root()), /已取消/)
  reply = { approved: true }
  await click(buttonByText(root(), '连接 Codex'))
  assert.match(textOf(root()), /尚未确认/)
  reply = Promise.reject(new Error('private data'))
  await click(buttonByText(root(), '连接 Codex'))
  assert.doesNotMatch(textOf(root()), /private data/)
  assert.equal(count('request_mac_chat'), 3)
  assert.equal(count('connect'), 0)
  assert.equal(count('agent_auth_request'), 0)
})

test('a newly blocked adapter cannot be overridden by a positive native reply', async () => {
  await mount({ adapter: { blocked: true } })
  await click(buttonByText(root(), '连接 Codex'))
  assert.equal(count('adapter'), 2)
  assert.equal(count('connect'), 0)
  assert.match(textOf(root()), /尚未确认连接/)
})

test('a reply delivered after a preference change is stale even when reinspection looks identical', async () => {
  let release
  await mount({ confirm: () => new Promise(done => { release = done }) })
  await click(buttonByText(root(), '连接 Codex'))
  await act(async () => events.dispatchEvent(new Event('libravion:mac-preference')))
  await act(async () => release(true))
  assert.equal(count('connect'), 0)
  assert.equal(count('agent_account_request'), 0)
  assert.equal(count('adapter'), 2, 'a lost reply may update metadata but must not reconnect')
  assert.equal(byId('agent-account-reconnect-codex').props.disabled, false)
})

test('a disabled chat profile explains why authorization is unavailable', async () => {
  await mount({ admitted: false })
  assert.match(textOf(root()), /未能确认文本对话权限/)
  await click(buttonByText(root(), '查看连接选项'))
  assert.equal(buttonByText(root(), '连接 Codex').props.disabled, true)
  assert.equal(count('request_mac_chat'), 0)
})

test('app-only image without a package pin never advertises a bundled installer', async () => {
  await mount({ report: { package: 'missing' } })
  await click(buttonByText(root(), '查看连接选项'))
  assert.match(textOf(root()), /不附带 Codex 安装包/)
  assert.doesNotMatch(textOf(root()), /Libravion-Codex-0\.179\.0-arm64\.pkg/)
  await click(buttonByText(root(), '重新检查'))
  assert.equal(count('desktop_environment'), 2)
  assert.equal(count('request_mac_chat'), 0)
  assert.equal(count('connect'), 0)
})

test('an unverified local installation leads to selection without reinstallation or a launch', async () => {
  await mount({ report: { package: 'missing', standalone: true, installerBound: true } })
  assert.match(textOf(root()), /发现本机 Codex 目录/)
  await click(buttonByText(root(), '查看连接选项'))
  assert.match(textOf(root()), /待核验/)
  assert.doesNotMatch(textOf(root()), /需要安装|在 Finder 中显示安装包/)
  assert.equal(!!buttonByText(root(), '选择本机 CLI…').props.disabled, false)
  assert.equal(count('request_mac_chat'), 0)
  assert.equal(count('connect'), 0)
})

test('offline startup suppresses both discovery and connection', async () => {
  await mount({ offline: true })
  assert.equal(count('desktop_environment'), 0)
  assert.equal(count('request_mac_chat'), 0)
  assert.equal(count('connect'), 0)
})

test('only a verified, unrestricted personal installation can request opt-in', () => {
  const report = { offline: false, personal: true, permitted: true, enabled: false, approved: false, package: 'verified' }
  assert.equal(canRequestChat(report, false), true)
  for (const change of [{ offline: true }, { personal: false }, { permitted: false }, { permitted: undefined },
    { package: 'missing' }, { package: 'rejected' }, { enabled: true, approved: false }]) {
    assert.equal(canRequestChat({ ...report, ...change }, false), false)
  }
  assert.equal(canRequestChat(report, true), false)
})
for (const completion of [undefined, 31, 32]) {
  test('only the current user-started login refreshes models and quota once, completion ' + completion, async () => {
    await mount({ ticket: 31, completion })
    await click(buttonByText(root(), '连接 Codex'))
    await click(byId('agent-account-read-codex'))
    await click(byId('agent-account-login-codex'))
    if (completion) {
      assert.equal(count('connect'), 1, 'waiting must not reconnect')
      await act(async () => new Promise(resolve => setTimeout(resolve, 1650)))
    }
    const expected = completion === 32 ? 1 : 2
    assert.equal(count('connect'), expected)
    assert.equal(count('agent_account_request'), expected)
    assert.equal(count('agent_auth_request'), completion ? 2 : 1)
    if (expected === 2) {
      assert.equal(peekCodexSnapshot()?.catalogEpoch, 2)
      assert.match(textOf(root()), /已授权/)
    } else assert.equal(peekCodexSnapshot(), null)
  })
}
