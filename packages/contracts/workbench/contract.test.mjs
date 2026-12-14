import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {schema,isMessage,version} from './contract.ts'
import {checkpointMatches,decode,validateWorkflow,approvalMatches,quotaUsable,claimConflict,
  takeoverAllowed,deliveryPlan,commandDisposition,classifyEvent,canComplete} from './rules.ts'

const hash='a'.repeat(64)
const at='2026-01-01T01:00:00Z', start='2026-01-01T00:00:00Z', end='2026-01-02T00:00:00Z'
const key={projectId:'p',logicalTaskId:'t',stage:'build',attempt:1}
const base={schemaVersion:version,dataSource:'mock',requestId:'r'}
const record=(entity,payload)=>({...base,entity,payload})
const parse=m=>decode(JSON.stringify(m))
const command={...base,operation:'claim',commandId:'c',expectedRevision:0,
  payload:{...key,inputSha:'f'.repeat(40),executorId:'agent',authorizationId:'a'}}
const stopped={...key,execution:'failed',fact:'FAILED',stop:'STOP_CONFIRMED',ownership:'RELEASED'}
const event={...key,eventId:'e',dispatchId:'d',ownerEpoch:2,streamId:'s',seq:4,
  previousRevision:3,revision:4,actorId:'agent',at,type:'observed',instanceId:'i',
  payloadHash:hash,commandId:'c',redacted:true}

