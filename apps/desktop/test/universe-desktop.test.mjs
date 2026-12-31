import test from 'node:test'
import assert from 'node:assert/strict'
import { projectStorage, workflowSession } from '../src/universe/desktopBinding.ts'
import { activeSpace, createUniverseStore } from '../src/universe/store.ts'
import { createHostWorkflowAdapter } from '../src/universe/adapters/hostWorkflow.ts'

test('desktop separates both layout and templates from the demo, other projects and no-project mode', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) }
  const a = projectStorage(storage, 1)
  const b = projectStorage(storage, 12)
  const local = projectStorage(storage, null)
  for (const key of ['libravion.universe.layout', 'templates']) {
    storage.setItem(key, 'demo')
    assert.equal(a.getItem(key), null)
    a.setItem(key, 'one')
    b.setItem(key, 'twelve')
    local.setItem(key, 'independent')
    b.removeItem(key)
    assert.equal(projectStorage(storage, 1).getItem(key), 'one')
    assert.equal(b.getItem(key), null)
    assert.equal(local.getItem(key), 'independent')
    assert.equal(storage.getItem(key), 'demo')
  }
  assert.equal(projectStorage(null, 2), null)
})

test('only a unique live source in the observed agent and project can be opened', () => {
  const a = { key: 'codex:1', agentId: 'codex', sourceId: '1', projectId: 2 }
  const b = { ...a, agentId: 'antigravity', key: 'acp:1' }
  const c = { ...a, projectId: 3 }
  assert.equal(workflowSession([a,b,c], 2, 'codex', '1'), a)
  assert.equal(workflowSession([a,b,c], 2, 'antigravity', '1'), b)
  for (const rows of [[], [b,c], [a,{...a}], [{ ...a, lifecycle: { archived: true } }]]) {
    assert.equal(workflowSession(rows, 2, 'codex', '1'), undefined)
  }
  for (const args of [[null,'codex','1'], [2,null,'1'], [2,'codex','codex:1'], [2,'codex',null]]) {
    assert.equal(workflowSession([a], ...args), undefined)
  }
})

function bound() {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: 'Workspace', projectId: 2 })
  const id = activeSpace(store.getState()).id
  store.dispatch({ type: 'space/bindWorkflow', id, workflow: { projectId: 2, flowId: 7 } })
  store.dispatch({ type: 'planet/add', agent: 'codex', nodeId: 'a', sessionId: 'stale' })
  return store
}

test('rebinding invalidates the previous node and any legacy session', () => {
  const store = bound()
  const id = activeSpace(store.getState()).id
  store.dispatch({ type: 'space/bindWorkflow', id, workflow: { projectId: 2, flowId: 8 } })
  const planet = activeSpace(store.getState()).planets[0]
  assert.equal(planet.nodeId, null)
  assert.equal(planet.sessionId, null)
})

test('desktop host uses only scoped reads, refreshes explicitly and drops stale or malformed snapshots', async t => {
  const space = activeSpace(bound().getState())
  const planet = space.planets[0]
  const summary = { id: 7, projectId: 2, revision: 1, updatedAt: 0, state: 'failed', name: 'Review' }
  const flow = { ...summary, definition: {
    name: 'Review', goal: 'review', nodes: [{ id: 'a', title: 'Read', kind: 'agent', agent: 'codex',
      goal: 'test', context: '', acceptance: 'test', priority: 1, dependsOn: [], links: [] }],
    policy: { parallel: 1, maxAgentTurns: 1, maxRetries: 1, ttlMinutes: 5, maxDepth: 1 },
  }, nodes: [{ id: 'a', state: 'failed', detail: '', attempt: 1, result: '', evidence: [], allowed: [],
    sessionId: '1', requestId: 'fixture' }], events: [], controls: ['stop'], usedAgentTurns: 1, expiresAt: 100 }
  const calls = []
  let rows = [summary]
  const prior = globalThis.window
  t.after(() => { globalThis.window = prior })
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, { projectId, request }) => {
    calls.push([command, projectId, request])
    if (command === 'project_context_request') return { projectId: flow.projectId, entries: [
      { id: 'note', category: 'goal', body: 'Only project ' + flow.projectId, updatedAt: 0, deleted: false },
    ] }
    return request.op === 'list' ? rows : flow
  } } }
  const host = createHostWorkflowAdapter()
  for (const id of [null, 3]) assert.deepEqual((await host.project(space, id, 0)).nodes, {})
  assert.equal(calls.length, 0)
  const live = await host.project(space, 2, 0)
  assert.equal(live.nodes[planet.id]?.sessionId, '1')
  assert.equal(live.nodes[planet.id].agent, 'codex')
  assert.equal(live.choices[0].id, 'a')
  assert.equal(live.context.entries[0].body, 'Only project 2')
  const other = await host.project({ ...space, planets: [{ ...planet, agent: 'antigravity' }] }, 2, 0)
  assert.deepEqual(other.nodes, {})
  assert.deepEqual(calls, [['workflow_request', 2, { op: 'list' }], ['workflow_request', 2, { op: 'read', id: 7 }],
    ['project_context_request', 2, { op: 'list' }]])
  flow.projectId = 3
  const mismatched = await host.project(space, 2, 1)
  assert.deepEqual(mismatched.nodes, {})
  assert.deepEqual(mismatched.context.entries, [])
  assert.ok(mismatched.context.note)
  rows = [{ ...summary, state: 'unknown', unavailable: true }]
  assert.equal((await host.flows(2))[0].unavailable, true)
  assert.deepEqual((await host.project(space, 2, 2)).nodes, {})
  rows = []
  assert.deepEqual((await host.project(space, 2, 3)).nodes, {})
  assert.equal(calls.filter(([, , r]) => r.op === 'read').length, 2)
  assert.ok(calls.every(([, , r]) => ['list', 'read'].includes(r.op)))
})
