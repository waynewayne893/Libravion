import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCodexSnapshot } from '../src/agentAccountModel.ts'
import { agents } from '../src/workflow/contract.ts'
import { energyFrame, matching, recommend, status, suggestDraft } from '../src/workflow/energy.ts'

// No account, network or provider access. The fixtures deliberately disagree
// about which family is exhausted so that accidental pooling fails loudly.
const at = 1_850_000_000, now = at * 1000
const flash = '["deepseek-account","deepseek-flash"]'
const models = { codex: ['cx-planner'], antigravity: ['gemini-fast','claude-pro'], 'deepseek-harness': [flash,'premium'],
  'minimax-code':['minimax/local-test'], 'grok-build':['compat'] }
const acp = runtime => ({ runtime, jobActive: 1, transport: runtime + '-pipe', connected: true, connecting: false, blocked: false, safeToStart: true, authState: 'verified',
  hello: { protocolVersion: 1, sessionList: true, loadSession: true }, install: { isolation: { quotaAllowed: true } } })
const sample = () => parseCodexSnapshot({ schema: 1, readAt: at, catalogEpoch: 3, accountRevision: 5, connection: 'connected',
  account: { type: 'chatgpt', status:'signedIn', emailMasked:'mask***@private.invalid', workspaceName:'private-name', planType: 'plus' },
  quota: { status:'ok', ordinaryUsageAllowed: true, accountMatched: true, resetCreditsAvailable: 99,
    buckets: [{ limitId:'codex', primary:{ windowMinutes:300, usedPercent:20, remainingPercent:80, resetsAt:at+40 },
      credits: { balance:'121299' }},
      { limitId:'extra', primary:{ windowMinutes:60, usedPercent:99, remainingPercent:1, resetsAt:at+2000 } }] },
  usage: {status:'ok',lifetimeTokens:2000000} })
const host = () => ({
  activeProjectId: 4, noProviderMode:false, codexDiscovered:true, codexBusy:false,
  codexRuntime: { connected:true, epoch:3, blocked:false, hasModels:true },
  manifests: agents.map(agentId => ({ agentId, executionScope:'local', availability:'ready',
    capabilities:{plainTextChat:true}, models:models[agentId].map(id => ({id})) })),
  previewSnapshot: { agents: { dsh:acp('dsh-1'), 'cursor-agent':acp('cursor-1'), 'minimax-code':{...acp('mm-1'),catalog:{models:[{value:'minimax/local-test',group:'minimax'}]}},
    antigravity: { ...acp('agy-1'), quota: { runtimeId:'agy-1', status:'ok', sampledAt:at, detail:'private-detail', buckets:[
      {group:'Gemini Models',bucketId:'g',window:'5h',disabled:false,remainingPercent:12,usedPercent:88,resetTime:new Date(now+32000).toISOString()},
      {group:'Claude and GPT models',bucketId:'c',window:'weekly',disabled:false,remainingPercent:0,usedPercent:100},
    ] } } } }
})
const rows = [{projectId:4,agentId:'codex',stopToken:'private-token'}, {projectId:5,agentId:'codex',stopToken:'other'},
  {projectId:4,agentId:'codex',stopToken:'prior',lifecycle:{archived:true}}]
const subscribed = (patch={},state='idle') => ({schema:1,noProviderMode:false,agents:{
  'minimax-code':{flow:{state},auth:{status:'signedIn',billingSource:'subscription',checkedAt:at,
    reason:null,accountLabel:'private-label',...patch}},
}})
const view = (h=host(), s=sample(), auth=subscribed()) => energyFrame(h,auth,s,'cx-1',rows,now)
const slot = (f, agent) => f.slots.find(s => s.agent === agent)
const choice = (agent, model, runtimeId, catalogEpoch=null) => ({ agent, id:'id-' + model, empty:true, available:true,
  target:{model,runtimeId,catalogEpoch,effort:null} })
