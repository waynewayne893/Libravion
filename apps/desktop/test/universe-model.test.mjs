// Universe data structures: instances, routes, spaces and the recovery of
// a damaged stored document. No browser, no host, no account.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createPlanet,
  createRoute,
  createSpace,
  emptyDocument,
  nextId,
  UNIVERSE_VERSION,
} from '../src/universe/model.ts'
import {
  dependencyCycle,
  recoverDocument,
  validateSpace,
  wouldCreateCycle,
} from '../src/universe/validation.ts'
import { createUniverseStore, reduce, activeSpace } from '../src/universe/store.ts'

const AGENTS = ['codex', 'antigravity', 'minimax-code', 'deepseek-harness', 'grok-build']

function spaceWith(count = 2) {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '测试空间' })
  const ids = []
  for (let index = 0; index < count; index += 1) {
    store.dispatch({ type: 'planet/add', agent: AGENTS[index % AGENTS.length], name: '实例 ' + index })
    ids.push(activeSpace(store.getState()).planets[index].id)
  }
  return { store, ids }
}

test('two instances of one provider stay independent', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '规划' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '开发' })
  const space = activeSpace(store.getState())
  assert.equal(space.planets.length, 2)
  assert.notEqual(space.planets[0].id, space.planets[1].id)
  assert.notEqual(space.planets[0].id, 'codex')
  assert.deepEqual(
    space.planets.map((planet) => planet.agent),
    ['codex', 'codex'],
  )
  // One instance can be bound to a session without touching the other.
  store.dispatch({ type: 'planet/update', id: space.planets[0].id, patch: { sessionId: 'session-a' } })
  const after = activeSpace(store.getState())
  assert.equal(after.planets[0].sessionId, 'session-a')
  assert.equal(after.planets[1].sessionId, null)
})

test('removing an instance removes the routes that touch it', () => {
  const { store, ids } = spaceWith(3)
  store.dispatch({ type: 'route/add', source: ids[0], target: ids[1], kind: 'dependency' })
  store.dispatch({ type: 'route/add', source: ids[1], target: ids[2], kind: 'handoff' })
  assert.equal(activeSpace(store.getState()).routes.length, 2)
  store.dispatch({ type: 'planet/remove', id: ids[1] })
  const space = activeSpace(store.getState())
  assert.equal(space.planets.length, 2)
  assert.equal(space.routes.length, 0)
})

test('invalid references and self links are refused', () => {
  const { store, ids } = spaceWith(2)
  const missing = store.dispatch({ type: 'route/add', source: ids[0], target: 'planet-999', kind: 'handoff' })
  assert.equal(missing.error, '目标实例不存在')
  const self = store.dispatch({ type: 'route/add', source: ids[0], target: ids[0], kind: 'handoff' })
  assert.equal(self.error, '连线不能指向自身')
  const duplicate = store.dispatch({ type: 'route/add', source: ids[0], target: ids[1], kind: 'handoff' })
  assert.equal(duplicate.error, null)
  const again = store.dispatch({ type: 'route/add', source: ids[0], target: ids[1], kind: 'handoff' })
  assert.equal(again.error, '同样的连线已经存在')
  assert.equal(activeSpace(store.getState()).routes.length, 1)
})

test('a dependency may not close a cycle, other kinds may', () => {
  const { store, ids } = spaceWith(3)
  store.dispatch({ type: 'route/add', source: ids[0], target: ids[1], kind: 'dependency' })
  store.dispatch({ type: 'route/add', source: ids[1], target: ids[2], kind: 'dependency' })
  const cycle = store.dispatch({ type: 'route/add', source: ids[2], target: ids[0], kind: 'dependency' })
  assert.equal(cycle.error, '这条依赖会让执行关系形成循环')
  assert.equal(activeSpace(store.getState()).routes.length, 2)
  // A handoff between the same pair describes a relation, not a dependency.
  const handoff = store.dispatch({ type: 'route/add', source: ids[2], target: ids[0], kind: 'handoff' })
  assert.equal(handoff.error, null)
  const space = activeSpace(store.getState())
  assert.equal(dependencyCycle(space), null)
})

test('spaces keep their own instances and routes', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '第一个' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: 'A' })
  const first = activeSpace(store.getState()).id
  store.dispatch({ type: 'space/create', name: '第二个' })
  assert.equal(activeSpace(store.getState()).planets.length, 0)
  store.dispatch({ type: 'planet/add', agent: 'antigravity', name: 'B' })
  store.dispatch({ type: 'space/activate', id: first })
  assert.equal(activeSpace(store.getState()).name, '第一个')
  assert.equal(activeSpace(store.getState()).planets.length, 1)
  assert.equal(activeSpace(store.getState()).planets[0].name, 'A')
})

