import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACCOUNT_AGENT_FACTS, buildAccountRows, agentReadiness, parseAgentAuthSnapshot } from '../src/agentAccountModel.ts'
import { AGENT_DISPLAY_NAMES, AGENT_BADGE_CODES, buildGrokManifest, previewHostFor } from '../src/agentCapability.ts'
import { QUOTA_AGENTS } from '../src/quotaModel.ts'
import { previewSessionsToUnified } from '../src/unifiedSession.ts'
import { agents } from '../src/workflow/contract.ts'
import { agentName } from '../src/workflow/model.ts'
import { destinations, historyOnly, linkedSession, resolveDispatch } from '../src/workflow/destination.ts'

const expected = ['antigravity','codex','deepseek-harness','grok-build','minimax-code']

test('one product entry per agent across account, capability, quota and workflow registries', () => {
  for (const ids of [ACCOUNT_AGENT_FACTS.map(x => x.id), Object.keys(AGENT_DISPLAY_NAMES),
    Object.keys(AGENT_BADGE_CODES), QUOTA_AGENTS.map(x => x.id), agents]) {
    assert.deepEqual([...ids].sort(), expected)
  }
  assert.equal(previewHostFor('grok-build'), 'cursor-agent')
  assert.equal(previewHostFor('cursor'), null)
  assert.equal(previewHostFor('cursor-agent'), null)
  assert.equal(agentName('cursor'), 'Grok Build')
  assert.equal(agentName('cursor-agent'), 'Grok Build')
})

test('raw session identity survives a restart even when other hosts use the same id', () => {
  const snapshot = { sessions: ['cursor-agent','dsh','antigravity'].map((agent, i) => ({
    agent, id: '42', projectId: i + 3, title: 'Existing', history: [], open: false, locked: false,
  })) }
  const before = JSON.stringify(snapshot)
  for (const state of [snapshot, JSON.parse(before)]) {
    const rows = previewSessionsToUnified(state, null)
    assert.deepEqual(rows.map(x => [x.key, x.agentId, x.sourceId, x.projectId]), [
      ['cursor-agent:42','grok-build','42',3],['dsh:42','deepseek-harness','42',4],['antigravity:42','antigravity','42',5],
    ])
    assert.deepEqual(destinations({projectId:3,sessions:rows,manifests:[],snapshot:state,
      codex:assert.fail,host:assert.fail,blocked:assert.fail}), [])
    assert.equal(JSON.stringify(state), before)
  }
})

test('mixed or stale identities never lend a Grok subscription, catalog or billable route', () => {
  const historical = { auth: { status:'signedIn', accountLabel:'Other owner', billingSource:'subscription', checkedAt:90 },
    flow:{state:'succeeded'} }
  const auth = parseAgentAuthSnapshot({schema:1,noProviderMode:false,agents:{
    cursor: historical, 'cursor-agent':historical,'grok-build':historical }})
  for (const install of [{available:true,cliKind:'grok'}, {available:true,cliKind:'cursor-agent',grokBuildDetected:true},
    {available:true,verifiedProduct:'cursor-agent'}, {available:false,ideDetected:true}]) {
    const state = { connected:true,safeToStart:true,blocked:false,install,authState:'verified',
      catalog:{models:[{id:'stale',name:'Wrong catalog'}]},quota:{remaining:25} }
    const preview = {agents:{'cursor-agent':state}, sessions:[]}
    const [grok] = buildAccountRows({snapshot:null,auth,preview,nowMs:100}).filter(r=>r.id==='grok-build')
    assert.equal(grok.canLogin,false)
    assert.equal(grok.billing.state,'unknown')
    assert.notEqual(grok.login.state,'signed_in')
    assert.doesNotMatch(JSON.stringify(grok),/Other owner|Wrong catalog/)
    const ready = agentReadiness('grok-build',undefined,null,auth,preview,100)
    assert.equal(ready.auth,'unknown')
    assert.equal(ready.quota,'unknown')
    const m = buildGrokManifest({state,catalog:state.catalog,authStatus:'signedIn'})
    assert.equal(m.agentId,'grok-build')
    assert.equal(m.capabilities.plainTextChat,false)
    assert.deepEqual(m.models,[])
  }
})

test('workflow history resolves one exact old session and rejects ambiguous, archived and writable destinations', () => {
  const row = { key:'cursor-agent:42', agentId:'grok-build', sourceId:'42', projectId:7, title:'old' }
  const links = historyOnly(7, [row, {...row,projectId:8}, {...row,key:'dsh:42'}, {...row,lifecycle:{archived:true}}])
  assert.equal(links.length,1)
  assert.equal(links[0].available,false)
  assert.equal(links[0].target,undefined)
  for (const agent of ['cursor','cursor-agent','grok-build']) {
    assert.equal(linkedSession(links,agent,'42'), links[0])
    assert.equal(linkedSession([links[0], links[0]],agent,'42'), undefined)
    const target = { runtimeId:'s', catalogEpoch:1, model:'old' }
    assert.throws(() => resolveDispatch(7,{preview:{agent,sessionId:'42',target}},[{...links[0],agent,available:true,target}]))
  }
  assert.equal(linkedSession(links,'codex','42'),undefined)
  assert.equal(linkedSession(links,'cursor-agent','43'),undefined)
})
