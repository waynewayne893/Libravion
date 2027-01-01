import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { inspect } from '../src/universe/workflowScope.ts'
import { projectProductivity } from '../src/universe/adapters/productivity.ts'
import { currentIntent, reviewIntent } from '../src/workflow/reviewIntent.ts'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

after(closeComponentServer)
const now = 1800000000000
function sample() {
  const space = { id:'s', name:'合成项目', projectId:7, archived:false, workflow:{ projectId:7, flowId:4 },
    planets:[{ id:'p', name:'合成任务', agent:'codex', nodeId:'t' }], routes:[], viewport:{ x:0, y:0, zoom:1 } }
  const spec = { id:'t', kind:'agent', title:'核对', role:'planner', agent:'codex', fallback:'antigravity',
    dependsOn:[], goal:'计算总数', acceptance:'手工核对', priority:4, outputs:['report'],
    energy:{ complexity:'standard', preference:'planning' }, context:'private-scope' }
  const task = { id:'t', sessionId:null, requestId:null, allowed:['assign','dispatch'], state:'waiting', attempt:0,
    detail:'', result:'', evidence:[], routes:['antigravity','codex'].map(agent => ({agent, active:0, unknown:0, blocked:null})) }
  const flow = { projectId:7, id:4, revision:9, updatedAt:now, state:'active', usedAgentTurns:1, expiresAt:null,
    controls:['pause','stop'], events:[{ seq:5, nodeId:'t', time:now, state:'waiting', label:'已激活', agent:'codex' }],
    definition:{ nodes:[spec], policy:{ maxAgentTurns:4, parallel:2 } }, nodes:[task],
    projectBudget:{ projectId:7, revision:2, updatedAt:now, stamp:'a'.repeat(64),
      limits:{ maxAgentTurns:8, parallel:2 }, usedAgentTurns:3, outstanding:0, unknown:0, blocked:null } }
  const models = [['codex','cx-test',4], ['antigravity','gemini-test',null]]
  const panel = { projectId:7, sessions:models.map(([agent,model,catalogEpoch]) =>
    ({ agent, available:true, empty:true, id:'private-session', title:'private-conversation',
      target:{model, catalogEpoch, runtimeId:'private-runtime', effort:null} })),
    energy:{ projectId:7, slots:models.map(([agent,model,catalogEpoch]) => ({
      agent, ready:true, models:[model], runtimeId:'private-runtime', catalogEpoch, resume:null, stoppable:0,
      samples: agent === 'codex' ? [{ group:'Codex 订阅', sampledAt:now, expires:now+10, allowed:true,
        windows:[{ name:'5h', remaining:25, reset:null }] }] : [],
    })) } }
  return { flow, space, panel, spec, task }
}

test('a live pod shows scoped quota evidence and preserves the host candidate order without leaking choices or inputs', () => {
  const { flow, space, panel, spec } = sample()
  const view = projectProductivity(flow, space, panel, now)
  const { energy, budget, requirement } = view.nodes.p
  assert.deepEqual(budget, flow.projectBudget)
  assert.deepEqual(view.projectBudget, budget)
  assert.equal(view.progress.lastEvent, 5)
  assert.equal(view.progress.completed, 0)
  assert.deepEqual(energy.candidates.map(o => [o.agent, o.checked]), [['codex', true], ['antigravity', false]])
  assert.equal(energy.suggestion.agent, 'codex')
  assert.equal(energy.slots[0].samples[0].windows[0].remaining, 25)
  assert.equal(energy.slots.length, 1)
  assert.equal(requirement, spec.energy)
  for (const k of ['role','goal','acceptance','fallback','energy','dependsOn','outputs']) assert.deepEqual(view.choices[0][k], spec[k])
  assert.doesNotMatch(JSON.stringify(view), /private-/)
  const later = projectProductivity(flow, space, panel, now+10).nodes.p.energy
  assert.deepEqual(later.slots[0].samples, [])
  assert.deepEqual(later.candidates.map(o => o.agent), ['antigravity'])
  flow.projectBudget.blocked = '上限'
  assert.deepEqual(projectProductivity(flow, space, panel, now).nodes.p.energy.candidates, [])
  assert.equal(projectProductivity(flow, space, {...panel,energy:{...panel.energy,projectId:8}}, now).nodes.p.energy, undefined)
})

