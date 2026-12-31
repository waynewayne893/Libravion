import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyDraft, isCollaboration, reviewTemplate } from '../src/workflow/collaboration.ts'
import { collaborationCard, collaborationWire, parseConstellation, serializeConstellation,
  saveConstellations, loadConstellations, parseConstellationProposal } from '../src/universe/templates.ts'
import { projectStorage } from '../src/universe/desktopBinding.ts'
import { activeSpace, createUniverseStore } from '../src/universe/store.ts'

const memory = () => {
  const data=new Map()
  return { getItem:k=>data.get(k) ?? null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k) }
}
const doc=reviewTemplate()
const definition=()=>({name:'星座协作',goal:'新目标',policy:{parallel:1,maxAgentTurns:0,maxRetries:0,maxDepth:16,ttlMinutes:120,delegation:false},
  nodes:doc.collaboration.steps.map(({task,dependsOn},i)=>({id:'step'+(i+1),title:'步骤',kind:task.kind,role:task.role,
    goal:'给出可复算的结果',acceptance:'有独立依据',agent:null,links:[],context:'',priority:5,dependsOn:dependsOn.map(j=>'step'+(j+1))}))})

test('v2 stores and transfers only an ordinal structure, never local labels or a project binding',()=>{
  const storage=memory(), one=projectStorage(storage,1), two=projectStorage(storage,2)
  const card={...collaborationCard(doc),name:'PRIVATE project',description:'PRIVATE notes',id:'PRIVATE ID',rationale:'PRIVATE',
    planets:[{name:'PRIVATE',model:'PRIVATE'}],routes:[{label:'PRIVATE'}]}
  assert.deepEqual(JSON.parse(serializeConstellation(card)),doc)
  assert.equal(saveConstellations(one,[card]).ok,true)
  assert.doesNotMatch(one.getItem('libravion.universe.constellations'),/PRIVATE|sessionId|projectId/)
  const list=loadConstellations(one)
  assert.deepEqual(list.issues,[])
  assert.deepEqual(collaborationWire(list.templates[0]),doc)
  assert.deepEqual(loadConstellations(two).templates,[])
  const second = parseConstellation(JSON.parse(serializeConstellation(card)))
  assert.notEqual(second.template.id,list.templates[0].id)
  assert.deepEqual(second.template.planets,[])
  assert.equal(saveConstellations(two,[second.template]).ok,true)
  assert.equal(loadConstellations(two).templates.length,1)
  assert.equal(parseConstellationProposal({...doc,name:'not layout'}).proposal,null)
})

test('unknown fields, secret-bearing inputs, extra permissions, cycles, disconnected sinks and weakened audits are refused',()=>{
  for (const edit of [
    d=>d.name='hidden', d=>d.version=1,d=>d.format=3,d=>d.collaboration.sessionId='hidden',
    d=>d.collaboration.policy.maxAgentTurns=1,d=>d.collaboration.policy.extraBilling=true,
    d=>d.collaboration.policy.parallel=5,d=>d.collaboration.policy.tools=true,d=>d.collaboration.policy.delegation=true,
    d=>d.collaboration.policy.maxRetries=2,d=>d.collaboration.policy.ttlMinutes=5,
    d=>d.collaboration.steps[0].task.context='hidden', d=>d.collaboration.steps[3].task.result='hidden',
    d=>d.collaboration.steps[1].task.purpose='input',d=>d.collaboration.steps[0].task.role='toString',
    d=>d.collaboration.steps[2].task.needs='plainText',d=>d.collaboration.steps[2].task.blindPeer=0,
    d=>d.collaboration.steps[2].task.role='coordinator',d=>d.collaboration.steps[3].dependsOn=[0,1],
    d=>d.collaboration.steps[1].dependsOn=[2],d=>d.collaboration.steps[3].dependsOn=[0,0,1,2],
    d=>d.collaboration.steps[2].dependsOn=[99],d=>d.collaboration.steps[0].dependsOn=[0],
    d=>d.collaboration.steps[0]=null, d=>d.collaboration.policy=null, d=>d.collaboration.steps.pop(),
  ]) {
    const bad=structuredClone(doc)
    edit(bad)
    assert.equal(isCollaboration(bad),false,String(edit))
    assert.equal(parseConstellation(bad).template,null)
    assert.throws(()=>collaborationCard(bad))
  }
  const tampered=JSON.parse(JSON.stringify(doc).replace('"needs"', '"__proto__":{},"needs"'))
  assert.equal(isCollaboration(tampered),false)
})