const cx = choice('codex','cx-planner','cx-1',3), agy = choice('antigravity','gemini-fast','agy-1')
const alt = choice('antigravity','claude-pro','agy-1'), mm = choice('minimax-code','minimax/local-test','mm-1')
const route = agent => ({ agent, blocked:null, active:0, unknown:0 })
test('the workflow drops AGY evidence on a revoked grant, lost process or incompatible handshake', () => {
  for (const delta of [{ reason:'无法确认 ACP 进程已退出，请核对原连接' }, { safeToStart: false }, { loginAtConnect: false }, { macLifecycle: { phase:'connected', authorized:false } },
    { jobActive: 0 }, { jobActive: null }, { transport: '' }, { hello: null }, { hello: { protocolVersion: 2 } }]) {
    const h = host()
    Object.assign(h.previewSnapshot.agents.antigravity, delta)
    const candidate = slot(view(h), 'antigravity')
    assert.equal(candidate.ready, false, JSON.stringify(delta))
    assert.deepEqual(candidate.samples, [])
    assert.equal(candidate.runtimeId, null)
  }
})

function setup() {
  const node = {id:'job',kind:'agent',agent:'codex',fallback:'antigravity',role:'planner'}
  const run = {state:'waiting',allowed:['assign'],routes:['codex','antigravity','minimax-code'].map(route)}
  const flow = {projectId:4, state:'active',expiresAt:null, usedAgentTurns:0, nodes:[run],
    definition:{nodes:[node],policy:{parallel:1,maxAgentTurns:2}}}
  return {node,run,flow,suggest:(f=view(),sessions=[cx, agy, alt, mm],t=now) => recommend(flow,node,run,sessions,f,t).suggestion}
}

test('MiniMax readiness requires a current subscription and catalog, never a past login or a live pipe alone', () => {
  const {flow,node,run,suggest} = setup()
  const h = host()
  const candidate = auth => view(h,sample(),auth)
  const fresh = candidate(subscribed())
  assert.equal(suggest(fresh,[mm]).checked,false)
  assert.equal(suggest(fresh,[mm],now + 900000).agent,'minimax-code')
  assert.equal(suggest(fresh,[mm],now + 900001),undefined)
  assert.equal(suggest(fresh,[mm],now - 1),undefined)
  assert.doesNotMatch(JSON.stringify(fresh),/private-label|accountLabel|emailMasked/)
  assert.equal(recommend(flow,node,run,[mm],undefined,now).suggestion,undefined)
  for (const auth of [null, {agents:{}}, subscribed({status:'unconfirmed'}),subscribed({status:'signedOut'}),
    subscribed({reason:'notChecked'}),subscribed({status:'blocked',reason:'programUnconfirmed'}),
    subscribed({billingSource:'payg_api'}),subscribed({billingSource:'unknown'}),
    subscribed({checkedAt:at-901}),subscribed({checkedAt:at+1}),subscribed({checkedAt:null}),
    subscribed({},'waiting'),subscribed({},'cancelling')]) {
    const f = candidate(auth)
    assert.equal(slot(f,'minimax-code').ready,false)
    assert.deepEqual(slot(f,'minimax-code').models,[])
    assert.equal(suggest(f,[mm]),undefined)
    assert.equal(suggest(f,[cx]).agent,'codex')
  }
  h.previewSnapshot.agents['minimax-code'].catalog.models[0].group = 'custom_provider:other'
  assert.equal(suggest(candidate(subscribed()),[mm]),undefined)
  h.previewSnapshot.agents['minimax-code'].catalog.models = []
  assert.equal(suggest(candidate(subscribed()),[mm]),undefined)
})

