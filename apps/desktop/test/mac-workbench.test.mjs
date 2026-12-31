// Exercise the same components as the native workbench. IPC, identity and
// system theme are synthetic. No real authorization, browser or OS profile.
import { test, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const events = new EventTarget()
globalThis.window = globalThis
for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[key] = events[key].bind(events)
const query = new EventTarget()
globalThis.matchMedia = () => query
globalThis.document = { documentElement: { dataset: {} }, title: '' }
const stored = new Map()
globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) }
const calls = []
let handler
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (command, args) => {
    calls.push([command, args])
    return handler(command, args)
  },
}
const { PreferencesWindow } = await loadDesktopModule('/src/PreferencesWindow.tsx')
const { IdentityPage } = await loadDesktopModule('/src/WorkbenchEntry.tsx')
const { useGoogleIdentity } = await loadDesktopModule('/src/googleIdentity.ts')
const { WorkbenchEntry } = await loadDesktopModule('/src/WorkbenchEntry.tsx')
after(closeComponentServer)
let screen
const mount = async (Component, props) => {
  await act(async () => { screen = TestRenderer.create(React.createElement(Component, props)) })
  return screen.root
}
const click = button => act(async () => { button.props.onClick() })
const key = (key, extra) => act(async () => {
  events.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, ...extra }))
})
afterEach(async () => {
  if (screen) await act(async () => screen.unmount())
  screen = null
  stored.clear()
  query.matches = false
  calls.length = 0
})

test('preferences follow the OS until overridden, synchronize only known themes and reuse shortcuts safely', async () => {
  handler = () => true
  const dataset = document.documentElement.dataset
  stored.set('libravion.theme', 'unsupported')
  const root = await mount(PreferencesWindow)
  assert.equal(dataset.appearance, 'system')
  assert.equal(dataset.theme, 'dark')
  const system = light => act(async () => { query.matches = light; query.dispatchEvent(new Event('change')) })
  await system(true)
  assert.equal(dataset.theme, 'light')
  await click(buttonByText(root, '深色'))
  assert.equal(stored.get('libravion.theme'), 'dark')
  await system(false)
  await system(true)
  assert.equal(dataset.theme, 'dark')
  await click(buttonByText(root, '浅色'))
  await system(false)
  assert.equal(dataset.theme, 'light')
  await click(buttonByText(root, '跟随系统'))
  assert.equal(dataset.theme, 'dark')
  await act(async () => {
    events.dispatchEvent(new CustomEvent('libravion:theme', { detail: 'invalid' }))
    stored.set('libravion.theme', 'light')
    events.dispatchEvent(Object.assign(new Event('storage'), { key: 'unrelated' }))
  })
  assert.equal(dataset.theme, 'dark')
  await act(async () => { events.dispatchEvent(Object.assign(new Event('storage'), { key: 'libravion.theme' })) })
  assert.equal(dataset.theme, 'light')
  assert.equal(dataset.appearance, 'light')
  assert.equal(root.findAllByType('nav').length, 1)
  await click(buttonByText(root, '快捷键'))
  assert.match(textOf(root), /⌘N/)
  assert.match(textOf(root), /⌘,/)
  await click(buttonByText(root, '隐私与权限'))
  await click(buttonByText(root, '开发者诊断'))
  await click(buttonByText(root, '账户与连接'))
  await click(buttonByText(root, '额度中心'))
  await key('Escape', { isComposing: true })
  await key('Escape', { keyCode: 229 })
  await key('Escape')
  assert.deepEqual(calls.map(([cmd, args]) => [cmd, args.destination]),
    ['readTheme','themeDark','themeLight','themeSystem','diagnostics','quota','close'].map(d => ['preferences_action', d]))
})

