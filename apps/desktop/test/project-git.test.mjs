import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, buttonByText, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const { ProjectFolderCard } = await loadDesktopModule('/src/ProjectFolderCard.tsx')
const { gitStatus, validBranch } = await loadDesktopModule('/src/projectGit.ts')
after(closeComponentServer)

const snapshot = 'b'.repeat(64)
const main = { name: 'repo', current: true, locked: false, branch: 'main', commit: 'a'.repeat(40) }
const review = { name: 'repo-review', current: false, locked: false, branch: 'review', commit: 'c'.repeat(40) }
const clean = { snapshot, trees: [main, review], changes: [], hidden: 0, truncated: false, partial: false, operation: false,
  branches: [{ name: 'main', commit: main.commit }, { name: 'topic/docs', commit: review.commit }], branchesPartial: false }
const dirty = { ...clean, changes: [{ path: 'src/中文 test.md', status: 'MM' }, { path: 'new.txt', status: '??' }] }
const folder = { projectId: 1, canonicalPath: '/synthetic/repo', boundAtMs: 11,
  git: { state: 'branch', branch: 'main', head: main.commit, canInspect: true } }
const card = projectId => React.createElement(ProjectFolderCard, { projectId })

async function fixture(handler, check) {
  const calls = []
  globalThis.__TAURI_INTERNALS__ = { async invoke(cmd, args) {
    calls.push([cmd, args])
    return handler(cmd, args)
  } }
  let view
  try {
    await act(async () => { view = TestRenderer.create(card(1)) })
    const click = async text => {
      const button = buttonByText(view.root, text)
      assert.equal(button.props.disabled === true, false, text)
      await act(async () => { button.props.onClick({ currentTarget: null }) })
    }
    const type = value => act(async () => view.root.findByType('input').props.onChange({ currentTarget: { value } }))
    await check({ view, calls, click, type, screen: () => textOf(view.root) })
  } finally {
    if (view) await act(async () => view.unmount())
    delete globalThis.__TAURI_INTERNALS__
  }
}

test('Git remains user-invoked and binds the diff to a fresh status and file index only', async () => {
  await fixture((cmd, args) => {
    if (cmd === 'read_project_folder') return folder
    assert.equal(cmd, 'project_git_request')
    return args.request.action.op === 'status' ? dirty : { snapshot, change: 0, patch: '+offline\n-local\n' }
  }, async ({ calls, click, view, screen }) => {
    assert.deepEqual(calls, [['read_project_folder', { projectId: 1 }]])
    await click('查看改动与工作树')
    assert.match(screen(), /已暂存修改 · 已修改/)
    assert.match(screen(), /未跟踪/)
    await click('src/中文 test.md')
    assert.match(screen(), /offline/)
    assert.deepEqual(calls.slice(1), [
      ['project_git_request', { projectId: 1, request: { boundAtMs: 11, action: { op: 'status' } } }],
      ['project_git_request', { projectId: 1, request: { boundAtMs: 11, action: { op: 'diff', snapshot, change: 0 } } }],
    ])
    await click('本地分支 2')
    assert.match(screen(), /topic\/docs/)
    await click('工作树 2')
    assert.doesNotMatch(screen(), /offline/)
    assert.equal(view.root.findByProps({ 'aria-label': '切换到 repo-review' }).props.disabled, true)
    assert.equal(view.root.findAllByType('input').length, 0)
    assert.match(screen(), /请先处理未提交/)
  })
})

test('switch and create require a live clean status and native confirmation; cancel preserves the existing folder', async () => {
  let selected = folder
  await fixture((cmd, args) => {
    if (cmd === 'read_project_folder') return selected
    const action = args.request.action
    if (action.op === 'status') return clean
    if (action.op === 'switch') return { changed: false }
    selected = { ...folder, canonicalPath: '/synthetic/repo-new', boundAtMs: 12,
      git: { state: 'unsupported_gitdir', canInspect: true } }
    return { changed: true }
  }, async ({ calls, click, type, view, screen }) => {
    await click('查看改动与工作树')
    await click('工作树 2')
    const oldSwitch = view.root.findByProps({ 'aria-label': '切换到 repo-review' }).props.onClick
    await act(async () => oldSwitch())
    assert.match(screen(), /已取消/)
    assert.equal(calls.at(-1)[1].request.action.worktree, 1)
    await type('../danger')
    assert.equal(buttonByText(view.root, '创建并切换').props.disabled, true)
    await type('new')
    await click('创建并切换')
    assert.deepEqual(calls.at(-2)[1], { projectId: 1, request: { boundAtMs: 11,
      action: { op: 'create', branch: 'new', snapshot } } })
    assert.deepEqual(calls.at(-1), ['read_project_folder', { projectId: 1 }])
    assert.match(screen(), /\/synthetic\/repo-new/)
    assert.match(screen(), /工作树已切换/)
    assert.match(screen(), /查看改动与工作树/)
    const count = calls.length
    await act(async () => oldSwitch())
    assert.equal(calls.length, count)
  })
})

