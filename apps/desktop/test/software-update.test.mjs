import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  closeComponentServer,
  loadDesktopModule,
  textOf,
  React,
  TestRenderer,
  act,
} from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.dispatchEvent = () => true
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}

const { SoftwareUpdatePanel, UpdateAvailabilityNotice } = await loadDesktopModule('/src/SoftwareUpdate.tsx')
after(closeComponentServer)

const SHA = 'a'.repeat(40)
const DIGEST = 'b'.repeat(64)

function baseStatus(overrides = {}) {
  return {
    schemaVersion: 1,
    currentVersion: '0.2.0-preview.1',
    currentCommit: SHA,
    channel: 'preview',
    signingConfigured: true,
    rollback: { available: false, targetVersion: null },
    lastOutcome: null,
    updating: false,
    warning: null,
    activeTasks: [],
    ...overrides,
  }
}

function updateInfo(overrides = {}) {
  return {
    version: '0.3.0-preview.1',
    channel: 'preview',
    commit: 'c'.repeat(40),
    notes: '修复同步问题\n保留全部会话与项目。',
    publishedAt: '2026-12-20T08:00:00Z',
    schemaVersion: 9,
    persistenceVersion: 1,
    sha256: DIGEST,
    ...overrides,
  }
}

function availableCheck(overrides = {}) {
  return {
    status: 'available',
    channel: 'preview',
    currentVersion: '0.2.0-preview.1',
    currentCommit: SHA,
    checkedAt: 1_800_000_000,
    latestVersion: '0.3.0-preview.1',
    update: updateInfo(),
    message: null,
    ...overrides,
  }
}

function makeApi(initial = {}, overrides = {}) {
  const calls = { status: 0, setChannel: [], check: [], install: [], rollback: [] }
  let state = baseStatus(initial)
  const api = {
    async status() {
      calls.status += 1
      return structuredClone(state)
    },
    async setChannel(channel) {
      calls.setChannel.push(channel)
      state = { ...state, channel }
      return structuredClone(state)
    },
    async check(channel) {
      calls.check.push(channel)
      return availableCheck({ channel })
    },
    async install(channel, version, onEvent) {
      calls.install.push({ channel, version })
      onEvent({ phase: 'downloading', downloaded: 50, total: 100 })
      onEvent({ phase: 'verifying' })
      if (overrides.blockedOnInstall) {
        state = { ...state, activeTasks: ['DeepSeek Harness（Live）任务正在运行'] }
        return { status: 'blocked_by_active_tasks', activeTasks: state.activeTasks, message: '检测到后台任务，更新已暂停。' }
      }
      onEvent({ phase: 'installing', version })
      return { status: 'installed' }
    },
    async rollback(version, onEvent) {
      calls.rollback.push(version)
      onEvent({ phase: 'downloading', downloaded: 25, total: 100 })
      onEvent({ phase: 'installing', version })
      return { status: 'installed' }
    },
  }
  return { api, calls, setState: next => { state = next } }
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function mount(api, mode) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(SoftwareUpdatePanel, { api, mode }))
    await Promise.resolve()
  })
  await flush()
  return renderer
}

function button(root, needle) {
  const hits = root.findAll(node => node.type === 'button' && textOf(node).includes(needle))
  assert.equal(hits.length, 1, `expected one button containing ${needle}, got ${hits.length}`)
  return hits[0]
}

async function click(node) {
  await act(async () => { node.props.onClick() })
  await flush()
}

test('shows current version and full commit, and fails closed without an updater public key', async () => {
  const { api, calls } = makeApi({ signingConfigured: false })
  const r = await mount(api)
  const text = textOf(r.root)
  assert.match(text, /v0\.2\.0-preview\.1/)
  assert.ok(text.includes(SHA))
  assert.match(text, /未配置更新签名公钥/)
  assert.equal(button(r.root, '检查更新').props.disabled, true)
})

test('checks, displays release notes and performs one-click update with verified progress', async () => {
  const { api, calls } = makeApi()
  const r = await mount(api)
  await click(button(r.root, '检查更新'))
  assert.deepEqual(calls.check, ['preview'])
  let text = textOf(r.root)
  assert.match(text, /v0\.3\.0-preview\.1/)
  assert.match(text, /修复同步问题/)
  assert.match(text, /保留全部会话与项目/)
  assert.ok(text.includes('c'.repeat(40)))
  assert.match(text, /一键更新到 v0\.3\.0-preview\.1/)
  await click(button(r.root, '一键更新到'))
  assert.deepEqual(calls.install, [{ channel: 'preview', version: '0.3.0-preview.1' }])
  text = textOf(r.root)
  assert.match(text, /签名与完整性校验通过/)
  assert.ok(r.root.findAllByType('section').some(node => textOf(node).includes('可用更新')))
})

test('disables update while background Agent tasks are running and surfaces backend race block', async () => {
  const blocked = makeApi({ activeTasks: ['Codex 正在处理请求', 'DeepSeek Harness（Live）任务正在运行'] })
  const r = await mount(blocked.api)
  await click(button(r.root, '检查更新'))
  let text = textOf(r.root)
  assert.match(text, /检测到 2 个后台任务/)
  assert.match(text, /Codex 正在处理请求/)
  assert.equal(button(r.root, '一键更新到').props.disabled, true)

  const racing = makeApi({}, { blockedOnInstall: true })
  const r2 = await mount(racing.api)
  await click(button(r2.root, '检查更新'))
  assert.equal(button(r2.root, '一键更新到').props.disabled, false)
  await click(button(r2.root, '一键更新到'))
  text = textOf(r2.root)
  assert.match(text, /检测到后台任务，更新已暂停/)
  assert.match(text, /DeepSeek Harness（Live）任务正在运行/)
})

