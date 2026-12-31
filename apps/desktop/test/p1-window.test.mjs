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
test('Home and End move the window when focused, but leave child controls alone', async t => {
  const root = await render(t)
  const pane = root.findByProps({className:'alpha2-stream'})
  const el = { scrollTop:100, clientHeight:100, scrollHeight:1000 }
  let intercepted = 0
  const key = (key, target=el)=>act(async()=>pane.props.onKeyDown({key,target,currentTarget:el,
    preventDefault(){intercepted++}}))
  await key('Home',{})
  assert.equal(intercepted,0)
  await key('Home')
  assert.equal(rows(root)[0],'r0')
  await key('End')
  assert.equal(rows(root).at(-1),'r255')
  assert.equal(intercepted,2)
})
test('load only on demand, retry errors and fetch until search has a complete transcript', async t=>{
  let calls = 0
  const loadEarlier = async()=>{ calls++; return false }
  const root=await render(t,{messages:props.messages.slice(-16),historyOffset:120,loadEarlier})
  assert.equal(calls,0)
  await click(root,'查看更早消息')
  assert.equal(calls,1)
  await click(root,'重试加载历史')
  assert.equal(calls,2)
  assert.equal(rows(root).at(-1),'r255')
})
test('find fetches the missing history and selects the actual earlier answer', async t=>{
  let count=0, instance
  function Host(){
    const [offset,set]=React.useState(64)
    return React.createElement(UnifiedSessionView,{...props,messages:props.messages.slice(offset*2),
      historyOffset:offset,loadEarlier:async()=>{count++;set(n=>n-32);return true}})
  }
  await act(async()=>{instance=TestRenderer.create(React.createElement(Host))})
  t.after(()=>act(async()=>instance.unmount()))
  assert.equal(count,0)
  await click(instance.root,'在当前会话查找')
  assert.equal(count,2)
  await act(async()=>instance.root.findByProps({type:'search'}).props.onChange({target:{value:'Answer 3!'}}))
  assert.equal(instance.root.findByProps({'aria-current':'true'}).props['data-message-id'],'r3')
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
test('a new turn does not evict the top row while reading above the bottom', async t=>{
  let host
  await act(async()=>{host=TestRenderer.create(React.createElement(UnifiedSessionView,props))})
  t.after(()=>act(async()=>host.unmount()))
  const scroller = host.root.findByProps({className:'alpha2-stream'})
  const pane = { scrollTop:180, clientHeight:240, scrollHeight:1200,
    getBoundingClientRect:()=>({top:0}), querySelectorAll:()=>[] }
  await act(async()=>scroller.props.onScroll({currentTarget:pane}))
  const prev = rows(host.root)
  await act(async()=>host.update(React.createElement(UnifiedSessionView,{...props,
    messages:[...props.messages,{...props.messages[0],id:'r256'}]})))
  assert.deepEqual(rows(host.root),prev)
  await click(host.root,'查看更新消息')
  assert.equal(rows(host.root).at(-1),'r256')
})
