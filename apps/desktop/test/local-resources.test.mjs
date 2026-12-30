import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { filterResources, parseLocalResources, parseResourcePreferences, toggleResourceMark } from '../src/localResourcesModel.ts'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const skill = { id: 'a'.repeat(64), revision: '9'.repeat(64), name: 'review', source: 'shared', kind: 'skill', bytes: 11, modifiedAt: 1800000000 }
const personal = { ...skill, id: 'b'.repeat(64), source: 'codex', name: '代码整理' }
const config = { ...skill, id: 'c'.repeat(64), name: 'mcp.json', source: 'cursor', kind: 'mcp', modifiedAt: null }
const inventory = { items: [skill, personal, config], partial: false }
const storage = new Map()
const calls = []
let answer = () => inventory
globalThis.window = globalThis
globalThis.document = { documentElement: { dataset: {} } }
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
}
globalThis.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    calls.push([command, args])
    if (command === 'reveal_local_resource') return answer(command, args)
    assert.equal(command, 'local_resources_snapshot')
    return answer()
  },
}
const { LocalResources } = await loadDesktopModule('/src/LocalResources.tsx')
let screen
const root = () => screen.root
const click = button => act(async () => button.props.onClick())
const byLabel = label => root().findByProps({ 'aria-label': label })
async function mount(overrides = {}) {
  await act(async () => {
    const node = React.createElement(LocalResources, { macHost: true, noProviderMode: false, ...overrides })
    if (screen) screen.update(node)
    else screen = TestRenderer.create(node)
  })
}
async function unmount() {
  if (screen) await act(async () => screen.unmount())
  screen = null
}
afterEach(async () => {
  await unmount()
  answer = () => inventory
  calls.length = 0
  storage.clear()
})
after(closeComponentServer)

test('only the fixed resource projection reaches the page, not a path, command, token or vendor data', () => {
  assert.deepEqual(parseLocalResources(inventory), inventory)
  for (const override of [
    { name: 'a/b' }, { name: 'x\ny' }, { name: 'mcp.json', kind: 'mcp', source: 'shared' },
    { name: 'ＡＢ' }, { name: 'api_key' }, { name: 'sk-fake' }, { source: '__proto__' },
    { command: 'do-not-run' }, { path: '/private/path' }, { id: 'short' }, { revision: 'untrusted' }, { bytes: -1 }, { modifiedAt: 0 },
  ]) assert.equal(parseLocalResources({ ...inventory, items: [{ ...skill, ...override }] }), null)
  assert.equal(parseLocalResources({ ...inventory, items: [skill, skill] }), null)
  assert.equal(parseLocalResources({ ...inventory, items: Array(513).fill(skill) }), null)
  assert.equal(parseLocalResources({ ...inventory, secret: 'do not display' }), null)
})

test('only hashed IDs and explicit display marks are retained, hidden resources stay out of search', () => {
  for (const raw of ['not json', '[["unexpected","favorite"]]', 'x'.repeat(120000), null]) {
    assert.equal(parseResourcePreferences(raw).size, 0)
  }
  const favorites = toggleResourceMark(new Map(), config.id, 'favorite')
  assert.deepEqual(filterResources(inventory.items, favorites, 'favorite', ''), [config])
  assert.deepEqual(filterResources(inventory.items, favorites, 'skill', '代码'), [personal])
  const hidden = toggleResourceMark(favorites, skill.id, 'hidden')
  assert.deepEqual(filterResources(inventory.items, hidden, 'all', 'reVIEW'), [])
  assert.deepEqual(filterResources(inventory.items, hidden, 'hidden', 'reVIEW'), [skill])
  for (const legacy of ['Grok Build', 'Cursor', 'cursor-agent']) {
    assert.deepEqual(filterResources(inventory.items, hidden, 'all', legacy), [config])
  }
  assert.deepEqual(filterResources(inventory.items, hidden, 'all', '')[0], config)
})

test('permitted resources page scans only metadata, searches, hides, restores and persists no names', async () => {
  await mount()
  assert.equal(calls.length, 1)
  assert.equal(root().findAllByType('li').length, 3)
  assert.match(textOf(root()), /未连接服务，服务运行状态未知/)
  await click(byLabel('收藏 共享目录 · review'))
  await click(byLabel('隐藏 Grok Build（旧版） · mcp.json'))
  await click(buttonByText(root(), '收藏'))
  assert.equal(root().findAllByType('li').length, 1)
  assert.match(textOf(root()), /review/)
  const stored = JSON.stringify(Array.from(storage))
  assert.doesNotMatch(stored, /review|Cursor|Grok|mcp\.json|代码整理|1800000000/)
  await unmount()
  await mount()
  assert.equal(root().findAllByType('li').length, 2)
  await click(buttonByText(root(), '已隐藏'))
  await click(byLabel('恢复显示 Grok Build（旧版） · mcp.json'))
  await click(buttonByText(root(), '全部'))
  await act(async () => byLabel('搜索本地资源').props.onChange({ currentTarget: { value: '代码' } }))
  assert.equal(root().findAllByType('li').length, 1)
  assert.match(textOf(root()), /代码整理/)
  assert.equal(calls.length, 2)
  assert.ok(calls.every(([command, args]) => command === 'local_resources_snapshot' && !Object.keys(args ?? {}).length))
})

test('Finder receives only a checked selection and cannot be invoked from a stale or hidden row', async () => {
  await mount()
  assert.equal(calls.length, 1)
  const show = byLabel('在 Finder 中显示 共享目录 · review').props.onClick
  answer = () => { throw Error('private details') }
  await act(async () => show())
  assert.match(textOf(root()), /请重新扫描后再试/)
  assert.doesNotMatch(textOf(root()), /private details/)
  assert.deepEqual(calls[1], ['reveal_local_resource', { id: skill.id, revision: skill.revision }])
  answer = () => true
  await act(async () => show())
  assert.match(textOf(root()), /已在 Finder 中选中/)
  await click(byLabel('隐藏 共享目录 · review'))
  await act(async () => show())
  await click(buttonByText(root(), '已隐藏'))
  assert.equal(root().findAllByProps({ 'aria-label': '在 Finder 中显示 共享目录 · review' }).length, 0)
  assert.equal(calls.length, 3)
  assert.doesNotMatch(JSON.stringify([...storage]), /999999999|review/)
})

test('offline, unknown and unsupported hosts never scan and late replies cannot restore a list', async () => {
  let release
  answer = () => new Promise(done => { release = done })
  await mount({ macHost: false })
  await mount({ noProviderMode: true })
  await mount({ noProviderMode: null })
  assert.equal(calls.length, 0)
  await mount()
  assert.equal(calls.length, 1)
  await mount({ noProviderMode: true })
  await act(async () => release(inventory))
  assert.doesNotMatch(textOf(root()), /review|代码整理|mcp.json/)
  assert.equal(root().findAllByType('li').length, 0)
})

test('a failed scan has a visible retry and an incomplete scan never claims completeness', async () => {
  answer = () => { throw Error('private-host-data') }
  await mount()
  assert.match(textOf(root()), /扫描未完成/)
  assert.doesNotMatch(textOf(root()), /private-host-data/)
  answer = () => ({ ...inventory, partial: true })
  await click(buttonByText(root(), '重新扫描'))
  assert.match(textOf(root()), /结果不完整/)
  assert.equal(calls.length, 2)
})