test('draft advice preserves manual choices, reserves a fresh reviewer and honors both budgets', () => {
  const definition = {
    nodes: [
      { id: 'plan', kind: 'agent', role: 'planner', dependsOn: [], agent: 'codex' },
      { id: 'work', kind: 'agent', role: 'executor', dependsOn: ['plan'], agent: null },
      { id: 'share', kind: 'human', dependsOn: ['work'], agent: null },
      { id: 'check', kind: 'agent', role: 'auditor', dependsOn: ['share'], agent: null },
    ],
    policy: { maxAgentTurns: 3, parallel: 1 },
  }
  const advice = { projectId: 4, suspended: false,
    projectBudget: { projectId: 4, limits: { maxAgentTurns: 5, parallel: 1 }, usedAgentTurns: 2, blocked: null },
    tasks: ['plan', 'work', 'check'].map(nodeId => ({
      nodeId, routes: ['codex', 'antigravity', 'minimax-code'].map(route),
    })),
  }
  const choices = [cx, agy, alt, mm]
  const original = structuredClone(definition)
  const run = (a = advice, f = view(), s = choices, t = now) => suggestDraft(definition, a, s, f, t)
  const picks = run().picks
  assert.deepEqual(picks.map(p => [p.id, p.agent, p.checked]),
    [['work','codex',true], ['check','antigravity',true]])
  assert.deepEqual(definition, original)
  assert.equal(run(advice, view(), [cx, { ...agy, empty:false }]).picks.some(p => p.id === 'check'), false)
  assert.equal(run(advice, view(), [cx, agy, agy]).picks.some(p => p.id === 'check'), false)
  const fallback = run(advice, view(), [cx, mm]).picks.find(p => p.id === 'check')
  assert.equal(fallback.agent, 'minimax-code')
  assert.equal(fallback.checked, false)
  for (const patch of [{ suspended:true }, { projectId:77 }, { tasks:advice.tasks.toReversed() },
    { projectBudget: { ...advice.projectBudget, blocked:'closed' } },
    { projectBudget: { ...advice.projectBudget, usedAgentTurns:3 } }]) {
    assert.deepEqual(run({ ...advice, ...patch }).picks, [])
  }
  assert.equal(run(advice, view(), [cx, agy], now + 61000).picks.length, 0)
  assert.equal(run(advice, { ...view(), projectId:9 }).picks.length, 0)
  advice.tasks[2].routes[1].unknown = 1
  assert.equal(run(advice, view(), [cx, agy]).picks.some(p => p.id === 'check'), false)
  definition.policy.maxAgentTurns = 2
  assert.deepEqual(run().picks, [])
})

test('fully assigned and partial drafts check existing executors and reviewers without changing them', () => {
  const def={nodes:[
    {id:'work',kind:'agent',agent:'codex',role:'executor',dependsOn:[]},
    {id:'gate',kind:'agent',agent:'antigravity',role:'auditor',dependsOn:['work']},
  ],policy:{maxAgentTurns:2,parallel:1}}
  const advice={projectId:4,suspended:false,projectBudget:{projectId:4,limits:null,blocked:null},
    tasks:def.nodes.map(n=>({nodeId:n.id,routes:['codex','antigravity'].map(route)}))}
  const run=(s=[cx,agy],time=now,data=advice)=>suggestDraft(def,data,s,view(),time)
  const original=structuredClone(def)
  assert.deepEqual(run().picks,[])
  assert.deepEqual(run().assigned,[
    {id:'work',agent:'codex',model:'cx-planner',checked:true},
    {id:'gate',agent:'antigravity',model:'gemini-fast',checked:true},
  ])
  const partial=run([cx,{...agy,empty:false}])
  assert.match(partial.assigned[1].issue,/空白会话/)
  assert.match(partial.problem,/空白会话/)
  assert.match(run([cx,alt]).assigned[1].issue,/受限/)
  assert.match(run([cx,agy],now+32000).assigned[1].issue,/过期/)
  assert.equal(run([cx,agy],now+32000).assigned[0].checked,true)
  for (const [patch,reason] of [[{active:1},/在途/],[{unknown:1},/待核对/],[{blocked:'fixture-secret'},/独立/]]) {
    const changed=structuredClone(advice)
    Object.assign(changed.tasks[0].routes[0],patch)
    const current=run([cx,agy],now,changed)
    assert.match(current.assigned[0].issue,reason)
    assert.doesNotMatch(JSON.stringify(current),/id-cx-planner|cx-1|fixture-secret/)
    assert.equal(current.picks.length,0)
  }
  assert.deepEqual(def,original)
  def.nodes[1].agent=null
  const result=run([agy])
  assert.equal(result.picks.length,1)
  assert.equal(result.picks[0].agent,'antigravity')
  assert.match(result.assigned[0].issue,/会话/)
  assert.match(result.problem,/已有指派/)
  assert.equal(def.nodes[0].agent,'codex')
})

