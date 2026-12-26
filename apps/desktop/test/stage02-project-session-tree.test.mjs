import { test, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { projectLabels, sessionBranches } from '../src/projectSessionTreeModel.ts'
import { confirmsChange, lifecycleBlock, prepareChange } from '../src/sessionLifecycle.ts'
import { rememberLocation, restoreLocation } from '../src/workspaceNavigation.ts'
import { closeComponentServer, loadDesktopModule, textOf, buttonByText, React, TestRenderer, act } from './componentHarness.mjs'

const storage = new Map()
globalThis.window = globalThis
globalThis.document = { documentElement: { dataset: {} }, title: '' }
globalThis.innerWidth = 1280
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}

const projects = [{ id: 2, name: '周报' }, { id: 1, name: '周报' }]
const row = (id, projectId, name) => ({
  id, projectId, name, archived: false, lifecycleRevision: 0, lifecycleBlocked: false, turnCount: 1, needsReview: false,
})
const fixture = () => [row(1, null, '个人草稿'), row(2, 1, '讨论'), row(3, 2, '讨论'), row(4, 2, '讨论')]
const session = {
  key: 'codex:1', agentId: 'codex', sourceId: '1', title: '讨论', projectId: 2, status: 'idle',
  lifecycle: { archived: false, revision: 1, turns: 2, blocked: false },
}

test('same names disambiguate by stable identity across reorder, missing project stays separate', () => {
  assert.deepEqual(projectLabels(projects).map(p => p.name), ['周报 · 2', '周报 · 1'])
  const twin = { ...session, key: 'codex:2', sourceId: '2' }
  const missing = { ...session, key: 'codex:3', projectId: 99 }
  const tree = sessionBranches(projectLabels(projects), [twin, session, missing])
  assert.deepEqual(tree[1].rows.map(r => r.label), ['讨论 · 2', '讨论 · 1'])
  assert.equal(tree[0].rows.length, 0)
  assert.equal(tree.at(-1).available, false)
  assert.equal(sessionBranches(projectLabels([...projects].reverse()), [session, twin])[2].rows[0].label, '讨论 · 1')
})

test('missing, stale, wrong-agent, busy, locked and unconfirmed evidence cannot authorize a write', () => {
  const change = prepareChange(session, session, 'move', null)
  assert.deepEqual(change, { action: 'move', expectedProjectId: 2, projectId: null, expectedRevision: 1, expectedTurns: 2 })
  for (const patch of [
    { agentId: 'cursor-agent' }, { sourceId: '2' }, { projectId: 3 }, { lifecycle: undefined },
    { status: 'needs_human' }, { status: 'running' }, { status: 'error' },
    { activity: { stage: 'cancelling' } }, { activity: { stage: 'unknown' } },
    ...[{ archived: true }, { blocked: true }, { revision: 2 }, { turns: 3 }].map(attrs =>
      ({ lifecycle: { ...session.lifecycle, ...attrs } }))
  ]) assert.equal(prepareChange({ ...session, ...patch }, session, 'move', null), null)
  assert.equal(prepareChange(session, session, 'restore', 2), null)
  assert.equal(prepareChange(session, session, 'archive', null), null)
  assert.equal(prepareChange(session, session, 'move', -1), null)
  assert.match(lifecycleBlock({ ...session, status: 'running' }), /等待/)
  assert.equal(confirmsChange({ archived: false, lifecycleRevision: 1, projectId: null }, change), false)
  assert.equal(confirmsChange({ archived: false, lifecycleRevision: 2, projectId: null }, change), true)
})

test('reload accepts only the selected project and local identity, never replays a draft', () => {
  const state = { projects, project: 1, session: null, sessions: [] }
  const preview = { agent: 'dsh', id: 'local', nativeSessionId: 'sensitive' }
  rememberLocation({ view: 'session', projectId: 1, preview, draft: 'private text' })
  assert.doesNotMatch(JSON.stringify([...storage]), /private text|sensitive/)
  assert.deepEqual(restoreLocation(state), { view: 'session', projectId: 1, preview: { agent: 'dsh', id: 'local' } })
  assert.equal(restoreLocation({ ...state, project: 2 }).view, 'project')
  assert.equal(restoreLocation({ ...state, projects: [] }).view, 'home')
  assert.deepEqual(restoreLocation({ ...state, session: 2, sessions: [{ id: 2 }] }), { view: 'session', projectId: 1 })
  storage.set('libravion.workspace.location.v1', '{')
  assert.equal(restoreLocation(state).view, 'project')
})

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
let root, renderer, directory, project, selected, edits, hold, preview, hostOps
function snapshot() {
  return structuredClone({
    projects, project, session: selected, sessionDirectory: directory, resources: [],
    sessions: directory.filter(s => s.projectId === project && !s.archived),
    turns: selected ? [{ id: selected, prompt: '消息-' + selected, state: 'completed', reply: '回复-' + selected }] : [],
  })
}
globalThis.__TAURI_INTERNALS__ = {
  transformCallback: () => 1, unregisterCallback() {},
  async invoke(cmd, args) {
    if (cmd === 'workspace') {
      const edit = args.edit
      if (!edit) return snapshot()
      edits.push(edit)
      if (edit.kind === 'select') {
        const waiting = hold
        hold = null
        if (waiting) await waiting.promise
        selected = edit.session
        project = edit.project
      } else if (edit.kind === 'sessionLifecycle') {
        const original = directory.find(row => row.id === edit.id)
        if (edit.expectedRevision !== original.lifecycleRevision) throw Error('stale')
        original.lifecycleRevision++
        original.projectId = edit.projectId
        original.archived = edit.action === 'archive'
        if (selected === original.id) {
          project = original.projectId
          if (original.archived) selected = null
        }
      }
      return snapshot()
    }
    if (cmd === 'gui_test_mode') return { noProvider: true }
    if (cmd === 'google_identity_status') return { status: 'offline' }
    if (cmd === 'adapter') return { executable: null, blocked: true }
    if (cmd === 'native_preview_request') {
      const op = args.request
      hostOps.push(op)
      if (op.op === 'sessionLifecycle') {
        const item = preview.sessions.find(row => row.agent === op.agent && row.id === op.id)
        item.lifecycleRevision++
        item.archived = op.action === 'archive'
        item.projectId = op.projectId
      }
      return structuredClone(preview)
    }
    throw Error('unavailable synthetic endpoint ' + cmd)
  },
}

