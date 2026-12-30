import { transportFixture } from './providerFixture.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule, closeComponentServer, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const { DshLive } = await loadDesktopModule('/src/DshLive.tsx')
after(closeComponentServer)
const button = (r, title) => r.root.findAllByType('button').find(b => textOf(b) === title)
const render = async invoke => {
  globalThis.__TAURI_INTERNALS__ = { invoke: (cmd, args) => invoke(...transportFixture(cmd, args)), transformCallback: () => 1 }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(DshLive)) })
  return r
}
test('DSH production blocked status exposes no send or enabled connect', async () => {
  const r = await render(async () => ({admitted:false,connected:false,sessions:[],reason:'missing evidence'}))
  assert.match(textOf(r.root), /missing evidence/)
  assert.ok(button(r,'连接 DSH').props.disabled)
  assert.ok(!button(r,'发送消息'))
  await act(async () => r.unmount())
})
test('IPC channel renders before completion, drops late and foreign events and scopes cancel', async () => {
  const session={id:'local',session:'native',open:true,locked:false,history:[],config:{models:[],efforts:[]}}
  const view={runtime:'r',transport:'t',next:'q',admitted:true,connected:true,sessions:[session],remaining:1}
  let channel,finish,cancel
  const r=await render(async (command,{request,events})=>{
    assert.equal(command,'dsh_live_request')
    if(request.op==='status')return view
    if(request.op==='send'){channel=events;return new Promise(resolve=>{finish=resolve})}
    if(request.op==='cancel'){if(!cancel){cancel=request;throw Error('mailbox')} return {queued:true}}
    throw Error('unexpected')
  })
  await act(async()=>button(r,'native').props.onClick())
  await act(async()=>r.root.findByType('textarea').props.onChange({target:{value:'synthetic'}}))
  await act(async()=>button(r,'发送消息').props.onClick())
  const push=overrides=>channel.onmessage({runtime:'r',transport:'t',id:'local',session:'native',request:'q',message:'m',rpc:4,sequence:1,kind:'delta',payload:'bad',...overrides})
  await act(async()=>{
    push({transport:'old'})
    push({session:'other'})
    push({request:'other'})
    push({payload:'visible early'})
    push({sequence:2,message:'other'})
    push({sequence:2,kind:'usage',payload:{used:8,size:100}})
  })
  assert.match(textOf(r.root),/visible early/)
  assert.match(textOf(r.root),/8 \/ 100/)
  assert.doesNotMatch(textOf(r.root),/bad/)
  await act(async()=>button(r,'取消本轮').props.onClick())
  assert.match(textOf(r.root), /取消失败 · Error: mailbox/)
  assert.equal(button(r,'取消本轮').props.disabled,false)
  await act(async()=>button(r,'取消本轮').props.onClick())
  assert.deepEqual(cancel,{op:'cancel',id:'local',request:'q'})
  assert.ok(button(r,'取消本轮').props.disabled)
  const history=[{request:'q',prompt:'test',outcome:{businessResult:'empty',text:'',stopReason:'end_turn'}}]
  await act(async()=>finish({...view,remaining:0,sessions:[{...session,history}]}))
  assert.match(textOf(r.root), /空回复 · end_turn · 已保存/)
  await act(async()=>push({sequence:3}))
  assert.doesNotMatch(textOf(r.root),/bad/)
  assert.ok(button(r,'发送消息').props.disabled)
  await act(async()=>r.unmount())
})
