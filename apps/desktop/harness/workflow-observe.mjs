// Test-only pipe from workflow::tests::scenarios. The bridge may return
// exactly one captured local response per command. It cannot access Tauri.
import assert from 'node:assert/strict'
import { json } from 'node:stream/consumers'
import { renderToStaticMarkup } from 'react-dom/server'
import { React, loadDesktopModule, closeComponentServer } from '../test/componentHarness.mjs'
import { nodeForms } from './workflow-forms.mjs'
import { chosen } from './workflow-cases.mjs'

const input = chosen(process.argv[2])
const { checkpoints, artifacts } = await json(process.stdin)
const { verifyFiles } = await loadDesktopModule('/src/workflow/material.ts')
globalThis.window = globalThis
const host = await loadDesktopModule('/src/workflow/host.ts')
const { projectProductivity } = await loadDesktopModule('/src/universe/adapters/productivity.ts')
const { frameAt, replayCursor } = await loadDesktopModule('/src/universe/adapters/replay.ts')
const { prepareCanvasRejection } = await loadDesktopModule('/src/universe/workflowScope.ts')
const { workflowLayout } = await loadDesktopModule('/src/universe/workflowLayout.ts')
const { emptyCounters } = await loadDesktopModule('/src/universe/model.ts')
const { NodeDetail } = await loadDesktopModule('/src/workflow/NodeDetail.tsx')
const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
const render = (component, props) => renderToStaticMarkup(React.createElement(component,props))
let preview, budget, available, submitted = 0, mapped = 0, previews = 0
let space, publication, selected, receiver, origin
const seen = new Set()
const detail = (flow,id) => render(NodeDetail, {
  flow, node:flow.definition.nodes.find(n => n.id === id), run:flow.nodes.find(n => n.id === id),
  disabled:true, pending:false, sessions:[],
})

// Use the display and the two subsequent SQLite reads already validated
// through host.read. Only host.change can consume the recorded write reply.
const recent = []
const forms = nodeForms(NodeDetail,artifacts)
async function rejectFromCanvas(project,cmd) {
  const [{flow,space:shown}, ...reads] = recent
  const planet = shown.planets.find(p => p.nodeId === cmd.nodeId)
  const projection = {mode:'live',note:null,...projectProductivity(flow,shown),
    observed:{projectId:project,id:flow.id,revision:flow.revision,state:flow.state,watch:true}}
  let refreshes = 0
  const scope = {space:shown,projection,current:() => true,refresh:() => refreshes++}
  const ready = await prepareCanvasRejection(scope,project,planet.id,cmd.text,{
    read: async (p,id) => {
      const record = reads.shift()
      assert.equal(record.op,'read')
      assert.equal(record.flow.projectId,p)
      assert.equal(record.flow.id,id)
      return record.flow
    },
    change:host.change,
  })
  assert.equal(ready.reason,cmd.text)
  assert.equal(ready.nodeId,cmd.nodeId)
  assert.equal(refreshes,0)
  const saved = await ready.confirm(() => true)
  assert.equal(reads.length,0)
  assert.equal(refreshes,1)
  await assert.rejects(ready.confirm(() => true))
  seen.add('canvasRejection')
  return saved
}

