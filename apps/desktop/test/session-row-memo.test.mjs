import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer } from './componentHarness.mjs'

const { ProjectSessionTree } = await loadDesktopModule('/src/ProjectSessionTree.tsx')
after(closeComponentServer)

const treeSource = readFileSync(
  fileURLToPath(new URL('../src/ProjectSessionTree.tsx', import.meta.url)), 'utf8',
)

const session = {
  key: 'codex:1', agentId: 'codex', sourceId: '1', title: '会话一', status: 'idle',
  updatedAt: null, projectId: 1, cwd: null, workspaceMode: 'host-isolated-empty-runtime', pinned: false,
}

const rowButton = renderer => renderer.root.findAll(node =>
  node.type === 'button' && typeof node.props.className === 'string' &&
  node.props.className.includes('alpha2-session-row'),
)[0]

test('a session row keeps its rendered output while the list is rebuilt around it', async t => {
  const selected = []
  const props = {
    projects: [{ id: 1, name: '项目' }],
    sessions: [session],
    activeKey: 'codex:1',
    activeProjectId: 1,
    onSelectProject: () => {},
    onSelectSession: value => selected.push(value),
    onManage: () => {},
  }
  let renderer
  await act(async () => { renderer = TestRenderer.create(React.createElement(ProjectSessionTree, props)) })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  const first = rowButton(renderer).props

  // The shell rebuilds the list on every clock tick. The same records go in,
  // so the row must not be rendered again.
  await act(async () => {
    renderer.update(React.createElement(ProjectSessionTree, { ...props, sessions: [session] }))
  })
  // assert.ok, not assert.equal: a diff of React props is slow and unreadable.
  assert.ok(rowButton(renderer).props === first, 'the memoized row kept its rendered output')

  // A changed record has to reach the row.
  const changed = { ...session, title: '会话二' }
  await act(async () => {
    renderer.update(React.createElement(ProjectSessionTree, { ...props, sessions: [changed] }))
  })
  assert.ok(rowButton(renderer).props !== first, 'a changed record is rendered again')

  // The row still selects its own record.
  await act(async () => { rowButton(renderer).props.onClick() })
  assert.equal(selected.length, 1)
  assert.equal(selected[0], changed)
})

test('the session row is memoized in the tree', () => {
  assert.match(treeSource, /const SessionLeaf = memo\(/)
})