test('unavailable, anonymous and unrelated spaces do not retain observations, reports or project budgets', () => {
  for (const mutate of [
    ({flow}) => { flow.projectId++ }, ({space}) => { space.projectId++ }, ({panel}) => { panel.projectId++ },
    ({flow}) => { flow.unavailable = true }, ({space}) => { delete space.workflow }, ({space}) => { space.archived = true },
    ({space}) => { space.workflow.flowId++ }, ({flow}) => { flow.projectBudget.projectId++ },
  ]) {
    const source = sample()
    mutate(source)
    const view = projectProductivity(source.flow, source.space, source.panel, now)
    assert.deepEqual(view.nodes,{})
    assert.deepEqual(view.choices,[])
    assert.deepEqual(view.details,{})
    assert.deepEqual(view.controls,[])
    assert.equal(view.progress, null)
    assert.equal(view.projectBudget, undefined)
  }
  const { flow, space, panel } = sample()
  space.planets.push({ ...space.planets[0], id:'p2' })
  assert.deepEqual(projectProductivity(flow, space, panel, now).nodes, {})
})

test('publishing opens a picker only after acceptance and cannot survive suspension or loss of evidence', () => {
  const {flow, space, panel, task} = sample()
  const project = () => projectProductivity(flow,space,panel,now)
  Object.assign(task,{ state:'done', decision:{kind:'accepted'}, result:'四十一', allowed:['revoke'], attempt:1,
    requestId:'r', sessionId:'s', publicationCount:2 })
  assert.deepEqual(project().details.p.allowed,['revoke'])
  flow.state='done'
  assert.equal(project().nodes.p.publicationCount,2)
  assert.deepEqual(project().details.p.allowed,['revoke','publish'])
  assert.deepEqual(task.allowed,['revoke'])
  flow.suspended=true
  assert.deepEqual(project().details.p.allowed,['revoke'])
  flow.suspended=false
  flow.publicationsUnavailable=true
  flow.requirementsUnavailable=true
  flow.budgetUnavailable=true
  flow.executionUnavailable=true
  const view = project()
  assert.equal(view.issues.length,4)
  assert.equal(view.projectBudget,undefined)
  assert.equal(view.nodes.p.publicationCount,undefined)
  assert.equal(view.nodes.p.requirement,undefined)
  assert.deepEqual(view.details.p.allowed,['revoke'])
})

test('the canvas receives project metadata, never bodies, stale counts or replacement revisions', () => {
  const {flow, space, panel, task} = sample()
  const current = () => projectProductivity(flow,space,panel,now).nodes.p
  const id = 'a'.repeat(32)
  const item = {entryId:id,version:1,state:'current'}
  const record = {projectId:7, visibility:'project', sourceState:'accepted', count:1, withdrawnCount:0,
    supersededCount:0, items:[item], truncated:false, canWithdraw:true}
  flow.state='done'
  Object.assign(task,{state:'done', attempt:2, requestId:'r', sessionId:'s', result:'已验收', allowed:[],
    publicationCount:1, publicationSummary:record})
  const visible = current().publication
  assert.equal(visible.entryId,id)
  assert.equal(visible.version,1)
  assert.equal(visible.source,'核对 · 第 2 次')
  assert.equal(current().publicationSummary.canWithdraw,true)
  item.excerpt='不得带入'
  assert.equal(current().publication,undefined)
  assert.doesNotMatch(JSON.stringify(visible),/不得带入/)
  delete item.excerpt
  record.projectId=9
  assert.equal(current().publication,undefined)
  assert.equal(current().publicationSummary,undefined)
  assert.equal(current().publicationCount,undefined)
  record.projectId=7
  record.count=2
  record.items.push({...item,entryId:'b'.repeat(32)})
  task.publicationCount=2
  assert.equal(current().publication,undefined)
  assert.equal(current().publicationSummary.items.length,2)
  flow.publicationsUnavailable=true
  assert.equal(current().publication,undefined)
  assert.equal(current().publicationSummary,undefined)
  assert.equal(current().publicationCount,undefined)
})

