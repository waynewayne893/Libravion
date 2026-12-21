import { test, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { React, TestRenderer, act, loadDesktopModule, closeComponentServer, textOf, buttonByText } from './componentHarness.mjs'
const { EngineeringWorkbench } = await loadDesktopModule('/src/EngineeringWorkbench.tsx')
after(closeComponentServer)
let renderer
afterEach(async () => { await act(async () => renderer?.unmount()) })
const target = { project: 1, session: 4, name: 'editor', model: 'example', effort: '', ready: true }
const capabilities = { status: 'ready', capabilities: {
  nativeApproval: true, tools: true, engineeringDispatch: true, fileAccess: true, strictMediumVerified: true,
  profiles: ['engineeringReadOnly', 'controlledWorkspaceWrite', 'controlledToolExecution'].map(profile => ({profile,available:true})),
} }
const fixture = () => ({
  provider: 'codex', admitted: true,
  folder: { projectId: 1, canonicalPath: 'D:/fixture', boundAtMs: 123 },
  task: { project: 1, session: 4, request: 'req-1', phase: 'running',
    approval: { item: 'file', digest: 'fixture', seconds: 20 },
    tools: [
      { id: 'cmd', kind: 'read', command: 'read fixture', changes: [], status: 'completed', exitCode: 0, output: '<script>text</script>' },
      { id: 'file', kind: 'fileChange', changes: [{path:'example.txt',kind:'update',diff:'-before\n+after'}], status: 'inProgress' },
    ],
  },
})
async function render(port, selected = target) {
  await act(async () => {
    const view = React.createElement(EngineeringWorkbench, { target: selected, capabilities, port })
    if (renderer) renderer.update(view)
    else renderer = TestRenderer.create(view)
  })
}
afterEach(() => { renderer = null })
const click = async label => act(async () => { buttonByText(renderer.root,label).props.onClick() })
test('gated product shows project binding and never dispatches on open', async () => {
  const calls = []
  await render({provider:'codex',snapshot:async () => ({...fixture(),admitted:false,task:null}), send: a => calls.push(a)})
  await click('工程')
  assert.match(textOf(renderer.root), /工程尚未准入/)
  assert.match(textOf(renderer.root), /D:\/fixture/)
  assert.equal(buttonByText(renderer.root,'执行任务').props.disabled,true)
  assert.equal(buttonByText(renderer.root,'打开人工终端').props.disabled,true)
  assert.deepEqual(calls,[])
})
test('scoped output, native changes, once-only decision and stop use original request', async () => {
  const calls = []
  const view = fixture()
  const port = {provider:'codex',snapshot:async () => view, send: async a => {
    calls.push(a)
    delete view.task.approval
  }}
  await render(port)
  await click('工程')
  assert.match(textOf(renderer.root), /退出码 0/)
  assert.match(textOf(renderer.root), /-before\s*\+after/)
  assert.equal(renderer.root.findByProps({ role:'log' }).children[0],'<script>text</script>')
  assert.equal(renderer.root.findAllByType('script').length,0)
  await click('仅允许这一次')
  await click('停止任务')
  assert.deepEqual(calls,[{op:'decide',request:'req-1',item:'file',digest:'fixture',allow:true},{op:'stop',request:'req-1'}])
  await render(port, {...target,session:5})
  assert.doesNotMatch(textOf(renderer.root), /example.txt/)
  await click('工程')
  assert.match(textOf(renderer.root), /未取得当前任务状态/)
  assert.doesNotMatch(textOf(renderer.root), /example.txt/)
})
test('late snapshot cannot repopulate switched session', async () => {
  let resolve
  const port = {provider:'codex',snapshot:() => new Promise(r => {resolve=r})}
  await render(port)
  await click('工程')
  await render(port, {...target,session:6})
  await act(async () => resolve(fixture()))
  assert.doesNotMatch(textOf(renderer.root), /example.txt|审批/)
})
test('start sends host binding version, never cwd, and stop stays responsive during send', async () => {
  const view = fixture()
  const active = view.task
  view.task = null
  const calls = []
  let finish
  const port = {provider:'codex',snapshot:async () => view,send: async a => {
    calls.push(a)
    if (a.op==='start') {
      view.task = {...active,request:a.request}
      await new Promise(r => {finish=r})
    }
  }}
  await render(port)
  await click('工程')
  await act(async () => renderer.root.findByType('textarea').props.onChange({target:{value:'review'}}))
  await click('执行任务')
  assert.equal(calls[0].bound,123)
  assert.equal(Object.hasOwn(calls[0],'cwd'),false)
  await click('停止任务')
  assert.deepEqual(calls[1],{op:'stop',request:calls[0].request})
  await act(async () => finish())
})
test('PTY requires direct Human input, scoped to the original task', async () => {
  const calls = []
  const view = fixture()
  delete view.task.approval
  view.task.terminal = 'example output'
  view.task.tools = []
  await render({provider:'codex',snapshot:async () => view,send: async a => calls.push(a)})
  await click('工程')
  assert.deepEqual(calls,[])
  assert.match(textOf(renderer.root), /example output/)
  await act(async () => renderer.root.findByType('input').props.onChange({target:{value:'sample'}}))
  await act(async () => renderer.root.findByType('form').props.onSubmit({preventDefault(){}}))
  await click('Ctrl+C')
  await click('60 × 24')
  assert.deepEqual(calls.map(a => a.input),[{kind:'line',text:'sample'},{kind:'interrupt'},{kind:'resize',cols:60,rows:24}])
  assert.ok(calls.every(a => a.request==='req-1' && a.op==='input'))
})