test('a recovered proposal is locally checked for zero authorization, exact new goal, tasks and evidence isolation',()=>{
  assert.ok(emptyDraft(doc,'新目标',definition()))
  for (const edit of [d=>d.nodes[0].agent='codex',d=>d.nodes[1].context='private',d=>d.nodes[2].energy={},
    d=>d.nodes[3].dependsOn=['step1'], d=>d.nodes[0].links=['a'.repeat(40)],d=>d.policy.maxAgentTurns=2,
    d=>d.policy.delegation=true,d=>d.policy.parallel=3,d=>d.goal='wrong',d=>d.nodes[1].id='other']) {
    const def=definition()
    edit(def)
    assert.equal(emptyDraft(doc,'新目标',def),false)
  }
})

test('v1 private labels remain local, both public directions strip text and stale project identifiers',()=>{
  const privateShape={version:1,id:'PRIVATE-key',name:'PRIVATE project',description:'PRIVATE description',rationale:'PRIVATE source',
    sessionId:'PRIVATE',planets:['codex','cursor-agent'].map((agent,i)=>({agent,key:'PRIVATE'+i,name:'PRIVATE agent',model:'PRIVATE',
      role:'planner',goal:'PRIVATE',nodeId:'PRIVATE',sessionId:'PRIVATE',x:88.25,y:44.125})),
    routes:[{key:'PRIVATE',sourceKey:'PRIVATE0',targetKey:'PRIVATE1',kind:'dependency',label:'PRIVATE'}]}
  const storage=memory()
  assert.equal(saveConstellations(storage,[privateShape]).ok,true)
  assert.doesNotMatch(storage.getItem('libravion.universe.constellations'), /sessionId|nodeId/)
  const local=loadConstellations(storage).templates[0]
  assert.equal(local.name,privateShape.name)
  assert.equal(local.planets[1].agent,'grok-build')
  const portable=serializeConstellation(privateShape)
  assert.doesNotMatch(portable,/PRIVATE|sessionId|nodeId|cursor-agent/)
  assert.doesNotMatch(JSON.stringify(parseConstellation(privateShape)),/PRIVATE/)
  const reloaded=parseConstellation(JSON.parse(portable)).template
  assert.equal(reloaded.planets.length,2)
  assert.equal(reloaded.planets[0].role,'planner')
  assert.equal(reloaded.routes[0].sourceKey,'p1')
  assert.equal(reloaded.routes[0].targetKey,'p2')
  assert.equal(reloaded.collaboration,undefined)
})

test('v2 cannot replace a live binding, v1 replacement never inherits one',()=>{
  const store=createUniverseStore()
  store.dispatch({type:'space/create',projectId:9})
  const current=activeSpace(store.getState())
  store.dispatch({type:'space/bindWorkflow',id:current.id,workflow:{projectId:9,flowId:55}})
  assert.equal(activeSpace(store.getState()).workflow.flowId,55)
  for(const type of ['space/replaceTemplate','space/fromTemplate']) {
    assert.ok(store.dispatch({type,template:collaborationCard(doc)}).error)
    assert.equal(activeSpace(store.getState()).workflow.flowId,55)
  }
  const layout=parseConstellation({version:1,name:'空间',planets:[],routes:[]}).template
  assert.equal(store.dispatch({type:'space/replaceTemplate',template:layout}).error,null)
  assert.equal(activeSpace(store.getState()).workflow,null)
})