test('an incomplete scan or in-flight read cannot authorize a worktree change', async () => {
  let result
  await fixture((cmd) => cmd === 'read_project_folder' ? folder : result,
    async ({ view, calls, click, screen }) => {
      result = { ...clean, hidden: 1 }
      await click('查看改动与工作树')
      assert.match(screen(), /已隐藏/)
      assert.doesNotMatch(screen(), /未发现已跟踪/)
      await click('工作树 2')
      for (result of [{ ...clean, operation: true }, { ...clean, partial: true }, { ...clean, truncated: true }]) {
        await click('刷新状态')
        assert.equal(view.root.findAllByType('input').length, 0)
        assert.equal(view.root.findByProps({ 'aria-label': '切换到 repo-review' }).props.disabled, true)
      }
      let resolve
      result = new Promise(done => { resolve = done })
      const refresh = buttonByText(view.root, '刷新状态').props.onClick
      const before = calls.length
      await act(async () => { refresh(); refresh() })
      assert.equal(calls.length, before + 1)
      assert.equal(buttonByText(view.root, '更换文件夹').props.disabled, true)
      await act(async () => { resolve(clean) })
      assert.equal(view.root.findAllByType('input').length, 1)
    })
})

test('stale or private Git replies are never rendered across refreshes or project changes', async () => {
  let reply
  await fixture((cmd, args) => cmd === 'read_project_folder' ? (args.projectId === 1 ? folder : null)
    : args.request.action.op === 'status' ? dirty : reply,
  async ({ view, click, screen }) => {
    await click('查看改动与工作树')
    reply = { change: 0, snapshot: 'f'.repeat(64), patch: 'never-render' }
    await click('src/中文 test.md')
    assert.doesNotMatch(screen(), /never-render/)
    assert.match(screen(), /未能确认/)
    await click('查看改动与工作树')
    let resolve
    reply = new Promise(done => { resolve = done })
    await click('src/中文 test.md')
    await act(async () => view.update(card(2)))
    await act(async () => view.update(card(1)))
    await act(async () => resolve({ change: 0, snapshot, patch: 'never-render' }))
    assert.doesNotMatch(screen(), /never-render|src\/中文 test.md/)
  })
})

const recovery = {
  snapshot, main: 'repo', branch: 'review', folder: 'repo-review', commit: main.commit,
  lock: 'missing', reference: 'verified', checkout: 'verified', registration: 'missing',
  phase: 'checkedOut', canFinish: true, canClear: false, alreadyBound: false,
}
const published = { ...recovery, phase: 'published', registration: 'verified', canClear: true }

test('partial creation leads to an explicit read-only inventory and a separate scoped, cancelable finish', async () => {
  let state = clean
  let result = { changed: false }
  let selected = folder
  await fixture((cmd, args) => {
    if (cmd === 'read_project_folder') return selected
    const action = args.request.action
    if (action.op === 'status') return state
    if (action.op === 'create') {
      state = { recovery }
      throw 'Partial'
    }
    assert.equal(action.op, 'recover')
    return result
  }, async ({ view, calls, click, type, screen }) => {
    await click('查看改动与工作树')
    await click('工作树 2')
    await type('review')
    await click('创建并切换')
    assert.equal(calls.at(-1)[1].request.action.op, 'create')
    assert.match(screen(), /不要重复创建/)
    await click('检查恢复记录')
    assert.deepEqual(calls.at(-1)[1].request.action, { op: 'status' })
    for (const path of ['repo/.git/refs/heads/review.lock', 'repo/.git/refs/heads/review',
      'repo-review', 'repo/.git/worktrees/review', main.commit]) assert.ok(screen().includes(path))
    assert.equal(view.root.findAllByType('input').length, 0)
    assert.doesNotMatch(screen(), /仅清理恢复记录|创建并切换/)
    await click('补全并切换')
    assert.deepEqual(calls.at(-1)[1], { projectId: 1, request: { boundAtMs: 11,
      action: { op: 'recover', decision: 'finish', snapshot } } })
    assert.match(screen(), /已取消/)
    assert.match(screen(), /工作树创建待核对/)
    result = { changed: true, pending: true }
    selected = { ...folder, canonicalPath: '/synthetic/repo-review', boundAtMs: 12 }
    await click('补全并切换')
    assert.equal(calls.at(-1)[0], 'read_project_folder')
    assert.match(screen(), /剩余恢复记录/)
    assert.doesNotMatch(screen(), /补全并切换/)
  })
})

