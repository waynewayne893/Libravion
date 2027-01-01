import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { inspect, prepareCanvasRejection } from '../src/universe/workflowScope.ts'
import { frameAt, replayCursor, withEarlierEvents } from '../src/universe/adapters/replay.ts'
import { projectProductivity } from '../src/universe/adapters/productivity.ts'
import { currentIntent, reviewIntent } from '../src/workflow/reviewIntent.ts'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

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

test('a manual continuation keeps the same dependency as a Human gate and retires the old planet without editing the space', () => {
  const {flow,space,panel,spec,task}=sample()
  spec.role='executor'
  task.canTakeOver=true
  flow.events=[ledgerEvent(1,{attempt:0})]
  flow.definition.policy.maxRetries=1
  const observe=()=>projectProductivity(flow,space,panel,now)
  assert.equal(observe().nodes.p.canTakeOver,false)
  flow.definition.nodes.push({id:'accept',kind:'approval',dependsOn:['t'],title:'最终审批'})
  flow.nodes.push({id:'accept',state:'blocked',attempt:0,allowed:[],result:'',detail:'',evidence:[]})
  assert.equal(observe().nodes.p.canTakeOver,true)
  flow.suspended=true
  assert.equal(observe().nodes.p.canTakeOver,false)
  flow.suspended=false
  spec.role='auditor'
  assert.equal(observe().nodes.p.canTakeOver,false)
  spec.role='executor'
  task.state='unknown'
  assert.equal(observe().nodes.p.canTakeOver,false)
  flow.state='paused'
  flow.revision++
  Object.assign(spec,{kind:'human',agent:null,role:undefined,energy:undefined,fallback:undefined})
  Object.assign(task,{state:'pending',allowed:['correct'],canTakeOver:undefined,routes:undefined,
    continuedFrom:{agent:'codex',attempt:0,state:'waiting'}})
  const view=observe()
  assert.equal(view.nodes.p,undefined)
  assert.equal(view.details.p,undefined)
  assert.equal(view.planets.p,'unlinked')
  assert.deepEqual(view.gates.map(g=>[g.id,g.kind,g.state]),[['t','human','pending'],['accept','approval','blocked']])
  assert.deepEqual(view.gates[1].dependsOn,['t'])
  assert.deepEqual(view.gates[0].continuedFrom,{agent:'codex',attempt:0,state:'waiting'})
  assert.equal(view.timeline.events[0].planetId,null)
  assert.equal(space.planets[0].nodeId,'t')
})

function ledgerEvent(seq, patch={}) {
  return { seq, nodeId:'t', time:now, label:'事件 ' + seq, state:'waiting', attempt:1, agent:'codex',
    requestId:'private-turn', sessionId:'private-session', result:'private-body', evidence:['private-link'],
    handoff:{excerpt:'private-excerpt'}, rejectionReason:'private-reason', ...patch }
}

test('the original ledger orders both planets across the eight-item detail cap and equal timestamps', () => {
  const {flow,space,panel,spec,task}=sample()
  space.planets.push({id:'q',name:'第二项',agent:'antigravity',nodeId:'u'},{id:'free',agent:'codex'})
  flow.definition.nodes.push({...spec,id:'u',agent:'antigravity'})
  flow.nodes.push({...task,id:'u'})
  flow.events = Array.from({length:10},(_,i)=>ledgerEvent(i+1))
  flow.events[8] = ledgerEvent(9,{nodeId:'u',agent:'antigravity',state:'submitted'})
  flow.events[9] = ledgerEvent(10,{state:'done',label:'已核对<analysis>private-analysis</analysis>'})
  const view = projectProductivity(flow,space,panel,now)
  const t = view.timeline
  assert.ok(t)
  assert.deepEqual(t.events.map(e=>e.seq),[1,2,3,4,5,6,7,8,9,10])
  assert.deepEqual(t.events.slice(-2).map(e=>[e.eventId,e.planetId,e.at]),[['event-9','q',now],['event-10','p',now]])
  assert.equal(t.earlierBefore,null)
  assert.equal(t.events[9].label,'已核对')
  assert.doesNotMatch(JSON.stringify(t),/private|requestId|sessionId|evidence|result|handoff|rejectionReason|allowed|controls|budget|candidates/)
  const at = seq => frameAt(t,replayCursor(t,seq))
  assert.deepEqual(at(8).planets,{p:'awaiting',q:'unknown',free:'unlinked'})
  assert.deepEqual(at(9).planets,{p:'awaiting',q:'awaiting',free:'unlinked'})
  assert.deepEqual(at(10).planets,{p:'done',q:'awaiting',free:'unlinked'})
  assert.deepEqual(Object.keys(at(10)).sort(),['event','planets'])
  assert.equal(at(0),null)
  assert.equal(at(11),null)
})