test('recommendations keep a provider available for independent review even when two earlier model preferences conflict', () => {
  const prefer = (agent,model) => ({ complexity:'standard',preference:'balanced',candidate:{agent,model} })
  const definition = {policy:{maxAgentTurns:3,parallel:1},nodes:[
    {id:'plan',kind:'agent',agent:null,role:'planner',dependsOn:[],energy:prefer('codex',cx.target.model)},
    {id:'work',kind:'agent',agent:null,role:'executor',dependsOn:['plan'],energy:prefer('antigravity',agy.target.model)},
    {id:'share',kind:'human',agent:null,dependsOn:['work']},
    {id:'review',kind:'agent',agent:null,role:'auditor',dependsOn:['share']},
  ]}
  const advice = {projectId:4,suspended:false,projectBudget:{projectId:4,limits:null,blocked:null},
    tasks:['plan','work','review'].map(nodeId => ({nodeId,routes:['codex','antigravity'].map(route)}))}
  const before = structuredClone({definition,advice})
  const proposals = () => suggestDraft(definition,advice,[cx,agy],view(),now)
  const result = proposals()
  assert.equal(result.problem,undefined)
  assert.deepEqual(result.picks.map(p => [p.id,p.agent]),[['plan','codex'],['work','codex'],['review','antigravity']])
  assert.deepEqual({definition,advice},before)
  definition.nodes[1].agent = 'antigravity'
  assert.deepEqual(proposals().picks.map(p => [p.id,p.agent]),[['plan','antigravity'],['review','codex']])
  definition.nodes[1].fallback = 'codex'
  assert.ok(proposals().problem)
  assert.equal(proposals().picks.some(p => p.id === 'review'),false)
})

test('independent tasks can use distinct checked agents only within current parallel capacity', () => {
  const nodes = ['left','right'].map(id=>({id,kind:'agent',role:'executor',agent:null,dependsOn:[]}))
  const def = {nodes,policy:{parallel:2,maxAgentTurns:2}}
  const budget = {projectId:4,limits:{parallel:2,maxAgentTurns:6},outstanding:0,usedAgentTurns:2,blocked:null}
  const tasks = nodes.map(n=>({nodeId:n.id,routes:['codex','antigravity','minimax-code'].map(route)}))
  const advice = {projectId:4,suspended:false,projectBudget:budget,tasks}
  const assignment = (sessions = [cx,agy,mm]) => suggestDraft(def,advice,sessions,view(),now).picks.map(p => p.agent)
  assert.deepEqual(assignment(),['codex','antigravity'])
  // No switch to an unknown allowance just for parallelism.
  assert.deepEqual(assignment([cx,mm]),['codex','codex'])
  budget.outstanding=1
  assert.deepEqual(assignment(),['codex','codex'])
  budget.outstanding=0
  nodes[1].dependsOn=['left']
  assert.deepEqual(assignment(),['codex','codex'])
  nodes[1].dependsOn=[]
  nodes[1].agent='codex'
  assert.deepEqual(assignment(),['antigravity'])
  assert.equal(nodes[1].agent,'codex')
  nodes[0].energy={complexity:'standard',preference:'balanced',candidate:{agent:'codex',model:cx.target.model}}
  assert.deepEqual(assignment(),['codex'])
  delete nodes[0].energy
  tasks[0].routes[1].unknown=1
  assert.deepEqual(assignment(),['codex'])
})

test('a choice for the producer may be revised to leave two independent reviews possible', () => {
  const nodes = [
    {id:'produce',kind:'agent',role:'executor',agent:null,dependsOn:[]},
    {id:'prior',kind:'agent',role:'auditor',agent:'minimax-code',dependsOn:['produce']},
    {id:'review',kind:'agent',role:'auditor',agent:null,dependsOn:['produce']},
    {id:'second',kind:'agent',role:'auditor',agent:null,dependsOn:['produce','review']},
  ]
  const def = {nodes,policy:{parallel:1,maxAgentTurns:4}}
  const advice = {projectId:4,suspended:false,projectBudget:{projectId:4,limits:null,blocked:null},
    tasks:nodes.map(n=>({nodeId:n.id,routes:['codex','antigravity','minimax-code'].map(route)}))}
  const choices = [cx,{...agy,empty:false},mm,{...mm,id:'other-mm'}]
  const before = structuredClone({def,advice,choices})
  const run = () => suggestDraft(def,advice,choices,view(),now)
  const result=run()
  assert.equal(result.problem,undefined)
  assert.deepEqual(result.picks.map(p=>[p.id,p.agent]),[
    ['produce','antigravity'],['review','codex'],['second','minimax-code'],
  ])
  assert.equal(result.picks[2].checked,false)
  assert.deepEqual({def,advice,choices},before)
  advice.tasks[3].routes[2].active=1
  assert.deepEqual(run().picks.map(p=>p.agent),['antigravity','minimax-code','codex'])
  advice.tasks[2].routes[2].unknown=1
  assert.ok(run().problem)
  assert.ok(run().picks.every(p=>p.agent!=='minimax-code'))
})

