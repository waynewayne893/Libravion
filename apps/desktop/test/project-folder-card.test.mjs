
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, buttonByText, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const { ProjectFolderCard } = await loadDesktopModule('/src/ProjectFolderCard.tsx')
after(closeComponentServer)

test('local folder IPC opens only on click; cancel keeps binding; unbind forgets the link', async () => {
  const calls = []
  const old = { projectId: 7, canonicalPath: 'C:/fixture/one', boundAtMs: 1234 }
  let picked
  globalThis.__TAURI_INTERNALS__ = { async invoke(command, args) {
    calls.push([command, args])
    if (command === 'read_project_folder') return old
    if (command === 'pick_project_folder') return picked ?? null
  } }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(ProjectFolderCard, { projectId: 7 })) })
  try {
    assert.deepEqual(calls, [['read_project_folder', { projectId: 7 }]])
    assert.match(textOf(r.root), /C:\/fixture\/one/)
    await act(async () => { buttonByText(r.root, '更换文件夹').props.onClick() })
    assert.match(textOf(r.root), /C:\/fixture\/one/)
    picked = { ...old, projectId: 8, canonicalPath: 'C:/fixture/wrong' }
    await act(async () => { buttonByText(r.root, '更换文件夹').props.onClick() })
    assert.match(textOf(r.root), /C:\/fixture\/one/)
    assert.doesNotMatch(textOf(r.root), /wrong/)
    picked = { ...old, canonicalPath: 'C:/fixture/two', git: { state: 'branch', branch: 'feature/demo', head: 'a'.repeat(40), remote: 'github.com/repo/demo' } }
    await act(async () => { buttonByText(r.root, '更换文件夹').props.onClick() })
    assert.match(textOf(r.root), /C:\/fixture\/two/)
    assert.match(textOf(r.root), /Git 分支：feature\/demo/)
    const details = r.root.findByType('details')
    assert.equal(details.props.open, undefined)
    assert.match(textOf(details), /github\.com\/repo\/demo/)
    assert.match(textOf(details), new RegExp('a'.repeat(40)))
    await act(async () => { buttonByText(r.root, '解除绑定').props.onClick() })
    assert.doesNotMatch(textOf(r.root), /C:\/fixture\//)
    assert.equal(calls.at(-1)[0], 'unbind_project_folder')
    assert.doesNotMatch(textOf(r.root), /boundAtMs|canonicalPath|Commit SHA|fileAccess/)
  } finally {
    await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('invalid project never calls IPC and old A picker cannot pollute B or a later A', async () => {
  const calls = []
  let finish
  globalThis.__TAURI_INTERNALS__ = { async invoke(command, args) {
    calls.push([command, args.projectId])
    if (command === 'pick_project_folder') return new Promise(resolve => { finish = resolve })
    return args.projectId === 8 ? { projectId: 8, canonicalPath: 'C:/fixture/B', boundAtMs: 2 } : null
  } }
  let r
  const show = projectId => React.createElement(ProjectFolderCard, { projectId })
  await act(async () => { r = TestRenderer.create(show(0)) })
  try {
    assert.equal(calls.length, 0)
    await act(async () => { r.update(show(7)) })
    await act(async () => { buttonByText(r.root, '选择文件夹').props.onClick() })
    await act(async () => { r.update(show(8)) })
    assert.match(textOf(r.root), /C:\/fixture\/B/)
    await act(async () => { r.update(show(7)) })
    await act(async () => { finish({ projectId: 7, canonicalPath: 'C:/fixture/stale', boundAtMs: 2 }) })
    assert.doesNotMatch(textOf(r.root), /C:\/fixture\/stale/)
    assert.deepEqual(calls, [['read_project_folder', 7], ['pick_project_folder', 7], ['read_project_folder', 8], ['read_project_folder', 7]])
  } finally {
    await act(async () => { r.unmount() })
    delete globalThis.__TAURI_INTERNALS__
  }
})

test('refresh reads registration metadata only, and stale or untrusted details fail closed', async () => {
  const calls = []
  const local = { markers: ['merge', 'indexLock'], linked: [
    { branch: 'feature/docs', detached: null }, { branch: null, detached: 'b'.repeat(40) },
  ], partial: true }
  let source = local
  globalThis.__TAURI_INTERNALS__ = { async invoke(cmd, args) {
    calls.push([cmd, args])
    if (!source) throw Error('private marker')
    return {projectId: 7, canonicalPath: '/example/folder', boundAtMs: 11,
      git: { state: 'branch', branch: 'main', head:'a'.repeat(40), remote:null, local:source }}
  } }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(ProjectFolderCard, { projectId: 7 })) })
  const readAgain = () => act(async () => { buttonByText(r.root, '刷新目录信息').props.onClick() })
  try {
    assert.match(textOf(r.root), /合并、索引锁/)
    assert.match(textOf(r.root), /feature\/docs/)
    assert.match(textOf(r.root), /未在分支上 · b{12}/)
    assert.match(textOf(r.root), /列表可能不完整/)
    for (const invalid of [{...local,markers:['__proto__']},
      {...local,linked:[{branch:'../../outside',detached:null}]},
      {...local,linked:Array(33).fill(local.linked[0])}]) {
      source = invalid
      await readAgain()
      assert.doesNotMatch(textOf(r.root), /proto|outside|合并|关联工作树登记|feature\/docs/)
    }
    source = null
    await readAgain()
    assert.match(textOf(r.root), /未能读取本地文件夹绑定/)
    assert.doesNotMatch(textOf(r.root), /private marker|main|folder/)
    source = {...local,markers:[],linked:[],partial:false}
    await readAgain()
    assert.match(textOf(r.root), /未发现其他工作树登记/)
    assert.doesNotMatch(textOf(r.root), /干净|无改动|未修改/)
    assert.equal(calls.length, 6)
    for (const call of calls) assert.deepEqual(call,['read_project_folder',{projectId:7}])
  } finally { await act(async () => r.unmount()) }
})
