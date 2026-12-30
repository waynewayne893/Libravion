import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule, closeComponentServer, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
let handler = async () => { throw new Error('no handler') }
globalThis.__TAURI_INTERNALS__ = { async invoke(cmd, args) { return handler(cmd, args) } }

const catalog = {
  modelConfigId: 'model', effortConfigId: 'reasoning_effort',
  models: [
    { group: 'deepseek-account', groupName: 'DeepSeek Account', value: 'm-account', name: 'Account Model' },
    { group: 'deepseek-official', groupName: 'DeepSeek API', value: 'm-api', name: 'API Model' },
  ],
  efforts: [{ value: 'high', name: 'High' }, { value: 'low', name: 'Low' }],
  currentModel: 'm-account', currentEffort: 'high',
}
const probe = { cliPath: 'C:/fixture/app.asar/dsh/cli.js', executablePath: 'C:/fixture/Harness.exe', packageVersion: '0.3.0-rc.3', evidenceVersion: '0.3.0-rc.2', versionMatchesEvidence: false, state: 'version_drift', detail: 'synthetic drift' }
const status = { probe, evidenceVersion: '0.3.0-rc.2', liveAdmitted: false, liveBlockedReason: 'offline', adapterCapabilities: {}, fixtureCatalog: catalog, fixtureOnly: true }