test('all 343 nonempty three-provider lists preserve independent review and admit each feasible small plan', () => {
  const providers = ['codex','antigravity','minimax-code']
  const nodes = [
    {id:'x',kind:'agent',role:'executor',agent:null,dependsOn:[]},
    {id:'y',kind:'agent',role:'executor',agent:null,dependsOn:[]},
    {id:'gate',kind:'agent',role:'auditor',agent:null,dependsOn:['x','y']},
  ]
  const def = {nodes,policy:{parallel:2,maxAgentTurns:3}}
  const frame = view()
  const allowed = Array.from({length:7},(_,mask)=>providers.filter((_,index)=>(mask+1) & (1<<index)))
  for (const x of allowed) for (const y of allowed) for (const reviewer of allowed) {
    const eligible = [x,y,reviewer]
    const advice = {projectId:4,suspended:false,projectBudget:{projectId:4,limits:null,blocked:null},
      tasks:nodes.map(({id},i)=>({nodeId:id,routes:providers.map(agent=>({
        ...route(agent),blocked:eligible[i].includes(agent) ? null : '不能指派',
      }))}))}
    // Independent oracle for this graph, without using the host rank or peer helpers.
    const feasible = reviewer.some(r=>x.some(a=>a!==r) && y.some(b=>b!==r))
    const {picks,problem}=suggestDraft(def,advice,[cx,agy,mm],frame,now)
    assert.equal(picks.length===3,feasible)
    assert.equal(!problem,feasible)
    const gate = picks.find(p=>p.id==='gate')
    for (const pick of picks) {
      const index=nodes.findIndex(n=>n.id===pick.id)
      assert.ok(eligible[index].includes(pick.agent))
      if (gate && index<2) assert.notEqual(pick.agent,gate.agent)
    }
    if (x.length===3 && y.length===3 && reviewer.length===3) {
      assert.ok(picks.every(p=>p.checked),'do not divert a reviewer to an unknown allowance for concurrency')
    }
  }
})

test('distinct auditors each need an unused fresh destination even in serial drafts', () => {
  const nodes = ['a','b'].flatMap(id => [
    {id,kind:'agent',role:'executor',agent:'codex',dependsOn:[]},
    {id:'r'+id,kind:'agent',role:'auditor',agent:null,dependsOn:[id]},
  ])
  const def = {nodes,policy:{parallel:1,maxAgentTurns:4}}
  const advice = {projectId:4,suspended:false,projectBudget:{projectId:4,limits:null,blocked:null},
    tasks:nodes.map(n=>({nodeId:n.id,routes:['codex','antigravity','minimax-code'].map(route)}))}
  const run = (choices, frame=view()) => suggestDraft(def,advice,choices,frame,now)
  const extra = {...agy,id:'another-private-session'}
  for (const other of [alt,{...extra,empty:false},{...extra,empty:undefined},{...extra,available:false}]) {
    const partial = run([cx,agy,other])
    assert.deepEqual(partial.picks.map(p=>p.id),['ra'])
    assert.match(partial.problem,/空白会话/)
  }
  assert.equal(run([cx,agy,agy]).picks.length,0)
  const pair = run([cx,agy,extra])
  assert.equal(pair.problem,undefined)
  assert.deepEqual(pair.picks.map(p=>p.agent),['antigravity','antigravity'])
  assert.doesNotMatch(JSON.stringify(pair),/another-private-session/)
  assert.deepEqual(run([cx,agy,mm]).picks.map(p=>[p.agent,p.checked]),[['antigravity',true],['minimax-code',false]])
  const frame = view()
  slot(frame,'antigravity').models.push('gemini-new')
  const newer = choice('antigravity','gemini-new','agy-1')
  nodes[1].energy = {candidate:{agent:'antigravity',model:'gemini-new'}}
  assert.deepEqual(run([cx,agy,newer],frame).picks.map(p=>p.model),['gemini-new','gemini-fast'])
  nodes[1].agent = 'antigravity'
  assert.equal(run([cx,agy]).picks.length,0)
  assert.deepEqual(run([cx,agy,mm]).picks.map(p=>p.agent),['minimax-code'])
  assert.deepEqual(run([cx,agy,newer],frame).picks.map(p=>p.model),['gemini-fast'])
})