test('preferences revoke only an existing opt-in and change the committed send key across views', async () => {
  handler = (_, {destination}) => destination === 'readTheme' || destination === 'startupStatus'
  const root = await mount(PreferencesWindow)
  await click(buttonByText(root, '账户与连接'))
  await click(buttonByText(root, '关闭自动连接'))
  assert.match(textOf(root), /自动连接 Codex · 已关闭/)
  assert.equal(root.findAllByType('button').some(node => textOf(node).includes('关闭自动连接')), false)
  await click(buttonByText(root, '快捷键'))
  const only = () => buttonByText(root, '仅 ⌘Enter')
  const preference = 'libravion.composer.send'
  await click(only())
  assert.equal(only().props['aria-pressed'], true)
  assert.equal(stored.get(preference), 'modifier')
  assert.match(textOf(root), /Enter 或 ⇧Enter/)
  await act(async () => events.dispatchEvent(new CustomEvent('libravion:send-key', { detail: 'anything' })))
  assert.equal(only().props['aria-pressed'], true)
  await act(async () => {
    stored.delete(preference)
    events.dispatchEvent(Object.assign(new Event('storage'), { key: preference }))
  })
  assert.equal(only().props['aria-pressed'], false)
  handler = () => { throw Error('opaque error') }
  await click(only())
  assert.equal(only().props['aria-pressed'], false)
  assert.equal(stored.has(preference), false)
  assert.deepEqual(calls.map(([command, args]) => [command, args.destination]),
    ['readTheme','disableStartup','sendWithCommand','sendWithCommand'].map(d => ['preferences_action', d]))
})

test('absent settings bridge reports a local problem without mounting another host', async () => {
  handler = () => { throw Error('opaque details') }
  const root = await mount(PreferencesWindow)
  await click(buttonByText(root, '检查更新'))
  assert.match(textOf(root.findByProps({role: 'alert'})), /未能与工作台同步/)
  assert.doesNotMatch(textOf(root), /opaque details/)
  assert.deepEqual(calls.map(([command, args]) => [command, args.destination]), [['preferences_action', 'readTheme'], ['preferences_action', 'updates']])
})

const id = '12345-synthetic.apps.googleusercontent.com'
let current
function Identity({ offline = false }) {
  current = useGoogleIdentity()
  return React.createElement(IdentityPage, { controls: { ...current, macHost: true }, offline })
}

test('desktop import asks the host to pick a file and cancellation keeps the public ID draft', async () => {
  const view = { status: 'not_configured' }
  handler = (command, args) => {
    if (command === 'google_identity_status') return view
    if (command === 'google_client_preferences') return { editable: true, changed: false, view }
    throw Error('unexpected login or agent operation')
  }
  const root = await mount(Identity)
  await act(async () => root.findByType('input').props.onChange({ currentTarget: { value: id } }))
  await click(buttonByText(root, '从 Google 桌面应用 JSON 导入公开 ID…'))
  assert.deepEqual(calls.at(-1), ['google_client_preferences', { request: { op: 'importDesktop' } }])
  assert.equal(root.findByType('input').props.value, id)
  assert.match(textOf(root), /已取消/)
  assert.equal(calls.length, 3)
})

test('Google setup accepts only the public Desktop identifier and never starts OAuth or a Provider on save', async () => {
  let view = { status: 'not_configured' }
  const saved = Promise.withResolvers()
  handler = (command, { request } = {}) => {
    if (command === 'google_identity_status') return view
    if (command !== 'google_client_preferences') throw Error('unexpected command')
    if (request.op === 'inspect') return { view, editable: true, changed: false }
    if (request.op === 'set') return saved.promise
    if (request.op === 'remove') {
      view = { status: 'not_configured' }
      return { view, editable: true, changed: true }
    }
  }
  const root = await mount(Identity)
  const change = value => act(async () => root.findByType('input').props.onChange({ currentTarget: { value } }))
  const submit = () => root.findByType('form').props.onSubmit({ preventDefault() {} })
  for (const invalid of ['secret', 'https://accounts.google.com', 'a-b.apps.googleusercontent.com', id + '.elsewhere', id + ' ']) {
    await change(invalid)
    assert.equal(buttonByText(root, '核对并保存').props.disabled, true)
    await act(async () => { submit() })
  }
  assert.equal(calls.length, 2)
  await change(id)
  assert.equal(buttonByText(root, '核对并保存').props.disabled, false)
  await act(async () => { submit(); submit(); current.start(); current.clear() })
  assert.equal(buttonByText(root, '核对并保存').props.disabled, true)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.at(-1), ['google_client_preferences', { request: { op:'set', clientId: id } }])
  view = { status: 'ready' }
  await act(async () => { saved.resolve({ changed:true, editable:true, view }); await saved.promise })
  assert.ok(buttonByText(root, '使用 Google 登录'))
  assert.equal(root.findAllByType('input').length, 0)
  assert.ok(!textOf(root).includes(id))
  await click(buttonByText(root, '移除客户端 ID'))
  assert.ok(root.findByType('input'))
  assert.equal(root.findByType('input').props.value, '')
  assert.ok(calls.every(([command]) => ['google_identity_status', 'google_client_preferences'].includes(command)))
})

