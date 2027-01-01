import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const { ProjectSessionTree } = await loadDesktopModule('/src/ProjectSessionTree.tsx')
after(closeComponentServer)

test('a long session tree keeps the accessible name on each button as status and order change', async t => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    key: 'codex:' + i, agentId: 'codex', sourceId: String(i), title: i < 2 ? '讨论' : '会话 ' + i,
    projectId: null, status: 'idle', updatedAt: null, pinned: false, cwd: '/private/hidden',
  }))
  const selected = [], managed = []
  const tree = sessions => React.createElement(ProjectSessionTree, {
    projects: [], sessions, activeKey: rows[1].key, activeProjectId: null,
    onSelectSession: s => selected.push(s), onManage: s => managed.push(s), onSelectProject() {},
  })
  let root
  await act(async () => { root = TestRenderer.create(tree(rows)) })
  t.after(() => act(async () => root.unmount()))
  const leaves = () => root.root.findAllByProps({ className: 'session-leaf' })
  const buttons = leaf => leaf.findAllByType('button')
  const first = leaves()
  assert.equal(first.length, 100)
  const [open, manage] = buttons(first[1])
  assert.equal(open.props['aria-label'], 'Codex 讨论 · 2（空闲）')
  assert.equal(open.props.title, '讨论 · 2')
  assert.equal(open.props['aria-current'], true)
  assert.equal(manage.props['aria-label'], '管理会话 讨论 · 2 · Codex')
  assert.equal(textOf(open.findByType('bdi')), '讨论 · 2')
  assert.equal(first.flatMap(leaf => leaf.findAllByProps({ className: 'sr-only' })).length, 0)
  const changed = { ...rows[1], status: 'needs_human' }
  await act(async () => root.update(tree([changed, rows[0], ...rows.slice(2)])))
  const [updated, action] = buttons(leaves()[0])
  assert.equal(updated.props['aria-label'], 'Codex 讨论 · 2（需要你处理）')
  assert.equal(updated.props['aria-current'], true)
  assert.equal(buttons(leaves()[1])[0].props['aria-label'], 'Codex 讨论 · 1（空闲）')
  await act(async () => { updated.props.onClick(); action.props.onClick() })
  assert.deepEqual(selected, [changed])
  assert.deepEqual(managed, [changed])
})

test('a clock update reuses the project rows but selection, metadata and action changes propagate', async t => {
  let reads = 0
  const sessions = Array.from({ length: 100 }, (_, i) => ({
    get key() { reads++; return 'codex:' + i },
    agentId: 'codex', sourceId: String(i), title: '会话 ' + i,
    projectId: null, status: 'idle', updatedAt: null, pinned: false,
  }))
  const initial = { projects: [], sessions, activeProjectId: null,
    onSelectSession: () => assert.fail('stale selection'), onManage: () => assert.fail('stale action') }
  // The shell recreates the project handler each second. It belongs to
  // the heading, and is not an input to any of the session buttons.
  const tree = (activeKey, patch) => React.createElement(ProjectSessionTree, {
    ...initial, activeKey, onSelectProject() {}, ...patch,
  })
  let root
  await act(async () => { root = TestRenderer.create(tree(null)) })
  t.after(() => act(async () => root.unmount()))
  for (const active of [null, 'codex:99']) {
    await act(async () => root.update(tree(active)))
    reads = 0
    await act(async () => root.update(tree(active)))
    assert.equal(reads, 0)
  }
  const buttons = () => root.root.findAllByProps({ className: 'session-leaf' }).at(-1).findAllByType('button')
  assert.equal(buttons()[0].props['aria-current'], true)
  const selected = [], managed = []
  const handlers = { onSelectSession: s => selected.push(s), onManage: s => managed.push(s) }
  await act(async () => root.update(tree('codex:99', handlers)))
  await act(async () => { buttons()[0].props.onClick(); buttons()[1].props.onClick() })
  const renamed = { ...sessions[99], title: '已改名', status: 'needs_human' }
  await act(async () => root.update(tree('codex:1', {
    ...handlers, sessions: [...sessions.slice(0, -1), renamed],
  })))
  assert.equal(buttons()[0].props['aria-current'], false)
  assert.equal(buttons()[0].props['aria-label'], 'Codex 已改名（需要你处理）')
  await act(async () => { buttons()[0].props.onClick(); buttons()[1].props.onClick() })
  assert.deepEqual(selected, [sessions[99], renamed])
  assert.deepEqual(managed, [sessions[99], renamed])
})