test('both blind peers need fresh sessions and a later parallel pass cannot reuse one', () => {
  const nodes = ['left','right'].flatMap(id => [
    {id,kind:'agent',role:'executor',agent:null,dependsOn:[]},
    {id:'r'+id,kind:'agent',role:'auditor',agent:'codex',blindPeer:id,dependsOn:[]},
  ])
  const def = {nodes,policy:{parallel:2,maxAgentTurns:4}}
  const advice = {projectId:4,suspended:false,projectBudget:{projectId:4,limits:null,blocked:null},
    tasks:nodes.map(n=>({nodeId:n.id,routes:['codex','antigravity','minimax-code'].map(route)}))}
  const sessions = [cx,{...cx,id:'second'},agy,mm]
  const run = () => suggestDraft(def,advice,sessions,view(),now)
  assert.deepEqual(run().picks.map(p=>p.agent),['antigravity','minimax-code'])
  sessions.pop()
  assert.equal(run().picks.length,1)
  assert.ok(run().problem)
})

test('an explicit Codex sign-out, failed identity, or blocked allowance cannot become an unknown-quota suggestion', () => {
  const {suggest} = setup()
  for (const change of [
    s => {s.account.status='signedOut'},
    s => {s.account.type='unknown'},
    s => {s.account.failure={reason:'login'}},
    s => {s.quota.status='blocked'},
    s => {s.quota.status='error';s.quota.ordinaryUsageAllowed=false},
    s => {s.incompleteQuotaEvidence=true;s.quota.spendControlReached=true},
    s => {s.evidence = {observed:false}},
  ]) {
    const s=sample()
    change(s)
    assert.equal(suggest(view(host(),s),[cx]),undefined)
  }
  const bad = host()
  bad.previewSnapshot.agents.antigravity.quota.evidence = {observed:false}
  assert.equal(suggest(view(bad),[agy]),undefined)
  const auth = {agents:{codex:{auth:{status:'signedOut',checkedAt:at},flow:{state:'idle'}}}}
  assert.equal(suggest(view(host(),null,auth),[cx]),undefined)
  const old = {agents:{codex:{auth:{status:'signedOut',checkedAt:at-1},flow:{state:'idle'}}}}
  assert.equal(suggest(view(host(),sample(),old),[cx]).agent,'codex')
})

test('five scoped capabilities omit private records, unsupported models, tokens and stale cancellation targets', () => {
  const f = view()
  assert.deepEqual(f.slots.map(s=>s.agent),agents)
  assert.equal(f.projectId,4)
  assert.deepEqual(slot(f,'deepseek-harness').models,[flash])
  assert.equal(slot(f,'grok-build').ready,false)
  assert.deepEqual(slot(f,'grok-build').models,[])
  assert.equal(slot(f,'codex').stoppable,1)
  assert.equal(slot(f,'antigravity').resume,'acp')
  assert.doesNotMatch(JSON.stringify(f),/private|121299|2000000|email|balance|resetCredits|Token|premium/)
  const h=host()
  h.previewSnapshot.agents.antigravity.hello.sessionList=false
  assert.equal(slot(view(h),'antigravity').resume,null)
  h.noProviderMode=true
  assert.ok(view(h).slots.every(s => !s.ready && !s.samples.length && !s.models.length))
  assert.equal(view({...h,activeProjectId:null}),undefined)
})

