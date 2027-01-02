// The kinds of relation.
//
// A route says what the relation between two instances means. Only a
// dependency may become a task dependency of the workflow; every other kind
// stays a description.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ROUTE_KINDS,
  createPlanet,
  createRoute,
  createSpace,
  routeKindLabels,
} from '../src/universe/model.ts'
import { validateRoute, recoverDocument } from '../src/universe/validation.ts'
import { createUniverseStore, activeSpace } from '../src/universe/store.ts'
import { projectFlow } from '../src/universe/adapters/workflowProjection.ts'

function spaceWith(count) {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  const ids = []
  for (let index = 0; index < count; index += 1) {
    store.dispatch({ type: 'planet/add', agent: 'codex', name: '实例 ' + (index + 1) })
    ids.push(activeSpace(store.getState()).planets[index].id)
  }
  return { store, ids }
}

function pair() {
  return {
    ...createSpace({ id: 'space-1', name: '空间' }),
    planets: [
      createPlanet({ id: 'planet-1', agent: 'codex', name: '一' }),
      createPlanet({ id: 'planet-2', agent: 'codex', name: '二' }),
    ],
  }
}

test('the kinds of relation are known and named', () => {
  assert.deepEqual(
    [...ROUTE_KINDS],
    ['dependency', 'delegation', 'handoff', 'delivery', 'parallel', 'branch', 'gate'],
  )
  for (const kind of ROUTE_KINDS) {
    assert.equal(typeof routeKindLabels[kind], 'string')
    assert.ok(routeKindLabels[kind].length > 0)
  }
})

test('every kind is accepted as a relation', () => {
  const space = pair()
  for (const kind of ROUTE_KINDS) {
    const route = createRoute({
      id: 'route-1',
      sourcePlanetId: 'planet-1',
      targetPlanetId: 'planet-2',
      kind,
    })
    assert.deepEqual(validateRoute(route, space, 'route'), [], kind)
  }
})

test('a kind the module does not know is refused', () => {
  const route = {
    id: 'route-1',
    sourcePlanetId: 'planet-1',
    targetPlanetId: 'planet-2',
    kind: 'telepathy',
  }
  const issues = validateRoute(route, pair(), 'route')
  assert.equal(issues.length, 1)
  assert.match(issues[0].message, /连线类型/)
})

test('only a dependency is bound by the cycle rule', () => {
  const { store, ids } = spaceWith(3)
  store.dispatch({ type: 'route/add', source: ids[0], target: ids[1], kind: 'dependency' })
  store.dispatch({ type: 'route/add', source: ids[1], target: ids[2], kind: 'dependency' })
  const cycle = store.dispatch({ type: 'route/add', source: ids[2], target: ids[0], kind: 'dependency' })
  assert.match(cycle.error, /循环/)
  for (const kind of ['delegation', 'handoff', 'delivery', 'parallel', 'branch', 'gate']) {
    const result = store.dispatch({ type: 'route/add', source: ids[2], target: ids[0], kind })
    assert.equal(result.error, null, kind)
  }
  assert.equal(activeSpace(store.getState()).routes.length, 8)
})

test('a relation written by an earlier version is read as the one it was', () => {
  const recovered = recoverDocument({
    version: 1,
    spaces: [
      {
        id: 'space-1',
        name: '空间',
        projectId: null,
        planets: [
          { id: 'planet-1', agent: 'codex', name: '一', x: 0, y: 0 },
          { id: 'planet-2', agent: 'codex', name: '二', x: 0, y: 0 },
        ],
        routes: [
          { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'reference' },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    ],
    activeSpaceId: 'space-1',
    counters: { space: 1, planet: 2, route: 1 },
  })
  assert.equal(recovered.issues.length, 0)
  assert.equal(recovered.document.spaces[0].routes[0].kind, 'delivery')
})

test('a human gate blocks until handoff, then reports the actual downstream phase', () => {
  const space = {
    ...createSpace({ id: 'space-1', name: '空间' }),
    planets: [
      createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n1' }),
      createPlanet({ id: 'planet-2', agent: 'codex', name: '二', nodeId: 'n2' }),
    ],
    routes: [
      createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'gate' }),
    ],
  }
  const flow = {
    id: 7,
    projectId: 1,
    revision: 1,
    name: '流程',
    state: 'active',
    updatedAt: 1,
    definition: { name: '流程', goal: '目标', nodes: [
      { id: 'n1', kind: 'agent', dependsOn: [] }, { id: 'gate', kind: 'human', dependsOn: ['n1'] },
      { id: 'n2', kind: 'agent', dependsOn: ['gate'] },
    ], policy: {} },
    nodes: [
      { id: 'n1', state: 'done', detail: '', sessionId: null },
      { id: 'gate', state: 'waiting', detail: '', sessionId: null },
      { id: 'n2', state: 'blocked', detail: '', sessionId: null },
    ],
    events: [],
    usedAgentTurns: 0,
    expiresAt: null,
    controls: [],
  }
  assert.equal(projectFlow(flow, space).routes['route-1'], 'blocked')
  flow.nodes[1].state = 'done'
  flow.nodes[2].state = 'running'
  assert.equal(projectFlow(flow, space).routes['route-1'], 'active')
  flow.definition.nodes[2].dependsOn = []
  assert.equal(projectFlow(flow, space).routes['route-1'], 'planned')
})