test('replay keeps human and flow steps without painting a previous owner, ambiguous link or local reservation as live', () => {
  const {flow,space,panel}=sample()
  flow.events = [ledgerEvent(1,{nodeId:null,agent:null,state:'active',attempt:0,time:0}),
    ledgerEvent(2,{agent:'antigravity',state:'done'}),ledgerEvent(3,{agent:null,nodeId:'gate',state:'done'}),
    ledgerEvent(4,{state:'running'}),ledgerEvent(5,{state:'failed'})]
  const project = () => projectProductivity(flow,space,panel,now).timeline
  const t = project()
  assert.deepEqual(t.events.map(e=>e.planetId),[null,null,null,'p','p'])
  assert.equal(t.events[0].at,0)
  assert.equal(t.events[1].agent,'antigravity')
  assert.equal(t.events[2].nodeId,'gate')
  assert.equal(frameAt(t,replayCursor(t,2)).planets.p,'unknown')
  const reservation = frameAt(t,replayCursor(t,4))
  assert.equal(reservation.event.state,'running')
  assert.equal(reservation.planets.p,'unknown')
  assert.equal(frameAt(t,replayCursor(t,5)).planets.p,'failed')
  space.planets.push({...space.planets[0],id:'duplicate'})
  assert.ok(project().events.every(e=>e.planetId===null))
  assert.equal(frameAt(project(),replayCursor(t,5)),null)
})

test('replay prepends only the requested sequence to the same observation and never renumbers the selected event', () => {
  const {flow,space,panel}=sample()
  flow.events=[ledgerEvent(4),ledgerEvent(5)]
  const project = () => projectProductivity(flow,space,panel,now).timeline
  const t=project(), before=replayCursor(t,4), selected=replayCursor(t,5)
  assert.equal(t.earlierBefore,4)
  const page={projectId:7,flow:{id:4,revision:9},before:4,events:[1,2,3].map(s=>ledgerEvent(s))}
  for (const change of [{projectId:2},{flow:{id:8,revision:9}},{flow:{id:4,revision:8}},{before:5},
    {events:[ledgerEvent(3)]},{events:[ledgerEvent(1),ledgerEvent(1),ledgerEvent(3)]},
    {events:[ledgerEvent(1),ledgerEvent(2),ledgerEvent(3,{time:now+1})]}]) {
    assert.equal(withEarlierEvents(t,before,{...page,...change}),null)
  }
  const older=withEarlierEvents(t,before,page)
  assert.equal(older.earlierBefore,null)
  assert.deepEqual(older.events.map(e=>e.seq),[1,2,3,4,5])
  assert.deepEqual(t.events.map(e=>e.seq),[4,5])
  assert.equal(withEarlierEvents(older,before,page),null)
  assert.equal(withEarlierEvents(t,selected,page),null)
  assert.deepEqual(frameAt(older,selected),frameAt(t,selected))
  assert.doesNotMatch(JSON.stringify(older),/private/)
  for (const change of [{projectId:8},{flow:{id:9,revision:9}},{flow:{id:4,revision:10}},{spaceId:'elsewhere'}]) {
    assert.equal(frameAt(t,{...selected,...change}),null)
  }
  flow.revision++
  assert.equal(withEarlierEvents(project(),before,page),null)
  assert.equal(frameAt(project(),selected),null)
  flow.events=[ledgerEvent(4),ledgerEvent(6)]
  assert.equal(project(),null)
  flow.events=[ledgerEvent(4),ledgerEvent(4)]
  assert.equal(project(),null)
  flow.events=[ledgerEvent(4)]
  for (const bad of [{archived:true},{projectId:3},{workflow:{projectId:7,flowId:12}}]) {
    assert.equal(projectProductivity(flow,{...space,...bad},panel,now).timeline,null)
  }
  assert.equal(projectProductivity(flow,space,{...panel,projectId:3},now).timeline,null)
})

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

