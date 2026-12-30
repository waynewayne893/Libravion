import { transportFixture } from './providerFixture.mjs'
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
const row = (id, projectId, name, turnCount = 1) => ({
  id, projectId, name, archived: false, lifecycleRevision: 0, lifecycleBlocked: false, turnCount, needsReview: false,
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

test('a session of no project is restored whatever the workspace is on', () => {
  const snapshot = { project: 1, session: null, projects: [{ id: 1 }, { id: 2 }], sessions: [] }
  // A session outside every project can be read while the workspace sits on
  // another project. Restoring it is not crossing a project boundary, so it
  // has to come back.
  rememberLocation({ view: 'session', projectId: null, preview: { agent: 'dsh', id: 'dsh-session-1' } })
  const restored = { view: 'session', projectId: null, preview: { agent: 'dsh', id: 'dsh-session-1' } }
  assert.deepEqual(restoreLocation(snapshot), restored)
  assert.deepEqual(restoreLocation({ ...snapshot, project: 2 }), restored)
  // A session of a project is still only restored while the workspace is
  // on that project.
  rememberLocation({ view: 'session', projectId: 1, preview: { agent: 'dsh', id: 'dsh-session-1' } })
  assert.equal(restoreLocation({ ...snapshot, project: 2 }).view, 'project')
  // A hint without a project is a hint about a session of no project.
  rememberLocation({ view: 'session', preview: { agent: 'dsh', id: 'dsh-session-1' } })
  assert.deepEqual(restoreLocation(snapshot), restored)
  // A Codex conversation is restored from the database, not from a hint.
  rememberLocation({ view: 'session', projectId: null, preview: { agent: 'codex', id: 'codex-session-1' } })
  assert.equal(restoreLocation(snapshot).view, 'project')
})

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
let root, renderer, directory, project, selected, edits, hold, preview, hostOps
let filing = null
function snapshot() {
  return structuredClone({
    projects: projects.map(item => filing && item.id === 1 ? { ...item, ...filing.row } : item),
    project, session: selected, sessionDirectory: directory, resources: [],
    sessions: directory.filter(s => s.projectId === project && !s.archived),
    turns: selected ? [{ id: selected, prompt: '消息-' + selected, state: 'completed', reply: '回复-' + selected }] : [],
  })
}
globalThis.__TAURI_INTERNALS__ = {
  transformCallback: () => 1, unregisterCallback() {},
  async invoke(cmd, args) {
    ;[cmd, args] = transportFixture(cmd, args)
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
      } else if (edit.kind === 'projectArchive') {
        if (edit.id !== project || edit.expectedRevision !== filing.row.archiveRevision) throw Error('stale')
        filing.row.archived = edit.archived
        filing.row.archiveRevision++
        if (filing.gate) await filing.gate.promise
        if (filing.drop) throw Error('lost after commit')
      } else if (edit.kind === 'renameSession') {
        const original = directory.find(row => row.id === edit.id)
        if (edit.expected.revision !== original.lifecycleRevision || edit.expected.projectId !== original.projectId ||
            edit.expected.turns !== original.turnCount) throw Error('stale')
        original.name = edit.name
        original.lifecycleRevision++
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
    if (cmd === 'provider_access') return { noProvider: true }
    if (cmd === 'google_identity_status') return { status: 'offline' }
    if (cmd === 'adapter') return { executable: null, blocked: true }
    if (cmd === 'native_preview_request') {
      const op = args.request
      hostOps.push(op)
      if (op.op === 'renameLocalSession') {
        const item = preview.sessions.find(row => row.agent === op.agent && row.id === op.edit.id)
        if (item.lifecycleRevision !== op.edit.expectedRevision || item.title !== op.edit.expectedTitle ||
            item.projectId !== op.edit.expectedProjectId || item.history.length !== op.edit.expectedTurns) throw Error('stale')
        item.title = op.edit.name
        item.lifecycleRevision++
      }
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
  filing = null
  storage.clear()
  if (renderer) await act(async () => renderer.unmount())
  renderer = null
})

async function mount(reset = true, localTitleSupported = false) {
  if (reset) {
    directory = fixture()
    project = selected = hold = null
    edits = []
    hostOps = []
    preview = { schema: 1, mode: 'persistent-preview', noProviderMode: true, autoStartDone: true, agents: {
      dsh: { connected: false, label: 'DeepSeek Harness', install: { available: false }, quota: { status: 'unknown', buckets: [] } }
    }, sessions: [{ localTitleSupported, id: '1', title: '原生历史', agent: 'dsh', nativeSessionId: 'native', history: [], projectId: null,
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
  assert.equal(input(), undefined, 'a disconnected project must not show a dead composer')
  assert.match(textOf(root), /在这个项目中接续工作/)
  assert.doesNotMatch(textOf(root), /未发草稿/)
  await click('讨论 · 2')
  assert.equal(selected, 4)
  assert.match(textOf(root), /回复-4/)
  assert.doesNotMatch(textOf(root), /回复-1/)
  await click('个人草稿')
  assert.equal(input().value, '未发草稿')
  assert.equal(hostOps.some(op => op.op === 'send'), false)
})

test('project filing needs confirmation and readback, survives restart and never reparents a conversation', async () => {
  filing = { row: { archived: false, archiveRevision: 0 }, drop: true }
  await mount()
  const before = structuredClone(directory)
  await click('周报 · 1')
  await click('归档项目')
  assert.match(textOf(root), /保留会话、文件夹和授权/)
  await click('取消')
  assert.deepEqual(edits.map(edit => edit.kind), ['select'])
  await click('归档项目')
  const confirm = buttonByText(root, '确认归档项目').props.onClick
  await act(async () => { confirm(); confirm() })
  assert.deepEqual(edits.slice(1), [{ kind: 'projectArchive', id: 1, expectedName: '周报',
    expectedRevision: 0, archived: true }])
  assert.equal(project, 1)
  assert.match(textOf(root), /项目已归档/)
  assert.match(textOf(root), /已归档项目/)
  assert.ok(byLabel('管理会话 讨论 · Codex'))
  assert.deepEqual(directory, before)
  await click('周报 · 2')
  await act(async () => renderer.unmount())
  await mount(false)
  assert.equal(project, 2)
  assert.equal(byLabel('展开周报 · 1'), undefined)
  const group = root.findByProps({ className: 'project-archive-group' })
  const toggle = group.findByType('button')
  assert.equal(toggle.props['aria-expanded'], false)
  await act(async () => { toggle.props.onClick() })
  assert.ok(byLabel('展开周报 · 1'))
  await click('周报 · 1')
  filing.drop = false
  await click('恢复项目')
  assert.deepEqual(edits.at(-1), { kind: 'projectArchive', id: 1, expectedName: '周报',
    expectedRevision: 1, archived: false })
  assert.doesNotMatch(textOf(root), /已归档项目/)
  assert.deepEqual(directory, before)
  assert.equal(hostOps.some(op => ['connect', 'send', 'sessionLifecycle'].includes(op.op)), false)
})

test('a late project archive receipt cannot redirect a selection or replace a draft', async () => {
  const gate = Promise.withResolvers()
  filing = { row: { archived: false, archiveRevision: 0 }, gate }
  await mount()
  await click('个人草稿')
  await act(async () => input().onChange({ target: { value: '保留本地草稿' } }))
  await click('周报 · 1')
  await click('归档项目')
  await click('确认归档项目')
  assert.equal(edits.at(-1).kind, 'projectArchive')
  await click('个人草稿')
  await act(async () => { gate.resolve(); await gate.promise })
  assert.equal(selected, 1)
  assert.equal(project, null)
  assert.equal(input().value, '保留本地草稿')
  assert.match(textOf(root), /已归档项目/)
  assert.equal(edits.filter(edit => edit.kind === 'projectArchive').length, 1)
})

test('only the exact idle Codex snapshot can be renamed and a receipt must confirm the new title', () => {
  const change = prepareChange(session, session, { rename: '  新名称 ' }, 2)
  assert.deepEqual(change, { action: 'rename', name: '新名称', projectId: 2, expectedProjectId: 2,
    expectedRevision: 1, expectedTurns: 2 })
  const receipt = { projectId: 2, name: '新名称', archived: false, lifecycleRevision: 2 }
  assert.equal(confirmsChange(receipt, change), true)
  assert.equal(confirmsChange({ ...receipt, name: '旧名称' }, change), false)
  for (const rename of ['讨论', ' ', 'a\nb', '字'.repeat(81), 'a\0b']) {
    assert.equal(prepareChange(session, session, { rename }, 2), null)
  }
  assert.ok(prepareChange(session, session, { rename: '字'.repeat(80) }, 2))
  for (const patch of [{ status: 'running' }, { agentId: 'dsh' }, { sourceId: '01' },
    { sourceId: '9007199254740992' }, { lifecycle: { ...session.lifecycle, archived: true } }]) {
    const changed = { ...session, ...patch }
    assert.equal(prepareChange(changed, changed, { rename: '更新' }, 2), null)
  }
  assert.equal(prepareChange({ ...session, title: '新' }, session, { rename: '更新' }, 2), null)
  assert.equal(prepareChange(session, session, { rename: '更新' }, 1), null)
})

test('renaming a different session preserves selected draft and prevents IME submission and duplicate clicks', async () => {
  await mount()
  await click('个人草稿')
  await act(async () => input().onChange({ target: { value: '不发送' } }))
  await press('展开周报 · 1')
  await press('管理会话 讨论 · Codex')
  await click('重命名')
  const field = () => root.findByType('dialog').findByType('input').props
  const save = () => buttonByText(root.findByType('dialog'), '保存名称').props
  assert.equal(field().value, '讨论')
  assert.equal(save().disabled, true)
  await act(async () => field().onChange({ target: { value: '   ' } }))
  assert.equal(save().disabled, true)
  await act(async () => field().onChange({ target: { value: ' 新会话标题 ' } }))
  assert.equal(save().disabled, false)
  const enter = props => field().onKeyDown({ key: 'Enter', nativeEvent: props, preventDefault() {} })
  await act(async () => {
    enter({ isComposing: true })
    enter({ keyCode: 229 })
    field().onCompositionStart()
    enter({})
    field().onCompositionEnd()
  })
  assert.deepEqual(edits.map(e => e.kind), ['select'])
  await act(async () => { const clickSave = save().onClick; clickSave(); clickSave() })
  assert.deepEqual(edits.slice(1), [{ kind: 'renameSession', id: 2, name: '新会话标题',
    expected: { projectId: 1, revision: 0, turns: 1 } }])
  assert.equal(selected, 1)
  assert.equal(project, null)
  assert.equal(input().value, '不发送')
  assert.ok(byLabel('管理会话 新会话标题 · Codex'))
  assert.equal(directory[2].name, '讨论')
  assert.equal(hostOps.some(op => op.op === 'send'), false)
})

test('a stale rename reads back once and cannot overwrite another session or retry on its own', async () => {
  await mount()
  await press('管理会话 个人草稿 · Codex')
  await click('重命名')
  const field = () => root.findByType('dialog').findByType('input').props
  await act(async () => field().onChange({ target: { value: '旧弹窗' } }))
  directory[0].lifecycleRevision++
  directory[0].name = '并发修改'
  await click('保存名称')
  assert.match(textOf(root.findByType('dialog')), /未能确认变更/)
  assert.equal(directory[0].name, '并发修改')
  assert.equal(edits.length, 1)
  assert.ok(byLabel('管理会话 并发修改 · Codex'))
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

test('local rename targets exact preview owner without affecting a Codex draft of the same ID', async () => {
  await mount(true, true)
  await click('个人草稿')
  await act(async () => input().onChange({ target: { value: '不发送' } }))
  const afterStartup = hostOps.length
  await press('管理会话 原生历史 · DeepSeek Harness')
  await click('重命名')
  const dialog = () => root.findByType('dialog')
  assert.match(textOf(dialog()), /仅修改本机显示名称/)
  await act(async () => dialog().findByType('input').props.onChange({ target: { value: '  资料核对  ' } }))
  const save = buttonByText(dialog(), '保存名称').props.onClick
  await act(async () => { save(); save() })
  assert.deepEqual(hostOps.slice(afterStartup), [{
    op: 'renameLocalSession', agent: 'dsh', edit: { id: '1', name: '资料核对', expectedTitle: '原生历史',
      expectedProjectId: null, expectedRevision: 0, expectedTurns: 0 },
  }])
  assert.ok(byLabel('管理会话 资料核对 · DeepSeek Harness'))
  assert.equal(directory[0].name, '个人草稿')
  assert.equal(selected, 1)
  assert.equal(input().value, '不发送')
  assert.deepEqual(edits.map(e => e.kind), ['select'])
  await act(async () => renderer.unmount())
  await mount(false)
  assert.ok(byLabel('管理会话 资料核对 · DeepSeek Harness'))
  assert.equal(preview.sessions[0].nativeSessionId, 'native')
})

test('a stale or misrouted preview title can never request an implicit rename', () => {
  const entry = { ...session, key: 'cursor-agent:1', agentId: 'grok-build', localTitleSupported: true }
  assert.equal(prepareChange(entry, entry, { rename: '新名称' }, 2).action, 'rename')
  for (const patch of [{ localTitleSupported: false }, { key: 'dsh:1' }, { title: 'changed' },
    { lifecycle: { ...entry.lifecycle, turns: 3 } }]) {
    assert.equal(prepareChange({ ...entry, ...patch }, entry, { rename: '新名称' }, 2), null)
  }
})

test('Preview navigation and local moves keep the exact owner even when Codex shares a source id', async () => {
  await mount()
  await click('原生历史')
  await press('管理会话 原生历史 · DeepSeek Harness')
  assert.doesNotMatch(textOf(root.findByType('dialog')), /重命名/)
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

// Drive the actual Desktop callbacks with independently delayed creation IPC.
// A React render can still have session=null while another create has selected
// a Codex row on disk. Simulate a restart from SQLite + presentation hints.
const crossHostCases = ['dsh', 'codex', 'home'].flatMap(latest =>
  ['dsh', 'codex'].map(first => ({ latest, first, previewProject: null })))
// Same project, same local ID on both hosts. A stale render with a null
// session must never be taken as proof that the SQLite selection is clear.
for (const first of ['dsh', 'codex']) crossHostCases.push({ latest: 'dsh', first, previewProject: 1 })
crossHostCases.push({ latest: 'existing', first: 'codex', previewProject: 1 })
function handoffFor(agentId, modelId, text) {
  const route = agentId === 'codex'
    ? { runtimeId: 'fixture', catalogEpoch: 1, effort: 'high' }
    : { runtimeId: 'rt-dsh', catalogEpoch: null, effort: 'high' }
  return {
    projectId: 1, destination: { agentId, modelId, text, route },
    items: [{ id: 'record', version: 2 }], ticket: 'synthetic-confirmation',
    preview: '【Libravion · 项目交接 v1】\n已确认：保留中文标题\n' + text,
  }
}
function expectedRedemption({ projectId, ...packet }) {
  return { projectId, request: { op: 'redeem', sessionId: '5', ...packet } }
}
for (const transfer of ['confirm', 'reject']) {
  crossHostCases.push({ latest: 'dsh', first: 'dsh', previewProject: 1, transfer })
}
for (const { latest, first, previewProject, transfer } of crossHostCases) {
  const scope = (previewProject === null ? '' : ' in the same project') + (transfer ? ' / ' + transfer : '')
  test('parallel creation restores the newest ' + latest + ' choice after ' + first + ' replies first' + scope, async () => {
    const api = globalThis.__TAURI_INTERNALS__
    const original = api.invoke
    const gates = { dsh: Promise.withResolvers(), codex: Promise.withResolvers() }
    const sent = [], focused = [], writes = [], redemptions = [], codexTurns = []
    const packet = transfer ? handoffFor('deepseek-harness', 'ds', 'B') : undefined
    directory = fixture()
    project = previewProject
    selected = hold = null
    edits = []
    const anchor = Promise.withResolvers()
    const target = {
      id: '5', agent: 'dsh', title: 'Fresh DSH', projectId: previewProject, nativeSessionId: 'native-5',
      open: true, locked: false, history: [], model: 'ds', effort: 'high',
      config: { currentModel: 'ds', currentEffort: 'high', modelConfigId: 'model', effortConfigId: 'effort',
        models: [{ group: 'ds', groupName: 'DS', value: 'ds', name: 'DS' }], efforts: [{ value: 'high', name: 'High' }] },
    }
    const peer = { schema: 1, mode: 'persistent-preview', storeError: null, autoStartDone: true, sessions: [],
      agents: { dsh: { label: 'DeepSeek Harness', connected: true, blocked: false, runtime: 'rt-dsh',
        transport: 'acp', next: 'ds-1', install: {}, catalog: target.config, quota: { status: 'unknown', buckets: [] } } } }
    api.invoke = async (cmd, args) => {
      ;[cmd, args] = transportFixture(cmd, args)
      if (cmd === 'provider_access') return { noProvider: false }
      if (cmd === 'adapter') return { executable: 'fixture', blocked: false, warning: null }
      if (cmd === 'harness_capabilities') return {
        version: 1, profiles: ['chatOnly', 'engineeringReadOnly', 'controlledWorkspaceWrite', 'controlledToolExecution']
          .map(profile => ({ profile, available: profile === 'chatOnly' })),
        nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
        cancelActiveTurn: true, strictMediumVerified: false,
      }
      if (cmd === 'connect') return { runtimeId: 'rt-cx', epoch: 1, models: [
        { id: 'cx', model: 'cx', displayName: 'CX', reasoningCapability: 'supported',
          supportedReasoningEfforts: [{ value: 'high', description: 'high' }], defaultReasoningEffort: 'high' },
      ] }
      if (cmd === 'workspace' && args.edit?.kind === 'session') {
        await gates.codex.promise
        directory.push(row(5, 1, 'Fresh Codex', 0))
        project = args.edit.project
        selected = 5
        writes.push('codex')
        return { ...snapshot(), turns: [] }
      }
      if (cmd === 'workspace' && !args.edit && selected === 5) {
        return { ...snapshot(), turns: structuredClone(codexTurns) }
      }
      if (cmd === 'workspace' && args.edit?.kind === 'select') writes.push('select')
      if (cmd === 'project_context_request') {
        redemptions.push(args)
        if (transfer === 'reject') throw Error('private host failure')
        return { message: packet.preview }
      }
      if (cmd === 'send_text') {
        sent.push(['codex', args.session, args.prompt])
        directory.find(item => item.id === args.session).turnCount++
        codexTurns.push({ id: 5, prompt: args.prompt, reply: 'OK', requestId: args.requestId, state: 'completed',
          runtimeId: args.runtimeId, model: args.model, threadId: 'thread-5', turnId: 'turn-5' })
        return null
      }
      if (cmd === 'native_preview_request') {
        const op = args.request
        if (op.op === 'new' || op.op === 'newInProject') {
          assert.equal(op.op, previewProject === null ? 'new' : 'newInProject')
          assert.equal(op.projectId ?? null, previewProject)
          await gates.dsh.promise
          peer.sessions.push(target)
          return { ...structuredClone(peer), createdSessionId: '5' }
        }
        if (op.op === 'send') {
          sent.push([op.agent, op.id, op.text])
          peer.agents.dsh.next = 'ds-2'
          target.history.push({ request: op.request, prompt: op.text, state: 'completed',
            outcome: { runtimeId: 'rt-dsh', sessionId: 'native-5', requestId: op.request, businessResult: 'text', text: 'OK' } })
        }
        return structuredClone(peer)
      }
      return original(cmd, args)
    }
    try {
      await mount(false)
      const shell = () => root.find(n => typeof n.props.onStartCodexSession === 'function').props
      const begin = {
        codex: () => shell().onStartCodexSession('A', 'cx', 'high', 1, () => focused.push('codex')),
        dsh: () => shell().onStartPreviewSession('B', 'ds', 'high', 'deepseek-harness', previewProject, () => focused.push('dsh'), packet),
      }
      let older, newer
      const goHome = latest === 'home'
      const lastAgent = latest === 'codex' ? 'codex' : 'dsh'
      await act(async () => { older = begin[lastAgent === 'dsh' ? 'codex' : 'dsh']() })
      await act(async () => { newer = begin[lastAgent]() })
      if (goHome) await act(async () => { shell().onNewConversation() })
      const chooseExisting = latest === 'existing'
      await act(async () => { gates[first].resolve() })
      if (chooseExisting) hold = anchor
      await act(async () => { gates[first === 'dsh' ? 'codex' : 'dsh'].resolve() })
      if (chooseExisting) {
        // The Preview selection has reached the host but its reply is pending.
        // An explicit sidebar selection must win and cancel the unsent turn.
        assert.deepEqual(writes, ['codex', 'select'])
        assert.equal(hold, null)
        await click('个人草稿')
        assert.deepEqual(writes, ['codex', 'select'])
        await act(async () => { anchor.resolve() })
      }
      assert.deepEqual(await Promise.all([older, newer]), [!goHome, !goHome && !chooseExisting && transfer !== 'reject'])
      assert.deepEqual(redemptions, packet ? [expectedRedemption(packet)] : [])
      if (transfer === 'reject') {
        assert.equal(shell().previewView.draft, 'B')
        assert.match(shell().previewNotice.text, /交接未通过复核.*未发送/)
        assert.doesNotMatch(shell().previewNotice.text, /private|保留中文标题/)
      }
      const expectedSends = []
      if (!goHome) expectedSends.push(['codex', 5, 'A'])
      if (!goHome && !chooseExisting && transfer !== 'reject') expectedSends.push(['dsh', '5', packet?.preview ?? 'B'])
      assert.deepEqual(sent.sort(), expectedSends)
      assert.deepEqual(focused, goHome || chooseExisting ? [] : [latest])
      const expectedWrites = latest === 'codex' ? ['codex'] : ['codex', 'select']
      if (chooseExisting) expectedWrites.push('select')
      assert.deepEqual(writes, expectedWrites)
      const [expected, persistedProject, persistedSession] = {
        home: [null, null, null],
        existing: ['codex:1', null, 1],
        codex: ['codex:5', 1, 5],
        dsh: ['dsh:5', previewProject, null],
      }[latest]
      assert.deepEqual([project, selected], [persistedProject, persistedSession])
      assert.equal(shell().activeSessionKey, expected)
      await act(async () => renderer.unmount())
      await mount(false)
      assert.equal(shell().activeSessionKey, expected)
      assert.deepEqual(sent.sort(), expectedSends, 'restart must not replay either message')
      if (chooseExisting) assert.match(textOf(root), /回复-1/)
    } finally {
      anchor.resolve()
      gates.dsh.resolve()
      gates.codex.resolve()
      api.invoke = original
    }
  })
}

for (const outcome of ['stream', 'login', 'lost', 'handoff', 'retyped', 'handoff-rejected', 'handoff-navigated', 'foreign-ack']) {
  test('B1 first message keeps the correct receipt and draft: ' + outcome, async () => {
    const api = globalThis.__TAURI_INTERNALS__
    const original = api.invoke
    directory = fixture()
    selected = project = hold = null
    hostOps = []
    edits = []
    preview = { schema: 1, mode: 'persistent-preview', noProviderMode: false,
      autoStartDone: true, agents: {}, sessions: [] }
    const gate = Promise.withResolvers()
    const calls = []
    const turns = []
    const prompt = '中文流式测试'
    const packet = outcome.startsWith('handoff') ? handoffFor('codex', 'a', prompt) : undefined
    const parent = packet ? 1 : null
    project = parent
    const redemptions = [], creations = []
    const message = packet?.preview ?? prompt
    let channel
    api.invoke = async (cmd, args) => {
      ;[cmd, args] = transportFixture(cmd, args)
      if (cmd === 'provider_access') return { noProvider: false }
      if (cmd === 'adapter') return { executable: 'fixture', blocked: false, macB1Chat: true }
      if (cmd === 'harness_capabilities') return {
        version: 1, profiles: ['chatOnly', 'engineeringReadOnly', 'controlledWorkspaceWrite', 'controlledToolExecution']
          .map(profile => ({ profile, available: profile === 'chatOnly' })),
        nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
        cancelActiveTurn: true, strictMediumVerified: false,
      }
      if (cmd === 'connect') {
        channel = args.events
        return { runtimeId: 'fixture', epoch: 1, models: [
          { id: 'a', model: 'a', displayName: 'A', reasoningCapability: 'supported',
            supportedReasoningEfforts: [{ value: 'high', description: 'high' }], defaultReasoningEffort: 'high' },
        ] }
      }
      if (cmd === 'workspace') {
        if (args.edit?.kind === 'session') {
          selected = 5
          creations.push(args.edit)
          directory.push(row(5, parent, args.edit.name, 0))
        }
        return { ...snapshot(), turns: structuredClone(turns) }
      }
      if (cmd === 'project_context_request') {
        redemptions.push(args)
        if (outcome === 'handoff-rejected') throw Error('private host failure')
        if (outcome === 'handoff-navigated') await gate.promise
        return { message: packet.preview }
      }
      if (cmd !== 'send_text') return original(cmd, args)
      calls.push(args)
      if (outcome === 'login') throw { notSent: true, reason: 'login' }
      if (outcome === 'lost') throw Error('missing IPC receipt')
      const emit = (seq, kind, data = null) => channel.onmessage({
        version: 1, seq, kind, data, runtimeId: args.runtimeId, sessionId: args.session,
        requestId: args.requestId, threadId: 'thread', turnId: 'turn',
      })
      emit(1, 'turn.started')
      emit(2, 'text.delta', { itemId: 'a', text: '流式' })
      await gate.promise
      directory.find(item => item.id === args.session).turnCount++
      turns.push({ id: 1, prompt: args.prompt, reply: '流式回复', requestId: args.requestId, state: 'completed',
        runtimeId: args.runtimeId, model: args.model, threadId: 'thread', turnId: outcome === 'foreign-ack' ? 'other-turn' : 'turn' })
      emit(3, 'turn.completed')
    }
    try {
      await mount(false)
      const shell = () => root.find(n => typeof n.props.onStartCodexSession === 'function').props
      let sent
      await act(async () => { sent = shell().onStartCodexSession(prompt, 'a', 'high', parent, () => {}, packet) })
      assert.deepEqual(creations, [{ kind: 'session', name: prompt, project: parent }])
      assert.deepEqual(redemptions, packet ? [expectedRedemption(packet)] : [])
      if (outcome === 'handoff-navigated') {
        await act(async () => { shell().onNewConversation() })
        await act(async () => gate.resolve())
        assert.equal(await sent, false)
        assert.equal(calls.length, 0)
        return
      }
      if (outcome === 'handoff-rejected') {
        assert.equal(await sent, false)
        assert.equal(calls.length, 0)
        assert.equal(shell().codexView.draft, prompt)
        assert.match(shell().codexView.notice, /交接未通过复核.*未发送/)
        assert.doesNotMatch(shell().codexView.notice, /private|保留中文标题/)
        return
      }
      assert.equal(calls.length, 1)
      assert.equal(calls[0].prompt, message)
      if (outcome === 'foreign-ack') await act(async () => gate.resolve())
      if (outcome === 'stream' || outcome === 'handoff' || outcome === 'retyped') {
        const live = shell().codexView
        assert.equal(live.draft, '')
        assert.equal(live.messages.at(-1).text, message)
        assert.equal(live.streamingText, '流式')
        if (outcome === 'retyped') {
          await act(async () => shell().onCodexDraftChange(prompt))
          assert.equal(shell().codexView.draft, prompt)
        }
        await act(async () => gate.resolve())
        assert.equal(await sent, true)
        assert.deepEqual(shell().codexView.messages.map(m => m.text), [message, '流式回复'])
        assert.equal(shell().codexView.draft, outcome === 'retyped' ? prompt : '')
      } else {
        assert.equal(await sent, false)
        assert.equal(shell().codexView.draft, prompt)
        assert.match(shell().codexView.notice, outcome === 'login' ? /未发送.*官方账号登录/ : /未收到发送确认/)
        assert.equal(shell().execution.stage, outcome === 'login' ? 'notSent' : 'unknown')
        if (outcome === 'lost' || outcome === 'foreign-ack') assert.equal(shell().codexView.canSend, false)
        if (outcome === 'foreign-ack') {
          assert.equal(shell().codexView.messages.some(message => message.text === '流式回复'), false)
        }
      }
      assert.equal(calls.length, 1)
    } finally {
      gate.resolve()
      api.invoke = original
    }
  })
}
