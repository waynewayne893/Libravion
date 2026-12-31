import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule, textOf } from './componentHarness.mjs'
import { buildCodexManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.document = { documentElement: { dataset: {} } }
after(closeComponentServer)
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const { StreamingMarkdown } = await loadDesktopModule('/src/Markdown.tsx')
const noop = () => {}
const base = {
  agentId:'codex', manifest:buildCodexManifest({ models:[], connected:false, adapterBlocked:true,
    adapterWarning:null, capabilityState:{ status:'loading' } }), title:'test', messages:[],
  draft:'', modelId:'', thinking:'', canSend:false, sendHint:'', sessionKey:'a', streaming:true,
  onDraftChange:noop, onSend:noop, onModelChange:noop, onThinkingChange:noop, onStop:noop,
}

test('token-only updates leave the editor in place, while changes to actions and stop state propagate', async t => {
  let root
  const show = (text, extra={}) => act(async () => {
    const node = React.createElement(UnifiedSessionView, {...base, streamingText:text, ...extra})
    if (root) root.update(node)
    else root = TestRenderer.create(node)
  })
  const field = () => root.root.findByType('textarea').props
  const stop = () => root.root.findByProps({className:'control-chip alpha2-stop'}).props
  await show('a')
  t.after(()=>act(async()=>root.unmount()))
  const handler = field().onChange
  for (const text of ['a1','a12','a123']) {
    await show(text)
    assert.equal(textOf(root.root.findByProps({className:'lr-md'})),text)
    assert.equal(field().onChange,handler)
  }
  let calls = 0
  await show('a1234', { draft:'draft', onStop:()=>calls++ })
  assert.equal(field().value, 'draft')
  assert.equal(stop().disabled, false)
  stop().onClick()
  assert.equal(calls,1)
  await show('a1234', { cancelPending:true })
  assert.equal(stop().disabled, true)
})

test('a live reply without saved rows can scroll without traversing its growing markup', async t => {
  let root, reads=0
  const show = messages => React.createElement(UnifiedSessionView,{...base, messages, streamingText:'draft'})
  await act(async()=>{root=TestRenderer.create(show([]))})
  t.after(()=>act(async()=>root.unmount()))
  const currentTarget = {
    scrollHeight:1200, scrollTop:950, clientHeight:250,
    getBoundingClientRect() { return {top:0} },
    querySelectorAll() { reads++; return [] },
  }
  const scroll = () => root.root.findByProps({'aria-label':'会话记录'}).props.onScroll({currentTarget})
  await act(async()=>scroll())
  assert.equal(reads,0)
  await act(async()=>root.update(show([{ id:'prior', role:'user', text:'previous', state:'normal' }])))
  await act(async()=>scroll())
  assert.equal(reads,1)
})

test('late highlighter applies to the newest source and keeps the copy control available', async t => {
  let root
  const display = value => React.createElement(StreamingMarkdown,{value:'~~~ts\n'+value+'\n~~~'})
  const latest = 'const answer = 2'
  await act(async()=>{root=TestRenderer.create(display('const old = 1'))})
  t.after(()=>act(async()=>root.unmount()))
  const button = root.root.findByProps({'aria-label':'复制代码'})
  await act(async()=>{root.update(display(latest))})
  assert.equal(textOf(root.root.findByType('code')),latest)
  await act(async()=>{await loadDesktopModule('/src/markdownHighlight.ts')})
  assert.equal(textOf(root.root.findByType('code')), latest)
  assert.equal(root.root.findByProps({'aria-label':'复制代码'}),button)
  assert.equal(textOf(root.root.findByProps({className:'lr-tok-keyword'})), 'const')
})

test('appending to a long fence reuses unchanged spans while correcting earlier keywords', async t => {
  const code = Array.from({length:80},(_,n) => 'const x' + n + ' = ' + n).join('\n')
  const display = value => React.createElement(StreamingMarkdown,{value:'~~~ts\n'+value})
  let root
  await act(async()=>{root=TestRenderer.create(display(code))})
  t.after(()=>act(async()=>root.unmount()))
  await act(async()=>{await loadDesktopModule('/src/markdownHighlight.ts')})
  const first = () => root.root.findAllByProps({className:'lr-tok-keyword'})[0].props
  const prior = first()
  await act(async()=>root.update(display(code+'\nconst more = 1')))
  assert.equal(first() === prior,true,'unchanged keyword span was rebuilt')
  const corrected = code.replace('const','let')
  await act(async()=>root.update(display(corrected)))
  assert.equal(first().children,'let')
  assert.equal(textOf(root.root.findByType('code')),corrected)
})