test('clears verifying progress after a Windows snapshot sharing error', async () => {
  const { api } = makeApi()
  api.install = async (_channel, _version, onEvent) => {
    onEvent({ phase: 'verifying' })
    throw new Error('创建更新前快照失败 (os error 32)')
  }
  const r = await mount(api)
  await click(button(r.root, '检查更新'))
  await click(button(r.root, '一键更新到'))
  assert.match(textOf(r.root), /os error 32/)
  assert.doesNotMatch(textOf(r.root), /正在验证更新签名/)
})

test('switches channel without triggering download or downgrade', async () => {
  const { api, calls } = makeApi()
  const r = await mount(api)
  await click(button(r.root, 'Stable 稳定版'))
  assert.deepEqual(calls.setChannel, ['stable'])
  assert.match(textOf(r.root), /Stable 通道/)
  assert.equal(calls.check.length, 0)
  assert.equal(calls.install.length, 0)
  assert.equal(button(r.root, 'Stable 稳定版').props['aria-pressed'], true)
})

test('rollback requires explicit confirmation and shows the previous version', async () => {
  const { api, calls } = makeApi({
    rollback: { available: true, targetVersion: '0.1.0' },
  })
  const r = await mount(api)
  let text = textOf(r.root)
  assert.match(text, /回滚到 v0\.1\.0/)
  await click(button(r.root, '回滚到 v0.1.0'))
  assert.match(textOf(r.root), /确认回滚到 v0\.1\.0/)
  assert.equal(calls.rollback.length, 0)
  await click(button(r.root, '取消'))
  assert.equal(calls.rollback.length, 0)
  await click(button(r.root, '回滚到 v0.1.0'))
  await click(button(r.root, '确认回滚'))
  assert.deepEqual(calls.rollback, ['0.1.0'])
  text = textOf(r.root)
  assert.match(text, /启动安装程序并重启/)
})

test('shows persisted post-update outcomes and keeps history honest', async () => {
  const { api } = makeApi({
    lastOutcome: {
      kind: 'startup_recovered',
      fromVersion: '0.1.0',
      toVersion: '0.2.0-preview.1',
      at: 1_800_000_000,
      detail: '检测到新版本初始化数据库失败，已保留失败库副本并恢复更新前快照。',
    },
  })
  const r = await mount(api)
  const text = textOf(r.root)
  assert.match(text, /已保留失败库副本并恢复更新前快照/)
  assert.match(text, /当前版本/)
})

test('startup detects a release but never installs until clicked; active tasks allow a later retry', async () => {
  const { api, calls, setState } = makeApi({ activeTasks: ['A task is running'] })
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(UpdateAvailabilityNotice, { api })) })
  await flush()
  assert.deepEqual(calls.check, ['preview'])
  assert.deepEqual(calls.install, [])
  await click(button(r.root, '更新并重启'))
  assert.deepEqual(calls.install, [])
  setState(baseStatus())
  await click(button(r.root, '更新并重启'))
  assert.deepEqual(calls.install, [{ channel: 'preview', version: '0.3.0-preview.1' }])
})

test('startup does not query unsigned builds or offer an update for a stale channel', async () => {
  const unsigned = makeApi({ signingConfigured: false })
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(UpdateAvailabilityNotice, { api: unsigned.api })) })
  await flush()
  assert.deepEqual(unsigned.calls.check, [])
  assert.equal(r.toJSON(), null)
  const changed = makeApi()
  const staleApi = { ...changed.api, check: async () => {
    changed.setState(baseStatus({ channel: 'stable' }))
    return availableCheck()
  }}
  await act(async () => { r = TestRenderer.create(React.createElement(UpdateAvailabilityNotice, { api: staleApi })) })
  await flush()
  assert.equal(r.toJSON(), null)
  assert.deepEqual(changed.calls.install, [])
})

test('the simplified update view shows current version and check until an update is available', async () => {
  const { api, calls, setState } = makeApi({
    currentCommit: SHA,
    warning: 'raw engineering warning',
    rollback: { available: true, targetVersion: '0.2.0-preview.0' },
    lastOutcome: { kind: 'updated', fromVersion: '0.1.0', toVersion: '0.2.0-preview.1', at: 1, detail: null },
  })
  const r = await mount(api, 'simple')
  let text = textOf(r.root)
  assert.match(text, /当前版本/)
  assert.match(text, /v0\.2\.0-preview\.1/)
  assert.match(text, /检查更新/)
  assert.doesNotMatch(text, /Commit|SHA-256|更新通道|回滚|raw engineering warning|上次更新|上次/)
  assert.ok(!text.includes(SHA))
  await click(button(r.root, '检查更新'))
  assert.deepEqual(calls.check, ['preview'])
  text = textOf(r.root)
  assert.match(text, /发现新版本/)
  assert.match(text, /v0\.3\.0-preview\.1/)
  assert.match(text, /修复同步问题/)
  assert.match(text, /更新到 v0\.3\.0-preview\.1/)
  assert.doesNotMatch(text, /Commit|SHA-256|更新通道|回滚|上次更新/)
  assert.ok(!text.includes(DIGEST))
  await act(async () => r.unmount())
})
