import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, buttonByText, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const { ProjectGithubMcpCard } = await loadDesktopModule('/src/ProjectGithubMcpCard.tsx')
after(closeComponentServer)

const ENDPOINT = 'https://api.githubcopilot.com/mcp/x/issues/readonly'
const PR_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/pull_requests/readonly'
const REPOS_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/repos/readonly'
const NOTICE = '已通过官方 GitHub MCP 远程只读端点读取 GitHub 数据。'

function liveIssueList(repository) {
  return {
    source: 'github_mcp', live: true, notice: NOTICE, repository, endpoint: ENDPOINT,
    issues: [
      { number: 101, title: '实时样例：只读 Issue', state: 'OPEN', author: 'waynewayne893', labels: ['read-only'], updatedAt: '2026-12-19T00:00:00Z' },
      { number: 102, title: '实时样例：切换项目应被拒绝', state: 'CLOSED', author: null, labels: [], updatedAt: null },
    ],
    totalCount: 2,
  }
}

async function tick(ms = 5) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

function repositoryInput(root) {
  return root.findAll(node => node.type === 'input' && node.props['aria-label'] === 'GitHub 仓库 owner/repo')[0]
}

test('repository save is default-off, enabling is explicit, and the live Issue list loads only on demand', async () => {
  const calls = []
  let binding = null
  let listCalls = 0
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args])
      if (command === 'read_project_github_mcp') return binding ? { ...binding } : null
      if (command === 'set_project_github_repository') {
        const same = binding && binding.repository === args.repository
        binding = {
          projectId: args.projectId,
          repository: args.repository,
          readOnlyEnabled: same ? binding.readOnlyEnabled : false,
          updatedAtMs: 10,
        }
        return { ...binding }
      }
      if (command === 'set_project_github_mcp_enabled') {
        assert.ok(binding)
        assert.equal(args.repository, binding.repository)
        binding = { ...binding, readOnlyEnabled: args.enabled, updatedAtMs: 11 }
        return { ...binding }
      }
      if (command === 'github_mcp_call') {
        listCalls += 1
        assert.deepEqual(args, {
          request: {
            projectId: 7,
            repository: 'acme/demo',
            tool: 'list_issues',
            arguments: { owner: 'acme', repo: 'demo' },
          },
        })
        return liveIssueList('acme/demo')
      }
      throw new Error('unexpected command ' + command)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(ProjectGithubMcpCard, { projectId: 7 })) })
    await tick()
    assert.deepEqual(calls, [['read_project_github_mcp', { projectId: 7 }]])
    assert.match(textOf(r.root), /尚未绑定 GitHub 仓库/)
    assert.equal(buttonByText(r.root, '保存仓库').props.disabled, true)
    assert.equal(buttonByText(r.root, '开启只读').props.disabled, true)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, true)
    assert.equal(buttonByText(r.root, '查看仓库信息').props.disabled, true)
    assert.equal(buttonByText(r.root, '查看 Pull Request').props.disabled, true)
    assert.equal(buttonByText(r.root, '查看分支').props.disabled, true)
    assert.equal(buttonByText(r.root, '查看提交').props.disabled, true)

    await act(async () => { repositoryInput(r.root).props.onChange({ target: { value: 'acme/demo' } }) })
    assert.equal(buttonByText(r.root, '保存仓库').props.disabled, false)
    await act(async () => { buttonByText(r.root, '保存仓库').props.onClick() })
    await tick()

    assert.match(textOf(r.root), /已绑定 acme\/demo · 尚未开启（默认关闭）/)
    assert.equal(buttonByText(r.root, '开启只读').props.disabled, false)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, true)
    assert.equal(listCalls, 0, 'binding a repository is not an Issue read')

    await act(async () => { buttonByText(r.root, '开启只读').props.onClick() })
    await tick()
    assert.match(textOf(r.root), /已开启只读（仅官方只读工具）/)
    assert.equal(buttonByText(r.root, '关闭只读').props['aria-pressed'], true)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, false)
    assert.equal(buttonByText(r.root, '查看仓库信息').props.disabled, false)
    assert.equal(buttonByText(r.root, '查看 Pull Request').props.disabled, false)
    assert.equal(buttonByText(r.root, '查看分支').props.disabled, false)
    assert.equal(buttonByText(r.root, '查看提交').props.disabled, false)
    assert.equal(listCalls, 0, 'enabling does not automatically call list_issues')

    await act(async () => { buttonByText(r.root, '查看 Issue 列表').props.onClick() })
    await tick()
    assert.equal(listCalls, 1)
    assert.match(textOf(r.root), /#101 实时样例：只读 Issue/)
    assert.match(textOf(r.root), /GitHub MCP · 实时只读/)
    assert.match(textOf(r.root), /GitHub Issue 列表 · acme\/demo/)
    assert.match(textOf(r.root), /已通过官方 GitHub MCP 远程只读端点读取 GitHub 数据/)
    assert.match(textOf(r.root), /更新于 2026-12-19T00:00:00Z/)

    await act(async () => { buttonByText(r.root, '关闭只读').props.onClick() })
    await tick()
    assert.match(textOf(r.root), /尚未开启（默认关闭）/)
    assert.doesNotMatch(textOf(r.root), /#101/)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, true)

    const saved = calls.filter(([command]) => command === 'set_project_github_repository')
    assert.deepEqual(saved, [['set_project_github_repository', { projectId: 7, repository: 'acme/demo' }]])
  } finally {
    if (r) await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('editing the repository blocks the old gate path and saving another repository turns the old opt-in off', async () => {
  const calls = []
  let binding = { projectId: 7, repository: 'acme/demo', readOnlyEnabled: true, updatedAtMs: 1 }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args])
      if (command === 'read_project_github_mcp') return { ...binding }
      if (command === 'set_project_github_repository') {
        binding = { ...binding, repository: 'acme/other', readOnlyEnabled: false, updatedAtMs: 2 }
        return { ...binding }
      }
      throw new Error('unexpected command ' + command)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(ProjectGithubMcpCard, { projectId: 7 })) })
    await tick()
    assert.match(textOf(r.root), /已开启只读（仅官方只读工具）/)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, false)

    await act(async () => { repositoryInput(r.root).props.onChange({ target: { value: 'https://github.com/ACME/OTHER.git' } }) })
    assert.match(textOf(r.root), /仓库输入已更改，先保存仓库再开启/)
    assert.equal(buttonByText(r.root, '关闭只读').props.disabled, true)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, true)
    assert.equal(buttonByText(r.root, '保存仓库').props.disabled, false)

    await act(async () => { buttonByText(r.root, '保存仓库').props.onClick() })
    await tick()
    assert.equal(calls.at(-1)[0], 'set_project_github_repository')
    assert.equal(calls.at(-1)[1].repository, 'https://github.com/ACME/OTHER.git')
    assert.match(textOf(r.root), /已绑定 acme\/other · 尚未开启（默认关闭）/)
    assert.equal(buttonByText(r.root, '开启只读').props.disabled, false)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, true)

    await act(async () => { repositoryInput(r.root).props.onChange({ target: { value: 'not a repository' } }) })
    assert.equal(buttonByText(r.root, '保存仓库').props.disabled, true)
  } finally {
    if (r) await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('a late binding read from the previous project cannot overwrite the switched project', async () => {
  const calls = []
  const pendingSeven = []
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args.projectId])
      if (command === 'read_project_github_mcp' && args.projectId === 7) {
        return new Promise(resolve => { pendingSeven.push(resolve) })
      }
      if (command === 'read_project_github_mcp' && args.projectId === 8) {
        return { projectId: 8, repository: 'beta/two', readOnlyEnabled: true, updatedAtMs: 1 }
      }
      throw new Error('unexpected command ' + command)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  let r
  const show = projectId => React.createElement(ProjectGithubMcpCard, { projectId })
  try {
    await act(async () => { r = TestRenderer.create(show(7)) })
    assert.match(textOf(r.root), /正在读取 GitHub MCP 状态/)
    await act(async () => { r.update(show(8)) })
    await tick()
    assert.match(textOf(r.root), /已开启只读（仅官方只读工具）/)
    assert.match(textOf(r.root), /beta\/two/)
    assert.doesNotMatch(textOf(r.root), /alpha\/one/)

    await act(async () => { pendingSeven[0]({ projectId: 7, repository: 'alpha/one', readOnlyEnabled: true, updatedAtMs: 1 }) })
    assert.match(textOf(r.root), /beta\/two/)
    assert.doesNotMatch(textOf(r.root), /alpha\/one/)

    await act(async () => { r.update(show(7)) })
    await tick()
    assert.match(textOf(r.root), /正在读取 GitHub MCP 状态/)
    assert.equal(pendingSeven.length, 2)
    await act(async () => { pendingSeven[1]({ projectId: 7, repository: 'alpha/one', readOnlyEnabled: false, updatedAtMs: 2 }) })
    await tick()
    assert.match(textOf(r.root), /alpha\/one/)
    assert.match(textOf(r.root), /尚未开启（默认关闭）/)

    assert.deepEqual(calls, [
      ['read_project_github_mcp', 7],
      ['read_project_github_mcp', 8],
      ['read_project_github_mcp', 7],
    ])
  } finally {
    if (r) await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('a host gate rejection is shown and no local Issue list is rendered', async () => {
  const binding = { projectId: 7, repository: 'acme/demo', readOnlyEnabled: true, updatedAtMs: 1 }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command) {
      if (command === 'read_project_github_mcp') return { ...binding }
      if (command === 'github_mcp_call') {
        throw '目标仓库与项目绑定的 GitHub 仓库不匹配 (repository_mismatch)'
      }
      throw new Error('unexpected command ' + command)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(ProjectGithubMcpCard, { projectId: 7 })) })
    await tick()
    await act(async () => { buttonByText(r.root, '查看 Issue 列表').props.onClick() })
    await tick()
    assert.match(textOf(r.root), /repository_mismatch/)
    assert.doesNotMatch(textOf(r.root), /本地合成 Issue 列表/)
    assert.equal(buttonByText(r.root, '查看 Issue 列表').props.disabled, false)
  } finally {
    if (r) await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('repository, Issue, PR, branch and commit reads use their official readonly tools and render typed results', async () => {
  const calls = []
  const binding = { projectId: 7, repository: 'acme/demo', readOnlyEnabled: true, updatedAtMs: 1 }
  const sha = 'a'.repeat(40)
  const commitSha = 'b'.repeat(40)
  const responses = {
    search_repositories: {
      source: 'github_mcp', live: true, notice: NOTICE, repository: 'acme/demo', endpoint: REPOS_ENDPOINT,
      repositoryInfo: {
        fullName: 'acme/demo', description: '只读仓库说明', defaultBranch: 'main', private: false, archived: false,
        updatedAt: '2026-12-19T00:00:00Z', openIssuesCount: 4,
      },
    },
    list_pull_requests: {
      source: 'github_mcp', live: true, notice: NOTICE, repository: 'acme/demo', endpoint: PR_ENDPOINT,
      pullRequests: [
        { number: 42, title: '实时样例 PR', state: 'open', draft: true, author: 'owner', updatedAt: '2026-12-19T00:00:00Z' },
      ],
    },
    list_branches: {
      source: 'github_mcp', live: true, notice: NOTICE, repository: 'acme/demo', endpoint: REPOS_ENDPOINT,
      branches: [{ name: 'main', sha, protected: true }],
    },
    list_commits: {
      source: 'github_mcp', live: true, notice: NOTICE, repository: 'acme/demo', endpoint: REPOS_ENDPOINT,
      commits: [{ sha: commitSha, message: '修复只读读取\n\n详细说明', authorName: 'Owner', authoredAt: '2026-12-19T00:00:00Z' }],
    },
  }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      if (command === 'read_project_github_mcp') return { ...binding }
      if (command === 'github_mcp_call') {
        calls.push(args.request)
        return responses[args.request.tool]
      }
      throw new Error('unexpected command ' + command)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(ProjectGithubMcpCard, { projectId: 7 })) })
    await tick()
    for (const [label, tool, expectedTexts] of [
      ['查看仓库信息', 'search_repositories', [/只读仓库说明/, /默认分支 main/, /公开仓库/]],
      ['查看 Pull Request', 'list_pull_requests', [/#42 实时样例 PR/, /草稿/]],
      ['查看分支', 'list_branches', [/main/, /受保护/]],
      ['查看提交', 'list_commits', [/修复只读读取/]],
    ]) {
      await act(async () => { buttonByText(r.root, label).props.onClick() })
      await tick()
      for (const expectedText of expectedTexts) assert.match(textOf(r.root), expectedText)
      assert.equal(calls.at(-1).tool, tool)
      assert.equal(calls.at(-1).projectId, 7)
      assert.equal(calls.at(-1).repository, 'acme/demo')
      assert.deepEqual(calls.at(-1).arguments, { owner: 'acme', repo: 'demo' })
      assert.match(textOf(r.root), /GitHub MCP · 实时只读/)
    }
    assert.doesNotMatch(textOf(r.root), /详细说明/)
    assert.deepEqual(calls.map(call => call.tool), [
      'search_repositories', 'list_pull_requests', 'list_branches', 'list_commits',
    ])
  } finally {
    if (r) await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('a malformed or wrong-endpoint result clears the previous view and shows an error', async () => {
  const binding = { projectId: 7, repository: 'acme/demo', readOnlyEnabled: true, updatedAtMs: 1 }
  let mode = 'issues'
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command) {
      if (command === 'read_project_github_mcp') return { ...binding }
      if (command === 'github_mcp_call') {
        if (mode === 'issues') return liveIssueList('acme/demo')
        return {
          source: 'github_mcp', live: true, notice: NOTICE, repository: 'acme/demo', endpoint: ENDPOINT,
          branches: [],
        }
      }
      throw new Error('unexpected command ' + command)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  let r
  try {
    await act(async () => { r = TestRenderer.create(React.createElement(ProjectGithubMcpCard, { projectId: 7 })) })
    await tick()
    await act(async () => { buttonByText(r.root, '查看 Issue 列表').props.onClick() })
    await tick()
    assert.match(textOf(r.root), /#101 实时样例：只读 Issue/)
    mode = 'branches'
    await act(async () => { buttonByText(r.root, '查看分支').props.onClick() })
    await tick()
    assert.doesNotMatch(textOf(r.root), /#101 实时样例：只读 Issue/)
    assert.match(textOf(r.root), /未能读取 GitHub 数据/)
  } finally {
    if (r) await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})
