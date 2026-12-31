import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
import { buildCodexManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.document = { documentElement: { dataset: {} } }
after(closeComponentServer)
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const noop = () => {}
const props = {
  agentId:'codex', manifest:buildCodexManifest({models:[],connected:false,adapterBlocked:true,
    adapterWarning:null,capabilityState:{status:'loading'}}), title:'test', sessionKey:'focus',
  messages: Array.from({length:256}, (_, i) => ({ id:'r'+i, role:i%2?'assistant':'user',
    state:'normal', text:'Answer '+i+'!' })),
  draft:'', modelId:'',thinking:'',canSend:false,sendHint:'',
  onDraftChange:noop,onSend:noop,onModelChange:noop,onThinkingChange:noop,
}
async function render(t, options = {}) {
  let root
  await act(async () => { root = TestRenderer.create(React.createElement(UnifiedSessionView, {...props,...options})) })
  t.after(() => act(async () => root.unmount()))
  return root.root
}
const rows = root => root.findAllByType('article').map(row => row.props['data-message-id'])
const click = (root, label) => act(async () => root.findByProps({'aria-label':label}).props.onClick())
test('first mount reads the tail only, retaining the newest complete turn', async t => {
  const root = await render(t)
  assert.deepEqual(rows(root), props.messages.slice(-16).map(r => r.id))
  assert.ok(root.findByProps({'aria-label':'查看更早消息'}))
})
test('small conversations still render in full', async t => {
  const root = await render(t, {messages:props.messages.slice(0,8)})
  assert.deepEqual(rows(root), props.messages.slice(0,8).map(r => r.id))
})
test('the moving window visits every message both ways with bounded rows', async t => {
  const root = await render(t)
  for (const label of ['查看更早消息','查看更新消息']) {
    const seen = new Set()
    for (let i=0; i<40; i++) {
      const ids = rows(root)
      assert.ok(ids.length <= 24)
      ids.forEach(id => seen.add(id))
      if (!root.findAllByProps({'aria-label':label}).length) break
      await click(root,label)
    }
    assert.deepEqual([...seen].sort(), props.messages.map(m=>m.id).sort())
  }
})
test('a search result outside the mounted tail is rendered and latest restores the tail', async t => {
  const root = await render(t)
  await click(root, '在当前会话查找')
  await act(async () => root.findByProps({type:'search'}).props.onChange({target:{value:'Answer 3!'}}))
  assert.equal(root.findByProps({'aria-current':'true'}).props['data-message-id'], 'r3')
  assert.ok(rows(root).length <= 24)
  await act(async () => root.findAllByType('button').find(b => b.children.includes('回到最新')).props.onClick())
  assert.equal(rows(root).at(-1), 'r255')
})
