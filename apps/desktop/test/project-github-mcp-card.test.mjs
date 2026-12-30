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

function discovery(tool, revision = 1, projectId = 7) {
  return { tool, revision, projectId, protocol: '2025-06-18', pages: 1 }
}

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
          expectedRevision: 11,
          request: {
            projectId: 7,
            repository: 'acme/demo',
            tool: 'list_issues',
            arguments: { owner: 'acme', repo: 'demo' },
          },
        })
        return { ...liveIssueList('acme/demo'), discovery: discovery('list_issues', 11) }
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
    assert.match(textOf(r.root), /已核对工具并调用 list_issues · MCP 2025-06-18/)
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

test('only known gate codes reach the UI and internal errors cannot leak paths or credentials', async () => {
  let reason = 'private-synthetic-marker (repository_mismatch)'
  const binding = { projectId: 7, repository: 'acme/demo', readOnlyEnabled: true, updatedAtMs: 1 }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command) {
      if (command === 'read_project_github_mcp') return { ...binding }
      if (command === 'github_mcp_call') {
        throw reason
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
    assert.match(textOf(r.root), /目标仓库与项目绑定的仓库不一致/)
    assert.doesNotMatch(textOf(r.root), /private-synthetic-marker/)
    for (const [cause, hint] of [
      [{ code: 'grant_changed', message: 'private-synthetic-marker' }, /授权已变化/],
      ['cancelled', /已取消/],
      ['tool_unavailable', /没有提供所选工具/],
      ['discovery_incomplete', /未能核对完整工具列表/],
      ['github_mcp_protocol', /未确认兼容的工具协议/],
      ['private-synthetic-marker', /未能读取 GitHub 数据/],
    ]) {
      reason = cause
      await act(async () => { buttonByText(r.root, '查看 Issue 列表').props.onClick() })
      await tick()
      assert.match(textOf(r.root), hint)
      assert.doesNotMatch(textOf(r.root), /private-synthetic-marker/)
    }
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
        { number: 43, title: '待核对', state: 'closed', draft: null, author: null, updatedAt: null },
      ],
    },
    list_branches: {
      source: 'github_mcp', live: true, notice: NOTICE, repository: 'acme/demo', endpoint: REPOS_ENDPOINT,
      branches: [{ name: 'main', sha, protected: true }, { name: 'preview', sha, protected: null }],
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
        assert.equal(args.expectedRevision, binding.updatedAtMs)
        return { discovery: discovery(args.request.tool), ...responses[args.request.tool] }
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
      ['查看 Pull Request', 'list_pull_requests', [/#42 实时样例 PR/, /草稿/, /草稿状态未知/]],
      ['查看分支', 'list_branches', [/main/, /受保护/, /保护状态未知/]],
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
        if (mode === 'issues') return { ...liveIssueList('acme/demo'), discovery: discovery('list_issues') }
        return {
          discovery: discovery('list_branches'),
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

async function evidenceView(run, reply) {
  const calls = []
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      if (command === 'read_project_github_mcp' || command === 'set_project_github_mcp_enabled') {
        return { projectId: args.projectId, repository: args.projectId === 7 ? 'acme/demo' : 'acme/second',
          readOnlyEnabled: args.enabled ?? true, updatedAtMs: 1 }
      }
      assert.equal(command, 'github_mcp_call')
      calls.push(args.request)
      assert.equal(args.expectedRevision, 1)
      return { discovery: discovery(args.request.tool, 1, args.request.projectId), ...await reply(args.request) }
    },
    transformCallback() { return 1 },
    unregisterCallback() {},
  }
  const card = projectId => React.createElement(ProjectGithubMcpCard, { projectId })
  let renderer
  try {
    await act(async () => { renderer = TestRenderer.create(card(7)) })
    const root = renderer.root
    const change = async (label, value) => act(async () => {
      root.findByProps({ 'aria-label': label }).props.onChange({ target: { value } })
    })
    const click = async label => act(async () => { buttonByText(root, label).props.onClick() })
    const input = value => change('同仓库证据', value)
    await run({ root, calls, click, change, input,
      submit: () => click('读取并核对'),
      select: async id => act(async () => { renderer.update(card(id)) }),
      written: () => root.findAllByProps({ 'aria-label': 'GitHub 引用地址' }).map(node => node.props.value),
    })
  } finally {
    if (renderer) await act(async () => renderer.unmount())
    delete globalThis.__TAURI_INTERNALS__
  }
}

test('evidence reads only a bound canonical reference and only after a click', async () => {
  const base = 'https://github.com/acme/demo/'
  const sha = 'ab'.repeat(20)
  await evidenceView(async ({ root, calls, input, change, submit, written }) => {
    for (const invalid of [
      '', '123', '#123', 'abcd123', '0'.repeat(40), 'a'.repeat(64),
      base + 'issues/01', base + 'pull/0', base + 'pull/9007199254740992', base + 'issues/4#issuecomment-812',
      base + 'issues/4?x=y', base + 'issues/4/', base + 'issues/4\n5', base + 'pull/%34',
      base + 'pull/../issues/4', base + 'commit/' + sha + '/diff', 'https://github.com/acme/other/issues/4',
      'https://github.com:443/acme/demo/issues/4', 'http://github.com/acme/demo/issues/4',
      'https://a@github.com/acme/demo/issues/4', 'https://github.com.invalid/acme/demo/pull/4',
    ]) {
      await input(invalid)
      assert.equal(buttonByText(root, '读取并核对').props.disabled, true)
      await submit()
    }
    await input('https://github.com/ACME/Demo/issues/102')
    await change('Issue 状态', 'CLOSED')
    assert.equal(calls.length, 0)
    await submit()
    assert.deepEqual(calls, [{ projectId: 7, repository: 'acme/demo', tool: 'list_issues',
      arguments: { owner: 'acme', repo: 'demo', state: 'CLOSED', perPage: 100 } }])
    assert.match(textOf(root), /切换项目应被拒绝/)
    assert.doesNotMatch(textOf(root), /实时样例：只读 Issue/)
    assert.deepEqual(written(), [base + 'issues/102'])
    await input(base + 'issues/555')
    assert.deepEqual(written(), [])
    await submit()
    assert.match(textOf(root), /本次列表未找到目标，无法判断是否存在/)
    assert.deepEqual(written(), [])
    await input(base + 'pull/42')
    await submit()
    assert.deepEqual(calls.at(-1).arguments, { owner: 'acme', repo: 'demo', state: 'all', perPage: 100 })
    assert.match(textOf(root), /closed.*草稿状态未知/)
    assert.doesNotMatch(textOf(root), /已合并|已通过验收/)
    assert.deepEqual(written(), [base + 'pull/42'])
    for (const ref of [sha.toUpperCase(), base + 'commit/' + sha]) {
      await input(ref)
      await submit()
      assert.deepEqual(calls.at(-1).arguments, { owner: 'acme', repo: 'demo', sha, perPage: 1 })
      assert.match(textOf(root), /可查看的提交说明/)
      assert.deepEqual(written(), [base + 'commit/' + sha])
    }
    assert.equal(calls.length, 5)
  }, request => {
    if (request.tool === 'list_issues') return liveIssueList(request.repository)
    const meta = { source: 'github_mcp', live: true, notice: NOTICE, repository: request.repository }
    if (request.tool === 'list_pull_requests') {
      return { ...meta, endpoint: PR_ENDPOINT, pullRequests: [
        { number: 42, title: 'title', state: 'closed', draft: null, author: null, updatedAt: null },
      ] }
    }
    return { ...meta, endpoint: REPOS_ENDPOINT, commits: [
      { sha, message: '标题\n\n可查看的提交说明', authorName: null, authoredAt: null },
    ] }
  })
})

test('duplicates, conflicting states, wrong endpoints, SHA substitutions and secrets cannot pass as evidence', async () => {
  const sha = 'ac'.repeat(20)
  const issue = liveIssueList('acme/demo')
  const meta = { source: 'github_mcp', live: true, notice: NOTICE, repository: issue.repository, endpoint: REPOS_ENDPOINT }
  const row = { sha, authorName: null, authoredAt: null, message: 'unrelated' }
  const bad = [
    { ...issue, issues: [issue.issues[0], issue.issues[0]] },
    { ...issue, issues: [{ ...issue.issues[0], state: 'CLOSED' }] },
    { ...issue, endpoint: PR_ENDPOINT },
    { ...issue, repository: 'acme/other' },
    { ...issue, live: false },
    { ...issue, discovery: undefined },
    { ...issue, discovery: discovery('list_issues', 2) },
    { ...issue, discovery: discovery('list_issues', 1, 9) },
    { ...issue, discovery: discovery('list_commits') },
    { ...issue, discovery: { ...discovery('list_issues'), pages: 0 } },
    { ...issue, discovery: { ...discovery('list_issues'), protocol: 'private' } },
    { ...meta, commits: [{ ...row, sha: 'b'.repeat(40) }] },
    { ...meta, commits: [{ ...row, sha: '0'.repeat(40) }] },
    { ...meta, commits: [row, { ...row, sha: 'b'.repeat(40) }] },
    { ...meta, commits: [row, { ...row, sha: sha.toUpperCase() }] },
  ]
  const responses = [...bad, { ...meta, commits: [{ ...row, message: 'fake\n\n<analysis>hidden</analysis>', authorName: 'token=secret-value' }] }]
  await evidenceView(async ({ root, input, submit, written }) => {
    for (const response of bad) {
      await input(response.issues ? 'https://github.com/acme/demo/issues/101' : sha)
      await submit()
      assert.match(textOf(root), /未能读取 GitHub 数据/)
      assert.doesNotMatch(textOf(root), /列表中匹配|unrelated/)
      assert.deepEqual(written(), [])
    }
    await input(sha)
    await submit()
    assert.match(textOf(root), /内容已隐藏/)
    assert.doesNotMatch(textOf(root), /fake|hidden|secret-value/)
    assert.equal(responses.length, 0)
  }, () => responses.shift())
})

test('a pending lookup is single-flight and cannot survive A to B to A, a repository edit, or opt-out', async () => {
  let complete
  await evidenceView(async ({ root, input, click, submit, change, calls, select, written }) => {
    const url = 'https://github.com/acme/demo/issues/101'
    await input(url)
    await submit()
    assert.equal(buttonByText(root, '读取并核对').props.disabled, true)
    await submit()
    await click('查看分支')
    assert.equal(calls.length, 1)
    await select(8)
    await select(7)
    await act(async () => { complete(liveIssueList('acme/demo')) })
    assert.deepEqual(written(), [])
    assert.equal(root.findByProps({ 'aria-label': '同仓库证据' }).props.value, '')
    await input(url)
    await submit()
    assert.deepEqual(written(), [url])
    await change('GitHub 仓库 owner/repo', 'other/demo')
    assert.deepEqual(written(), [])
    assert.equal(root.findAllByProps({ 'aria-label': '同仓库证据' }).length, 0)
    await change('GitHub 仓库 owner/repo', 'acme/demo')
    await input(url)
    await submit()
    assert.deepEqual(written(), [url])
    await click('关闭只读')
    assert.deepEqual(written(), [])
    assert.equal(root.findAllByProps({ 'aria-label': '同仓库证据' }).length, 0)
    assert.equal(calls.length, 3)
  }, () => complete ? liveIssueList('acme/demo') : new Promise(resolve => { complete = resolve }))
})
