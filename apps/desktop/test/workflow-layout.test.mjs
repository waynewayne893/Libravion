import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

globalThis.window = globalThis
const host = await loadDesktopModule('/src/workflow/host.ts')
after(closeComponentServer)

function layout() {
  const planet = (key, role) => ({ key, role, name:'任务 ' + key, goal:'目标 ' + key,
    acceptance:'核对 ' + key, agent:'codex', fallback:'antigravity', model:'UNREVIEWED_MODEL',
    energy:{ complexity:'complex', preference:'economy' }, x:91, y:50 })
  return { goal:'ORIGINAL_GOAL', rationale:'ORIGINAL_RATIONALE', planets:[
    planet('audit','auditor'), planet('plan','planner'), planet('work','executor'),
  ], routes:[
    { key:'a', sourceKey:'plan', targetKey:'work', kind:'gate', label:'PRIVATE_LABEL' },
    { key:'b', sourceKey:'work', targetKey:'audit', kind:'delivery' },
  ] }
}
const review = { goal:'本次目标', issues:[] }
function bridge(t, transform = v => v) {
  const calls = []
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, {projectId,request}) {
      assert.equal(command,'workflow_request')
      assert.equal(projectId,7)
      calls.push(structuredClone(request))
      if (request.op === 'proposeTemplate') {
        const {steps,policy} = request.template.collaboration
        const nodes = steps.map(({task,dependsOn},i) => ({
          id:'step' + (i+1), title:'原生步骤', kind:task.kind, role:task.role,
          dependsOn:dependsOn.map(j => 'step'+(j+1)), priority:5, goal:'原生目标', acceptance:'原生验收',
          context:'', agent:null, links:[],
        }))
        return transform({projectId, reasons:['原生提示'], definition:{ name:'星座协作', goal:request.goal, nodes,
          policy:{maxAgentTurns:0, parallel:policy.parallel, ttlMinutes:120,maxRetries:0,maxDepth:16,delegation:false} }})
      }
      assert.equal(request.op,'advise')
      return {projectId,suspended:false,projectBudget:{projectId,stamp:'a'.repeat(64),revision:0,updatedAt:null,
        limits:null,usedAgentTurns:0,outstanding:0,unknown:0,blocked:null},
        tasks:request.definition.nodes.filter(n => n.kind==='agent').map(n => ({nodeId:n.id,routes:[]})) }
    },
  }
  t.after(() => { delete globalThis.__TAURI_INTERNALS__ })
  return calls
}

test('reviewed layout uses native v2 with selective handoff, an explicit gate and no authority', async t => {
  const calls = bridge(t)
  const raw = layout()
  const pending = host.proposeLayout(7,raw,review)
  raw.planets[2].goal = 'CHANGED_AFTER_REVIEW'
  raw.routes.pop()
  const proposal = await pending
  assert.deepEqual(calls.map(r => r.op),['proposeTemplate','advise'])
  const template = calls[0].template
  assert.deepEqual(template.collaboration.steps,[
    {task:{kind:'agent',role:'auditor',needs:'freshText'},dependsOn:[4]},
    {task:{kind:'agent',role:'planner',needs:'plainText'},dependsOn:[]},
    {task:{kind:'agent',role:'executor',needs:'plainText'},dependsOn:[3]},
    {task:{kind:'approval'},dependsOn:[1]},
    {task:{kind:'human',purpose:'handoff'},dependsOn:[2]},
    {task:{kind:'approval'},dependsOn:[0,1,2]},
  ])
  assert.deepEqual(template.collaboration.policy,
    {maxAgentTurns:0,parallel:1,maxRetries:0,ttlMinutes:120,delegation:false,tools:false,extraBilling:false})
  assert.doesNotMatch(JSON.stringify(template),/任务|目标|核对|codex/)
  const d=proposal.definition
  assert.equal(d.goal,review.goal)
  assert.equal(d.nodes[2].goal,'目标 work')
  assert.equal(d.nodes[2].acceptance,'核对 work')
  assert.equal(d.nodes[0].title,'任务 audit')
  assert.equal(d.nodes[4].acceptance,'原生验收')
  assert.ok(d.nodes.every(n => !n.agent && !n.fallback && !n.energy && !n.context && !n.links.length))
  assert.deepEqual(d,calls[1].definition)
  assert.doesNotMatch(JSON.stringify([calls,proposal]),/ORIGINAL_|PRIVATE_|UNREVIEWED_|CHANGED_AFTER_REVIEW/)
})