test('Codex uses only current ordinary subscription decisions and main windows, never credits or a fabricated reset', () => {
  const read = s => matching(slot(view(host(),s),'codex'),cx.target)
  const measured=read(sample())
  assert.equal(status(measured,now),'available')
  assert.deepEqual(measured.windows,[{name:'5 小时',remaining:80,reset:now+40000}])
  assert.equal(status(measured,now+40000),'stale')
  assert.equal(status(measured,now-100),'stale')
  const oldFrame={...measured,expires:now+90_000}
  assert.equal(status(oldFrame,now+40_000),'stale')
  assert.equal(status({...oldFrame,windows:[]},now+60_000),'stale')
  assert.equal(status({...oldFrame,windows:[]},now+59_999),'available')
  assert.equal(status({...measured,windows:[{...measured.windows[0],reset:NaN}]},now),'stale')
  for (const change of [s=>s.quota.accountMatched=false,s=>s.catalogEpoch=4,s=>s.accountRevision=null,
    s=>s.account.type='apiKey',s=>s.readAt=at+10,s=>s.quota.buckets.push(s.quota.buckets[0]),
    s=>s.evidence={observed:false},s=>s.quota.status='failed']) {
    const s = sample()
    change(s)
    assert.equal(read(s),undefined)
  }
  const s = sample()
  s.quota.ordinaryUsageAllowed=null
  assert.equal(status(read(s),now),'unknown')
  s.quota.ordinaryUsageAllowed=true
  s.quota.buckets[0].primary={...s.quota.buckets[0].primary,usedPercent:101,remainingPercent:0}
  assert.equal(status(read(s),now),'restricted')
  s.quota.buckets=[]
  s.quota.spendControlReached=true
  assert.equal(status(read(s),now),'restricted')
})

test('Antigravity groups are independent, opt-in and runtime-bound, including exact reset and freshness edges', () => {
  const read = (h=host(),s=agy) => matching(slot(view(h),'antigravity'),s.target)
  assert.equal(status(read(),now),'available')
  assert.equal(status(read(host(),alt),now),'restricted')
  assert.equal(status(read(),now+32000),'stale')
  assert.equal(status(read(host(),alt),now+60000),'stale')
  for (const change of [x=>x.install.isolation.quotaAllowed=false,x=>x.runtime='rotated',x=>x.safeToStart=false,
    x=>x.quota.buckets[0].usedPercent=50,x=>x.quota.buckets.push(x.quota.buckets[0]),x=>x.quota.sampledAt=0]) {
    const h=host()
    change(h.previewSnapshot.agents.antigravity)
    assert.equal(read(h),undefined)
  }
  const h=host(), bucket=h.previewSnapshot.agents.antigravity.quota.buckets[0]
  Object.assign(bucket,{disabled:true,remainingPercent:null,usedPercent:null})
  assert.equal(status(read(h),now),'restricted')
  assert.equal(read(host(),choice('antigravity','mystery','agy-1')),undefined)
})

test('a supplied receipt cannot fall back to legacy quota when malformed, stale or from another source', () => {
  const evidence = source => ({
    revision: 3, observed: true, refreshing: false,
    runtime: { verified: true }, account: {}, quota: { source, status: 'ok', evidence: 'measured' }, reset: {},
    updatedAt: { fresh: true, sampledAt: at, evidence: 'measured' },
  })
  const quota = raw => {
    const h = host()
    h.previewSnapshot.agents.antigravity.quota.evidence = raw
    return matching(slot(view(h), 'antigravity'), agy.target)
  }
  assert.equal(status(quota(evidence('agy/usage')), now), 'available')
  assert.equal(quota(evidence('agy/usage')).source, 'agy/usage')
  assert.equal(matching(slot(view(),'codex'),cx.target).source, undefined)
  for (const bad of [{}, null, { observed: true }, evidence('codex/account/read'),
    { ...evidence('agy/usage'), account: { status: 'signedOut' } },
    { ...evidence('agy/usage'), quota: { source: 'agy/usage', status: 'stale', evidence: 'measured' } },
    { ...evidence('agy/usage'), revision: 0 }, { ...evidence('agy/usage'), refreshing: true },
    { ...evidence('agy/usage'), updatedAt: { fresh: true, sampledAt: at, evidence: 'stale' } }]) {
    assert.equal(quota(bad), undefined)
  }
  const s = sample()
  const masked = parseCodexSnapshot({ ...s, evidence: { malformed: 'private-detail' } })
  assert.equal(matching(slot(view(host(), masked), 'codex'), cx.target), undefined)
  assert.doesNotMatch(JSON.stringify(masked), /private-detail/)
  const incomplete = parseCodexSnapshot({ ...s, quota: { ...s.quota,
    buckets: [{ limitId: 'codex', primary: { remainingPercent: 80, usedPercent: 50 } }] } })
  assert.equal(matching(slot(view(host(), incomplete), 'codex'), cx.target), undefined)
  s.evidence = evidence('agy/usage')
  assert.equal(matching(slot(view(host(), s), 'codex'), cx.target), undefined)
  s.evidence = evidence('codex/account/read')
  assert.equal(status(matching(slot(view(host(), s), 'codex'), cx.target), now), 'available')
})

