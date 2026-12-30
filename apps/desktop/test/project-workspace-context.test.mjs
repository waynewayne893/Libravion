import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const { ProjectWorkspaceContextCard } = await loadDesktopModule('/src/ProjectWorkspaceContextCard.tsx')
const { previewSessionsToUnified, codexSessionsToUnified } = await loadDesktopModule('/src/unifiedSession.ts')
const { createActivityState } = await loadDesktopModule('/src/runtime.ts')
after(closeComponentServer)

test('project workspace context reports only sessions scoped to the project and real host cwds', async () => {
  const sessions = [
    { id: 'dsh-1', agent: 'dsh', projectId: 7, cwd: 'C:\\preview\\dsh' },
    { id: 'dsh-2', agent: 'dsh', projectId: 7, cwd: 'C:\\preview\\dsh' },
    { id: 'agy-1', agent: 'antigravity', projectId: 7, cwd: 'C:\\preview\\antigravity' },
    { id: 'other', agent: 'dsh', projectId: 8, cwd: 'C:\\preview\\other-project' },
  ]
  let r
  await act(async () => {
    r = TestRenderer.create(React.createElement(ProjectWorkspaceContextCard, {
      projectId: 7, previewSessions: sessions, codexSessionCount: 3,
    }))
  })
  try {
    const text = textOf(r.root)
    assert.match(text, /Codex · 本项目 3 条会话/)
    assert.match(text, /DeepSeek Harness · 本项目 2 条 Preview 会话/)
    assert.match(text, /Antigravity · 本项目 1 条 Preview 会话/)
    assert.ok(text.includes('C:\\preview\\dsh'))
    assert.ok(text.includes('C:\\preview\\antigravity'))
    assert.doesNotMatch(text, /other-project/)
    assert.match(text, /统一列表中的 cwd 为 null/)
    assert.match(text, /不会自动重发/)
    const details = r.root.findByType('details')
    assert.equal(details.props.open, undefined)
    assert.match(textOf(details), /重启后恢复项目内会话与已选会话/)
    assert.match(textOf(details), /都不会把项目文件夹当作执行工作目录/)
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('project workspace context explains empty project preview lists without inventing a cwd', async () => {
  let r
  await act(async () => {
    r = TestRenderer.create(React.createElement(ProjectWorkspaceContextCard, {
      projectId: 7, previewSessions: [], codexSessionCount: 0,
    }))
  })
  try {
    const text = textOf(r.root)
    assert.match(text, /尚无归属本项目的 Preview 会话。/g)
    assert.doesNotMatch(text, /宿主固定的 Preview 工作目录/)
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('unified sessions keep the real provider cwd and mark Codex as an isolated runtime without a reported cwd', () => {
  const snapshot = { sessions: [
    {
      id: 'dsh-1', agent: 'dsh', title: 'DSH', projectId: 7, cwd: 'C:\\preview\\dsh', createdAt: 1,
      history: [], open: true, present: true, locked: false, config: null, model: null, effort: null, nativeSessionId: null,
    },
    {
      id: 'agy-1', agent: 'antigravity', title: 'AGY', projectId: 7, cwd: 'C:\\preview\\antigravity', createdAt: 2,
      history: [], open: true, present: true, locked: false, config: null, model: null, effort: null, nativeSessionId: null,
    },
    { id: 'legacy', agent: 'dsh', title: 'legacy', createdAt: 0, history: [], open: false, present: false, locked: false, config: null, model: null, effort: null, nativeSessionId: null },
  ] }
  const preview = previewSessionsToUnified(snapshot, null)
  assert.equal(preview[0].cwd, 'C:\\preview\\dsh')
  assert.equal(preview[0].projectId, 7)
  assert.equal(preview[0].workspaceMode, 'host-managed-preview-workspace')
  assert.equal(preview[1].cwd, 'C:\\preview\\antigravity')
  assert.equal(preview[2].cwd, null)
  const codex = codexSessionsToUnified({
    sessions: [{ id: 1, name: 'Codex session' }], turns: [], selectedSessionId: 1,
    activityState: createActivityState(), busy: false, projectId: 5,
  })
  assert.equal(codex.length, 1)
  assert.equal(codex[0].cwd, null)
  assert.equal(codex[0].projectId, 5)
  assert.equal(codex[0].workspaceMode, 'host-isolated-empty-runtime')
})