test('a picker opened from the space rereads the same accepted attempt and cannot itself publish', async () => {
  const { flow, space, task } = sample()
  Object.assign(flow,{state:'done',controls:[]})
  Object.assign(task,{ state:'done',decision:{kind:'accepted'},result:'已验收片段',attempt:1,
    requestId:'ready',sessionId:'7',allowed:[] })
  const projection = { mode:'live', ...projectProductivity(flow,space),
    observed:{projectId:7,id:flow.id,revision:flow.revision,state:flow.state,watch:false} }
  const scope = { projection,space,current:() => true }
  let reads = 0
  const open = (value,request={kind:'node',planetId:'p',action:'publish'}) =>
    inspect(scope,7,request,async (project,id) => {
      assert.equal(project,7)
      assert.equal(id,flow.id)
      reads++
      return value
    })
  assert.equal((await open(flow)).node.id,'t')
  assert.equal(reads,1)
  assert.deepEqual(task.allowed,[])
  for (const change of [{executionUnavailable:true},{publicationsUnavailable:true},{suspended:true},
    {revision:flow.revision+1},{projectId:6},{state:'active'}]) await assert.rejects(open({...flow,...change}))
  for (const change of [{result:''},{attempt:2},{sessionId:'8'},{requestId:'other'},{decision:{kind:'rejected',reason:'缺证据'}}])
    await assert.rejects(open({...flow,nodes:[{...task,...change}]}))
  for (const change of [{attempt:0},{requestId:null},{sessionId:null}])
    assert.deepEqual(projectProductivity({...flow,nodes:[{...task,...change}]},space).details.p.allowed,[])
  projection.details.p.allowed = []
  await assert.rejects(open(flow))
})

test('a held attempt, a previous decision and a pending follow-up remain distinct', () => {
  const {flow, space, panel, task} = sample()
  Object.assign(task,{ state:'unknown', attempt:2, allowed:['reconcile'], requestId:'held', sessionId:'s',
    detail:'待对账', isolated:true, execution:{ registeredAt:now-20, phase:'unknown', attemptOutcome:'unknown' } })
  const unknown = projectProductivity(flow,space,panel,now)
  assert.deepEqual(unknown.nodes.p.lock,{requestId:'held',attempt:2,reason:'待对账',since:now-20,isolated:true})
  assert.deepEqual(unknown.details.p.allowed,['reconcile'])
  const gate = {id:'gate', title:'验收', kind:'approval', agent:null, dependsOn:['t']}
  flow.definition.nodes.push(gate)
  flow.nodes.push({id:'gate',state:'waiting',allowed:['approve'],attempt:0,followUp:{sourceId:'t',auditors:['antigravity']}})
  space.planets.push({id:'q',nodeId:'gate',agent:'codex'})
  Object.assign(task,{ state:'done', allowed:[], decision:{kind:'accepted'}, execution:{phase:'accepted',attemptOutcome:'done'} })
  const view = projectProductivity(flow,space,panel,now)
  assert.equal(view.nodes.p.lock,undefined)
  assert.equal(view.nodes.p.execution.attemptOutcome,'done')
  assert.deepEqual(view.nodes.q.followUp,{sourceId:'t',auditors:['antigravity']})
  assert.equal(view.nodes.q.followUp.question,undefined)
  assert.equal(view.progress.completed,1)
  assert.equal(view.progress.total,2)
  Object.assign(task,{ state:'failed', decision:{kind:'rejected', reason:'复核证据不完整'} })
  assert.equal(projectProductivity(flow,space,panel,now).nodes.p.rejectionReason, '复核证据不完整')
})