test('the quota summary uses the bound model group, never the candidate or a different runtime', () => {
  const {flow,space,panel,spec,task}=sample()
  const slot=panel.energy.slots[1]
  const signal=()=>projectProductivity(flow,space,panel,now).nodes.p.energy
  spec.agent=space.planets[0].agent=slot.agent
  slot.models=['gemini-test','claude-synthetic']
  slot.samples=[
    {group:'Gemini Models',sampledAt:now,allowed:false,expires:now+10,windows:[{name:'周',remaining:0,reset:now+40}]},
    {group:'Claude and GPT models',sampledAt:now,allowed:true,expires:now+20,windows:[
      {name:'日',remaining:5,reset:now+30},{name:'周',remaining:25,reset:now+50}]},
  ]
  assert.equal(signal().suggestion.agent,'codex')
  assert.equal(signal().quota,undefined)
  const execution={runtimeId:slot.runtimeId,model:'gemini-test',catalogEpoch:null,effort:null}
  Object.assign(task,{state:'submitted',allowed:[],requestId:'request',execution})
  assert.deepEqual(signal().quota,{label:'Gemini Models',state:'受限或已用尽',observedAt:now,resetAt:now+40})
  execution.model='claude-synthetic'
  assert.deepEqual(signal().quota,{label:'Claude and GPT models',state:'有可用额度证据',observedAt:now})
  execution.runtimeId='other-runtime'
  assert.equal(signal().quota,undefined)
  execution.runtimeId=slot.runtimeId
  slot.samples.push({...slot.samples[1]})
  assert.equal(signal().quota,undefined)
  slot.samples.pop()
  delete task.execution
  slot.models=['gemini-test']
  assert.equal(signal().quota,undefined)
  task.requestId=null
  assert.equal(signal().quota.label,'Gemini Models')
  assert.equal(signal().model,undefined)
  flow.executionUnavailable=true
  assert.equal(signal().quota,undefined)
})

test('projection retains unknown, stale and zero quota distinctions and never uses evidence expiry as a reset', () => {
  const {flow,space,panel}=sample()
  const quota=(at=now)=>projectProductivity(flow,space,panel,at).nodes.p.energy.quota
  const slot=panel.energy.slots[0], sampleRow=slot.samples[0]
  assert.deepEqual(quota(),{label:'Codex 订阅',state:'有可用额度证据',observedAt:now})
  assert.equal(quota(now+10),undefined)
  assert.equal(quota(now-1),undefined)
  sampleRow.allowed=null
  assert.equal(quota().state,'额度未知')
  sampleRow.allowed=false
  sampleRow.windows[0].remaining=0
  assert.equal(quota().state,'受限或已用尽')
  sampleRow.windows[0].reset=now
  assert.equal(quota(),undefined)
  sampleRow.windows[0].reset=null
  panel.energy.slots.push({...slot})
  assert.equal(quota(),undefined)
})

