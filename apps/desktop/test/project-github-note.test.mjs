import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { React, TestRenderer, act, buttonByText, textOf, loadDesktopModule, closeComponentServer } from './componentHarness.mjs'
globalThis.window = globalThis
const { ProjectGithubMcpCard } = await loadDesktopModule('/src/ProjectGithubMcpCard.tsx')
after(closeComponentServer)

async function usingCard(run, answer, live = false) {
  const calls = []
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push({ command, ...args })
      if (command === 'read_project_github_mcp') {
        return { projectId: args.projectId, repository: 'acme/demo', readOnlyEnabled: live, updatedAtMs: 8 }
      }
      if (args.request?.op === 'discard') return null
      return answer(args.request, command, args)
    },
  }
  const card = projectId => React.createElement(ProjectGithubMcpCard, { projectId })
  let r
  try {
    await act(async () => { r = TestRenderer.create(card(7)) })
    const root = r.root
    const field = label => root.findByProps({ 'aria-label': label })
    const change = (label, value) => act(async () => field(label).props.onChange({ target: { value } }))
    const click = label => act(async () => {
      const b = buttonByText(root, label)
      assert.equal(!!b.props.disabled, false)
      b.props.onClick()
    })
    const fill = async () => {
      await change('Issue 编号', '49')
      await change('项目记录说明', '复核数据处理')
    }
    await run({ root, change, click, field, fill, calls, select: id => act(async () => r.update(card(id))) })
  } finally {
    if (r) await act(async () => r.unmount())
    delete globalThis.__TAURI_INTERNALS__
  }
}

const preview = { ticket: 'checked', preview: '本地人工记录 · 复核数据处理' }