test('an isolated unknown still occupies a slot and a stale or ambiguous model is never recommended', () => {
  const { flow, suggest } = setup()
  flow.nodes.push({ state: 'unknown', isolated: true })
  assert.equal(suggest(), undefined)
  flow.nodes.pop()
  assert.equal(suggest(view(), [choice('antigravity', 'gemini-removed', 'agy-1')]), undefined)
  const h = host()
  const manifest = h.manifests.find(m => m.agentId === 'codex')
  manifest.models.push({ id: 'cx-planner' })
  assert.equal(suggest(view(h), [cx]), undefined)
  assert.equal(slot(view(h), 'codex').ready, false)
  assert.equal(suggest(view(h), [agy]).agent, 'antigravity')
  assert.equal(suggest(view(), [mm], NaN), undefined)
})

test('recommendation follows human model choice within fresh evidence and native order, then hands over with no dispatch', () => {
  const {node,flow,suggest}=setup()
  assert.equal(suggest().agent,'codex')
  node.energy={complexity:'complex',preference:'planning',candidate:{agent:'antigravity',model:agy.target.model}}
  assert.equal(suggest().model,'gemini-fast')
  flow.requirementsUnavailable=true
  assert.equal(suggest().agent,'codex')
  delete flow.requirementsUnavailable
  node.energy.candidate={agent:'minimax-code',model:mm.target.model}
  assert.equal(suggest().agent,'codex')
  const s=sample()
  s.quota.ordinaryUsageAllowed=false
  assert.equal(suggest(view(host(),s)).agent,'antigravity')
  assert.equal(suggest(view(host(),s),[cx,alt]),undefined)
  assert.equal(suggest(view(),[cx,agy,alt],now+40000),undefined)
  assert.equal(suggest(view(),[mm]).checked,false)
  assert.equal(node.agent,'codex')
  assert.equal(flow.usedAgentTurns,0)
})

test('incomplete destinations cannot be recommended with or without an Energy snapshot', () => {
  const { flow, node, run } = setup()
  for (const [session, change] of [[cx, { effort: ' high' }], [cx, { catalogEpoch: null }],
    [agy, { catalogEpoch: 3 }], [agy, { runtimeId: ' ' }], [agy, { model: ' ' }]]) {
    const choices = [{ ...session, target: { ...session.target, ...change } }]
    for (const frame of [view(), undefined]) {
      assert.equal(recommend(flow, node, run, choices, frame, now).suggestion, undefined)
    }
  }
})

test('unconfirmed outcomes, blocked independence, budget, expired plans, wrong identities and used sessions fail closed', () => {
  const {node,run,flow,suggest}=setup()
  const f=view()
  for(const override of [{projectId:5},{state:'unknown'},{state:'paused'},{suspended:true},{usedAgentTurns:2},
    {executionUnavailable:true},{budgetUnavailable:true},{projectBudget:{blocked:'预算不足'}},{expiresAt:now},{nodes:[{state:'running'}]}]) {
    assert.equal(recommend({...flow,...override},node,run,[cx],f,now).suggestion,undefined)
  }
  assert.equal(suggest(f,[cx,cx]),undefined)
  assert.equal(suggest(f,[{...cx,target:{...cx.target,catalogEpoch:7}}]),undefined)
  assert.equal(suggest(f,[{...agy,target:{...agy.target,runtimeId:'rotated'}}]),undefined)
  node.role='auditor'
  assert.equal(suggest(f,[{...cx,empty:false}]),undefined)
  assert.equal(suggest(f,[{...cx,empty:undefined}]),undefined)
  run.routes[0].blocked='复核冲突'
  run.routes[1].unknown=1
  run.routes[2].active=1
  assert.equal(suggest(),undefined)
  run.routes[1].unknown=0
  run.state=flow.state='failed'
  assert.equal(suggest(),undefined)
  run.allowed.push('retry')
  assert.equal(suggest().agent,'antigravity')
  assert.equal(suggest(view(host(),sample(),{ agents:{ antigravity:{ auth:{billingSource:'payg_api'},flow:{} } } })),undefined)
})
