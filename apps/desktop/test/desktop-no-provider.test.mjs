import { transportFixture } from './providerFixture.mjs'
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
    ;[cmd, args] = transportFixture(cmd, args)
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
    if (cmd === 'provider_access') return { noProvider: true, starts: { codex: 0, dsh: 0, antigravity: 0, agyUsage: 0 } }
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
  await waitFor(() => commandCalls.includes('provider_access'), 'Desktop must ask the host for the unified switch')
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
  await act(async () => { renderer.root.findByProps({ id: 'agent-dock-profile-panel' }).findByProps({ 'aria-label': '设置' }).props.onClick() })
  await tick(20)
  await act(async () => { buttonByText(renderer.root, '高级诊断').props.onClick() })
  await tick(30)
  assert.match(textOf(renderer.root), /无 Provider GUI 测试模式：已禁止 Codex 自动初始化/)
  assert.match(textOf(renderer.root), /Provider 启动次数/)
  assert.match(textOf(renderer.root), /codex=0/)
  assert.match(textOf(renderer.root), /dsh=0/)
  assert.match(textOf(renderer.root), /antigravity=0/)
  assert.equal(connectCalls, 0, 'switching views must not start Codex in no-provider mode')
  assert.equal(previewCalls.includes('connect'), false)
})

for (const mode of ['offline', 'unknown', 'isolated', 'unavailable']) {
  test('historical agent controls respect the host gate without discarding drafts: ' + mode, async () => {
    const api = globalThis.__TAURI_INTERNALS__
    const invoke = api.invoke
    const observed = []
    const snapshot = previewSnapshot()
    snapshot.noProviderMode = mode === 'offline'
    const connected = mode !== 'unavailable'
    Object.assign(snapshot.agents.dsh, {
      connected, blocked: mode === 'isolated', safeToStart: mode !== 'unavailable',
      next: 'fixture-next', runtime: 'rt', transport: 'acp',
    })
    const session = {
      agent: 'dsh', id: 'locked', nativeSessionId: 'native-1', title: 'History one',
      model: 'ds', effort: 'high', locked: true, open: false, present: true,
      history: [{ request: 'old', prompt: 'old input', state: 'unknown', outcome: null }],
      config: {
        currentModel: 'ds', currentEffort: 'high', modelConfigId: 'model', effortConfigId: 'effort',
        models: [{ group: 'ds', groupName: 'DS', value: 'ds', name: 'DS' }],
        efforts: [{ value: 'high', name: 'High' }],
      },
    }
    snapshot.sessions.push(session, { ...session, id: 'editable', title: 'History two',
      nativeSessionId: 'native-2', open: true, locked: false, history: [] })
    api.invoke = async (cmd, args) => {
      ;[cmd, args] = transportFixture(cmd, args)
      if (cmd === 'provider_access') {
        if (mode === 'unknown') throw Error('missing mode')
        return { noProvider: snapshot.noProviderMode }
      }
      if (cmd === 'adapter') return { executable: null, warning: null, blocked: true }
      if (cmd === 'native_preview_request') {
        observed.push(args.request.op)
        return snapshot
      }
      if (['connect', 'send_text', 'google_identity_start'].includes(cmd)) observed.push(cmd)
      return invoke(cmd, args)
    }
    try {
      storage.clear()
      await act(async () => {
        mounted = TestRenderer.create(React.createElement(Desktop), {
          createNodeMock: () => ({ scrollIntoView() {}, focus() {} }),
        })
      })
      const root = mounted.root
      const click = name => act(async () => { buttonByText(root, name).props.onClick() })
      const input = () => root.findAllByType('textarea')[0].props
      await click('History one')
      await act(async () => { input().onChange({ target: { value: 'draft one' } }) })
      const checks = ['恢复原会话', '只读核对结果', '发送']
      if (mode !== 'isolated') checks.push(connected ? '断开 DeepSeek' : '连接 DeepSeek')
      for (const name of checks) {
        assert.equal(buttonByText(root, name).props.disabled, true, name)
        // Even calling the handler directly must not reach IPC.
        await click(name)
      }
      const picker = root.findAllByProps({ id: 'session-model' })[0]
      if (mode === 'unknown') {
        assert.ok(picker)
        assert.equal(picker.props.disabled, true)
      } else {
        // FE-04: when native capability discovery returns zero models, hide the decoy select.
        assert.equal(picker, undefined)
      }
      await click('History two')
      await act(async () => { input().onChange({ target: { value: 'draft two' } }) })
      assert.equal(buttonByText(root, '发送').props.disabled, true)
      const secondPicker = root.findAllByProps({ id: 'session-model' })[0]
      if (mode === 'unknown') assert.equal(secondPicker?.props.disabled, true)
      else assert.equal(secondPicker, undefined)
      await click('发送')
      await click('History one')
      assert.equal(input().value, 'draft one')
      assert.deepEqual(observed.filter(op => !['autoStart', 'status'].includes(op)), [])
    } finally {
      api.invoke = invoke
      storage.clear()
    }
  })
}

test('mounted Mac image clearly scopes the session and never offers personal folders or update discovery', async () => {
  const { ProjectFolderCard } = await loadDesktopModule('/src/ProjectFolderCard.tsx')
  const { UpdateAvailabilityConnected } = await loadDesktopModule('/src/SoftwareUpdateConnected.tsx')
  const start = commandCalls.length
  window.__LIBRAVION_MAC__ = true
  window.__LIBRAVION_IMAGE_PREVIEW__ = true
  try {
    await act(async () => {
      mounted = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(Desktop),
        React.createElement(ProjectFolderCard, { projectId: 2 }),
        React.createElement(UpdateAvailabilityConnected)), {
        createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {}, focus() {} }),
      })
    })
    await tick(40)
    const text = textOf(mounted.root)
    assert.match(text, /离线预览/)
    assert.match(text, /退出后不保留本次内容/)
    assert.match(text, /预览时无法关联本地目录/)
    const folder = mounted.root.findByProps({ 'aria-label': '项目本地文件夹' })
    assert.equal(folder.findAllByType('button').length, 0)
    assert.equal(mounted.root.findAllByType('button').filter(button =>
      /更换文件夹|选择文件夹/.test(textOf(button))).length, 0)
    assert.deepEqual(commandCalls.slice(start).filter(name =>
      /^(updater_|read_project_folder|pick_project_folder|connect$|send_text$)/.test(name)), [])
  } finally {
    delete window.__LIBRAVION_IMAGE_PREVIEW__
    delete window.__LIBRAVION_MAC__
  }
})