test('native cancellation, missing confirmation, offline and fixed-client states cannot become a login', async () => {
  let view = { status: 'not_configured' }
  let changed = false
  let editable = true
  handler = (command, { request } = {}) => {
    if (command === 'google_identity_status') return view
    return { editable, changed: request.op === 'inspect' ? false : changed, view }
  }
  const root = await mount(Identity)
  await act(async () => { await current.configure({ op: 'set', clientId: id }) })
  assert.match(textOf(root), /已取消/)
  assert.doesNotMatch(textOf(root), /使用 Google 登录/)
  changed = null
  await act(async () => { await current.configure({ op: 'set', clientId: id }) })
  assert.match(textOf(root), /未能确认客户端配置/)
  assert.equal(current.view.status, 'not_configured')
  await act(async () => screen.unmount())
  calls.length = 0
  view = { status: 'offline' }
  const offline = await mount(Identity, { offline: true })
  assert.equal(offline.findAllByType('input').length, 0)
  assert.deepEqual(calls.map(([cmd]) => cmd), ['google_identity_status'])
  await act(async () => screen.unmount())
  view = { status: 'ready' }
  editable = false
  const fixed = await mount(Identity)
  assert.doesNotMatch(textOf(fixed), /移除客户端|配置 Google/)
  assert.equal(fixed.findAllByType('input').length, 0)
  assert.ok(calls.every(([cmd]) => !cmd.endsWith('_start')))
})

test('the local workbench says a conversation cannot start without an Agent', async () => {
  const withoutAgent = await mount(WorkbenchEntry, {
    light: false, project: false, local: true, connection: null, context: null, alternatives: [], hasDraft: false,
    onCreateProject() {}, onSearch() {}, onAgents() {},
  })
  assert.match(textOf(withoutAgent), /还没有可以对话的 Agent/)
  assert.match(textOf(withoutAgent), /连接一个之后才能开始新的对话/)

  const withAgent = await mount(WorkbenchEntry, {
    light: false, project: false, local: true, connection: null, context: null,
    alternatives: [{ agentId: 'codex', displayName: 'Codex' }], hasDraft: false,
    onCreateProject() {}, onSearch() {}, onAgents() {},
  })
  assert.doesNotMatch(textOf(withAgent), /还没有可以对话的 Agent/)
})

test('offline workbench prioritizes projects, history and quota without a fake connected state', async () => {
  const actions = []
  const quota = () => actions.push('quota')
  events.addEventListener('libravion:open-quota', quota)
  try {
    const root = await mount(WorkbenchEntry, {
      light: false, project: false, local: true, connection: null, context: null, alternatives: [], hasDraft: false,
      onCreateProject: () => actions.push('new'), onSearch: () => actions.push('search'), onAgents: () => actions.push('agents'),
    })
    assert.equal(root.findAllByType('textarea').length, 0)
    assert.doesNotMatch(textOf(root), /已连接|登录成功/)
    for (const label of ['创建项目', '查找会话', '额度中心', 'Agent 与账户']) await click(buttonByText(root, label))
    assert.deepEqual(actions, ['new', 'search', 'quota', 'agents'])
    assert.deepEqual(calls, [])
  } finally { events.removeEventListener('libravion:open-quota', quota) }
})
