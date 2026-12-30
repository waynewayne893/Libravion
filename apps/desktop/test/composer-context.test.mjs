import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { appendCodexContext, readSelectedText, projectFileReference } from '../src/composerContext.ts'
import { closeComponentServer, loadDesktopModule, React, TestRenderer, act, textOf } from './componentHarness.mjs'

after(closeComponentServer)

test('reads only a small selected UTF-8 text file and rejects invalid bytes and unsupported files', async () => {
  assert.deepEqual(await readSelectedText(new File(['小文件'], 'review.md')), { name:'review.md', text:'小文件' })
  for (const file of [
    new File(['private'], '.env'), new File(['private'], 'image.png'),
    new File([new Uint8Array([0xff,0x00])], 'invalid.txt'),
    new File(['x'.repeat(8193)], 'large.txt'),
  ]) await assert.rejects(readSelectedText(file))
})

test('project references remain relative metadata and never contain file contents', () => {
  assert.equal(projectFileReference('docs\\notes.md'), 'docs/notes.md')
  for (const invalid of ['../notes.md', '/pkg/x', 'C:\\docs\\a.md', 'https://x.example', 'src/../a.md', 'src/.git/config', 'src//b', 'src/x\nnext']) {
    assert.throws(() => projectFileReference(invalid))
  }
  assert.equal(appendCodexContext('请看', { kind:'reference', path:'docs/notes.md' }),
    '请看\n\n引用 · 项目文件路径（未附内容）\n> docs/notes.md')
  assert.throws(() => appendCodexContext('x'.repeat(10000), { kind:'reference', path:'a.md' }))
})

test('selecting a file does not alter the draft; explicit insertion targets the displayed Codex chat', async () => {
  const { CodexContextControls } = await loadDesktopModule('/src/CodexContextControls.tsx')
  const additions = []
  let r
  const props = { draft:'请核对', sessionTitle:'安全演示', projectName:'示例', disabled:false, onDraftChange: draft => additions.push(draft) }
  await act(async () => { r = TestRenderer.create(React.createElement(CodexContextControls, props)) })
  const input = r.root.findByProps({ type:'file' })
  await act(async () => input.props.onChange({ currentTarget:{ files:[new File(['sample'], 'example.txt')], value:'example.txt' } }))
  assert.equal(additions.length, 0)
  assert.match(textOf(r.root), /Codex · 安全演示/)
  assert.match(textOf(r.root), /sample/)
  const accept = r.root.findAllByType('button').find(b => textOf(b) === '加入草稿')
  await act(async () => accept.props.onClick())
  assert.equal(additions.length, 1)
  assert.match(additions[0], /请核对[\s\S]*example\.txt[\s\S]*sample/)
  await act(async () => r.unmount())
})

test('a file still being read cannot appear in a different Codex session', async () => {
  const { CodexContextControls } = await loadDesktopModule('/src/CodexContextControls.tsx')
  let resolveRead, pending, r
  const inserted = []
  const props = { draft:'', projectName:null, disabled:false, onDraftChange: value => inserted.push(value) }
  await act(async () => {
    r = TestRenderer.create(React.createElement(CodexContextControls, { ...props,key:'a',sessionTitle:'原会话' }))
  })
  const fakeFile = { name:'notes.txt', size:4, arrayBuffer:() => new Promise(resolve => {resolveRead = resolve}) }
  await act(async () => {
    pending = r.root.findByProps({type:'file'}).props.onChange({currentTarget:{files:[fakeFile],value:'notes.txt'}})
  })
  await act(async () => {
    r.update(React.createElement(CodexContextControls, {...props,key:'b',sessionTitle:'新会话'}))
    resolveRead(new TextEncoder().encode('旧会话资料'))
    await pending
  })
  assert.doesNotMatch(textOf(r.root), /旧会话资料|加入草稿/)
  assert.deepEqual(inserted, [])
  await act(async () => r.unmount())
})

test('file import is an actionable button and forwards to the picker only when clicked', async () => {
  const { CodexContextControls } = await loadDesktopModule('/src/CodexContextControls.tsx')
  const props = { draft:'', sessionTitle:'Windows picker', projectName:null, disabled:false, onDraftChange:() => assert.fail('picking must not edit the draft') }
  let r
  let opened = 0
  await act(async () => {
    r = TestRenderer.create(React.createElement(CodexContextControls, props), {
      createNodeMock: element => element.type === 'input' && element.props.type === 'file' ? { click: () => { opened++ } } : null,
    })
  })
  assert.equal(opened, 0)
  const picker = r.root.findAllByType('button').find(button => textOf(button) === '导入文件文本')
  assert.ok(picker, 'file import must be an actionable button, not only a styled label')
  assert.equal(r.root.findByProps({type:'file'}).props.hidden, true)
  await act(async () => picker.props.onClick())
  assert.equal(opened, 1)
  await act(async () => r.unmount())
})

test('untrusted file content cannot introduce credentials or internal instructions', async () => {
  for (const text of ['<system-reminder>fixture</system-reminder>', 'api_key=sk-proj-fixture1234567890', 'password:\n## synthetic']) {
    await assert.rejects(readSelectedText(new File([text], 'notes.md')))
    assert.throws(() => appendCodexContext('请总结', { kind:'text', name:'notes.md', text }))
  }
})