after(closeComponentServer)
afterEach(async () => {
  storage.clear()
  if (renderer) await act(async () => renderer.unmount())
  renderer = null
})

async function mount(reset = true) {
  if (reset) {
    directory = fixture()
    project = selected = hold = null
    edits = []
    hostOps = []
    preview = { schema: 1, mode: 'persistent-preview', noProviderMode: true, autoStartDone: true, agents: {
      dsh: { connected: false, label: 'DeepSeek Harness', install: { available: false }, quota: { status: 'unknown', buckets: [] } }
    }, sessions: [{ id: '1', title: '原生历史', agent: 'dsh', nativeSessionId: 'native', history: [], projectId: null,
      locked: false, open: false, archived: false, lifecycleRevision: 0, lifecycleBlocked: false }] }
  }
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, focus() {}, scrollIntoView() {} })
    })
  })
  root = renderer.root
}
const click = text => act(async () => { buttonByText(root, text).props.onClick() })
const byLabel = label => root.findAllByType('button').find(n => n.props['aria-label'] === label)
const press = label => act(async () => { byLabel(label).props.onClick() })
const input = () => root.findAllByType('textarea')[0]?.props

test('project selection queues in order, a late receipt never paints or sends into the previous session', async () => {
  await mount()
  await click('个人草稿')
  await act(async () => input().onChange({ target: { value: '未发草稿' } }))
  const gate = Promise.withResolvers()
  hold = gate
  await click('周报 · 1')
  assert.equal(input(), undefined)
  await click('周报 · 2')
  await act(async () => { gate.resolve(); await gate.promise })
  assert.equal(project, 2)
  assert.deepEqual(edits.map(edit => edit.project), [null, 1, 2])
  assert.equal(input().value, '')
  await click('讨论 · 2')
  assert.equal(selected, 4)
  assert.match(textOf(root), /回复-4/)
  assert.doesNotMatch(textOf(root), /回复-1/)
  await click('个人草稿')
  assert.equal(input().value, '未发草稿')
  assert.equal(hostOps.some(op => op.op === 'send'), false)
})

test('actual search opens the correct collapsed project, archive hides it, restore locates it after restart', async () => {
  await mount()
  await click('搜索')
  const search = () => root.findByProps({ role: 'combobox', 'aria-label': '搜索会话' }).props
  await act(async () => search().onChange({ target: { value: '周报 · 1 CX' } }))
  const choices = root.findAllByProps({ role: 'option' }).filter(node => node.type === 'div')
  assert.equal(choices.length, 1)
  await act(async () => choices[0].props.onClick())
  assert.equal(selected, 2)
  assert.match(textOf(root), /回复-2/)
  assert.equal(byLabel('折叠周报 · 1').props['aria-expanded'], true)
  await press('管理会话 讨论 · Codex')
  const dialog = () => root.findByType('dialog')
  await act(async () => dialog().findByType('select').props.onChange({ target: { value: '' } }))
  await click('移动')
  assert.deepEqual(edits.find(e => e.kind === 'sessionLifecycle'), {
    kind: 'sessionLifecycle', id: 2, action: 'move', projectId: null, expectedProjectId: 1, expectedRevision: 0, expectedTurns: 1
  })
  assert.equal(project, null)
  await press('管理会话 讨论 · Codex')
  await act(async () => buttonByText(dialog(), '归档').props.onClick())
  await click('确认归档')
  assert.equal(selected, null)
  assert.equal(byLabel('管理会话 讨论 · Codex'), undefined)
  await act(async () => renderer.unmount())
  await mount(false)
  await click('已归档')
  await press('恢复并打开 讨论')
  assert.equal(selected, 2)
  assert.match(textOf(root), /回复-2/)
  assert.equal(directory[1].lifecycleRevision, 3)
  await act(async () => renderer.unmount())
  await mount(false)
  assert.match(textOf(root), /回复-2/)
})

test('Preview navigation and local moves keep the exact owner even when Codex shares a source id', async () => {
  await mount()
  await click('原生历史')
  await press('管理会话 原生历史 · DeepSeek Harness')
  await act(async () => root.findByType('dialog').findByType('select').props.onChange({ target: { value: '1' } }))
  await click('移动')
  const change = hostOps.find(op => op.op === 'sessionLifecycle')
  assert.deepEqual(change, { op: 'sessionLifecycle', agent: 'dsh', id: '1', action: 'move',
    expectedProjectId: null, projectId: 1, expectedRevision: 0, expectedTurns: 0 })
  assert.equal(edits.every(edit => edit.kind === 'select'), true)
  await act(async () => renderer.unmount())
  await mount(false)
  assert.equal(project, 1)
  assert.ok(byLabel('管理会话 原生历史 · DeepSeek Harness'))
  assert.doesNotMatch(textOf(root), /回复-1/)
  assert.equal(hostOps.some(op => ['connect', 'resume', 'send'].includes(op.op)), false)
})