test('a copied space gets its own identifiers', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '原始' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '实例' })
  const source = activeSpace(store.getState())
  store.dispatch({ type: 'space/copy', id: source.id })
  const copy = activeSpace(store.getState())
  assert.notEqual(copy.id, source.id)
  assert.equal(copy.planets.length, 1)
  assert.notEqual(copy.planets[0].id, source.planets[0].id)
  assert.equal(copy.planets[0].name, source.planets[0].name)
})

test('undo and redo restore the document', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '实例' })
  assert.equal(activeSpace(store.getState()).planets.length, 1)
  store.dispatch({ type: 'undo' })
  assert.equal(activeSpace(store.getState()).planets.length, 0)
  store.dispatch({ type: 'redo' })
  assert.equal(activeSpace(store.getState()).planets.length, 1)
})

test('identifiers are unique inside a document', () => {
  const counters = { space: 0, planet: 0, route: 0 }
  assert.equal(nextId(counters, 'planet'), 'planet-1')
  assert.equal(nextId(counters, 'planet'), 'planet-2')
  assert.equal(nextId(counters, 'space'), 'space-1')
})

test('a damaged stored document is recovered and reported', () => {
  const broken = {
    version: UNIVERSE_VERSION,
    spaces: [
      {
        id: 'space-1',
        name: '空间',
        planets: [
          { id: 'planet-1', agent: 'codex', name: '好的', x: 1, y: 2 },
          { id: 'planet-2', name: '没有 Agent' },
        ],
        routes: [
          { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-404', kind: 'handoff' },
          { id: 'route-2', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-1', kind: 'handoff' },
        ],
      },
    ],
    activeSpaceId: 'space-1',
  }
  const { document, issues } = recoverDocument(broken)
  assert.equal(document.spaces.length, 1)
  assert.equal(document.spaces[0].planets.length, 1)
  assert.equal(document.spaces[0].routes.length, 0)
  assert.ok(issues.length >= 2)
  assert.equal(document.activeSpaceId, 'space-1')
})

test('an unknown future version is refused instead of guessed', () => {
  const { document, issues } = recoverDocument({ version: UNIVERSE_VERSION + 5, spaces: [] })
  assert.equal(document.spaces.length, 0)
  assert.match(issues[0].message, /高于当前支持/)
})

test('a space with a cycle is repaired on load', () => {
  const broken = {
    version: UNIVERSE_VERSION,
    spaces: [
      {
        id: 'space-1',
        name: '空间',
        planets: [
          { id: 'planet-1', agent: 'codex' },
          { id: 'planet-2', agent: 'codex' },
        ],
        routes: [
          { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency' },
          { id: 'route-2', sourcePlanetId: 'planet-2', targetPlanetId: 'planet-1', kind: 'dependency' },
        ],
      },
    ],
  }
  const { document, issues } = recoverDocument(broken)
  assert.equal(document.spaces[0].routes.length, 0)
  assert.ok(issues.some((issue) => issue.message.includes('循环')))
})

test('an empty document is valid and a broken space is not', () => {
  assert.equal(validateSpace(createSpace({ id: 'space-1', name: '空间' })).length, 0)
  const broken = { ...createSpace({ id: 'space-1', name: '空间' }), planets: [createPlanet({ id: 'p', agent: 'codex' })] }
  assert.ok(validateSpace(broken).length === 0)
  const cycleSpace = {
    ...createSpace({ id: 'space-1', name: '空间' }),
    planets: [
      createPlanet({ id: 'planet-1', agent: 'codex' }),
      createPlanet({ id: 'planet-2', agent: 'codex' }),
    ],
    routes: [
      createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency' }),
      createRoute({ id: 'route-2', sourcePlanetId: 'planet-2', targetPlanetId: 'planet-1', kind: 'dependency' }),
    ],
  }
  assert.ok(validateSpace(cycleSpace).length > 0)
  assert.equal(wouldCreateCycle(cycleSpace, cycleSpace.routes[0]), true)
  assert.equal(emptyDocument().spaces.length, 0)
  assert.equal(reduce({ document: emptyDocument(), selectedPlanetId: null, selectedRouteId: null, past: [], future: [] }, { type: 'undo' }).error, null)
})