test('parallel intent has no data edge, and only a reviewed independent pair may use it', async t => {
  const calls = bridge(t)
  const raw = layout()
  raw.planets[0].role = 'executor'
  raw.routes[0].kind = 'handoff'
  raw.routes[1].kind = 'parallel'
  const parallel = {...review,parallel:2}
  await assert.rejects(host.proposeLayout(7,raw,review))
  const p = await host.proposeLayout(7,raw,parallel)
  assert.equal(p.definition.policy.parallel,2)
  assert.equal(p.definition.policy.maxAgentTurns,0)
  assert.deepEqual(p.definition.nodes[0].dependsOn,[])
  assert.equal(p.definition.nodes[3].kind,'human')
  raw.routes.push({key:'c',kind:'dependency',sourceKey:'audit',targetKey:'plan'})
  await assert.rejects(host.proposeLayout(7,raw,parallel))
  assert.equal(calls.length,2)
})

test('unreviewed, repaired or ambiguous plans cannot send even a template request', async t => {
  const calls = bridge(t)
  for (const change of [
    p => { p.planets[0].role = null }, p => { p.planets[0].role = 'unknown' },
    p => { p.planets[1].role='auditor' }, p => { p.planets[0].acceptance=' ' },
    p => { p.planets[2].goal = 'a'.repeat(2001) }, p => { p.planets[2].key='audit' },
    p => { p.routes[0].sourceKey='missing' }, p => { p.routes[0].kind='branch' },
    p => { p.routes[0].kind='delegation' }, p => { p.routes[0].kind='unexpected' },
    p => { p.routes[0].sourceKey='audit' }, p => { p.routes[0].targetKey='plan' },
    p => { p.routes[1].key='a' }, p => p.routes.push({...p.routes[1],key:'another'}),
    p => { p.planets = Array.from({length:31},(_,i)=>({...p.planets[2],key:'p'+i}))
      p.routes = [{key:'r',sourceKey:'p0',targetKey:'p2',kind:'dependency'}] },
  ]) {
    const raw = layout()
    change(raw)
    await assert.rejects(host.proposeLayout(7,raw,review))
  }
  for (const checked of [undefined,{goal:''},{...review,issues:['已忽略一条坏边']},{...review,parallel:9}])
    await assert.rejects(host.proposeLayout(7,layout(),checked))
  assert.deepEqual(calls,[])
})

test('the Universe parser must report an intact layout and a human must fill each omitted criterion', async t => {
  const {parseConstellationProposal} = await loadDesktopModule('/src/universe/templates.ts')
  const calls = bridge(t)
  const raw = layout()
  raw.name = '本地测试布局'
  delete raw.planets[1].acceptance
  const damaged = parseConstellationProposal({...raw, routes:[...raw.routes,
    {key:'extra',sourceKey:'work',targetKey:'missing',kind:'delivery'}]})
  assert.ok(damaged.proposal && damaged.issues.length)
  await assert.rejects(host.proposeLayout(7,damaged.proposal,{...review,issues:damaged.issues}))
  const {proposal,issues} = parseConstellationProposal(raw)
  assert.ok(proposal)
  assert.deepEqual(issues,[])
  await assert.rejects(host.proposeLayout(7,proposal,{...review,issues}))
  assert.deepEqual(calls,[])
  for (const p of proposal.planets) p.acceptance ??= '由本人核对 ' + p.name
  const draft = await host.proposeLayout(7,proposal,{...review,issues})
  assert.equal(draft.definition.nodes[1].acceptance,'由本人核对 任务 plan')
  assert.equal(draft.definition.nodes[0].acceptance,proposal.planets[0].acceptance)
  assert.equal(draft.definition.policy.maxAgentTurns,0)
})

test('a changed host shape, project or authority cannot be personalized', async t => {
  for (const change of [p => p.projectId++,p => p.definition.nodes[0].dependsOn = ['step3'],
    p => p.definition.nodes[2].context='injected',p => p.definition.policy.maxAgentTurns++]) {
    const calls = bridge(t, p => { change(p); return p })
    await assert.rejects(host.proposeLayout(7,layout(),review))
    assert.deepEqual(calls.map(r=>r.op),['proposeTemplate'])
  }
})
