import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createProjectSearch } from '../src/projectSearch.ts'
import { createSessionSearch } from '../src/sessionSearch.ts'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

after(closeComponentServer)

const projects = Object.freeze([{ id: 7, name: '飞行计划' }, { id: 8, name: 'Café' }])
const session = (key, title, projectId, agentId = 'codex') => Object.freeze({
  key, title, projectId, agentId, sourceId: key.split(':')[1], status: 'idle',
  updatedAt: null, pinned: false, cwd: '/synthetic/hidden-folder', stopToken: 'private-stop-token',
  workspaceMode: agentId === 'codex' ? 'host-isolated-empty-runtime' : 'host-managed-preview-workspace',
})
const first = session('codex:1', '周报 [v2]', null)
const second = session('dsh:1', '周报 [v2]', 7, 'deepseek-harness')
const third = session('codex:2', 'Review API', 8)
const sessions = Object.freeze([first, second, third])
const keys = hits => hits.map(hit => hit.key)

test('project search ranks visible names and rejects ambiguous or invalid identities', () => {
  const projects = [
    { id: 9, name: 'Café notes', folder: 'private-directory' },
    { id: 10, name: 'Café', archived: true },
    { id: 11, name: '项目', token: 'secret' },
    { id: 0, name: 'zero' }, { id: 1, name: 'ambiguous' }, { id: 1, name: 'other' },
  ]
  const find = createProjectSearch(projects)
  assert.deepEqual(find('ＣＡＦＥ́').map(row => row.projectId), [10, 9])
  assert.deepEqual(find('notes café').map(row => row.projectId), [9])
  assert.equal(find('').length, 3)
  for (const query of ['ambiguous', 'secret', 'private-directory', 'zero', 'other', '11']) {
    assert.deepEqual(find(query), [])
    assert.doesNotMatch(JSON.stringify(find('')), /secret|private-directory/)
  }
})

test('search combines literal terms across visible fields without indexing private data', () => {
  const search = createSessionSearch(sessions, projects)
  assert.deepEqual(keys(search('　 ')), sessions.map(item => item.key))
  assert.deepEqual(keys(search('　飞行　 周报   DeepSeek ')), [second.key])
  assert.deepEqual(keys(search('独立会话  [V2]')), [first.key])
  assert.deepEqual(keys(search('ＣＡＦＥ\u0301 api')), [third.key])
  assert.deepEqual(keys(search('[v2]')), [first.key, second.key])
  for (const term of ['.*', 'hidden-folder', 'private-stop-token', 'codex:2', '飞行 API']) {
    assert.deepEqual(search(term), [])
  }
  assert.doesNotMatch(JSON.stringify(search('')), /hidden-folder|private-stop-token/)
})

test('title matches precede metadata matches, ties keep input order and missing projects stay distinct', () => {
  const rows = [
    session('codex:3', '部署', 7), session('codex:4', '准备飞行', 9),
    session('codex:5', '飞行回顾', 7), session('codex:6', '飞行', null),
    session('codex:7', '飞行记录', 8),
  ]
  const search = createSessionSearch(Object.freeze(rows), projects)
  assert.deepEqual(keys(search('飞行')), ['codex:6', 'codex:5', 'codex:7', 'codex:4', 'codex:3'])
  assert.deepEqual(keys(search('独立会话')), ['codex:6'])
  assert.equal(search('准备')[0].project, '项目名称不可用')
})

async function mount(t, initial = sessions, options = {}) {
  const { SessionSearchDialog } = await loadDesktopModule('/src/SessionSearchDialog.tsx')
  const selected = []
  let closed = 0
  const view = items => React.createElement(SessionSearchDialog, {
    sessions: items, projects, onSelectSession: item => selected.push(item), onClose: () => { closed++ },
  })
  let renderer
  await act(async () => { renderer = TestRenderer.create(view(initial), options) })
  const unmount = () => act(() => {
    renderer?.unmount()
    renderer = null
  })
  t.after(unmount)
  const input = () => renderer.root.findByProps({ role: 'combobox' })
  const rows = () => renderer.root.findAllByProps({ role: 'option' })
  const key = (key, extra = {}) => act(() => input().props.onKeyDown({
    key, nativeEvent: {}, currentTarget: { value: input().props.value },
    preventDefault() {}, stopPropagation() {}, ...extra,
  }))
  const type = value => act(() => input().props.onChange({ target: { value } }))
  return {
    input, key, type, options: rows, selected, closed: () => closed, root: renderer.root, unmount,
    update: items => act(() => renderer.update(view(items))),
  }
}

test('the active option follows its key across reordering and selects the latest original session', async t => {
  const ui = await mount(t)
  assert.equal(ui.input().props['aria-controls'], ui.root.findByProps({ role: 'listbox' }).props.id)
  await ui.type('周报')
  assert.equal(ui.options().length, 2)
  assert.match(textOf(ui.options()[1]), /飞行计划/)
  assert.match(textOf(ui.options()[1]), /DeepSeek Harness/)
  await ui.key('ArrowDown')
  assert.equal(ui.input().props['aria-activedescendant'], ui.options()[1].props.id)
  const refreshed = { ...second, status: 'running', stopToken: 'new-value' }
  await ui.update([refreshed, first])
  assert.equal(ui.options()[0].props['aria-selected'], true)
  await ui.key('Enter')
  assert.equal(ui.selected.length, 1)
  assert.equal(ui.selected[0], refreshed)
  assert.equal(ui.closed(), 1)
})

