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

test('a growing Markdown reply keeps sealed groups and code controls mounted across appends', async t => {
  const code = '~~~\noriginal\n~~~\n\n'
  const paragraphs = count => Array.from({length:count}, (_,i) => 'para ' + i + '\n\n').join('')
  const el = value => React.createElement(StreamingMarkdown, {value})
  let root
  await act(async()=>{ root=TestRenderer.create(el(code)) })
  t.after(()=>act(async()=>root.unmount()))
  const copy = () => root.root.findByProps({'aria-label':'复制代码'})
  const originalButton = copy()
  const body = () => root.root.findByProps({className:'lr-md'})
  await act(async()=>root.update(el(code+paragraphs(99))))
  const groups = body().props.children
  assert.ok(groups.length<=10, 'every block was passed separately to the reconciler')
  assert.equal(copy(),originalButton)
  await act(async()=>root.update(el(code+paragraphs(150))))
  assert.ok(body().props.children[0]===groups[0], 'recreated an immutable prefix')
  assert.equal(copy(),originalButton)
  assert.equal(body().findAllByType('p').length,150)
  await act(async()=>root.update(el('replacement\n\n**only**')))
  assert.equal(body().findAllByType('p').length,2)
  assert.equal(body().findAllByType('code').length,0)
  assert.equal(textOf(body()),'replacementonly')
})

test('four streams measure together before scrolling and respect manual scroll and unmount', async t => {
  let id = 0
  const frames = new Map(), records = []
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id }
  globalThis.cancelAnimationFrame = key => { frames.delete(key) }
  t.after(()=>{delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame})
  const roots = [], panes = []
  for (let i=0; i<4; i++) {
    let top=0
    const pane = {
      get scrollHeight(){ records.push('read '+i); return 1000+i },
      get scrollTop(){ return top },
      set scrollTop(x){ records.push('write '+i+' '+x); top=x },
      clientHeight:200,
    }
    panes.push(pane)
    await act(async()=>{
      roots.push(TestRenderer.create(React.createElement(UnifiedSessionView,
        {...base,sessionKey:'test-'+i,streamingText:'text '+i}), {
        createNodeMock: e=>e.props['aria-label']==='会话记录' ? pane : null,
      }))
    })
  }
  t.after(()=>act(async()=>{for(const r of roots) r.unmount()}))
  await act(async()=>roots[2].root.findByProps({'aria-label':'会话记录'}).props.onScroll({currentTarget:panes[2]}))
  await act(async()=>roots.pop().unmount())
  records.length = 0
  assert.equal(frames.size,1,'each stream scheduled an independent layout read')
  const [key,run] = frames.entries().next().value
  frames.delete(key)
  run()
  assert.deepEqual(records,['read 0','read 1','write 0 1000','write 1 1001'])
  await act(async()=>roots[0].update(React.createElement(UnifiedSessionView,
    {...base,sessionKey:'test-0',streamingText:'next'})))
  assert.equal(frames.size,1)
  await act(async()=>roots.shift().unmount())
  assert.equal(frames.size,0)
})

test('recording the top visible message stops measuring as soon as the next row is below the top', async t => {
  const id='scroll-reads'
  const messages = Array.from({length:16},(_,i)=>({ id:'row'+i,role:'user',text:String(i),state:'normal' }))
  let root, reads=0
  await act(async()=>{ root=TestRenderer.create(React.createElement(UnifiedSessionView,
    {...base,sessionKey:id,messages,streaming:false})) })
  t.after(()=>act(async()=>root.unmount()))
  const currentTarget = {
    scrollHeight:1600, clientHeight:300, scrollTop:110,
    getBoundingClientRect:()=>({top:30}),
    querySelectorAll:()=>messages.map((m,i)=>({
      getAttribute:()=>m.id,
      getBoundingClientRect(){ reads++; return {top:30+i*100-110} },
    })),
  }
  await act(async()=>root.root.findByProps({'aria-label':'会话记录'}).props.onScroll({currentTarget}))
  const { readingPosition } = await loadDesktopModule('/src/readingPosition.ts')
  assert.deepEqual(readingPosition(id),{anchorId:'row1',offset:10,top:110,atBottom:false})
  assert.ok(reads<=3, 'measured rows outside the anchor')
})
