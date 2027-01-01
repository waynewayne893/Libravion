// The projection of a workflow onto a space: the host reports, the space
// reads, and the space itself keeps no run state.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectFlow, projectContextEntries } from '../src/universe/adapters/workflowProjection.ts'
import { createPlanet, createRoute, createSpace } from '../src/universe/model.ts'

function flow(nodes, specs = []) {
  return {
    id: 7,
    projectId: 1,
    revision: 2,
    name: '流程',
    state: 'active',
    updatedAt: 1,
    definition: { name: '流程', goal: '目标', nodes: specs, policy: { parallel: 1, maxAgentTurns: 0, maxRetries: 0, ttlMinutes: 60, maxDepth: 1 } },
    nodes,
    events: [],
    usedAgentTurns: 0,
    expiresAt: null,
    controls: [],
  }
}

function spaceWith(planets, routes = []) {
  return { ...createSpace({ id: 'space-1', name: '空间' }), planets, routes }
}

test('a node the host reported becomes the state of its instance', () => {
  const space = spaceWith([createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n1' })])
  const projection = projectFlow(
    flow([{ id: 'n1', state: 'running', detail: '正在执行', sessionId: 's-1' }], [{ id: 'n1', title: '实现', kind: 'agent' }]),
    space,
  )
  assert.equal(projection.planets['planet-1'], 'running')
  assert.equal(projection.nodes['planet-1'].sessionId, 's-1')
  assert.equal(projection.nodes['planet-1'].title, '实现')
  assert.equal(projection.nodes['planet-1'].detail, '正在执行')
})

test('an unreadable execution preserves the ledger request without claiming that a model started', () => {
  const space = spaceWith([createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n1' })])
  const item = flow([{ id: 'n1', state: 'running', requestId: 'r1', sessionId: 's1', detail: '' }],
    [{ id: 'n1', kind: 'agent', agent: 'codex' }])
  item.controls = ['stop']
  for (const input of [item, { ...item, executionUnavailable: true }]) {
    const projection = projectFlow(input, space)
    assert.equal(projection.planets['planet-1'], 'unknown')
    assert.equal(projection.nodes['planet-1'].state, 'running')
    assert.equal(projection.nodes['planet-1'].requestId, 'r1')
    assert.deepEqual(projection.controls, ['stop'])
  }
})

test('an instance whose node the host did not report stays unknown', () => {
  const space = spaceWith([createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n9' })])
  const projection = projectFlow(flow([{ id: 'n1', state: 'done', detail: '', sessionId: null }]), space)
  assert.equal(projection.planets['planet-1'], 'unknown')
  assert.equal(projection.nodes['planet-1'], undefined)
})

test('an instance without a node is not connected', () => {
  const space = spaceWith([createPlanet({ id: 'planet-1', agent: 'codex', name: '一' })])
  const projection = projectFlow(flow([{ id: 'n1', state: 'running', detail: '', sessionId: null }]), space)
  assert.equal(projection.planets['planet-1'], 'unlinked')
})

test('a route follows the instance it delivers to', () => {
  const planets = [
    createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n1' }),
    createPlanet({ id: 'planet-2', agent: 'codex', name: '二', nodeId: 'n2' }),
  ]
  const routes = [createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency' })]
  const projection = projectFlow(
    flow([
      { id: 'n1', state: 'done', detail: '', sessionId: null },
      { id: 'n2', state: 'running', detail: '', sessionId: 's-2' },
    ], [{ id: 'n1', kind: 'agent', dependsOn: [] }, { id: 'n2', kind: 'agent', dependsOn: ['n1'] }]),
    spaceWith(planets, routes),
  )
  assert.equal(projection.routes['route-1'], 'active')
})

test('the space keeps no run state after a projection', () => {
  const space = spaceWith([createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n1' })])
  const before = JSON.stringify(space)
  projectFlow(flow([{ id: 'n1', state: 'running', detail: '执行中', sessionId: 's-1' }]), space)
  assert.equal(JSON.stringify(space), before)
  assert.ok(!JSON.stringify(space).includes('running'))
})

test('the shared context drops deleted entries and keeps the host labels', () => {
  const entries = [
    { id: 'c-1', category: 'goal', body: '目标', updatedAt: 1, deleted: false },
    { id: 'c-2', category: 'decision', body: '已删除', updatedAt: 2, deleted: true },
    { id: 'c-3', category: 'next', body: '下一步', updatedAt: 3, deleted: false },
  ]
  const projected = projectContextEntries(entries, {
    goal: '目标与背景',
    decision: '已确认决策',
    next: '下一步',
  })
  assert.equal(projected.length, 2)
  assert.equal(projected[0].label, '目标与背景')
  assert.equal(projected[1].label, '下一步')
})

test('a category the host did not name keeps its key', () => {
  const projected = projectContextEntries(
    [{ id: 'c-9', category: 'custom', body: '内容', updatedAt: 1, deleted: false }],
    {},
  )
  assert.equal(projected.length, 1)
  assert.equal(projected[0].label, 'custom')
})