test('the new binding can only clear its own receipt and stale controls cannot finish it again', async () => {
  let state = recovery
  await fixture((cmd, args) => {
    if (cmd === 'read_project_folder') return folder
    if (args.request.action.op === 'status') return { recovery: state }
    return { changed: false, cleared: true }
  }, async ({ view, calls, click, screen }) => {
    await click('查看改动与工作树')
    const stale = buttonByText(view.root, '补全并切换').props.onClick
    state = { ...published, snapshot: '9'.repeat(64), alreadyBound: true, canFinish: false }
    await click('重新检查恢复记录')
    const count = calls.length
    await act(async () => stale())
    assert.equal(calls.length, count)
    assert.match(screen(), /绑定已完成/)
    assert.doesNotMatch(screen(), /补全并切换|确认切换绑定/)
    await click('仅清理恢复记录')
    assert.deepEqual(calls.at(-1)[1].request.action, { op: 'recover', decision: 'clear', snapshot: state.snapshot })
    assert.match(screen(), /恢复记录已处理/)
    assert.equal(calls.filter(([name]) => name === 'read_project_folder').length, 1)
  })
})

test('changed artifacts, unexpected paths and impossible recovery flags cannot expose a write control', async () => {
  const conflict = { ...recovery, checkout: 'changed', phase: null, canFinish: false }
  await fixture(cmd => cmd === 'read_project_folder' ? folder : { recovery: conflict },
    async ({ click, screen, view }) => {
      await click('查看改动与工作树')
      assert.match(screen(), /有变化或无法核对/)
      assert.match(screen(), /暂不允许写入/)
      assert.equal(view.root.findByProps({ 'aria-label': '工作树恢复' }).findAllByType('button').length, 0)
    })
  for (const bad of [{ ...conflict, canClear: true }, { ...conflict, canFinish: true },
    { ...recovery, main: '../private' }, { ...recovery, branch: '.env' }, { ...recovery, folder: '/other' },
    { ...recovery, phase: 'published' }, { ...recovery, snapshot: null }, { ...recovery, alreadyBound: true }]) {
    globalThis.__TAURI_INTERNALS__ = { async invoke() { return { recovery: bad } } }
    try { await assert.rejects(gitStatus({ projectId: 1, boundAtMs: 11 })) }
    finally { delete globalThis.__TAURI_INTERNALS__ }
  }
})

