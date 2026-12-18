import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule, closeComponentServer, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import {
  PREVIEW_NOTICE,
  previewModelLabel,
  previewQuotaLabel,
  previewSendGuard,
  previewSessionStateLabel,
  previewTurnStatus,
  providerStartAccessibleName,
} from '../src/nativePreviewModel.ts'

globalThis.window = globalThis
const { NativePreview } = await loadDesktopModule('/src/NativePreview.tsx')
after(closeComponentServer)

const catalog = {
  modelConfigId: 'model', effortConfigId: 'thought_level',
  models: [
    { group: '', groupName: '', value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { group: '', groupName: '', value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  ],
  efforts: [{ value: 'low', name: 'low' }, { value: 'high', name: 'high' }],
  currentModel: 'gemini-4-neon', currentEffort: 'high',
}
function agentState(label, extra = {}) {
  return {
    label, connected: false, blocked: false, reason: null, runtime: null, transport: null, hello: null,
    jobActive: null, connecting: false, lastError: null, safeToStart: true,
    autoReconnectUsed: false, manualDisconnect: false, next: null,
    install: { available: true, detail: 'synthetic install', probe: { state: 'version_drift', packageVersion: '0.3.0-rc.3' } },
    quota: { status: 'unknown', detail: 'DSH 无已核验额度接口', buckets: [] },
    ...extra,
  }
}
function snapshot(sessions = [], dsh = {}, agy = {}) {
  return {
    schema: 1, mode: 'persistent-preview', productionAdmission: false, autoDispatch: false, strongIsolation: false,
    stopConfirmed: false, storeError: null,
    agents: { dsh: agentState('DeepSeek Harness', dsh), antigravity: agentState('Antigravity', agy) },
    sessions,
  }
}
function makeSession(extra = {}) {
  return {
    id: 'dsh-s1', agent: 'dsh', title: 'DeepSeek Harness 会话 1', nativeSessionId: 'native-dsh-1', cwd: 'C:/fixture/workspace',
    createdAt: 1, model: 'gemini-4-neon', effort: 'high', config: catalog, open: true, present: true, locked: false, history: [], ...extra,
  }
}
const codex = { phase: '已连接', connected: true, model: 'gpt-fixture', effort: 'high', sessions: 2, turns: 3 }
const settle = async (ms = 0) => { await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) }) }
async function waitFor(check, label) { for (let i = 0; i < 160; i++) { if (check()) return; await settle(5) } assert.fail('timeout ' + label) }
const buttons = (root, needle) => root.findAll(node => node.type === 'button' && textOf(node).includes(needle))
const tabs = root => root.findAll(node => node.props && node.props.role === 'tab')

test('Native Preview model helpers stay honest about locks, quota and send guards', () => {
  assert.match(PREVIEW_NOTICE, /自动初始化/)
  assert.match(PREVIEW_NOTICE, /有限重连一次/)
  assert.match(PREVIEW_NOTICE, /不继承生产准入/)
  assert.match(PREVIEW_NOTICE, /include-default-customizations=false/)
  assert.match(PREVIEW_NOTICE, /额度读取保持禁用/)
  assert.equal(previewModelLabel(catalog.models[0]), 'Gemini 4 Neon')
  assert.equal(previewQuotaLabel({ status: 'unknown', buckets: [] }), 'UNKNOWN · 无已核验接口')
  const completed = { request: 'r1', prompt: 'hi', state: 'completed', cancelRegistered: false, reconciled: false,
    outcome: { runtimeId: 'rt', sessionId: 's', requestId: 'r1', jsonRpcId: 2, text: 'ok', messageId: 'm', stopReason: 'end_turn', businessResult: 'text', usageUpdates: [], textChunks: 1, permissionRequested: false, stopConfirmed: false } }
  assert.equal(previewTurnStatus(completed), '文本回复 · end_turn · 已保存')
  assert.equal(previewTurnStatus({ ...completed, state: 'unknown', outcome: null, reconciled: true }), 'UNKNOWN · 已人工核对（不代表成功或停止）')
  assert.equal(previewSessionStateLabel(makeSession({ open: false, present: true })), '待恢复')
  assert.equal(previewSessionStateLabel(makeSession({ locked: true })), 'UNKNOWN 锁')
  const base = snapshot()
  assert.match(previewSendGuard(base, 'dsh', null, 'hi'), /先连接/)
  const connected = snapshot([makeSession()], { connected: true, runtime: 'rt', transport: 'tr', next: 'rt-1' })
  assert.equal(previewSendGuard(connected, 'dsh', connected.sessions[0], 'hi'), null)
  assert.match(previewSendGuard(connected, 'dsh', { ...connected.sessions[0], locked: true }, 'hi'), /UNKNOWN/)
  assert.match(previewSendGuard(connected, 'dsh', { ...connected.sessions[0], open: false }, 'hi'), /尚未打开/)
  assert.match(previewSendGuard(connected, 'dsh', connected.sessions[0], ''), /请输入文本/)
})

