import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

after(closeComponentServer)
const { useStreamDisplay } = await loadDesktopModule('/src/useStreamDisplay.ts')

async function timeline(t, starts) {
  let root, now=1
  const pending=new Map()
  let created=0
  t.mock.method(performance,'now',()=>now)
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    const id=++created
    pending.set(id,{ at:now+ms, fn })
    return id
  })
  t.mock.method(globalThis, 'clearTimeout', id=>pending.delete(id))
  function Lane({ value, live=true, session, request }) {
    const body=useStreamDisplay(value,live,session,request)
    return React.createElement('code',{},body)
  }
  const states=starts.map((value,id)=>({value,session:'s'+id,request:'r'+id}))
  const set = async (time, updates) => {
    now=time
    for (const [i, patch] of Object.entries(updates)) Object.assign(states[i],patch)
    await act(async()=>{
      const rows=states.map((v,i)=>React.createElement(Lane,{...v,key:i}))
      if (!root) root=TestRenderer.create(rows)
      else root.update(rows)
    })
  }
  const tick = async time => {
    now=time
    await act(async()=>{
      for (const [id,{fn,at}] of [...pending.entries()]) if(at<=now && pending.delete(id)) fn()
    })
  }
  const unmount=()=>act(async()=>{root.unmount(); root=null})
  await set(1,{})
  t.after(async()=>{ if (root) await unmount() })
  return { pending, set, tick, unmount, created:()=>created, visible:()=>root.root.findAllByType('code').map(el=>el.props.children) }
}

const starts=['a','b','c','d'].map(s=>s.repeat(600))
test('closing the last panes releases all pending callbacks immediately', async t=>{
  const clock=await timeline(t,starts)
  await clock.set(12,starts.map(s=>({value:s+' queued'})))
  assert.ok(clock.pending.size>0)
  await clock.unmount()
  assert.equal(clock.pending.size,0)
})

test('four simultaneous replies use a single deadline without delaying updates or crossing sessions', async t=>{
  const clock=await timeline(t,starts)
  await clock.set(10,starts.map(s=>({value:s+'1'})))
  assert.deepEqual(clock.visible(),starts)
  assert.equal(clock.pending.size,1)
  await clock.set(15,starts.map(s=>({value:s+'12'})))
  assert.equal(clock.created(),1)
  await clock.set(24,{1:{live:false,value:'finished'},2:{value:'edit'},3:{session:'new',value:'private'.repeat(90)}})
  const expected=[starts[0],'finished','edit','private'.repeat(90)]
  assert.deepEqual(clock.visible(),expected)
  await clock.tick(32)
  assert.deepEqual(clock.visible(),expected)
  await clock.tick(33)
  assert.deepEqual(clock.visible(),[starts[0]+'12',...expected.slice(1)])
  assert.equal(clock.pending.size,0)
})

test('a later stream never delays an older deadline or publishes its redacted tail', async t=>{
  const clock=await timeline(t,[starts[0],''])
  await clock.set(8,{0:{value:starts[0]+'1'}})
  await clock.set(20,{1:{value:starts[1]}})
  await clock.set(26,{1:{value:starts[1]+'1'}})
  await clock.tick(33)
  assert.deepEqual(clock.visible(),[starts[0]+'1',starts[1]])
  await clock.set(40,{1:{value:starts[1]}})
  await clock.tick(53)
  assert.equal(clock.pending.size,0)
  assert.deepEqual(clock.visible(),[starts[0]+'1',starts[1]])
})

test('nearby wake-ups coalesce and a new request can never receive a pending private value', async t=>{
  const clock=await timeline(t,[starts[0],'',''])
  await clock.set(4,{1:{value:starts[1]},2:{value:starts[2]}})
  await clock.set(8,{0:{value:starts[0]+'a'},1:{value:starts[1]+'b'},2:{value:starts[2]+' private'}})
  assert.equal(clock.pending.size,1)
  await clock.set(14,{2:{request:'other',value:'replacement'}})
  assert.deepEqual(clock.visible(),[starts[0],starts[1],'replacement'])
  await clock.tick(33)
  assert.deepEqual(clock.visible(),[starts[0]+'a',starts[1]+'b','replacement'])
  assert.equal(clock.pending.size,0)
})
