import { test, after } from 'node:test'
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

test('Unified no-provider GUI mode: Codex auto-init is skipped and DSH/AGY start counts stay zero', async () => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  await waitFor(() => textOf(renderer.root).includes('无 Provider GUI 测试模式：已禁止 Codex 自动初始化'), 'no-provider workspace note')
  await tick(80)
  assert.ok(commandCalls.includes('gui_test_mode'), 'Desktop must ask the host for the unified switch')
  assert.equal(connectCalls, 0, 'Codex must not be auto-initialized in no-provider mode')
  assert.equal(sendCalls, 0)
  assert.equal(disconnectCalls, 0)
  assert.equal(adapterCalls >= 1, true)
  await waitFor(() => previewCalls.includes('autoStart'), 'hidden NativePreview AutoStart call')
  assert.equal(previewCalls.includes('connect'), false, 'no Preview provider connect in no-provider mode')
  assert.equal(buttonByText(renderer.root, '连接 Codex').props.disabled, true, 'Codex connect entry is disabled')
  await act(async () => { buttonByText(renderer.root, 'Native Preview').props.onClick() })
  await tick(20)
  assert.match(textOf(renderer.root), /无 Provider GUI 测试模式/)
  for (const id of ['provider-starts-codex', 'provider-starts-dsh', 'provider-starts-antigravity', 'provider-starts-agy-usage']) {
    const control = renderer.root.findAll(node => node.props?.id === id)[0]
    assert.ok(control, id)
    assert.match(control.props['aria-label'], /启动次数 0$/)
    assert.doesNotMatch(control.props['aria-label'], /缺失/)
  }
  assert.equal(connectCalls, 0, 'switching views must not start Codex in no-provider mode')
  assert.equal(previewCalls.includes('connect'), false)
  await act(async () => { renderer.unmount() })
})