test('NativePreview mounts hidden-safe, requests AutoStart once and keeps an honest disconnected tab when no agent is safe', async () => {
  let opened = false
  let current = snapshot([], {}, { safeToStart: false })
  const ops = []
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    async invoke(command, args) {
      assert.equal(command, 'native_preview_request')
      ops.push(args.request.op)
      return current
    },
  }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(NativePreview, { codex, onOpenCodex: () => { opened = true } })) })
  await waitFor(() => tabs(r.root).length === 3 && ops.includes('autoStart'), 'three agent tabs and AutoStart')
  assert.deepEqual(ops.slice(0, 2), ['status', 'autoStart'])
  assert.match(textOf(r.root), /Native Preview · 三 Agent 通用工作台/)
  assert.match(textOf(r.root), /PERSISTENT PREVIEW/)
  assert.match(textOf(r.root), /持久连接：自动初始化/)
  assert.match(textOf(r.root), /Codex Native · 现有连接/)
  await act(async () => { buttons(r.root, '前往 Codex 原生会话')[0].props.onClick() })
  assert.equal(opened, true)
  await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('DeepSeek Harness')).props.onClick() })
  await settle(5)
  assert.match(textOf(r.root), /持久连接 Preview/)
  assert.match(textOf(r.root), /未连接/)
  assert.equal(buttons(r.root, '连接 DeepSeek Harness')[0].props.disabled, false)
  await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('Antigravity')).props.onClick() })
  await settle(5)
  assert.match(textOf(r.root), /安全启动条件未满足/)
  assert.equal(buttons(r.root, '连接 Antigravity')[0].props.disabled, true, 'unsafe AGY must not be manually connectable either')
  assert.equal(buttons(r.root, '新建会话')[0].props.disabled, true)
  await act(async () => { r.unmount() })
})

