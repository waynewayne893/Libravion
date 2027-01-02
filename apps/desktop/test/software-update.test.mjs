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
    async install(channel, version, onEvent, expected) {
      calls.install.push({ channel, version, expected })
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

async function mount(api, mode, macHost = false) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(SoftwareUpdatePanel, { api, mode, macHost }))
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
  assert.deepEqual(calls.install, [{ channel: 'preview', version: '0.3.0-preview.1',
    expected: { commit: updateInfo().commit, sha256: DIGEST } }])
  text = textOf(r.root)
  assert.match(text, /签名与完整性校验通过/)
  assert.ok(r.root.findAllByType('section').some(node => textOf(node).includes('可用更新')))
})

test('disables update while background Agent tasks are running and surfaces backend race block', async () => {
  const blocked = makeApi({ activeTasks: ['Codex 正在处理请求', 'DeepSeek Harness（Live）任务正在运行'] })
  const r = await mount(blocked.api)
  await click(button(r.root, '检查更新'))
  let text = textOf(r.root)
  assert.match(text, /暂不能安装更新（2 项原因）/)
  assert.doesNotMatch(text, /2 个后台任务/)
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
  assert.deepEqual(calls.install, [{ channel: 'preview', version: '0.3.0-preview.1',
    expected: { commit: updateInfo().commit, sha256: DIGEST } }])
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

test('a manual install never inherits another release’s success or rollback in either update panel', async () => {
  const { api, calls } = makeApi({
    currentVersionRecorded: false, currentBuild: '429', currentVersion: '0.2.0-preview.10',
    rollback: { available: true, targetVersion: '0.2.0-preview.2' },
    lastOutcome: { kind: 'updated', fromVersion: '0.2.0-preview.2', toVersion: '0.2.0-preview.3', at: 1, detail: null },
  })
  for (const mode of ['simple', 'diagnostics']) {
    const view = await mount(api, mode, true)
    assert.match(textOf(view.root), /当前版本与上次记录不同/)
    assert.match(textOf(view.root), /Build 429/)
    assert.doesNotMatch(textOf(view.root), /已从|回滚到 v|preview\.3/)
    assert.equal(button(view.root, mode === 'simple' ? '检查更新' : '前往软件更新').props.disabled, false)
    await act(async () => view.unmount())
  }
  assert.deepEqual(calls.rollback, [])
  assert.deepEqual(calls.install, [])
})

test('a pending restart blocks settings, startup checks and old rollback controls', async () => {
  const { api, calls } = makeApi({ pendingRestart: true, rollback: { available:true, targetVersion:'0.1.0' } })
  const panel = await mount(api, 'simple', true)
  assert.match(textOf(panel.root), /上次更新尚未结算/)
  assert.equal(button(panel.root, '检查更新').props.disabled, true)
  await act(async () => { panel.update(React.createElement(UpdateAvailabilityNotice, { api })) })
  await flush()
  assert.deepEqual(calls.check, [])
  assert.equal(panel.toJSON(), null)
  await act(async () => panel.unmount())
})

test('stale host readbacks and an unbound package never enable the install action', async () => {
  for (const patch of [
    { currentCommit: 'f'.repeat(40) }, { currentVersion: '0.1.0' }, { channel: 'stable' },
    { latestVersion: '0.3.0-preview.2' }, { update: updateInfo({ channel: 'stable' }) },
    { update: updateInfo({ sha256: 'bad' }) }, { update: updateInfo({ commit: 'a'.repeat(39) }) },
  ]) {
    const { api, calls } = makeApi()
    const view = await mount({ ...api, check: async () => availableCheck(patch) }, 'simple', true)
    await click(button(view.root, '检查更新'))
    assert.match(textOf(view.root), /更新信息已变化/)
    assert.doesNotMatch(textOf(view.root), /发现新版本|更新到 v/)
    assert.deepEqual(calls.install, [])
    await act(async () => view.unmount())
  }
})

test('same-tick install clicks submit once and a changed candidate requires another check', async () => {
  const { api } = makeApi()
  let calls = 0
  let reject
  const view = await mount({ ...api, install: async (_channel, _target, _onEvent, expected) => {
    calls++
    assert.deepEqual(expected, { commit: updateInfo().commit, sha256: DIGEST })
    return new Promise((_, fail) => { reject = fail })
  } }, 'simple', true)
  await click(button(view.root, '检查更新'))
  const install = button(view.root, '更新到 v').props.onClick
  await act(async () => { install(); install() })
  assert.equal(calls, 1)
  await act(async () => { reject('候选包已变化，请重新检查更新。') })
  assert.match(textOf(view.root), /候选包已变化/)
  assert.doesNotMatch(textOf(view.root), /更新到 v/)
  assert.equal(button(view.root, '检查更新').props.disabled, false)
  await act(async () => view.unmount())
})

test('mounted preview shows the embedded Build but never checks or applies an update', async () => {
  for (const [build, preview] of [['331', true], ['331', false], ['untrusted', true]]) {
    const calls = []
    const api = { status: async () => {
      calls.push('status')
      return baseStatus({ currentBuild: build })
    } }
    let panel
    try {
      await act(async () => {
        panel = TestRenderer.create(React.createElement(SoftwareUpdatePanel, {
          api, mode: 'simple', macHost: true, imagePreview: preview,
        }))
      })
      const text = textOf(panel.root)
      assert.match(text, /0\.2\.0-preview\.1/)
      if (build === '331') assert.match(text, /Build 331/)
      else assert.doesNotMatch(text, /untrusted|Build /)
      if (preview) {
        assert.match(text, /离线预览不检查或安装更新/)
        assert.equal(panel.root.findAllByType('button').length, 0)
      } else {
        assert.match(text, /检查更新/)
      }
      assert.deepEqual(calls, ['status'])
    } finally {
      await act(async () => panel?.unmount())
    }
  }
})

test('the update blocker distinguishes an active check from an unsettled MCP process', async () => {
  for (const mcpInspection of ['active','unsettled']) {
    const {api, calls} = makeApi({ mcpInspection, activeTasks:['local mcp'] })
    const view = await mount(api, 'simple', true)
    assert.match(textOf(view.root), mcpInspection === 'active' ? /MCP 检查尚未结束/ : /本地资源.*核对上次退出/)
    await click(button(view.root,'检查更新'))
    assert.equal(button(view.root,'更新到 v').props.disabled,true)
    assert.deepEqual(calls.install,[])
    await act(async () => view.unmount())
  }
})

test('temporary contention refreshes the status only, then honours a real connection', async t => {
  const pending = '正在核对本机 Agent 状态，请稍后重试。'
  const live = '请先断开本机 Agent 并核对进程退出。'
  const { api, calls, setState } = makeApi({ activeTasks: [pending], retryPreviewStatus: true })
  const view = await mount(api, 'simple', true)
  t.after(async () => { await act(async () => view.unmount()) })
  await click(button(view.root, '检查更新'))
  const install = () => button(view.root, '更新到 v')
  assert.equal(install().props.disabled, true)
  assert.match(textOf(view.root), /正在核对本机 Agent 状态/)
  assert.doesNotMatch(textOf(view.root), /断开|个后台任务/)
  setState(baseStatus({ activeTasks: [live] }))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 950)) })
  assert.match(textOf(view.root), /请先断开本机 Agent/)
  assert.equal(install().props.disabled, true)
  assert.equal(calls.check.length, 1)
  assert.deepEqual(calls.install, [])
  setState(baseStatus())
  await click(button(view.root, '检查更新'))
  assert.equal(install().props.disabled, false)
  assert.doesNotMatch(textOf(view.root), /请先断开|正在核对本机 Agent 状态/)
  assert.deepEqual(calls.install, [])
})

