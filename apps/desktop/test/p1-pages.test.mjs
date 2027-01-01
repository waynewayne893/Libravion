import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
import { resolvePoll } from '../src/previewPolling.ts'
import { isPreviewSnapshot } from '../src/nativePreviewModel.ts'
after(closeComponentServer)

const tag = 'e'.repeat(64)
function turn(i) {
  return { request:'r'+i, prompt:'user', state:'completed', outcome:{runtimeId:'rt', sessionId:'ns',
    requestId:'r'+i, text:'body', businessResult:'text', stopReason:'end_turn'} }
}
const meta = { agent:'dsh',id:'one', nativeSessionId:'ns', projectId:1, lifecycleRevision:2,
  locked:false, historyTag:tag }
const tail = { ...meta, historyOffset:2, history:Array.from({length:8},(_,i)=>turn(i+2)) }
const page = { id:meta.id, historyTag:tag, historyOffset:0, history:[turn(0),turn(1)] }
const snapshot = (...sessions)=>({sessions,agents:{},storeError:null})
let host, respond, timer
const calls = []
globalThis.window = {
  setInterval(fn) {timer = fn; return 1}, clearInterval(){timer=null},
  __TAURI_INTERNALS__:{transformCallback:()=>1, unregisterCallback(){},
    invoke(_, {request:{action}}) {calls.push(action); return Promise.resolve(respond(action))}}
}
const { usePreviewHost } = await loadDesktopModule('/src/previewHost.ts')
async function mount(t){
  calls.length=0
  respond = () => snapshot(tail)
  function Hook(){host=usePreviewHost(undefined,true); return null}
  let root
  await act(async()=>{root=TestRenderer.create(React.createElement(Hook))})
  t.after(()=>act(async()=>root.unmount()))
}
test('tail opt-in, exact status reuse and a single session page retain logical turn count', async t=>{
  await mount(t)
  assert.deepEqual(calls,[{op:'status',recent:true},{op:'autoStart',recent:true}])
  respond=()=>snapshot({...meta,historyUnchanged:true})
  await act(async()=>timer())
  assert.equal(host.snapshot.sessions[0].historyOffset,2)
  respond=()=>page
  await act(async()=>{assert.ok(await host.loadEarlier(tail))})
  assert.deepEqual(calls.at(-1),{op:'historyPage',tag,before:2})
  const next=host.snapshot.sessions[0]
  assert.deepEqual(next.history,[...page.history,...tail.history])
  assert.equal(next.historyOffset,undefined)
  await act(async()=>{assert.equal(await host.loadEarlier(tail),false)})
})
test('reject foreign, duplicate, non-contiguous and revoked receipts without splicing',async t=>{
  await mount(t)
  for(const diff of [{id:'foreign'},{historyTag:'b'.repeat(64)},{historyOffset:1},{history:[]},
    {history:[turn(1),turn(1)]},{history:[turn(1),turn(2)]},
    {history:[turn(0),{...turn(1),state:'unknown'}]},
    {history:[turn(0),{...turn(1),outcome:{...turn(1).outcome,sessionId:'ns2'}}]}]){
    respond=()=>({...page,...diff})
    await act(async()=>{assert.equal(await host.loadEarlier(tail),false)})
    assert.equal(host.snapshot.sessions[0].history,tail.history)
  }
  let finish
  respond=()=>new Promise(resolve=>{finish=resolve})
  const inflight=host.loadEarlier(tail)
  respond=()=>snapshot({...meta,locked:true,history:[]})
  await act(async()=>host.refresh())
  await act(async()=>{finish(page); assert.equal(await inflight,false)})
  assert.equal(host.snapshot.sessions[0].locked,true)
})
test('partial status requires explicit integrity metadata and cannot relabel a reference',()=>{
  for(const diff of [{historyOffset:-1},{historyOffset:0.5},{historyTag:undefined},{locked:true},{history:[]}]){
    assert.equal(isPreviewSnapshot(snapshot({...tail,...diff})),false)
  }
  assert.equal(resolvePoll(snapshot(tail),snapshot({...meta,historyUnchanged:true,historyOffset:20})),null)
})

test('a periodic status that reuses this exact snapshot cannot reject an in-flight history page', async t => {
  await mount(t)
  let finish
  respond = action => action.op === 'historyPage'
    ? new Promise(resolve => { finish = resolve })
    : snapshot({ ...meta, historyUnchanged: true })
  const inflight = host.loadEarlier(tail)
  await act(async () => timer())
  assert.equal(host.snapshot.sessions[0], tail)
  await act(async () => {
    finish(page)
    assert.equal(await inflight, true)
  })
  assert.deepEqual(host.snapshot.sessions[0].history, [...page.history, ...tail.history])
  assert.equal(calls.filter(action => action.op === 'historyPage').length, 1)
})

test('background revocation still invalidates a pending page, even when its tag matches', async t => {
  await mount(t)
  let finish
  respond = action => action.op === 'historyPage'
    ? new Promise(resolve => { finish = resolve })
    : snapshot({ ...meta, locked: true, history: [] })
  const inflight = host.loadEarlier(tail)
  await act(async () => timer())
  await act(async () => {
    finish(page)
    assert.equal(await inflight, false)
  })
  assert.equal(host.snapshot.sessions[0].locked, true)
  assert.deepEqual(host.snapshot.sessions[0].history, [])
})

test('a late status cannot erase the page or supersede a newer observation', async t => {
  await mount(t)
  const finish = []
  respond = action => action.op === 'historyPage' ? page : new Promise(resolve => finish.push(resolve))
  await act(async () => timer())
  await act(async () => timer())
  await act(async () => { finish[1](snapshot({ ...meta, historyUnchanged: true })) })
  await act(async () => { finish[0](snapshot({ ...meta, locked: true, history: [] })) })
  assert.equal(host.snapshot.sessions[0], tail)
  await act(async () => timer())
  await act(async () => { assert.equal(await host.loadEarlier(tail), true) })
  await act(async () => { finish[2](snapshot(tail)) })
  assert.deepEqual(host.snapshot.sessions[0].history, [...page.history, ...tail.history])
})