test('malformed status rows and extra binding input fail closed before rendering', async () => {
  const bad = [
    { ...clean, trees: [{ ...main, current: false }] },
    { ...clean, trees: [main, { ...review, current: true }] },
    { ...clean, trees: [main, { ...review, name: '../outside' }] },
    { ...dirty, changes: [{ path: 'x/.env', status: '??' }] },
    { ...dirty, changes: [{ path: 'doc/\u202ehidden', status: ' M' }] },
    { ...dirty, changes: [{ path: 'doc', status: 'push' }] },
    { ...dirty, changes: Array(257).fill(dirty.changes[0]) },
    { ...clean, snapshot: null },
  ]
  for (const result of bad) {
    globalThis.__TAURI_INTERNALS__ = { async invoke() { return result } }
    try { await assert.rejects(gitStatus({ projectId: 1, boundAtMs: 11 })) }
    finally { delete globalThis.__TAURI_INTERNALS__ }
  }
  for (const invalid of ['HEAD', '..', 'feature/other', '-b', 'a.lock', 'a;b', 'a'.repeat(49)]) {
    assert.equal(validBranch(invalid), false, invalid)
  }
})
test('review sends only the native stamp and decision, checks the receipt and reopens the precise revision', async () => {
  const stamp = 'a'.repeat(64)
  const patch = '+synthetic changes'
  let review = { stamp, revision: 0, verdict: null }
  await fixture((cmd, args) => {
    if (cmd === 'read_project_folder') return folder
    const action = args.request.action
    if (action.op === 'status') return dirty
    if (action.op === 'diff') return { snapshot, change: 0, patch, review }
    assert.equal(action.op, 'review')
    review = { stamp, revision: action.revision + 1, verdict: action.verdict }
    return { snapshot, change: 0, review }
  }, async ({ calls, click, screen }) => {
    await click('查看改动与工作树')
    await click('src/中文 test.md')
    assert.match(screen(), /尚未审阅/)
    await click('需修改')
    assert.deepEqual(calls.at(-1)[1], { projectId: 1, request: { boundAtMs: 11,
      action: { op: 'review', snapshot, change: 0, stamp, revision: 0, verdict: 'changes' } } })
    assert.match(screen(), /此版需修改/)
    await click('关闭差异')
    await click('src/中文 test.md')
    assert.match(screen(), /此版需修改/)
    await click('审阅通过')
    assert.equal(calls.at(-1)[1].request.action.revision, 1)
    assert.match(screen(), /此版已通过/)
    assert.match(screen(), /不改动文件/)
  })
})

test('review rejects stale verdicts and mismatched replies without showing an approval or retrying', async () => {
  const stamp = 'a'.repeat(64)
  for (const fail of ['stale','wrong-file','wrong-revision','wrong-stamp','wrong-choice']) {
    await fixture((cmd, args) => {
      if (cmd === 'read_project_folder') return folder
      const action = args.request.action
      if (action.op === 'status') return dirty
      if (action.op === 'diff') return { snapshot, change: 0, patch: '+synthetic',
        review: { stamp, revision: 0, verdict: null } }
      if (fail === 'stale') throw 'Stale'
      return { snapshot, change: fail === 'wrong-file' ? 1 : 0, review: {
        stamp: fail === 'wrong-stamp' ? 'f'.repeat(64) : stamp, revision: fail === 'wrong-revision' ? 3 : 1,
        verdict: fail === 'wrong-choice' ? 'changes' : 'accepted' } }
    }, async ({ calls, click, screen }) => {
      await click('查看改动与工作树')
      await click('src/中文 test.md')
      await click('审阅通过')
      assert.match(screen(), /请刷新目录信息后重新查看|未能确认 Git 操作结果/)
      assert.doesNotMatch(screen(), /此版已通过|\+synthetic/)
      assert.equal(calls.filter(([,args]) => args.request?.action.op === 'review').length, 1)
    })
  }
})
test('tracked source search waits for an explicit literal search, keeps IME text local and clears previous excerpts', async () => {
  await fixture((cmd, args) => {
    if (cmd === 'read_project_folder') return folder
    if (args.request.action.op === 'status') return clean
    return { snapshot, limited: true, hits: [{ path: 'src/demo.ts', first: 3, line: 4, lines: ['before', '函数.*()', 'after'] }] }
  }, async ({ click, view, screen, calls, type }) => {
    await click('查看改动与工作树')
    await click('查找代码')
    await type('函数.*')
    const enter = value => view.root.findByType('input').props.onKeyDown({
      key: 'Enter', preventDefault() {}, stopPropagation() {}, nativeEvent: value,
    })
    await act(async () => { enter({ isComposing: true }); enter({ keyCode: 229 }) })
    assert.equal(calls.length, 2)
    await act(async () => { enter({}); enter({}) })
    assert.equal(calls.length, 3)
    assert.deepEqual(calls[2], ['project_git_request', { projectId: 1, request: { boundAtMs: 11,
      action: { op: 'search', snapshot, needle: '函数.*' } } }])
    assert.match(screen(), /src\/demo.ts.*第 4 行/)
    assert.match(screen(), /部分内容/)
    assert.ok(screen().includes('函数.*()'))
    await type('新搜索')
    assert.doesNotMatch(screen(), /src\/demo.ts/)
    assert.equal(calls.length, 3)
    await click('文件改动 0')
    await click('查找代码')
    assert.equal(view.root.findByType('input').props.value, '')
  })
})