test('NativePreview streams validated deltas, edits dynamic model and sends the snapshot request identity', async () => {
  let current = snapshot()
  let channel
  let finish
  const calls = []
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    async invoke(command, args) {
      assert.equal(command, 'native_preview_request')
      const request = args.request
      calls.push(request)
      if (request.op === 'status' || request.op === 'autoStart') return current
      if (request.op === 'connect') {
        assert.equal(request.agent, 'dsh')
        current = snapshot([], { connected: true, runtime: 'rt-dsh-1', transport: 'tr-1', next: 'rt-dsh-1-1', hello: { protocolVersion: 1, agentName: 'deepseek-harness-acp', agentVersion: '0.3.0-rc.3', sessionList: true, sessionResume: true, sessionClose: true } })
        return current
      }
      if (request.op === 'new') {
        current = snapshot([makeSession()], current.agents.dsh, current.agents.antigravity)
        return current
      }
      if (request.op === 'select') {
        assert.equal(request.key, 'model')
        assert.equal(request.value, 'gemini-4-carbon')
        current = snapshot([makeSession({ model: 'gemini-4-carbon', config: { ...catalog, currentModel: 'gemini-4-carbon' } })], current.agents.dsh, current.agents.antigravity)
        return current
      }
      if (request.op === 'send') {
        assert.equal(request.request, 'rt-dsh-1-1')
        assert.equal(request.text, 'hello preview')
        channel = args.events
        return new Promise(resolve => { finish = resolve })
      }
      throw new Error('unexpected ' + JSON.stringify(request))
    },
  }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(NativePreview, { codex, onOpenCodex: () => {} })) })
  await waitFor(() => tabs(r.root).length === 3, 'tabs')
  await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('DeepSeek Harness')).props.onClick() })
  await settle(5)
  await act(async () => { buttons(r.root, '连接 DeepSeek Harness')[0].props.onClick() })
  await waitFor(() => buttons(r.root, '新建会话')[0].props.disabled === false, 'connected')
  await act(async () => { buttons(r.root, '新建会话')[0].props.onClick() })
  await waitFor(() => r.root.findAllByType('select').length === 2, 'dynamic config selectors')
  const modelSelect = r.root.findAllByType('select')[0]
  assert.equal(modelSelect.props.value, 'gemini-4-neon')
  await act(async () => { modelSelect.props.onChange({ target: { value: 'gemini-4-carbon' } }) })
  await waitFor(() => r.root.findAllByType('select')[0].props.value === 'gemini-4-carbon', 'model changed')
  assert.equal(calls.filter(call => call.op === 'select').length, 1)

  const textarea = r.root.findByType('textarea')
  await act(async () => { textarea.props.onChange({ target: { value: 'hello preview' } }) })
  await act(async () => { buttons(r.root, '发送消息')[0].props.onClick() })
  assert.ok(buttons(r.root, '发送消息')[0].props.disabled, 'send disabled while in flight')
  const push = event => channel.onmessage({ agent: 'dsh', runtime: 'rt-dsh-1', transport: 'tr-1', session: 'dsh-s1', nativeSession: 'native-dsh-1', request: 'rt-dsh-1-1', message: 'm1', ...event })
  await act(async () => {
    push({ transport: 'old', sequence: 1, kind: 'delta', payload: 'bad transport' })
    push({ session: 'other', sequence: 1, kind: 'delta', payload: 'bad session' })
    push({ request: 'other', sequence: 1, kind: 'delta', payload: 'bad request' })
    push({ sequence: 1, kind: 'delta', payload: 'Hello ' })
    push({ sequence: 3, kind: 'delta', payload: 'wrong sequence' })
  })
  assert.match(textOf(r.root), /Hello /)
  assert.doesNotMatch(textOf(r.root), /bad transport|bad session|bad request|wrong sequence/)
  await act(async () => { push({ sequence: 2, kind: 'delta', payload: 'world' }) })
  assert.match(textOf(r.root), /Hello world/)
  const history = [{ request: 'rt-dsh-1-1', prompt: 'hello preview', state: 'completed', cancelRegistered: false, reconciled: false,
    outcome: { runtimeId: 'rt-dsh-1', sessionId: 'native-dsh-1', requestId: 'rt-dsh-1-1', jsonRpcId: 3, text: 'Hello world', messageId: 'm1', stopReason: 'end_turn', businessResult: 'text', usageUpdates: [{ used: 8, size: 2048 }], textChunks: 2, permissionRequested: false, stopConfirmed: false } }]
  const next = snapshot([makeSession({ history })], { ...current.agents.dsh, next: 'rt-dsh-1-2' }, current.agents.antigravity)
  await act(async () => { finish(next) })
  await waitFor(() => textOf(r.root).includes('文本回复 · end_turn · 已保存'), 'committed history')
  assert.ok(textOf(r.root).includes('ACP usage_update: used 8 / size 2048'))
  assert.equal(r.root.findByType('textarea').props.value, '', 'successful send clears the draft')
  await act(async () => { r.unmount() })
})

