import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
import { parseInline } from '../src/markdownParser.ts'
import { conversationText } from '../src/conversationText.ts'
import { buildCodexManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.document = { documentElement: { dataset: {} } }
after(closeComponentServer)
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const { useConversationFind } = await loadDesktopModule('/src/ConversationFind.tsx')
const { useHistoryPages } = await loadDesktopModule('/src/useHistoryPages.ts')

test('plain runs preserve every marker, nested labels, escaping, Unicode and control filtering', () => {
  const body = '中文 🧑‍🚀 café '.repeat(128)
  for (const [syntax, expected] of [
    ['**b**', { kind:'strong',children:[{kind:'text',value:'b'}] }],
    ['_x_', { kind:'em',children:[{kind:'text',value:'x'}] }],
    ['~~s~~', { kind:'strike',children:[{kind:'text',value:'s'}] }],
    ['`x`', { kind:'code',value:'x' }],
    ['$x$', { kind:'math',value:'x' }],
    ['[**b**](https://example.org)', { kind:'link',href:'https://example.org',
      children:[{kind:'strong',children:[{kind:'text',value:'b'}]}] }],
  ]) {
    assert.deepEqual(parseInline(body+syntax+body), [{kind:'text',value:body}, expected, {kind:'text',value:body}])
  }
  assert.deepEqual(parseInline(body+'\\*\\*' +body), [{kind:'text', value:body+'**'+body}])
  assert.equal(conversationText(body+'<think>private</think>'+body),body+body)
  assert.equal(conversationText(body+'<ana',true),body)
  assert.equal(conversationText(body+'\n{"jsonrpc":"2.0","data":"private"}'),body+'\n')
})

const message = id => ({id,role:'assistant',text:'match '+id,state:'normal'})
test('search has a single loading interval across pages, and never overlaps reads or bypasses busy', async t => {
  let root, pages
  const renders = [], calls = [], pending = []
  function Probe({ offset, busy }) {
    pages = useHistoryPages('search', [], true, {
      historyOffset:offset, historyBusy:busy, loadEarlier() {
        calls.push(offset)
        return new Promise(resolve => pending.push(resolve))
      },
    }, { earlier:false, move:()=>{}, edge:()=>{} })
    renders.push(pages.loading)
    return null
  }
  const el = (offset,busy=false) => React.createElement(Probe, {offset,busy})
  await act(async()=>{root=TestRenderer.create(el(64,true))})
  t.after(()=>act(async()=>root.unmount()))
  assert.deepEqual(calls, [])
  await act(async()=>root.update(el(64)))
  assert.deepEqual(calls, [64])
  assert.ok(pages.loading)
  renders.length = 0
  // The parent can commit its new snapshot before the preceding promise settles.
  await act(async()=>root.update(el(32)))
  assert.deepEqual(calls, [64])
  await act(async()=>pending.shift()(true))
  assert.deepEqual(calls, [64,32])
  assert.ok(renders.every(Boolean))
  await act(async()=>pending.shift()(false))
  assert.ok(pages.failed)
  assert.equal(pages.loading, false)
  await act(async()=>pages.retry())
  assert.deepEqual(calls, [64,32,32])
  await act(async()=>{root.update(el(0)); pending.shift()(true)})
  assert.equal(pages.loading, false)
  assert.equal(pages.more, false)
})

test('find scans only new immutable rows during paging, then invalidates on query and message edits', async t => {
  let reads = 0, root, find
  const tail = { ...message('tail'), get text() { reads++; return 'old <analysis>private</analysis>' } }
  // Keep instrumented rows out of the dev renderer's own props diff.
  let rows
  function Probe() {
    find = useConversationFind(rows, () => {})
    return find.bar
  }
  const el = next => { rows = next; return React.createElement(Probe) }
  const query = value => act(async()=>root.root.findByType('input').props.onChange({target:{value}}))
  await act(async()=>{root=TestRenderer.create(el([tail]))})
  t.after(()=>act(async()=>root.unmount()))
  await act(async()=>find.button.props.onClick())
  await query('old')
  assert.equal(find.selected, 0)
  const scans = reads
  assert.ok(scans > 0)
  await act(async()=>root.update(el([message('earlier'),tail])))
  assert.equal(find.selected, 1)
  assert.equal(reads, scans)
  await query('private')
  assert.equal(find.selected, undefined)
  assert.ok(reads > scans)
  await act(async()=>root.update(el([message('earlier'),{ ...message('tail'),text:'private' }])))
  assert.equal(find.selected, 1)
  await act(async()=>root.update(el([message('earlier'),{ ...message('tail'),text:'<think>private</think>' }])))
  assert.equal(find.selected, undefined)
})

const props = {
  agentId:'codex',manifest:buildCodexManifest({ models:[],connected:false,adapterBlocked:true,
    adapterWarning:null,capabilityState:{status:'loading'} }), title:'session', sessionKey:'first',
  draft:'', modelId:'', thinking:'', canSend:false, sendHint:'',
}
test('an earlier page can replace a selected match at the same index', async t => {
  let root
  const tail = Array.from({length:24},(_,i)=>message('tail-'+i))
  const earlier = Array.from({length:32},(_,i)=>message('page-'+i))
  const el = messages => React.createElement(UnifiedSessionView,{...props,messages})
  await act(async()=>{root=TestRenderer.create(el(tail))})
  t.after(()=>act(async()=>root.unmount()))
  const current = () => root.root.findByProps({'aria-current':'true'}).props['data-message-id']
  await act(async()=>root.root.findByProps({'aria-label':'在当前会话查找'}).props.onClick())
  await act(async()=>root.root.findByProps({type:'search'}).props.onChange({ target:{value:'match'} }))
  assert.equal(current(), 'tail-0')
  await act(async()=>root.update(el([...earlier,...tail])))
  assert.equal(current(), 'page-0')
  await act(async()=>root.update(el([{...earlier[0],text:'<think>match</think>'}, ...earlier.slice(1),...tail])))
  assert.equal(current(), 'page-1')
})