test('published JSON Schema exactly matches the typed source',()=>{
  assert.equal(readFileSync(new URL('workbench.schema.json',import.meta.url),'utf8'),
    JSON.stringify(schema,null,2)+'\n')
})
test('strict envelope rejects version drift, missing revision, nested extras and mixed sources',()=>{
  assert.deepEqual(parse(command),{ok:true,value:command})
  for(const change of [{extra:0},{schemaVersion:'0.2.0'},{dataSource:'live'},{operation:'push'},
    {expectedRevision:undefined},{commandId:''},{expectedRevision:1.1},
    {payload:{...command.payload,secret:'synthetic'}},{payload:{...command.payload,attempt:0}},
    {payload:{...command.payload,inputSha:'bad'}}]) {
    assert.equal(parse({...command,...change}).problem.code,'SCHEMA')
  }
  assert.equal(decode('{').problem.code,'JSON')
})
test('fixture session supports no project, quota unknown is distinct from zero',()=>{
  const s={id:'s',agentId:'a',runtimeId:'r',modelId:null,projectId:null,surface:'terminal',
    lifecycle:'open',resume:'history'}
  assert.ok(parse(record('Session',s)).ok)
  assert.ok(!parse(record('Session',{...s,agentId:null})).ok)
  assert.ok(!parse(record('Quota',{kind:'unknown',reason:'missing',remaining:0})).ok)
  assert.equal(parse(record('Coordinator','Degraded / Low Quota')).ok,true)
  assert.equal(parse(record('Coordinator','Low Quota')).ok,false)
})
test('cross-stage and unresolved claims retain task-level ownership',()=>{
  for (const change of [{ownership:'HELD'},{ownership:'RELEASE_PENDING'},{fact:'UNKNOWN'},
    {stop:'STOP_UNKNOWN'},{fact:'RUNNING'},{stop:'CANCEL_REQUESTED'}]) {
    assert.ok(claimConflict({...key,stage:'review'},[{...stopped,...change}]))
  }
  assert.ok(!claimConflict({...key,projectId:'other'},[{...stopped,ownership:'HELD'}]))
  assert.ok(!claimConflict(key,[stopped]))
})
test('lost response and command replay cannot grant execution',()=>{
  assert.equal(commandDisposition(null,hash),'CHECK_POLICY')
  assert.equal(commandDisposition(hash,hash),'REUSE')
  assert.equal(commandDisposition(hash,'b'.repeat(64)),'CONFLICT')
  const dispatch={...key,dispatchId:'d',target:'local',ownerEpoch:1,payloadHash:hash,
    intent:'recorded',runId:null,observation:'unknown'}
  assert.ok(parse(record('Dispatch',dispatch)).ok)
  assert.ok(!parse(record('Dispatch',{...dispatch,observation:'started'})).ok)
})
test('approval requires synthetic human, request, scope, attempt and valid window',()=>{
  const scope={...key,actorId:'agent',action:'edit',target:'fixture',environment:'sandbox',scopeHash:hash}
  const a={...scope,authorizationId:'a',issuerId:'h',level:'R2',dataClass:'synthetic',
    fee:'none',validFrom:start,validUntil:end,revoked:false,basis:'mock'}
  const p={...scope,requestId:'r',source:'mock-human',decision:'approve',reviewerId:'h',at,reason:'fixture'}
  const ctx={requestId:'r',issuerId:'h',authorizationId:'a',reviewerId:'h',scopeHash:hash,now:at}
  assert.ok(parse(record('Authorization',a)).ok && parse(record('Approval',p)).ok)
  assert.ok(approvalMatches(a,p,ctx))
  for(const change of [{source:'tool'},{source:'unknown'},{reviewerId:null},{decision:'reject'},
    {decision:'pending'},{target:'another'},{requestId:'x'},{attempt:2},{scopeHash:'b'.repeat(64)}]) {
    assert.ok(!approvalMatches(a,{...p,...change},ctx))
  }
  assert.ok(!approvalMatches({...a,revoked:true},p,ctx))
  assert.ok(!approvalMatches(a,p,{...ctx,now:end}))
  assert.ok(!parse(record('Approval',{...p,at:'2026-02-31T00:00:00Z'})).ok)
})
test('quota must be fresh, sufficient and in the same unit',()=>{
  const q={kind:'known',remaining:2,unit:'calls',source:'fixture',observedAt:start,validUntil:end}
  assert.ok(quotaUsable(q,'calls',at,2))
  for(const change of [{kind:'unknown'},{remaining:0},{unit:'credits'},{validUntil:at}])
    assert.ok(!quotaUsable({...q,...change},'calls',at,1))
})
test('takeover requires release, verified checkpoint, new grant and next attempt',()=>{
  const next={...command.payload,attempt:2,candidateSha:null,criteriaVersion:'v1',parameterHash:hash}
  const proof={reconciled:true,downstreamStopped:true,neverStarted:false,
    checkpointHash:hash,readbackHash:hash,newGrantValid:true,previousEpoch:2,nextEpoch:3}
  assert.ok(takeoverAllowed(stopped,next,proof))
  for(const change of [{stop:'STOP_UNKNOWN'},{fact:'UNKNOWN'},{ownership:'HELD'},
    {stop:'CANCEL_REQUESTED'},{ownership:'RELEASE_PENDING'}])
    assert.ok(!takeoverAllowed({...stopped,...change},next,proof))
  for(const change of [{nextEpoch:2},{reconciled:false},{readbackHash:'bad'},
    {downstreamStopped:false},{newGrantValid:false}])
    assert.ok(!takeoverAllowed(stopped,next,{...proof,...change}))
  assert.ok(!takeoverAllowed(stopped,{...next,attempt:3},proof))
  assert.ok(takeoverAllowed({...stopped,fact:'NOT_STARTED',execution:'not_started',stop:'NOT_REQUESTED'},
    next,{...proof,neverStarted:true}))
})
test('delivery status does not rewrite local authorship or infer a successful push',()=>{
  const delivery=Object.freeze({...key,authorId:'origin',deliveryActor:'relay',artifactHash:hash,
    target:'mock',remoteSha:null,status:'unknown'})
  assert.ok(parse(record('Delivery',delivery)).ok)
  assert.equal(deliveryPlan(delivery),'RECONCILE')
  assert.equal(deliveryPlan({...delivery,status:'failed'}),'AWAIT_DELIVERY_GRANT')
  assert.ok(!parse(record('Delivery',{...delivery,status:'succeeded'})).ok)
  assert.equal(deliveryPlan({...delivery,status:'succeeded',remoteSha:'f'.repeat(40)}),'VERIFY_REF')
})
test('events deduplicate, isolate conflicts and stop at gaps',()=>{
  assert.ok(parse(record('Event',event)).ok)
  const next={...event,eventId:'e2',seq:5,revision:5,previousRevision:4}
  assert.equal(classifyEvent(event,event),'DUPLICATE')
  assert.equal(classifyEvent(event,{...event,type:'accepted'}),'CONFLICT')
  assert.equal(classifyEvent(event,next),'NEXT')
  for(const [change,result] of [[{seq:7},'GAP'],[{ownerEpoch:1},'HISTORY'],
    [{instanceId:'other'},'CONFLICT'],[{attempt:2},'CONFLICT'],[{previousRevision:1},'CONFLICT']])
    assert.equal(classifyEvent(event,{...next,...change}),result)
  assert.ok(!parse(record('Event',{...next,revision:7})).ok)
})
test('independent review and acceptance are required even after success',()=>{
  const ex={...stopped,execution:'succeeded',fact:'SUCCEEDED'}
  const review={...key,status:'passed',reviewerId:'independent',evidenceId:'e'}
  const decision={...key,status:'accepted',humanId:'h',decisionId:'d'}
  assert.ok(canComplete(ex,review,decision,'agent',true,true))
  assert.ok(!canComplete(ex,review,decision,'independent',true,true))
  assert.ok(!canComplete(ex,review,decision,'agent',true,false))
  assert.ok(!canComplete(ex,review,{...decision,attempt:2},'agent',true,true))
  assert.ok(!canComplete({...ex,stop:'STOP_UNKNOWN'},review,decision,'agent',true,true))
  assert.ok(!parse(record('Acceptance',{...decision,humanId:null})).ok)
})
test('workflow validates endpoints, scope, ports, cycles and stale edits',()=>{
  const nodes=['a','b','c'].map(id=>({id,projectId:'p',templateId:'task',
    inputs:['in'],outputs:['out'],requires:[]}))
  const edge=(from,to)=>({id:from+to,from,to,input:'in',output:'out',eventId:null})
  const g={projectId:'p',id:'g',revision:1,nodes,edges:[edge('a','b'),edge('a','c')]}
  assert.ok(parse(record('Workflow',g)).ok)
  assert.equal(validateWorkflow({...g,edges:[...g.edges,edge('c','a')]}),'CYCLE')
  assert.equal(validateWorkflow({...g,nodes:[...nodes,nodes[0]]}),'DUPLICATE_ID')
  assert.equal(validateWorkflow({...g,edges:[edge('x','b')]}),'DANGLING_EDGE')
  assert.equal(validateWorkflow({...g,projectId:'x'}),'CROSS_PROJECT')
  assert.equal(validateWorkflow({...g,edges:[{...edge('a','b'),input:'bad'}]}),'PORT')
  assert.equal(parse({...command,operation:'saveWorkflow',payload:g}).problem.code,'REVISION')
})
test('every message variant accepts its shape and rejects unexpected and absent keys',()=>{
  function witness(r) {
    if(r.$ref) return witness(schema.$defs[r.$ref.split('/').at(-1)])
    if(r.enum) return r.enum[0]
    if(r.oneOf) return witness(r.oneOf[0])
    if(r.type==='object') return Object.fromEntries(Object.entries(r.properties).map(([k,x])=>[k,witness(x)]))
    if(r.type==='array') return []
    if(r.type==='integer') return r.minimum
    if(r.type==='boolean') return true
    if(r.type==='null') return null
    return [at,hash,'a'.repeat(40),'x'].find(x=>new RegExp(r.pattern).test(x))
  }
  for(const branch of schema.oneOf) {
    const m=witness(branch)
    assert.ok(isMessage(m),JSON.stringify(m))
    assert.ok(!isMessage({...m,unknown:true}))
    for(const k of Object.keys(m)) {
      const copy={...m}
      delete copy[k]
      assert.ok(!isMessage(copy))
    }
  }
})

