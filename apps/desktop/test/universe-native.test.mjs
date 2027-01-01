import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHostWorkflowAdapter } from '../src/universe/adapters/hostWorkflow.ts'
import { projectFlow } from '../src/universe/adapters/workflowProjection.ts'
import { inspect, suggestFirst } from '../src/universe/workflowScope.ts'
import { createUniverseStore, activeSpace } from '../src/universe/store.ts'
import { recoverDocument } from '../src/universe/validation.ts'

function desk() {
  const spec = (id, kind, agent, dependsOn = []) => ({ id, agent, kind, dependsOn, priority: 4, links: [],
    title: 'PRIVATE title', goal: 'PRIVATE goal', context: 'PRIVATE', acceptance: 'PRIVATE' })
  const nodes = [spec('a', 'agent', 'codex'), spec('share', 'human', null, ['a']),
    spec('b', 'agent', 'antigravity', ['share']), spec('final', 'approval', null, ['b'])]
  const flow = {
    id: 7, projectId: 4, revision: 3, name: 'PRIVATE', state: 'active', updatedAt: 2,
    definition: { name: 'PRIVATE', goal: 'PRIVATE', nodes,
      policy: { parallel: 1, maxAgentTurns: 2, maxRetries: 0, ttlMinutes: 10, maxDepth: 4 } },
    nodes: nodes.map(({id}, index) => ({
      id, state: ['done','waiting','blocked','blocked'][index], detail: '', result: index ? '' : 'PRIVATE result',
      evidence: [], attempt: index ? 0 : 1, sessionId: index ? null : 'PRIVATE session',
      requestId: index ? null : 'PRIVATE request', allowed: [['revoke'],['complete'],[],[]][index],
    })), events: [], controls: ['pause','stop'], usedAgentTurns: 1, expiresAt: 1000,
  }
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', projectId: 4 })
  const map = (value, projectId = 4) => store.dispatch({ type: 'space/fromWorkflow', projectId, flow: value })
  assert.equal(map(flow).error, null)
  const space = activeSpace(store.getState())
  const projection = { mode: 'live', ...projectFlow(flow, space),
    observed: { projectId: 4, id: 7, revision: 3, state: 'active', watch: true } }
  const scope = { space, projection, current: () => activeSpace(store.getState()) === space }
  return { flow, map, store, space, scope, projection, planetId: space.planets[0].id }
}

test('generated layout preserves existing spaces and contains no runtime evidence or private task text', () => {
  const { store, space, flow, map } = desk()
  const serialized = JSON.stringify(store.getState().document)
  assert.doesNotMatch(serialized, /PRIVATE|waiting|revoke|blocked/)
  assert.equal(space.planets.length, 2)
  assert.equal(space.routes[0].kind, 'gate')
  assert.equal(space.planets[0].y, space.planets[1].y)
  const recovered = recoverDocument(JSON.parse(serialized))
  assert.deepEqual(recovered.issues, [])
  assert.deepEqual(recovered.document.spaces[1].workflow, { projectId: 4, flowId: 7 })
  assert.ok(map(flow, 8).error)
  assert.ok(map({ ...flow, projectId: 5 }).error)
  store.dispatch({ type: 'undo' })
  assert.equal(store.getState().document.spaces.length, 1)
  assert.equal(activeSpace(store.getState()).workflow, null)
})

test('opening an action re-reads the same attempt and one distinct pending Human handoff', async () => {
  const { scope, flow, planetId, space } = desk()
  const check = (kind, action) => inspect(scope, 4, { kind, planetId, action }, async () => flow)
  assert.equal((await check('handoff')).node.handoffNodeId, 'share')
  assert.equal((await check('node','revoke')).node.id, 'a')
  assert.equal((await check('session')).node.sessionId, 'PRIVATE session')
  for (const action of ['stop','dispatch','accept','notAnAction']) await assert.rejects(check('node',action))
  flow.nodes[1].allowed = []
  await assert.rejects(check('handoff'))
  for (const field of ['attempt','sessionId','requestId','state']) {
    const previous = flow.nodes[0][field]
    flow.nodes[0][field] = 'changed'
    await assert.rejects(check('session'))
    flow.nodes[0][field] = previous
  }
  space.planets.push({ ...space.planets[0], id: 'duplicate' })
  await assert.rejects(check('node','revoke'))
  assert.equal(projectFlow(flow,space).routes[space.routes[0].id], 'planned')
})

test('a stale or incompatible control cannot be revived by the latest read', async () => {
  const { scope, flow, projection, store } = desk()
  const call = (control, read = async () => flow) => inspect(scope, 4, { kind: 'control', control }, read)
  assert.equal((await call('pause')).control, 'pause')
  for (const control of ['start','delete','unknown','resume']) await assert.rejects(call(control))
  for (const change of [{ id: 8 }, { projectId: 8 }, { revision: 4 }, { state:'paused' }, { controls: [] }])
    await assert.rejects(call('pause', async () => ({ ...flow, ...change })))
  projection.mode = 'fixture'
  let reads = 0
  await assert.rejects(call('pause', async () => { reads++; return flow }))
  assert.equal(reads, 0)
  projection.mode = 'live'
  await assert.rejects(call('stop', async () => {
    store.dispatch({ type: 'space/create', projectId: 4 })
    return flow
  }))
})

test('a natural language proposal grants no role, budget or send authority on its own', () => {
  const { flow } = desk()
  flow.definition.nodes[0].agent = null
  const p = { definition: flow.definition, reasons: [] }
  const next = suggestFirst(p,'codex')
  assert.equal(p.definition.nodes[0].agent, null)
  assert.equal(next.definition.nodes[0].agent, 'codex')
  assert.equal(next.definition.nodes[2].agent, 'antigravity')
  assert.equal(next.definition.policy, p.definition.policy)
  assert.equal(suggestFirst(p,'grok-build'), p)
})

test('polling reads one scoped flow, shares in-flight work with movement and fails closed on regression', async t => {
  const { space, flow } = desk()
  const prior = globalThis.window
  t.after(() => { globalThis.window = prior })
  const calls = []
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (cmd, { request }) => {
    calls.push([cmd, request.op])
    if (cmd === 'project_context_request') return { projectId: 4, entries: [] }
    if (request.op === 'list') return [structuredClone(flow)]
    return structuredClone(flow)
  } } }
  const reader = createHostWorkflowAdapter()
  const initial = await reader.project(space, 4, 0)
  assert.equal(initial.observed.watch, true)
  flow.revision++
  const [a,b] = await Promise.all([reader.poll(space,4,0),reader.project({ ...space },4,0)])
  assert.equal(a.observed.revision,4)
  assert.deepEqual(b,a)
  assert.equal(calls.length,4)
  assert.equal(calls.at(-1)[1],'read')
  flow.revision = 1
  const stale = await reader.poll(space,4,0)
  assert.equal(stale.observed,undefined)
  assert.deepEqual(stale.controls,[])
  for (const invalid of [['pause','pause'],['other'],['reconcile']]) {
    flow.controls = invalid
    assert.equal((await reader.project(space,4)).observed,undefined)
  }
})
