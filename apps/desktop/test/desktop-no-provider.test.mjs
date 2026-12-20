import { test, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, buttonByText, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.innerWidth = 1280
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}
globalThis.document = { documentElement: { dataset: {} }, title: '' }

let connectCalls = 0
let disconnectCalls = 0
let sendCalls = 0
let adapterCalls = 0
const previewCalls = []
const commandCalls = []
function previewAgent(label) {
  return {
    label, connected: false, blocked: false, reason: null, runtime: null, transport: null, hello: null,
    jobActive: null, connecting: false, startAttempts: 0,
    lastError: '无 Provider GUI 测试模式：已禁用自动初始化（LIBRAVION_GUI_NO_PROVIDER=1）',
    safeToStart: false, autoReconnectUsed: false, manualDisconnect: false, next: null,
    install: { available: true, detail: 'test' },
    quota: { status: 'unknown', detail: '', buckets: [] },
  }
}
const previewSnapshot = () => ({
  schema: 1, mode: 'persistent-preview', autoStartDone: true, closed: false, noProviderMode: true,
  providerStarts: { codex: 0, dsh: 0, antigravity: 0, agyUsage: 0 },
  productionAdmission: false, autoDispatch: false, strongIsolation: false, stopConfirmed: false, storeError: null,
  agents: { dsh: previewAgent('DeepSeek Harness'), antigravity: previewAgent('Antigravity') },
  sessions: [],
})

globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    commandCalls.push(cmd)
    if (cmd === 'workspace') return { projects: [], sessions: [], resources: [], project: null, session: null, turns: [] }
    if (cmd === 'harness_capabilities') {
      return {
        version: 1,
        profiles: [
          { profile: 'chatOnly', available: true },
          { profile: 'engineeringReadOnly', available: false },
          { profile: 'controlledWorkspaceWrite', available: false },
          { profile: 'controlledToolExecution', available: false },
        ],
        nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
        cancelActiveTurn: true, strictMediumVerified: false,
      }
    }
    if (cmd === 'adapter') { adapterCalls += 1; return { executable: 'C:/fixture/codex.exe', warning: null, blocked: false } }
    if (cmd === 'google_identity_status') return { status: 'offline' }
    if (cmd === 'gui_test_mode') return { noProvider: true, starts: { codex: 0, dsh: 0, antigravity: 0, agyUsage: 0 } }
    if (cmd === 'connect') { connectCalls += 1; return { runtimeId: 'rt-should-not-exist', epoch: 1, models: [] } }
    if (cmd === 'disconnect') { disconnectCalls += 1; return null }
    if (cmd === 'send_text') { sendCalls += 1; return null }
    if (cmd === 'native_preview_request') { previewCalls.push(args.request.op); return previewSnapshot() }
    throw new Error('unhandled Tauri command in no-provider Desktop test: ' + cmd)
  },
  transformCallback: () => 1,
  unregisterCallback: () => {},
}

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
after(closeComponentServer)

let mounted = null
afterEach(async () => {
  if (mounted) {
    await act(async () => { mounted.unmount() })
    mounted = null
  }
})

async function tick(ms = 10) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}
async function waitFor(predicate, label) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return
    await tick(10)
  }
  assert.fail('timed out waiting for ' + label)
}

test('Alpha.2 no-provider GUI mode: Codex auto-init is skipped and the host start counters stay zero', async () => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {}, focus() {} }),
    })
  })
  mounted = renderer
  await waitFor(() => commandCalls.includes('gui_test_mode'), 'Desktop must ask the host for the unified switch')
  await tick(80)
  assert.equal(connectCalls, 0, 'Codex must not be auto-initialized in no-provider mode')
  assert.equal(sendCalls, 0)
  assert.equal(disconnectCalls, 0)
  assert.equal(adapterCalls >= 1, true)
  await waitFor(() => previewCalls.includes('autoStart'), 'host auto start call')
  assert.equal(previewCalls.includes('connect'), false, 'no provider connect in no-provider mode')

  // The Alpha.1 manual connect button is gone from the default interface.
  assert.equal(
    renderer.root.findAll(node => node.type === 'button' && textOf(node).includes('连接 Codex')).length,
    0,
  )

  // The developer diagnostics keep the no-provider note and the start counters.
  const settings = renderer.root.findAll(
    node => node.type === 'button' && node.props.id === 'agent-dock-profile',
  )[0]
  assert.ok(settings, 'settings entry')
  await act(async () => { settings.props.onClick() })
  const profile = renderer.root.findByProps({ id: 'agent-dock-profile-panel' })
  assert.match(textOf(profile), /离线验收模式已禁用登录/)
  assert.ok(!profile.findAllByType('button').some(node => textOf(node).includes('使用 Google 登录')))
  assert.equal(commandCalls.includes('google_identity_start'), false)
  await act(async () => { renderer.root.findByProps({ id: 'agent-dock-profile-panel' }).findByType('button').props.onClick() })
  await tick(20)
  await act(async () => { buttonByText(renderer.root, '诊断（开发者）').props.onClick() })
  await tick(30)
  assert.match(textOf(renderer.root), /无 Provider GUI 测试模式：已禁止 Codex 自动初始化/)
  assert.match(textOf(renderer.root), /Provider 启动次数/)
  assert.match(textOf(renderer.root), /codex=0/)
  assert.match(textOf(renderer.root), /dsh=0/)
  assert.match(textOf(renderer.root), /antigravity=0/)
  assert.equal(connectCalls, 0, 'switching views must not start Codex in no-provider mode')
  assert.equal(previewCalls.includes('connect'), false)
})