test('a disabled remote can save an exact human record after review with no remote call or delegation', async () => {
  await usingCard(async ({ root, calls, click, fill, field, change }) => {
    await fill()
    await change('记录类型', 'review')
    await change('关联对象', 'grok-build')
    await change('PR 编号（可选）', '71')
    await change('CI 运行编号（可选）', '52579390776')
    await change('Issue 评论编号（可选）', '8194413862')
    await change('完整提交 SHA', 'A'.repeat(40))
    assert.equal(calls.length, 1)
    await click('预览项目记录')
    assert.equal(textOf(field('项目记录预览')), preview.preview)
    const note = { repository: 'acme/demo', updatedAtMs: 8, issue: 49, pull: 71, run: 52579390776, comment: 8194413862,
      commit: 'a'.repeat(40), agentId: 'grok-build', kind: 'review', text: '复核数据处理' }
    assert.deepEqual(calls[1], { command: 'project_context_request', projectId: 7, request: { op: 'githubNote', note } })
    await click('返回编辑')
    assert.equal(calls.at(-1).request.op, 'discard')
    assert.equal(field('关联对象').props.value, note.agentId)
    await change('项目记录说明', '检查原始样本')
    await click('预览项目记录')
    const save = buttonByText(root, '确认保存到项目').props.onClick
    await act(async () => { save(); save() })
    const confirmations = calls.filter(c => c.request?.op === 'confirmGithubNote')
    assert.deepEqual(confirmations, [{ command: 'project_context_request', projectId: 7, request: {
      op: 'confirmGithubNote', note: { ...note, text: '检查原始样本' }, confirmation: preview,
    } }])
    assert.match(textOf(root), /已保存到项目记录 · acme\/demo #49/)
    assert.equal(field('项目记录说明').props.value, '')
    assert.deepEqual([...new Set(calls.map(c => c.command))], ['read_project_github_mcp', 'project_context_request'])
  }, r => r.op === 'githubNote' ? preview : { id: 'local', version: 1 })
})

test('unsafe ids, shortened references, zero SHA and excessive Unicode text never reach the host', async () => {
  await usingCard(async ({ root, change, field, calls, fill }) => {
    await fill()
    for (const [name, bad] of [['Issue 编号', '02'], ['Issue 编号', '1e7'], ['PR 编号（可选）', '49'],
      ['CI 运行编号（可选）', '9007199254740992'], ['Issue 评论编号（可选）', 'https://example.org'],
      ['完整提交 SHA', '0000000'], ['完整提交 SHA', '0'.repeat(40)], ['项目记录说明', '字'.repeat(1001)]]) {
      const old = field(name).props.value
      await change(name, bad)
      assert.ok(buttonByText(root, '预览项目记录').props.disabled, name)
      await change(name, old)
    }
    assert.equal(calls.length, 1)
  }, () => assert.fail())
})

test('switching back to the same repository ignores a late preview and discards it at its original project', async () => {
  let finish
  await usingCard(async ({ root, calls, select, click, fill, field }) => {
    await fill()
    await click('预览项目记录')
    await select(9)
    await select(7)
    await act(async () => finish(preview))
    assert.doesNotMatch(textOf(root), /复核数据处理|确认保存到项目/)
    assert.equal(field('Issue 编号').props.value, '')
    assert.deepEqual(calls.at(-1), { command: 'project_context_request', projectId: 7, request: { op: 'discard', ticket: 'checked' } })
  }, () => new Promise(resolve => { finish = resolve }))
})

test('a read-only switch preserves the draft but invalidates an earlier review', async t => {
  const errors = t.mock.method(console, 'error')
  await usingCard(async ({ fill, click, field, calls, root }) => {
    await fill()
    await click('预览项目记录')
    await click('开启只读')
    assert.equal(field('项目记录说明').props.value, '复核数据处理')
    assert.match(textOf(root), /设置已变化，请重新预览/)
    assert.equal(calls.at(-1).request.op, 'discard')
    await click('预览项目记录')
    assert.equal(calls.at(-1).request.note.updatedAtMs, 9)
    assert.equal(field('同仓库证据').props.value, '')
    assert.equal(errors.mock.calls.some(call => String(call.arguments[0]).includes('same key')), false,
      'local note and live lookup must have distinct component identities')
  }, (_, command, args) => command === 'set_project_github_mcp_enabled'
    ? { projectId: args.projectId, repository: args.repository, readOnlyEnabled: true, updatedAtMs: 9 }
    : preview)
})

test('a lost save receipt cannot be replayed by the project note form', async () => {
  await usingCard(async ({ root, calls, click, fill }) => {
    await fill()
    await click('预览项目记录')
    await click('确认保存到项目')
    assert.match(textOf(root), /保存结果未确认/)
    assert.doesNotMatch(textOf(root), /PRIVATE|已保存到项目记录|确认保存到项目|预览项目记录/)
    await click('已核对项目记录')
    assert.equal(buttonByText(root, '预览项目记录').props.disabled, true)
    assert.equal(calls.filter(c => c.request?.op === 'confirmGithubNote').length, 1)
  }, r => { if (r.op === 'githubNote') return preview; throw new Error('PRIVATE') })
})

test('a matched Issue only contributes its number by explicit choice, never the remote title or body', async () => {
  await usingCard(async ({ change, click, field, calls }) => {
    await change('同仓库证据', 'https://github.com/acme/demo/issues/49')
    await click('读取并核对')
    assert.equal(field('Issue 编号').props.value, '')
    await click('填入刚核对的 Issue #49')
    assert.equal(field('Issue 编号').props.value, '49')
    assert.equal(field('项目记录说明').props.value, '')
    assert.deepEqual(calls.map(c => c.command), ['read_project_github_mcp', 'github_mcp_call'])
  }, () => ({
    discovery: { tool: 'list_issues', revision: 8, projectId: 7, protocol: '2025-06-18', pages: 1 },
    source: 'github_mcp', live: true, notice: '已通过官方 GitHub MCP 远程只读端点读取 GitHub 数据。',
    repository: 'acme/demo', endpoint: 'https://api.githubcopilot.com/mcp/x/issues/readonly',
    issues: [{ number: 49, title: '不应自动复制', state: 'OPEN', author: null, labels: [], updatedAt: null }], totalCount: 1,
  }), true)
})
