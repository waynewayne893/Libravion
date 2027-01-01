import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
const events = new EventTarget()
for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[key] = events[key].bind(events)
let requests = []
let screen
let probe
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (op, args) => {
    requests.push([op, args])
    if (op === 'provider_request') return true
    if (op === 'desktop_environment') return probe()
    throw new Error('unexpected IPC')
  },
}
const { NativeInstallGuide, installationState } = await loadDesktopModule('/src/NativeInstallGuide.tsx')
after(closeComponentServer)
afterEach(async () => {
  if (screen) await act(async () => screen.unmount())
  requests = []
  screen = undefined
})
const click = name => act(async () => buttonByText(screen.root, name).props.onClick())
const render = async (onDetected = async () => {}, options = {}) => {
  await act(async () => {
    screen = TestRenderer.create(React.createElement(NativeInstallGuide, { mac: true, busy: false, onDetected, ...options }))
  })
  await click('安装与修复本机 Agent')
}
const report = row => ({ offline: false, tools: { agents: [{ id: 'codex', ...row }] } })

test('neither IDE-only, ambiguous, nor malformed data reports an installed CLI', () => {
  assert.equal(installationState('codex', report({ cli: false, app: true }), true), 'desktop')
  assert.equal(installationState('codex', report({ cli: true, candidateCount: 2 }), true), 'multiple')
  assert.equal(installationState('codex', report({ cli: true, candidateCount: 0 }), true), 'unknown')
  assert.equal(installationState('codex', { offline: true, package: 'verified' }, true), 'unknown')
  for (const [id, key] of [['deepseek-harness', 'dsh'], ['minimax-code', 'minimaxCode'], ['grok-build', 'grokBuild'], ['antigravity', 'antigravity'], ['codex', 'codex']]) {
    const windows = { offline: false, platform: 'windows', [key]: { available: true, path: 'PRIVATE' } }
    assert.equal(installationState(id, windows, false), 'candidate')
    windows[key].ambiguous = true
    assert.equal(installationState(id, windows, false), 'multiple')
    windows[key] = { available: false }
    assert.equal(installationState(id, windows, false), 'missing')
  }
})

test('official handoff is opt-in, bounded to one product, and refreshes on return without a login', async () => {
  let refreshed = 0
  await render(async () => { refreshed++ })
  assert.deepEqual(requests, [])
  probe = () => report({ cli: true })
  await click('打开官方安装说明')
  assert.deepEqual(requests, [['provider_request', { request: { provider: 'codex', action: { op: 'openInstallGuide' } } }]])
  await act(async () => { events.dispatchEvent(new Event('focus')) })
  assert.equal(refreshed, 1)
  assert.equal(requests[1][0], 'desktop_environment')
  assert.match(textOf(screen.root), /候选程序/)
  assert.doesNotMatch(textOf(screen.root), /安装成功|登录成功/)
})

test('abandoning detection drops a late answer and retry never opens a browser', async () => {
  let resolve
  let refreshed = 0
  probe = () => new Promise(r => { resolve = r })
  await render(async () => { refreshed++ })
  await click('重新检测安装')
  await click('停止检测')
  await act(async () => resolve(report({ cli: true })))
  assert.equal(refreshed, 0)
  assert.match(textOf(screen.root), /已停止检测/)
  probe = () => { throw new Error('PRIVATE') }
  await click('重新检测安装')
  assert.match(textOf(screen.root), /重试/)
  assert.doesNotMatch(textOf(screen.root), /PRIVATE/)
  probe = () => report({ cli: true })
  await click('重新检测安装')
  assert.equal(refreshed, 1)
  assert.ok(requests.every(([op]) => op === 'desktop_environment'))
})

test('a stalled inventory times out and cannot overwrite a later successful check', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let resolve
  let refreshed = 0
  probe = () => new Promise(r => { resolve = r })
  await render(async () => { refreshed++ })
  await click('重新检测安装')
  await act(async () => { t.mock.timers.tick(30_000) })
  assert.match(textOf(screen.root), /检测超时/)
  assert.equal(refreshed, 0)
  probe = () => report({ cli: true })
  await click('重新检测安装')
  await act(async () => { resolve(report({ cli: false, app: false })) })
  assert.match(textOf(screen.root), /候选程序/)
  assert.equal(refreshed, 1)
  assert.deepEqual(requests.map(([op]) => op), ['desktop_environment', 'desktop_environment'])
})

test('Windows browser return rechecks only Codex and stops a stalled binding check before ACP refresh', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  let complete
  let refreshed = 0
  probe = () => ({ offline: false, platform: 'windows', codex: { available: true }, antigravity: { available: true } })
  await render(async () => { refreshed++ }, {
    mac: false,
    onCodexInstallDetected: (signal, candidate) => {
      calls.push({ signal, candidate })
      return new Promise(resolve => { complete = resolve })
    },
  })
  await click('打开官方安装说明')
  assert.equal(calls.length, 0)
  await act(async () => { events.dispatchEvent(new Event('focus')) })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].candidate, true)
  await act(async () => { t.mock.timers.tick(20_001) })
  assert.equal(calls[0].signal.aborted, true)
  assert.match(textOf(screen.root), /核对 Codex 程序超时/)
  await act(async () => { complete() })
  assert.equal(refreshed, 0)
  await act(async () => { screen.root.findByType('select').props.onChange({ target: { value: 'antigravity' } }) })
  await click('重新检测安装')
  assert.equal(calls.length, 1)
  assert.equal(refreshed, 1)
  assert.match(textOf(screen.root), /候选程序/)
  assert.deepEqual(requests.map(([op]) => op), ['provider_request', 'desktop_environment', 'desktop_environment'])
})

test('Windows rechecks removed and ambiguous programs but skips restricted or unknown inventories', async () => {
  const calls = []
  let row
  probe = () => row
  await render(async () => {}, {
    mac: false, onCodexInstallDetected: async (_signal, candidate) => { calls.push(candidate) },
  })
  for (const value of [
    { offline: true, platform: 'windows', codex: { available: true } },
    { offline: false, platform: 'windows' },
    { offline: false, platform: 'windows', codex: { available: false } },
    { offline: false, platform: 'windows', codex: { available: false, ambiguous: true } },
  ]) {
    row = value
    await click('重新检测安装')
  }
  assert.deepEqual(calls, [false, false])
  assert.match(textOf(screen.root), /多个候选程序/)
  assert.ok(requests.every(([op]) => op === 'desktop_environment'))
})