test('unmapped handoff and approval nodes keep their own evidence without creating a planet, action or message', () => {
  const {flow,space,panel,task} = sample()
  Object.assign(task,{state:'done', requestId:'r', sessionId:'7', attempt:2, allowed:[], result:'41'})
  const file = {name:'answer.txt',bytes:2,sha256:'a'.repeat(64)}
  const handoff = {sourceId:'t',sourceAttempt:2,material:{
    acceptance:'private-check',files:[{...file,excerpt:'42'}],diff:'private-diff',
  }}
  flow.definition.nodes.push(
    {id:'share',title:'交接',kind:'human',agent:null,dependsOn:['t']},
    {id:'final',title:'验收',kind:'approval',agent:null,dependsOn:['t','share']})
  const followUp = {sourceId:'t',auditors:[]}
  flow.nodes.push(
    {id:'share',state:'done',attempt:1,result:'private-quote',handoff,allowed:[]},
    {id:'final',state:'waiting',attempt:0,allowed:['approve'],decision:{kind:'pending'},followUp})
  const view = projectProductivity(flow,space,panel,now)
  assert.deepEqual(Object.keys(view.nodes),['p'])
  assert.deepEqual(view.gates.map(g => [g.id,g.state]),[['share','done'],['final','waiting']])
  assert.deepEqual(view.gates[0].delivery,{sourceId:'t',sourceAttempt:2,files:[file]})
  assert.deepEqual(view.gates[1].followUp,followUp)
  assert.deepEqual(view.gates[1].decision,{kind:'pending'})
  assert.deepEqual(view.nodes.p.gateIds,['share','final'])
  assert.equal(view.nodes.p.followUp,undefined)
  assert.deepEqual(view.details.p.allowed,[])
  assert.doesNotMatch(JSON.stringify(view.gates),/private-|allowed|"excerpt"/)
  assert.deepEqual(projectProductivity(flow,{...space,archived:true}).gates,[])
  assert.deepEqual(projectProductivity(flow,space,{...panel,projectId:10}).gates,[])
})

test('a proposed decision cannot follow another revision, identity, action or node', () => {
  const {flow,task} = sample()
  Object.assign(task,{state:'submitted',allowed:['reject','accept'],attempt:1,requestId:'r',sessionId:'7',execution:{ instanceId:'i' }})
  for (const s of ['', 'a'.repeat(513), '<think>internal</think>', 'a\x00b']) assert.equal(reviewIntent(flow,'t','reject',s), undefined)
  for (const a of ['approve','revoke','accept']) assert.equal(reviewIntent(flow,'t',a,'理由'),undefined)
  const proposed = reviewIntent(flow,'t','reject',' 理由 ')
  assert.equal(currentIntent(proposed,flow,'t').reason,'理由')
  for (const changes of [{revision:10},{id:5},{projectId:8},{state:'paused'}])
    assert.equal(currentIntent(proposed,{...flow,...changes},'t'),undefined)
  for (const changes of [{attempt:2},{sessionId:'8'},{requestId:'r2'},{execution:{instanceId:'x'}},{allowed:[]}])
    assert.equal(currentIntent(proposed,{...flow,nodes:[{...task,...changes}]},'t'),undefined)
  assert.equal(currentIntent(proposed,flow,'other'),undefined)
})

test('the real command center renders the projected budget and the current model catalog', async t => {
  const { flow, space, panel } = sample()
  const projected = projectProductivity(flow,space,panel,now)
  const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(CommandCenter, {
      space, nodes:projected.nodes, statuses:projected.planets, routeStatuses:projected.routes, context:null,
      projectBudget:projected.projectBudget,
    }))
  })
  t.after(() => act(async () => root.unmount()))
  assert.match(textOf(root.root), /3\s*\/\s*8/)
  // The original control room shows the model directly. Track C places the
  // same evidence on the energy tab. Exercise whichever UI is mounted.
  const tabs = root.root.findAllByProps({role:'tab'})
  if (tabs.length) {
    const energy = tabs.find(tab => textOf(tab) === '算力')
    assert.ok(energy)
    await act(async () => energy.props.onClick())
  }
  assert.match(textOf(root.root), /cx-test/)
  assert.doesNotMatch(textOf(root.root), /private-/)
})