test('NativePreview shows a blocked connection, refuses auto retry and exposes reconcile only after reconnect', async () => {
  const locked = makeSession({ open: false, locked: true, history: [{ request: 'r0', prompt: 'x', state: 'unknown', outcome: null, cancelRegistered: true, reconciled: false }] })
  let current = snapshot([locked], { connected: true, blocked: true, runtime: 'rt', transport: 'tr', next: null, reason: 'ACP 连接已中断 · UNKNOWN' })
  globalThis.__TAURI_INTERNALS__ = { transformCallback: () => 1, async invoke() { return current } }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(NativePreview, { codex, onOpenCodex: () => {} })) })
  await waitFor(() => tabs(r.root).length === 3, 'tabs')
  await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('DeepSeek Harness')).props.onClick() })
  await waitFor(() => textOf(r.root).includes('UNKNOWN 锁'), 'locked session tab')
  assert.match(textOf(r.root), /连接已锁定/)
  assert.ok(buttons(r.root, '断开 DeepSeek Harness')[0].props.disabled === false)
  assert.equal(buttons(r.root, '只读核对并解除本地锁')[0].props.disabled, true)
  assert.equal(buttons(r.root, '发送消息')[0].props.disabled, true)
  assert.match(textOf(r.root), new RegExp(PREVIEW_NOTICE.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await act(async () => { r.unmount() })
})

test('NativePreview duplicate mount (StrictMode) requests AutoStart once and never duplicates a connection', async () => {
  let statusCalls = 0
  let autoStartCalls = 0
  let connectCalls = 0
  let current = snapshot()
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    async invoke(command, args) {
      assert.equal(command, 'native_preview_request')
      const op = args.request.op
      if (op === 'status') { statusCalls += 1; return current }
      if (op === 'autoStart') { autoStartCalls += 1; return current }
      if (op === 'connect') { connectCalls += 1; return current }
      throw new Error('unexpected ' + op)
    },
  }
  let r
  await act(async () => {
    r = TestRenderer.create(React.createElement(React.StrictMode, null, React.createElement(NativePreview, { codex, onOpenCodex: () => {} })))
  })
  await waitFor(() => autoStartCalls >= 1, 'autoStart after duplicate mount')
  await settle(25)
  assert.equal(autoStartCalls, 1, 'duplicate React mount must not issue a second AutoStart')
  assert.equal(connectCalls, 0, 'duplicate mount must not start a provider connection')
  assert.ok(statusCalls >= 1)
  await act(async () => { r.unmount() })
})

test('NativePreview unmounted before boot resolves performs no AutoStart and no late state update', async () => {
  let resolveStatus
  let statusCalls = 0
  let autoStartCalls = 0
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    invoke(command, args) {
      assert.equal(command, 'native_preview_request')
      const op = args.request.op
      if (op === 'status') {
        statusCalls += 1
        return new Promise(resolve => { resolveStatus = resolve })
      }
      autoStartCalls += 1
      return Promise.resolve(snapshot())
    },
  }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(NativePreview, { codex, onOpenCodex: () => {} })) })
  await waitFor(() => statusCalls === 1, 'boot status request')
  await act(async () => { r.unmount() })
  await act(async () => { resolveStatus(snapshot()); await new Promise(resolve => setTimeout(resolve, 15)) })
  assert.equal(autoStartCalls, 0, 'unmount before boot resolves must not issue AutoStart')
})