test('a MiniMax slot cannot retain an expired subscription or expose the billing observation to a planet', () => {
  const {flow,space,panel,spec,task}=sample()
  const agent='minimax-code'
  spec.agent=agent
  space.planets[0].agent=agent
  task.routes=[{agent,active:0,unknown:0,blocked:null}]
  const model='minimax/local-test'
  panel.sessions=[{...panel.sessions[1],agent,target:{...panel.sessions[1].target,model}}]
  panel.energy.slots=[{...panel.energy.slots[1],agent,models:[model],subscriptionCheckedAt:now / 1000,stoppable:1}]
  const view = time => projectProductivity(flow,space,panel,time).nodes.p.energy
  assert.equal(view(now).suggestion.checked,false)
  assert.equal(view(now).slots[0].ready,true)
  assert.doesNotMatch(JSON.stringify(view(now)),/subscriptionCheckedAt|private-/)
  const expired = view(now+900001)
  assert.equal(expired.suggestion,undefined)
  assert.deepEqual(expired.slots[0],{agent,ready:false,models:[],resume:null,stoppable:1,samples:[]})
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

test('the space lists selected input versions without treating a picker or a matching note id as verified provenance', () => {
  const {flow,space,panel,spec}=sample()
  const input={id:'c'.repeat(32),version:3,mode:'extract',stamp:'f'.repeat(64)}
  spec.projectNotes=[input]
  spec.links=['README.md']
  const view=projectProductivity(flow,space,panel,now)
  assert.deepEqual(view.nodes.p.inputReferences,[{id:input.id,version:3,mode:'extract'}])
  assert.equal(view.details.p.inputs[0].id,'note-'+input.id)
  assert.match(view.details.p.inputs[0].label,/首句摘录.*版本 3/)
  assert.equal(view.details.p.inputs[1].label,'README.md')
  assert.doesNotMatch(JSON.stringify(view),/ffffffffffffffff|private-/)
  assert.equal(view.nodes.p.publication,undefined)
  input.version=4
  assert.equal(view.nodes.p.inputReferences[0].version,3)
  assert.equal(projectProductivity(flow,space,panel,now).nodes.p.inputReferences[0].version,4)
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
  assert.deepEqual([visible.flowId,visible.nodeId,visible.attempt],[flow.id,'t',2])
  flow.state='stopped'
  record.sourceState='invalidated'
  assert.equal(current().publication,undefined)
  assert.equal(current().publicationSummary.sourceState,'invalidated')
  flow.state='done'
  record.sourceState='accepted'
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

function reviewCard() {
  const { flow, space, task } = sample()
  const reason = '缺少复算结果'
  Object.assign(task, { state:'submitted', attempt:1, decision:{kind:'pending'}, result:'初稿',
    requestId:'one', sessionId:'7', evidence:['worktree:example'], allowed:['reject','accept'],
    execution:{phase:'submitted',attemptOutcome:'done',instanceId:'instance-1'} })
  const projection = structuredClone({ mode:'live', ...projectProductivity(flow,space),
    observed:{projectId:7,id:flow.id,revision:flow.revision,state:flow.state,watch:false} })
  const log = []
  const scope = { projection, space, current:() => true, refresh:() => log.push('refresh') }
  const saved = structuredClone(flow)
  const after = saved.nodes[0]
  saved.revision++
  Object.assign(after,{state:'failed',result:'',allowed:[],detail:reason,decision:{kind:'rejected',reason}})
  after.execution.phase='failed'
  saved.events.push({seq:6,nodeId:'t',attempt:1,state:'failed',requestId:'one',sessionId:'7',
    agent:'codex',rejectionReason:reason})
  const host = {
    read: async (project,id) => {
      assert.deepEqual([project,id],[7,4])
      log.push('read')
      return structuredClone(flow)
    },
    change: async (project,cmd) => {
      log.push('change')
      assert.deepEqual([project,cmd],[7,{op:'node',flow:{id:4,revision:9},nodeId:'t',
        action:'reject',text:reason,evidence:[],agent:null}])
      return saved
    },
  }
  return {host,scope,flow,task,saved,log,reason,prepare: (value = reason) =>
    prepareCanvasRejection(scope,7,'p',value,host)}
}

test('in-place rejection is explicit, version-bound and one-use, with a matching committed decision', async () => {
  const { log, reason, prepare, saved } = reviewCard()
  const ready = await prepare('  '+reason+'  ')
  assert.equal(ready.nodeId,'t')
  assert.equal(ready.attempt,1)
  assert.equal(ready.reason,reason)
  assert.deepEqual(log,['read'])
  assert.doesNotMatch(JSON.stringify(ready),/初稿|worktree:|instance-1/)
  const first = ready.confirm(() => true)
  await assert.rejects(ready.confirm(() => true))
  assert.deepEqual(await first,saved)
  assert.deepEqual(log,['read','read','change','refresh'])
})

test('the space cannot reject a stale, altered, unverifiable or no-longer visible submission', async () => {
  for (const bad of ['', '  ', 'a'.repeat(513), 'abc\u202Edef', undefined]) {
    const {scope,host,log} = reviewCard()
    await assert.rejects(prepareCanvasRejection(scope,7,'p',bad,host))
    assert.ok(!log.includes('change'))
  }
  for (const change of [
    ({scope}) => { scope.current=() => false },
    ({scope}) => { scope.space.id='other' },
    ({scope}) => { scope.projection.mode='fixture' },
    ({scope}) => { scope.projection.details.p.allowed=[] },
    ({scope}) => { scope.projection.details.p.outputs[0].label='异文' },
    ({flow}) => { flow.revision++ },
    ({flow}) => { flow.definition.nodes[0].title='另一个目标' },
    ({flow}) => { flow.projectId++ },
    ({flow}) => { flow.executionUnavailable=true },
    ({task}) => { task.requestId='other' },
    ({task}) => { task.sessionId='other' },
    ({task}) => { task.attempt++ },
    ({task}) => { task.allowed=[] },
    ({task}) => { task.decision=undefined },
    ({task}) => { task.execution=undefined },
    ({task}) => { task.execution.instanceId='other' },
    ({task}) => { task.execution.attemptOutcome='unknown' },
    ({task}) => { task.evidence=[] },
    ({task}) => { task.result='异文' },
    ({scope,task}) => { scope.projection.details.p.outputs[0].label=task.result='同时替换' },
  ]) {
    const ctx = reviewCard()
    const ready = await ctx.prepare()
    change(ctx)
    await assert.rejects(ready.confirm(() => true))
    assert.ok(!ctx.log.includes('change'))
  }
  const ctx = reviewCard()
  const ready = await ctx.prepare()
  let current = true
  const submitting = ready.confirm(() => current)
  current=false
  await assert.rejects(submitting)
  await assert.rejects(ready.confirm(() => true))
  assert.deepEqual(ctx.log,['read','read'])
})

test('the real Inspector collects a reason without writing, then the bound confirmation writes once', async t => {
  const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
  const { ConfirmAction } = await loadDesktopModule('/src/universe/ConfirmAction.tsx')
  const { host, scope, log, reason } = reviewCard()
  const { projection, space } = scope
  const original = globalThis.window
  globalThis.window = globalThis
  let root, preparing, writing
  t.after(async () => {
    await act(async () => root?.unmount())
    if (original === undefined) delete globalThis.window
    else globalThis.window = original
  })
  await act(async () => {
    root = TestRenderer.create(React.createElement(Inspector, {
      runtime: {document:{version:1,spaces:[space],activeSpaceId:space.id},selectedPlanetId:'p',selectedRouteId:null},
      space,projectId:7,statuses:projection.planets,routeStatuses:projection.routes,nodes:projection.nodes,
      flows:[],choices:projection.choices,details:projection.details,controls:projection.controls,readOnly:true,
      actionVersion:'fixture-v9',
      onRequestAction: (planetId, action, _unused, message) => {
        assert.equal(action,'reject')
        preparing = prepareCanvasRejection(scope,7,planetId,message,host)
      },
    }))
  })
  const click = label => act(async () => buttonByText(root.root,label).props.onClick())
  await click('驳回')
  assert.ok(buttonByText(root.root,'确认').props.disabled)
  await act(async () => root.root.findByProps({'aria-label':'原因'}).props.onChange({target:{value:reason}}))
  assert.deepEqual(log,[])
  await click('确认')
  const ready = await preparing
  assert.equal(ready.reason,reason)
  assert.deepEqual(log,['read'])
  // Sample host binding for C. Only an explicit, separate decision commits.
  await act(async () => root.update(React.createElement(ConfirmAction, {
    label:'提交驳回',question:ready.title+' · '+ready.reason,
    onConfirm:() => { writing=ready.confirm(() => true) },
  })))
  await click('提交驳回')
  assert.match(textOf(root.root),/缺少复算结果/)
  assert.deepEqual(log,['read'])
  await click('确认')
  assert.equal((await writing).nodes[0].decision.reason,reason)
  assert.deepEqual(log,['read','read','change','refresh'])
})

test('leaving a card discards its one-use confirmation even if the user returns', async () => {
  for (const cancel of [true,false]) {
    const {prepare,log} = reviewCard()
    const card = await prepare()
    if (cancel) card.cancel()
    else await assert.rejects(card.confirm(() => false))
    await assert.rejects(card.confirm(() => true))
    assert.deepEqual(log,['read'])
  }
})

test('cancelling while the current submission is being reread suppresses the write', async () => {
  const {prepare,log} = reviewCard()
  const card = await prepare()
  const sending = card.confirm(() => true)
  card.cancel()
  await assert.rejects(sending)
  assert.deepEqual(log,['read','read'])
})

test('a lost or inconsistent rejection receipt refreshes the current view once without resending', async () => {
  for (const alter of [
    ({host,log}) => { host.change=async () => { log.push('change'); throw new Error('lost') } },
    ({saved}) => { saved.nodes[0].decision.reason='other' },
    ({saved}) => { saved.nodes[0].execution.instanceId='other' },
    ({saved}) => { saved.nodes[0].sessionId='other' },
    ({saved}) => { saved.revision-- },
    ({saved}) => { saved.events.pop() },
    ({saved}) => { saved.events[1].attempt++ },
  ]) {
    const ctx = reviewCard()
    const ready = await ctx.prepare()
    alter(ctx)
    await assert.rejects(ready.confirm(() => true),/未核对到驳回回执/)
    await assert.rejects(ready.confirm(() => true))
    assert.deepEqual(ctx.log,['read','read','change','refresh'])
  }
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
