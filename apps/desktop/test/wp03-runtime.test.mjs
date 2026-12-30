import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preparePreviewSelection } from '../src/previewPolicy.ts'

test('DSH model-only changes leave effort unset, explicit empty value restores provider default', async () => {
  const target = {agent:'dsh',id:'s',nativeSessionId:'n',open:true}
  const state = (currentModel,currentEffort) => ({
    agents:{dsh:{connected:true}},
    sessions:[{...target,config:{modelConfigId:'model',effortConfigId:'reasoning_effort',
      models:[{value:'a'},{value:'b'}],efforts:[{value:''},{value:'high'}],currentModel,currentEffort}}],
  })
  const calls = []
  const select = async (key,value) => {
    calls.push([key,value])
    return state('b',key==='model'?'high':value)
  }
  const changed = await preparePreviewSelection(state('a','high'),target,'b',null,select)
  assert.deepEqual(changed.selection,{model:'b',effort:'high'})
  assert.deepEqual(calls,[['model','b']])
  const reset = await preparePreviewSelection(changed.snapshot,target,'b','',select)
  assert.deepEqual(reset.selection,{model:'b',effort:''})
  assert.deepEqual(calls[1],['reasoning_effort',''])
  const mismatch = await preparePreviewSelection(changed.snapshot,target,'b','',async()=>state('b','high'))
  assert.equal(mismatch.ok,false)
})

test('late login polls cannot roll back a newer ticket or replace a fresh account read', async () => {
  const store = await import('../src/agentAccountStore.ts')
  const entry = (revision,state,readAt) => ({revision,agents:{codex:{flow:{state}}},
    codexReadback:readAt ? {connection:'connected',account:{type:'chatgpt'},readAt} : null})
  store.commitAgentAuth(entry(2,'waiting'))
  store.commitAgentAuth(entry(4,'succeeded',11))
  store.commitAgentAuth(entry(3,'waiting'))
  assert.equal(store.peekAgentAuth().agents.codex.flow.state,'succeeded')
  assert.equal(store.peekCodexSnapshot().readAt,11)
  store.commitCodexSnapshot({readAt:13})
  store.commitAgentAuth(entry(5,'succeeded',11))
  assert.equal(store.peekCodexSnapshot().readAt,13)
})
