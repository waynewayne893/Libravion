import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule, textOf } from './componentHarness.mjs'
import { buildCodexManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
globalThis.document = { documentElement:{ dataset:{} } }
after(closeComponentServer)
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const noop = () => {}
const props = {
  agentId:'codex',manifest:buildCodexManifest({models:[],connected:false,adapterBlocked:true,
    adapterWarning:null,capabilityState:{status:'loading'}}), title:'test',messages:[],
  draft:'', modelId:'',thinking:'',canSend:false,sendHint:'',
  onDraftChange:noop,onSend:noop,onModelChange:noop,onThinkingChange:noop,
}

test('stream shows first text immediately, combines bursts, flushes terminal and drops old session work', async t=>{
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(performance, 'now', () => 1)
  let root
  const show = (text,live=true,key='a') => act(async()=>{
    const node=React.createElement(UnifiedSessionView,{...props,streamingText:text,streaming:live,sessionKey:key})
    if(root) root.update(node)
    else root=TestRenderer.create(node)
  })
  const visible=()=>textOf(root.root.findByProps({className:'lr-md'}))
  await show('a')
  t.after(()=>act(async()=>root.unmount()))
  await show('a short reply')
  assert.equal(visible(),'a short reply')
  const first='a'.repeat(640)
  await show(first)
  assert.equal(visible(), first)
  await show(first+' second')
  await show(first+' second third')
  assert.equal(visible(), first)
  await act(async()=>t.mock.timers.tick(60))
  assert.equal(visible(),first+' second third')
  await show(first+' second third fourth')
  await show(first+' second third fourth final',false)
  assert.equal(visible(),first+' second third fourth final')
  await show(first)
  await show(first+' private')
  await show(first+' new session',true,'b')
  assert.equal(visible(),first+' new session')
  await show('replacement<think>private')
  assert.equal(visible(),'replacement')
  await act(async()=>t.mock.timers.tick(60))
  assert.equal(visible(),'replacement')
})

test('observes the first nonempty display exactly once, without storing text or identifiers', async t => {
  const name = 'libravion.firstText'
  performance.clearMeasures(name)
  let root
  const render = text => act(async()=>{
    const node = React.createElement(UnifiedSessionView,{...props,sessionKey:'private-key',streamingText:text,streaming:true})
    if (root) root.update(node)
    else root=TestRenderer.create(node)
  })
  await render('')
  t.after(()=>act(async()=>root.unmount()))
  await render('<think>hidden')
  assert.equal(performance.getEntriesByName(name).length,0)
  await render('private answer')
  await render('private answer continues')
  await render('<think>hidden during a correction')
  await render('revised answer')
  const entries = performance.getEntriesByName(name)
  assert.equal(entries.length,1)
  assert.ok(entries[0].duration>=0)
  assert.doesNotMatch(JSON.stringify(entries),/private|hidden/)
})