async function throughHost(step) {
  const {project,cmd,reply} = step
  const {op,action} = cmd
  const form = ['node','handoff','publish'].includes(op) && action !== 'reject'
    ? await forms.request(recent.at(-1).flow,step) : undefined
  let calls = 0
  globalThis.__TAURI_INTERNALS__ = { invoke:async (name,args) => {
    assert.equal(++calls,1)
    assert.equal(name,'workflow_request')
    assert.equal(args.projectId,project)
    const expected = op === 'proposeProductivity' ? {domain:null,...cmd}
      : op === 'save' ? {prior:null,...cmd} : cmd
    assert.deepEqual(args.request,expected)
    return structuredClone(reply)
  }}
  try {
    switch (op) {
      case 'proposeProductivity': {
        const p = await host.proposeProductivity(project,cmd.goal,null)
        assert.equal(p.definition.goal,input.goal)
        assert.equal(p.definition.nodes.length,9)
        break
      }
      case 'projectNotes': {
        const page = await host.projectNotes(project,cmd.query,cmd.offset)
        assert.equal(project,1)
        assert.equal(page.items.length,1)
        const [note]=page.items
        assert.equal(note.body,input.claim)
        assert.equal(note.id,publication.entryId)
        assert.equal(note.version,publication.version)
        selected={id:note.id,version:note.version,mode:'full'}
        break
      }
      case 'inputSources': {
        assert.deepEqual(cmd.flow,receiver.flow)
        assert.equal(cmd.nodeId,receiver.nodeId)
        const record=await host.inputSources(project,cmd.flow,cmd.nodeId,receiver.refs)
        const {flowId,nodeId,attempt,entryId,version}=publication
        assert.deepEqual(record.items,[{...selected,sources:[{flowId,nodeId,attempt,entryId,version}]}])
        assert.notEqual(cmd.flow.id,flowId)
        assert.doesNotMatch(JSON.stringify(record),/stamp|session|request|evidence|body|_LOCAL/)
        const [source]=record.items[0].sources
        origin={entryPrefix:source.entryId.slice(0,8),version:source.version,sourceId:source.nodeId,
          attempt:source.attempt,targetId:cmd.nodeId,mode:record.items[0].mode,turns:receiver.turns}
        seen.add('inputSources')
        break
      }
      case 'projectBudget': budget = await host.projectBudget(project); break
      case 'setBudget': budget = await host.setBudget(project,budget,cmd.change); break
      case 'save': return await host.save(project,null,cmd.definition,cmd.origin)
      case 'read': return await host.read(project,cmd.id)
      case 'preview': {
        await host.preview(project,cmd.flow,cmd.nodeId,cmd.sessionId,reply.agent,cmd.target)
        previews++
        break
      }
      case 'node': case 'publish': case 'handoff':
        if (action === 'reject') return await rejectFromCanvas(project,cmd)
        return await host.change(project,form)
      case 'control': return await host.change(project,cmd)
      case 'methods':
        switch (action.kind) {
          case 'prepare': preview = await host.methodPreview(project,action.flow); break
          case 'share': await host.shareMethod(project,preview,action.selected,action.constellation); break
          case 'library': available = await host.methodLibrary(project,action.offset); break
          case 'apply':
            await host.applyMethod(project,available.items[0],action.goal,action.acceptance,action.input,action.parameters)
            break
          default: assert.fail('unexpected method')
        }
        break
      default: assert.fail('unexpected command')
    }
  } finally {
    delete globalThis.__TAURI_INTERNALS__
    assert.equal(calls,1)
  }
}

