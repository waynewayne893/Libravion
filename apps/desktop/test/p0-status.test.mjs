import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
after(closeComponentServer)

const calls = []
let poll, value, host
globalThis.window = {
  setInterval(fn) { poll = fn; return 1 },
  clearInterval() { poll = null },
  __TAURI_INTERNALS__: {
    transformCallback: () => 1, unregisterCallback() {},
    invoke(_cmd, { request }) {
      calls.push(request.action)
      return Promise.resolve(typeof value === 'function' ? value(request.action) : value)
    },
  },
}
const { usePreviewHost } = await loadDesktopModule('/src/previewHost.ts')
const tag = 'a'.repeat(64)
const row = { id:'s', agent:'dsh', nativeSessionId:'ns', projectId:1, lifecycleRevision:2,
  locked:false, historyTag:tag, history:[{request:'r',state:'completed',prompt:'not on the wire'}] }
const { history, ...meta } = row
const ref = {...meta,historyUnchanged:true}
const snapshot = (...sessions) => ({agents:{},sessions,storeError:null})
const tick = () => act(async () => { poll() })
async function mount(t) {
  value = snapshot(row)
  function Hook() { host = usePreviewHost(); return null }
  let root
  await act(async () => { root = TestRenderer.create(React.createElement(Hook)) })
  t.after(() => act(async () => root.unmount()))
  calls.length = 0
}

test('idle poll reuses only exact session histories and keeps fresh agent and session state', async t => {
  await mount(t)
  const initial = host.snapshot
  value = snapshot(ref)
  await tick()
  assert.deepEqual(calls[0], {op:'status',knownHistory:[tag]})
  assert.equal(host.snapshot,initial)
  const second = {...row,id:'second',historyTag:'b'.repeat(64),history:[]}
  value = {...snapshot(second,{...ref,open:false}), agents:{dsh:{connected:false}}}
  await tick()
  assert.equal(host.snapshot.sessions[1].history,history)
  assert.equal(host.snapshot.sessions[1].open,false)
  assert.equal(host.snapshot.agents.dsh.connected,false)
  assert.equal(host.snapshot.sessions[0].id,'second')
  value = snapshot({...row,locked:true,history:[],historyTag:undefined})
  await act(async()=>host.refresh())
  assert.deepEqual(calls.at(-1),{op:'status'})
  await tick()
  assert.deepEqual(calls.at(-1),{op:'status'})
  assert.equal(host.snapshot.sessions[0].locked,true)
  assert.deepEqual(host.snapshot.sessions[0].history,[])
})

test('invalid, ambiguous and cross-binding history references force one full read without publishing partial data', async t => {
  await mount(t)
  for (const diff of [{agent:'antigravity'},{id:'other'},{nativeSessionId:'other'},{historyTag:'f'.repeat(64)},
      {projectId:2},{lifecycleRevision:3},{locked:true},{history:[]}]) {
    calls.length = 0
    value = action => action.knownHistory ? snapshot({...ref,...diff}) : snapshot(row)
    await tick()
    assert.deepEqual(calls, [{op:'status',knownHistory:[tag]},{op:'status'}])
    assert.deepEqual(host.snapshot,snapshot(row))
  }
  for (const response of [snapshot(ref,ref),{...snapshot(ref),storeError:'blocked'}]) {
    calls.length = 0
    value = action => action.knownHistory ? response : snapshot(row)
    await tick()
    assert.equal(calls.length,2)
    assert.deepEqual(host.snapshot,snapshot(row))
  }
})

test('stale compact reads and stale full fallback cannot replace a newer manual refresh',async t=>{
  await mount(t)
  for (const fallback of [false,true]) {
    let finish
    value = a => fallback && a.knownHistory ? snapshot({...ref,id:'other'}) : new Promise(done=>{finish=done})
    await tick()
    value = snapshot({...row,title:'fresh'})
    await act(async()=>host.refresh())
    await act(async()=>finish(snapshot(fallback ? row : ref)))
    assert.equal(host.snapshot.sessions[0].title,'fresh')
  }
})