test('governance commands use the same semantic checks as records',()=>{
  const send=(operation,payload)=>parse({...command,operation,payload})
  assert.equal(send('recordReview',{...key,status:'passed',reviewerId:null,evidenceId:'e'}).problem.code,'REVIEW_UNBOUND')
  assert.equal(send('recordAcceptance',{...key,status:'accepted',humanId:'h',decisionId:null}).problem.code,'DECISION_UNBOUND')
  assert.equal(send('observe',{...event,revision:6}).problem.code,'REVISION')
  const decision={...key,actorId:'a',action:'edit',target:'fixture',environment:'sandbox',
    scopeHash:hash,requestId:'r',source:'tool',decision:'approve',reviewerId:'h',at,reason:'fixture'}
  assert.equal(send('decideApproval',decision).problem.code,'APPROVAL_SOURCE')
  assert.ok(send('decideApproval',{...decision,source:'mock-human',decision:'reject'}).ok)
})
test('restart requires the bound mock checkpoint and verified snapshot identity',()=>{
  const cp={...key,ownerEpoch:1,dispatchId:'d',inputSha:'f'.repeat(40),lastSeq:8,
    snapshotHash:hash,artifactId:'checkpoint-1',sourceVersion:version,source:'mock'}
  assert.ok(parse({...command,operation:'restoreCheckpoint',payload:cp}).ok)
  assert.ok(checkpointMatches(cp,{...cp}))
  for (const mismatch of [{attempt:2},{ownerEpoch:2},{lastSeq:7},{dispatchId:'d2'},
    {inputSha:'c'.repeat(40)},{snapshotHash:'e'.repeat(64)}])
    assert.ok(!checkpointMatches({...cp,...mismatch},cp))
  assert.ok(!parse(record('Checkpoint',{...cp,source:'live'})).ok)
})