function makeSession(id, title, messages = []) {
  return { id, runtimeId: 'rt-' + id, nativeSessionId: 'native-' + id, title, agentKind: 'dsh-native-acp', fixture: true, cwd: 'fixture://workspace', selectedModel: 'm-account', selectedEffort: 'high', messages }
}
function makeSnapshot(sessions) { return { schema: 1, sessions, fixtureCatalog: catalog, productionLiveAdmitted: false } }
function message(id, role, text) { return { id, requestId: null, role, text, state: role === 'assistant' ? 'fixture-reply' : 'fixture-sent', stopReason: role === 'assistant' ? 'end_turn' : null, stopConfirmed: false, textChunks: 1, usageUpdates: [], permissionRequested: false, note: null } }
function deferred() { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
async function settle(ms = 0) { await act(async () => { await new Promise(r => setTimeout(r, ms)) }) }
async function waitFor(check, label) { for (let i = 0; i < 160; i++) { if (check()) return; await settle(5) } assert.fail('timeout ' + label) }
function buttons(root, needle) { return root.findAll(n => n.type === 'button' && textOf(n).includes(needle)) }
function tabs(root) { return root.findAll(n => n.props && n.props.role === 'tab') }
const { DshFixtureDiagnostics } = await loadDesktopModule('/test/fixtures/DshNativePanel.tsx')
after(closeComponentServer)

test('M5-C F08 send failure keeps the session draft while per-session busy remains scoped', async () => {
  const initial = makeSnapshot([makeSession('A', 'Session A'), makeSession('B', 'Session B', [message('b0', 'assistant', 'B existing')])])
  const send = deferred()
  let firstSnapshot = true
  handler = async (cmd, args) => {
    if (cmd === 'dsh_native_status') return status
    if (cmd === 'dsh_native_snapshot') { if (firstSnapshot) { firstSnapshot = false; return initial } return initial }
    if (cmd === 'dsh_native_fixture_send') { assert.equal(args.sessionId, 'A'); return send.promise }
    throw new Error('unexpected ' + cmd)
  }
  let r; await act(async () => { r = TestRenderer.create(React.createElement(DshFixtureDiagnostics)) }); await settle(20)
  await waitFor(() => textOf(r.root).includes('Session A'), 'A loaded')
  await act(async () => { r.root.findByType('textarea').props.onChange({ target: { value: 'A draft must survive' } }) })
  await act(async () => { buttons(r.root, '发送合成 fixture')[0].props.onClick() })
  assert.equal(r.root.findByType('textarea').props.disabled, true, 'A is busy while its send is pending')
  await act(async () => { tabs(r.root).find(t => textOf(t).includes('Session B')).props.onClick() })
  await settle(5)
  assert.equal(r.root.findByType('textarea').props.disabled, false, 'B must not be disabled by A busy state')
  const before = textOf(r.root)
  await act(async () => { send.reject(new Error('synthetic A send failure')) })
  await settle(20)
  assert.ok(!textOf(r.root).includes('synthetic A send failure'), 'A failure must not be displayed on B')
  assert.ok(!before.includes('synthetic A send failure'))
  await act(async () => { tabs(r.root).find(t => textOf(t).includes('Session A')).props.onClick() })
  await settle(5)
  assert.equal(r.root.findByType('textarea').props.value, 'A draft must survive', 'failed send must retain A draft')
  assert.match(textOf(r.root), /synthetic A send failure/, 'A failure is shown only on A')
  await act(async () => { r.unmount() })
})

test('M5-C F08 an older reload cannot overwrite newer messages', async () => {
  const initial = makeSnapshot([makeSession('A', 'Session A', [message('old', 'assistant', 'old message')])])
  const reload = deferred()
  let snapshotCalls = 0
  handler = async (cmd, args) => {
    if (cmd === 'dsh_native_status') return status
    if (cmd === 'dsh_native_snapshot') { snapshotCalls++; if (snapshotCalls === 1) return initial; return reload.promise }
    if (cmd === 'dsh_native_fixture_send') return makeSnapshot([makeSession('A', 'Session A', [message('old', 'assistant', 'old message'), message('new', 'user', 'new message must stay')])])
    throw new Error('unexpected ' + cmd)
  }
  let r; await act(async () => { r = TestRenderer.create(React.createElement(DshFixtureDiagnostics)) }); await settle(20)
  await waitFor(() => textOf(r.root).includes('old message'), 'initial loaded')
  await act(async () => { buttons(r.root, '重新读取')[0].props.onClick() })
  await act(async () => { r.root.findByType('textarea').props.onChange({ target: { value: 'new message must stay' } }) })
  await act(async () => { buttons(r.root, '发送合成 fixture')[0].props.onClick() }); await settle(20)
  await waitFor(() => textOf(r.root).includes('new message must stay'), 'new message shown')
  await act(async () => { reload.resolve(initial) }); await settle(20)
  assert.match(textOf(r.root), /new message must stay/, 'older reload response must not restore old snapshot')
  await act(async () => { r.unmount() })
})

test('M5-C F08 vanishing active session does not fall back to the first tab or move its draft', async () => {
  const initial = makeSnapshot([makeSession('A', 'Session A', [message('a', 'assistant', 'A content')]), makeSession('B', 'Session B', [message('b', 'assistant', 'B content')])])
  const afterLoss = makeSnapshot([makeSession('B', 'Session B', [message('b', 'assistant', 'B content')])])
  let snapshotCalls = 0
  handler = async (cmd) => {
    if (cmd === 'dsh_native_status') return status
    if (cmd === 'dsh_native_snapshot') { snapshotCalls++; return snapshotCalls === 1 ? initial : afterLoss }
    throw new Error('unexpected ' + cmd)
  }
  let r; await act(async () => { r = TestRenderer.create(React.createElement(DshFixtureDiagnostics)) }); await settle(20)
  await waitFor(() => textOf(r.root).includes('A content'), 'A loaded')
  await act(async () => { r.root.findByType('textarea').props.onChange({ target: { value: 'A-only draft' } }) })
  await act(async () => { buttons(r.root, '重新读取')[0].props.onClick() }); await settle(20)
  const selected = tabs(r.root).filter(t => t.props['aria-selected'] === true)
  assert.equal(r.root.findAllByType('textarea').length, 0, 'no compose target may be synthesized after active session disappears')
  assert.equal(r.root.findAll(n => n.props && n.props.value === 'A-only draft').length, 0, 'A-only draft must not appear on another session')
  assert.equal(selected.length, 0, 'must not silently select another tab')
  await act(async () => { r.unmount() })
})

test('M5-C F08 drafts are kept per session when switching tabs', async () => {
  const initial = makeSnapshot([makeSession('A', 'Session A'), makeSession('B', 'Session B')])
  handler = async (cmd) => { if (cmd === 'dsh_native_status') return status; if (cmd === 'dsh_native_snapshot') return initial; throw new Error('unexpected ' + cmd) }
  let r; await act(async () => { r = TestRenderer.create(React.createElement(DshFixtureDiagnostics)) }); await settle(20)
  await waitFor(() => textOf(r.root).includes('Session A'), 'A loaded')
  await act(async () => { r.root.findByType('textarea').props.onChange({ target: { value: 'draft for A' } }) })
  await act(async () => { tabs(r.root).find(t => textOf(t).includes('Session B')).props.onClick() }); await settle(5)
  assert.equal(r.root.findByType('textarea').props.value, '', 'B has no draft')
  await act(async () => { tabs(r.root).find(t => textOf(t).includes('Session A')).props.onClick() }); await settle(5)
  assert.equal(r.root.findByType('textarea').props.value, 'draft for A', 'switching preserves A draft')
  await act(async () => { r.unmount() })
})
test('M5-C F07 unavailable fixture is local to DSH and offers no synthetic write action', async () => {
  handler = async (cmd) => {
    if (cmd === 'dsh_native_status') return status
    if (cmd === 'dsh_native_snapshot') return { ...makeSnapshot([]), fixtureAvailable: false, unavailableReason: 'invalid DSH native chat state: synthetic corrupt JSON' }
    throw new Error('unexpected ' + cmd)
  }
  let r; await act(async () => { r = TestRenderer.create(React.createElement(DshFixtureDiagnostics)) }); await settle(20)
  await waitFor(() => textOf(r.root).includes('DSH Native 本地 fixture 不可用'), 'local unavailable message')
  assert.match(textOf(r.root), /原始文件保持不变/)
  assert.match(textOf(r.root), /主窗口与 Codex 工作区不受影响/)
  assert.equal(buttons(r.root, '加载离线合成 fixture').length, 0, 'unavailable fixture must not expose seed button')
  assert.match(textOf(r.root), /Agent: DSH Native/, 'DSH status remains visible')
  await act(async () => { r.unmount() })
})