test('otherwise identical rows keep distinct labels on reorder without exposing IDs', async t => {
  const copy = session('codex:internal', first.title, null)
  const ui = await mount(t, [first, copy, second])
  const labels = () => ui.options().map(row => textOf(row))
  const [one, two, separate] = labels()
  assert.match(one, /同名 1/)
  assert.match(two, /同名 2/)
  assert.doesNotMatch(separate, /同名/)
  assert.doesNotMatch(textOf(ui.root), /internal|codex:1/)
  await ui.update([copy, second, first])
  assert.deepEqual(labels(), [two, separate, one])
  await ui.key('Enter')
  assert.deepEqual(ui.selected, [first])
})

test('composition, modified/repeating Enter, and an uncommitted edit cannot open a session', async t => {
  const ui = await mount(t)
  await act(() => ui.input().props.onCompositionStart())
  await ui.key('ArrowDown')
  await ui.key('Enter')
  await act(() => ui.root.findByType('dialog').props.onCancel({ preventDefault() {} }))
  await act(() => ui.input().props.onCompositionEnd())
  for (const extra of [
    { nativeEvent: { isComposing: true } }, { nativeEvent: { keyCode: 229 } }, { repeat: true },
    { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { defaultPrevented: true },
    { currentTarget: { value: 'not committed yet' } },
  ]) await ui.key('Enter', extra)
  assert.deepEqual(ui.selected, [])
  assert.equal(ui.closed(), 0)
  await ui.key('Enter')
  assert.equal(ui.selected[0], first)
})

test('removal cannot redirect Enter to a different session, and changing the query resets navigation', async t => {
  const ui = await mount(t)
  await ui.key('ArrowDown')
  await ui.update([third, first])
  await ui.key('Enter')
  assert.deepEqual(ui.selected, [])
  assert.equal(ui.input().props['aria-activedescendant'], undefined)
  assert.match(textOf(ui.root.findByProps({ role: 'status' })), /请重新选择/)
  assert.doesNotMatch(textOf(ui.root), /Enter/)
  await ui.key('ArrowDown')
  assert.equal(ui.options()[0].props['aria-selected'], true)
  assert.doesNotMatch(textOf(ui.root), /请重新选择/)
  await ui.type('no match')
  assert.equal(ui.options().length, 0)
  assert.equal(ui.input().props['aria-activedescendant'], undefined)
  await ui.key('Enter')
  assert.equal(ui.closed(), 0)
  await ui.type('周报')
  await ui.key('Enter')
  assert.deepEqual(ui.selected, [first])
})

test('empty snapshots, explicit dismissal and pointer selection have separate outcomes', async t => {
  const ui = await mount(t, [])
  await ui.key('ArrowUp')
  await ui.key('Enter')
  assert.equal(ui.closed(), 0)
  assert.match(textOf(ui.root), /没有已加载的会话/)
  await act(() => ui.root.findByType('dialog').props.onCancel({ preventDefault() {} }))
  assert.equal(ui.closed(), 1)
  assert.deepEqual(ui.selected, [])
  const pointer = await mount(t)
  await act(() => pointer.options()[1].props.onClick())
  assert.equal(pointer.selected[0], second)
  assert.equal(pointer.closed(), 1)
})

test('focus and scrolling follow keyboard navigation across batches, while queries see all rows', async t => {
  const items = Array.from({ length: 120 }, (_, i) => session('codex:' + i, '合成会话 ' + (i + 1), 7))
  const events = []
  const ui = await mount(t, items, {
    createNodeMock({ type, props }) {
      if (type === 'dialog') return { showModal: () => events.push('show'), close: () => events.push('close') }
      if (type === 'input') return { focus: () => events.push('focus') }
      if (props.role === 'option') return { scrollIntoView: config => events.push([props.id, config.block]) }
      return null
    },
  })
  assert.deepEqual(events.slice(0, 2), ['show', 'focus'])
  const batch = ui.options().length
  assert.ok(batch > 0 && batch < items.length)
  for (let i = 0; i < batch; i++) await ui.key('ArrowDown')
  const next = ui.options()[batch]
  assert.equal(next.props['aria-selected'], true)
  assert.equal(next.props['aria-setsize'], items.length)
  assert.equal(next.props['aria-posinset'], batch + 1)
  assert.deepEqual(events.at(-1), [next.props.id, 'nearest'])
  await ui.key('ArrowUp')
  assert.equal(ui.options()[batch - 1].props['aria-selected'], true)
  const beforeScroll = ui.options().length
  assert.ok(beforeScroll > batch)
  await act(() => ui.root.findByProps({ role: 'listbox' }).props.onScroll({
    currentTarget: { scrollTop: 1900, scrollHeight: 2100, clientHeight: 200 },
  }))
  assert.ok(ui.options().length > beforeScroll)
  await ui.type('合成会话 120')
  assert.equal(ui.options().length, 1)
  await ui.key('Enter')
  assert.deepEqual(ui.selected, [items.at(-1)])
  await ui.unmount()
  assert.equal(events.at(-1), 'close')
})