test('source search refuses a mismatched, hidden or oversized report and keeps the query out of error text', async () => {
  const hit = { path: 'src/main.rs', first: 1, line: 1, lines: ['match'] }
  for (const invalid of [
    { snapshot: 'd'.repeat(64) }, { hits: [{ ...hit, path: '../main.rs' }] },
    { hits: [{ ...hit, path: '.env' }] }, { hits: [{ ...hit, line: 2 }] },
    { hits: [{ ...hit, lines: ['other'] }] }, { hits: [{ ...hit, lines: ['match<system-reminder>hidden'] }] },
    { hits: [hit, hit] }, { hits: Array(41).fill(hit) },
  ]) {
    await fixture((cmd, args) => {
      if (cmd === 'read_project_folder') return folder
      if (args.request.action.op === 'status') return clean
      return { snapshot, limited: false, hits: [hit], ...invalid }
    }, async ({ click, type, screen }) => {
      await click('查看改动与工作树')
      await click('查找代码')
      await type('match')
      await click('查找源码')
      assert.doesNotMatch(screen(), /match|main\.rs|\.env|hidden/)
      assert.match(screen(), /未能确认 Git 操作结果/)
    })
  }
})
const sourceRow = { path: 'src/demo.ts', line: 2, first: 1, lines: ['before', 'export function search() {}', 'after'] }
const excerptText = '工作树摘录 · src/demo.ts · 第 1–3 行\n快照 ' + snapshot + '\n' + sourceRow.lines.join('\n')
const approval = { ticket: 'a'.repeat(48), proof: 'c'.repeat(64) }
const selection = { snapshot, needle: 'function search', hit: 0 }
const transfer = (op, extra = {}) => ['project_context_request', { projectId: 1,
  request: { op: 'transfer', boundAtMs: 11, action: { op, selection, ...extra } } }]

function sourceHost(reply) {
  return (cmd, args) => {
    if (cmd === 'read_project_folder') return folder
    if (cmd === 'project_git_request' && args.request.action.op === 'status') return clean
    if (cmd === 'project_git_request' && args.request.action.op === 'search') {
      return { snapshot, limited: false, hits: [sourceRow] }
    }
    return reply(args.request.action)
  }
}

async function findExcerpt({ click, type }) {
  await click('查看改动与工作树')
  await click('查找代码')
  await type(selection.needle)
  await click('查找源码')
  await click('预览项目摘录')
}

test('excerpt is opt-in, never supplies a path or file bytes and saves only the rechecked review once', async () => {
  await fixture(sourceHost(action => action.op === 'previewGitExcerpt'
    ? { text: excerptText, review: approval }
    : { id: 'e'.repeat(32), version: 1 }),
  async api => {
    const { calls, click, view, screen } = api
    await findExcerpt(api)
    assert.deepEqual(calls.at(-1), transfer('previewGitExcerpt'))
    assert.ok(screen().includes(excerptText))
    await click('取消摘录')
    assert.doesNotMatch(screen(), /确认保存摘录|已保存到项目记录/)
    assert.equal(calls.length, 4)
    await click('预览项目摘录')
    const confirm = buttonByText(view.root, '确认保存摘录').props.onClick
    await act(async () => { confirm(); confirm() })
    assert.deepEqual(calls.slice(4), [
      transfer('previewGitExcerpt'), transfer('confirmGitExcerpt', { review: approval }),
    ])
    assert.match(screen(), /已保存到项目记录，未发送/)
    assert.doesNotMatch(screen(), /确认保存摘录|预览项目摘录/)
  })
})

test('a mismatched preview or lost save receipt cannot confirm a different excerpt, leak a host error or repeat', async () => {
  for (const preflight of [false, true]) {
    await fixture(sourceHost(action => {
      if (action.op === 'previewGitExcerpt') return { text: preflight ? 'private marker' : excerptText, review: approval }
      throw Error('private marker')
    }), async api => {
      await findExcerpt(api)
      if (!preflight) await api.click('确认保存摘录')
      assert.match(api.screen(), preflight ? /无法核对源码摘录/ : /无法确认保存结果/)
      assert.doesNotMatch(api.screen(), /确认保存摘录|已保存到项目记录|private marker/)
      assert.equal(api.calls.length, preflight ? 4 : 5)
    })
  }
})