test('transient lock release restores eligibility without another check or installation', async t => {
  const {api, calls, setState} = makeApi({retryPreviewStatus:true, activeTasks:['正在核对本机 Agent 状态']})
  const view = await mount(api)
  t.after(async () => { await act(async () => view.unmount()) })
  await click(button(view.root, '检查更新'))
  assert.equal(button(view.root, '一键更新到').props.disabled, true)
  setState(baseStatus())
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 950)) })
  assert.equal(button(view.root, '一键更新到').props.disabled, false)
  assert.equal(calls.check.length, 1)
  assert.deepEqual(calls.install, [])
  assert.deepEqual(calls.rollback, [])
})

test('Mac Personal names the offline source and provides no public channel switches', async () => {
  const { api, calls } = makeApi({ channel: 'personal', currentBuild: '670' })
  for (const mode of ['simple', 'diagnostics']) {
    const view = await mount(api, mode, mode === 'simple')
    assert.match(textOf(view.root), /Personal/)
    assert.doesNotMatch(textOf(view.root), /Stable|Preview/)
    assert.equal((textOf(view.root).match(/检查更新/g) ?? []).length, 2) // One action and one hint per panel.
    await click(button(view.root, '检查更新'))
    assert.equal(calls.check.at(-1), 'personal')
    assert.deepEqual(calls.setChannel, [])
    assert.deepEqual(calls.install, [])
    await act(async () => view.unmount())
  }
})