async function observe(flow) {
  const previous = space
  space = workflowLayout(flow,emptyCounters(),flow.updatedAt)
  const view = projectProductivity(flow,space)
  const {timeline} = view
  assert.ok(timeline)
  assert.deepEqual(timeline.flow,{id:flow.id,revision:flow.revision})
  assert.deepEqual(timeline.events.map(e=>e.seq),flow.events.map(e=>e.seq))
  assert.doesNotMatch(JSON.stringify(timeline),/_LOCAL|requestId|sessionId|sha256|result|evidence|handoff":|citations":|allowed|controls/)
  for (const [i,event] of timeline.events.entries()) {
    const original = flow.events[i]
    assert.deepEqual([event.at,event.nodeId,event.agent,event.attempt,event.state],
      [original.time,original.nodeId,original.agent,original.attempt,original.state])
    const frame = frameAt(timeline,replayCursor(timeline,event.seq))
    assert.deepEqual(frame.event,event)
    if (!original.agent) assert.equal(event.planetId,null)
    if (event.planetId) {
      const planet=space.planets.find(p=>p.id===event.planetId)
      assert.equal(planet.nodeId,event.nodeId)
      assert.equal(planet.agent,event.agent)
      if (event.state==='running') assert.equal(frame.planets[planet.id],'unknown')
    }
  }
  assert.equal(view.progress.revision,flow.revision)
  assert.equal(view.progress.completed,flow.nodes.filter(n => n.state === 'done').length)
  assert.equal(view.progress.usedAgentTurns,flow.usedAgentTurns)
  if (flow.projectId===1 && flow.id!==1) {
    assert.equal(flow.state,'draft')
    assert.equal(view.progress.total,1)
    assert.equal(view.progress.usedAgentTurns,0)
    assert.equal(view.projectBudget.usedAgentTurns,5)
    assert.equal(space.planets.length,1)
    const [planet]=space.planets, node=view.nodes[planet.id]
    assert.equal(node.id,'inspect')
    assert.deepEqual(node.inputReferences,[selected])
    assert.doesNotMatch(JSON.stringify(view),/_LOCAL/)
    assert.ok(!JSON.stringify(view).includes(flow.definition.nodes[0].projectNotes[0].stamp))
    assert.match(detail(flow,node.id),/核对引用来源/)
    receiver={flow:{id:flow.id,revision:flow.revision},nodeId:node.id,refs:node.inputReferences,turns:view.progress.usedAgentTurns}
    return
  }
  assert.equal(view.progress.total,9)
  assert.equal(view.choices.length,9)
  assert.deepEqual(view.projectBudget,flow.projectBudget)
  assert.doesNotMatch(JSON.stringify(space),/_LOCAL|requestId|sha256|审阅材料/)
  assert.doesNotMatch(JSON.stringify(view.choices),/_LOCAL/)
  if (flow.projectId === 2) {
    assert.equal(space.planets.length,0)
    assert.equal(view.progress.usedAgentTurns,0)
    const origin = flow.events[0].methodOrigin
    assert.deepEqual(view.progress.methodUse,{edition:1,structure:'matching',scope:process.argv[2]})
    assert.ok(!JSON.stringify(view).includes(origin.id) && !JSON.stringify(view).includes(origin.stamp))
    assert.equal(projectProductivity(flow,previous).progress,null)
    assert.equal(projectProductivity(flow,previous).timeline,null)
    seen.add('reused')
    return
  }
  mapped++
  const find = id => space.planets.find(p => p.nodeId === id)
  const linked = id => view.nodes[find(id).id]
  assert.equal(space.planets.length,4)
  for (const {id,nodeId} of space.planets) {
    const run = flow.nodes.find(n => n.id === nodeId)
    const node = view.nodes[id]
    assert.equal(node.state,run.state)
    for (const key of ['requestId','sessionId','decision','execution','publicationCount','attempt'])
      assert.deepEqual(node[key],run[key])
    assert.deepEqual(view.details[id].allowed.filter(a => a !== 'publish'),run.allowed)
    if (node.state === 'submitted') {
      assert.equal(node.execution.attemptOutcome,'done')
      assert.equal(node.decision.kind,'pending')
      submitted++
    }
  }
  assert.equal(view.gates.length,5)
  // The reviewer receives share, not the producer's whole accepted reply.
  // Verify the recipient after assignment, rejection and recovery too.
  for (const [gateId, receiver] of Object.entries({scope:'plan',brief:'produce',share:'review',verify:'deliver',accept:null})) {
    const gate = view.gates.find(g => g.id === gateId)
    const spec = flow.definition.nodes.find(n => n.id === receiver)
    assert.deepEqual(gate.recipients,spec ? [{id:receiver,title:spec.title,agent:spec.agent}] : [])
    if (gate.state === 'waiting' && flow.nodes.find(n => n.id === gateId).allowed.includes('complete')) {
      const html = detail(flow,gateId)
      assert.match(html,/直接接收任务/)
      assert.ok(html.includes(spec.title))
    }
  }
  for (const {id} of space.planets) assert.deepEqual(view.nodes[id].recipients,[])
  const producer = linked('produce')
  if (flow.state === 'unknown') {
    assert.equal(producer.lock.requestId,producer.requestId)
    assert.deepEqual(view.details[find('produce').id].allowed,['reconcile'])
    assert.match(detail(flow,'produce'),/待核对原请求/)
    seen.add('locked')
  }
  if (producer.decision?.kind === 'rejected') {
    assert.equal(producer.execution.attemptOutcome,'done')
    assert.ok(detail(flow,'produce').includes(producer.rejectionReason))
    seen.add('rejected')
  }
  if (producer.agent === 'codex' && !seen.has('reassigned')) {
    const old = previous.planets.find(p => p.nodeId === 'produce')
    assert.equal(old.agent,'deepseek-harness')
    assert.equal(projectProductivity(flow,previous).planets[old.id],'unknown')
    seen.add('reassigned')
  }
  if (flow.nodes[4].handoff && !seen.has('shared')) {
    const html = detail(flow,'review')
    const selected = view.gates.find(g => g.id === 'share').delivery
    assert.equal(selected.sourceAttempt,2)
    assert.ok(producer.gateIds.includes('share') && linked('review').gateIds.includes('share'))
    assert.doesNotMatch(JSON.stringify(selected),/excerpt|_LOCAL/)
    for (const f of flow.nodes[4].handoff.material.files) {
      assert.ok(html.includes(f.sha256))
      assert.ok(selected.files.some(x => x.name === f.name && x.sha256 === f.sha256))
    }
    assert.ok(html.includes(input.acceptance))
    seen.add('shared')
  }
  const gate = view.gates.find(g => g.id === 'accept')
  if (gate.state === 'waiting') {
    assert.equal(gate.followUp.sourceId,'deliver')
    const check = view.gates.find(g => g.id === 'verify')
    assert.deepEqual(check.citationSources,[{sourceId:'produce',sourceAttempt:2}])
    assert.doesNotMatch(JSON.stringify(check),/excerpt|_LOCAL|Agy OK/)
    assert.deepEqual(flow.nodes[6].citations,[{sourceId:'produce',sourceAttempt:2,excerpt:input.claim}])
    assert.ok(detail(flow,'deliver').includes('人工选定引文'))
    seen.add('citations')
    assert.equal(gate.decision.kind,'pending')
    const markup = detail(flow,'accept')
    const local = flow.nodes[6].localFiles
    assert.equal(check.localFileCount,2)
    assert.deepEqual(local.map(f=>f.name),['review.json','verification.json'])
    const originals = local.map(f=>new File([artifacts[f.name]],f.name))
    assert.deepEqual(await verifyFiles(local,originals.toReversed()),['matched','matched'])
    const changed = new File([artifacts['review.json'].replace(/^./,'!')],'review.json')
    assert.deepEqual(await verifyFiles(local,[changed]),['different','missing'])
    for (const {name,sha256} of local) {
      assert.ok(markup.includes(name) && markup.includes(sha256))
      for (const privateOutput of [JSON.stringify(view),detail(flow,'deliver')]) {
        assert.ok(!privateOutput.includes(sha256) && !privateOutput.includes(name))
      }
    }
    seen.add('localFiles')
    const files = flow.nodes[4].handoff.material.files
    for (const f of files) assert.ok(markup.includes(f.sha256))
    assert.match(markup,/批量核对本地文件/)
    if (!seen.has('files')) {
      // Use the actual example outputs from the fixture workspace. Never
      // reconstruct an "original" from its selected handoff excerpt.
      const originals = files.map(f => {
        assert.ok(Object.hasOwn(artifacts,f.name))
        return new File([artifacts[f.name]],f.name)
      })
      assert.deepEqual(await verifyFiles(files,originals.toReversed()),files.map(()=>'matched'))
      const changed = new File([artifacts[files[0].name] + '?'],files[0].name)
      const partial = await verifyFiles(files,[changed, ...originals.slice(2)])
      assert.equal(partial[0],'different')
      assert.equal(partial[1],'missing')
      seen.add('files')
    }
    seen.add('approval')
  }
  if (producer.publicationCount) {
    assert.equal(view.progress.completed,9)
    assert.equal(view.projectBudget.outstanding,0)
    assert.equal(producer.publicationCount,1)
    const meta = producer.publicationSummary
    assert.equal(meta.projectId,flow.projectId)
    assert.equal(meta.visibility,'project')
    assert.equal(meta.sourceState,'accepted')
    assert.equal(meta.canWithdraw,true)
    assert.equal(meta.count,1)
    assert.equal(meta.items[0].state,'current')
    assert.deepEqual(Object.keys(meta.items[0]).sort(),['entryId','state','version'])
    assert.equal(producer.publication.entryId,meta.items[0].entryId)
    if (publication) assert.deepEqual(producer.publication,publication)
    publication=producer.publication
    assert.equal(timeline.events.length,47)
    assert.equal(timeline.events.at(-1).seq,47)
    seen.add('timeline')
    assert.match(detail(flow,'produce'),/可在项目资料中删除当前摘录/)
    assert.match(detail(flow,'produce'),/已保存 1 条摘录/)
    const html = render(CommandCenter,{space, nodes:view.nodes, statuses:view.planets,
      routeStatuses:view.routes, context:null, projectBudget:view.projectBudget})
    assert.match(html,/5\s*\/\s*5/)
    seen.add('published')
  }
}

try {
  for (const [index,step] of checkpoints.entries()) {
    try {
      const flow = await throughHost(step)
      if (flow) {
        await observe(flow)
        recent.push({op:step.cmd.op,flow,space})
        if (recent.length > 3) recent.shift()
      }
    } catch (err) {
      console.error('Workflow check',index,step.cmd.op,step.cmd.nodeId || '',step.reply.state || '')
      throw err
    }
  }
  assert.deepEqual([...seen].sort(),['approval','canvasRejection','citations','files','inputSources','localFiles','locked','published','reassigned','rejected','reused','shared','timeline'])
  forms.verify()
  assert.equal(previews,5)
  assert.ok(submitted >= 5)
  console.log(JSON.stringify({validated:checkpoints.length, mapped, previews, origin, verified:[...seen].sort()}))
} finally {
  await forms.close()
  await closeComponentServer()
}