test('NativePreview no-provider GUI mode shows zero starts and disables provider starts', async () => {
  let connects = 0
  let quotaCalls = 0
  const current = {
    ...snapshot([], { lastError: '无 Provider GUI 测试模式：已禁用自动初始化（LIBRAVION_GUI_NO_PROVIDER=1）' }, { lastError: '无 Provider GUI 测试模式：已禁用自动初始化（LIBRAVION_GUI_NO_PROVIDER=1）' }),
    noProviderMode: true,
    providerStarts: { codex: 0, dsh: 0, antigravity: 0, agyUsage: 0 },
  }
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    async invoke(command, args) {
      assert.equal(command, 'native_preview_request')
      if (args.request.op === 'connect') connects += 1
      if (args.request.op === 'quota') quotaCalls += 1
      return current
    },
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(NativePreview, { codex, onOpenCodex: () => {} })) })
    await waitFor(() => textOf(r.root).includes('无 Provider GUI 测试模式'), 'no-provider banner')
    for (const [id, label] of [
      ['provider-starts-codex', 'Codex'],
      ['provider-starts-dsh', 'DSH'],
      ['provider-starts-antigravity', 'AGY'],
      ['provider-starts-agy-usage', 'AGY Usage'],
    ]) {
      const control = r.root.findAll(node => node.props?.id === id)[0]
      assert.ok(control, id)
      assert.equal(control.props.role, 'status')
      assert.equal(control.props['aria-label'], `${label} 启动次数 0`)
    }
    assert.equal(providerStartAccessibleName('Codex', undefined), 'Codex 启动次数 缺失')
    assert.equal(providerStartAccessibleName('AGY Usage', null), 'AGY Usage 启动次数 缺失')
    assert.doesNotMatch(providerStartAccessibleName('DSH', undefined), /0/)
    await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('DeepSeek Harness')).props.onClick() })
    await settle(5)
    assert.match(textOf(r.root), /本宿启动次数 0/)
    const connectButton = buttons(r.root, '连接 DeepSeek Harness')[0]
    assert.ok(connectButton, 'connect button for no-provider DSH tab')
    assert.equal(connectButton.props.disabled, true, 'no-provider mode must disable preview connects')
    // Stable identifier for GUI automation: aria-label/id do not follow the visible connect/reconnect text.
    assert.equal(connectButton.props['aria-label'], '连接 DeepSeek Harness')
    assert.equal(connectButton.props.id, 'preview-connect-dsh')
    assert.match(textOf(connectButton), /重新连接 DeepSeek Harness/)
    assert.equal(connects, 0, 'no-provider mode must never send a preview connect')
    assert.equal(buttons(r.root, '读取只读额度')[0].props.disabled, true, 'no-provider mode disables quota controls')
    await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('Antigravity')).props.onClick() })
    await settle(5)
    const agyQuota = buttons(r.root, '读取只读额度')[0]
    assert.ok(agyQuota, 'AGY quota button')
    assert.equal(agyQuota.props.disabled, true, 'no-provider mode must disable the AGY read-only quota entry')
    assert.match(textOf(r.root), /已禁用只读额度查询/)
    assert.match(textOf(r.root), /启动 AGY usage CLI 前拒绝/)
    assert.equal(quotaCalls, 0, 'no-provider mode must never invoke a quota request')
  } finally {
    await act(async () => { r?.unmount() })
  }
})

test('AGY usage stays disabled after session isolation and does not send a quota request', async () => {
  let quotaCalls = 0
  const current = snapshot([], { safeToStart: true }, {
    safeToStart: true,
    install: { available: true, quotaAllowed: false, isolation: { proven: true, safe: true, quotaAllowed: false } },
  })
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    async invoke(_command, args) {
      if (args.request.op === 'quota') quotaCalls += 1
      return current
    },
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(NativePreview, { codex, onOpenCodex: () => {} })) })
    await waitFor(() => tabs(r.root).length > 0, 'preview tabs')
    await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('DeepSeek Harness')).props.onClick() })
    await settle(5)
    assert.equal(buttons(r.root, '读取只读额度')[0].props.disabled, false, 'DSH quota stays available while AGY is blocked')
    await act(async () => { tabs(r.root).find(tab => textOf(tab).includes('Antigravity')).props.onClick() })
    await settle(5)
    const agyQuota = buttons(r.root, '读取只读额度')[0]
    assert.equal(agyQuota.props.disabled, true)
    assert.match(textOf(r.root), /不会启动 agy usage/)
    assert.equal(quotaCalls, 0)
  } finally {
    await act(async () => { r?.unmount() })
  }
})