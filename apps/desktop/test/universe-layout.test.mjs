// The optional automatic layout and the state projection of the adapters.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  autoLayout,
  spaceBounds,
  PLANET_SIZE,
  PLANET_WIDTH,
  PLANET_HEIGHT,
} from '../src/universe/layout.ts'
import { createSpace, createPlanet, createRoute } from '../src/universe/model.ts'
import {
  planetStatusFromNodeState,
  routeStatusFromPlanetStatus,
} from '../src/universe/adapters/workflow.ts'
import { createFixtureAdapter } from '../src/universe/adapters/fixture.ts'

function space(count, routes = []) {
  const base = createSpace({ id: 'space-1', name: '空间' })
  const planets = []
  for (let index = 0; index < count; index += 1)
    planets.push(createPlanet({ id: 'planet-' + (index + 1), agent: 'codex', name: '实例 ' + index, x: 10, y: 20 }))
  return { ...base, planets, routes }
}

test('the layout places every instance exactly once', () => {
  const placements = autoLayout(space(4))
  assert.equal(placements.length, 4)
  assert.deepEqual(
    placements.map((item) => item.id).sort(),
    ['planet-1', 'planet-2', 'planet-3', 'planet-4'],
  )
  for (const placement of placements) {
    assert.ok(Number.isFinite(placement.x))
    assert.ok(Number.isFinite(placement.y))
  }
})

test('a dependency chain is arranged left to right', () => {
  const routes = [
    createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency' }),
    createRoute({ id: 'route-2', sourcePlanetId: 'planet-2', targetPlanetId: 'planet-3', kind: 'dependency' }),
  ]
  const placements = autoLayout(space(3, routes))
  const byId = new Map(placements.map((item) => [item.id, item]))
  assert.ok(byId.get('planet-2').x > byId.get('planet-1').x)
  assert.ok(byId.get('planet-3').x > byId.get('planet-2').x)
})

test('a space without dependencies is arranged around the centre', () => {
  const placements = autoLayout(space(3))
  const xs = placements.map((item) => item.x)
  assert.ok(new Set(xs).size > 1, 'the instances are not stacked')
})

test('the bounds of a space cover every instance', () => {
  const bounds = spaceBounds(space(2))
  assert.ok(bounds.width >= PLANET_WIDTH, 'the bounds cover the width of a card')
  assert.ok(bounds.height >= PLANET_HEIGHT, 'the bounds cover the height of a card')
  // The card is wider than it is high, and the single number is its width.
  assert.equal(PLANET_SIZE, PLANET_WIDTH)
  assert.ok(PLANET_HEIGHT < PLANET_WIDTH)
  const empty = spaceBounds(space(0))
  assert.equal(empty.width, 800)
})

test('the run state of the workflow becomes the state of an instance', () => {
  assert.equal(planetStatusFromNodeState('running'), 'running')
  assert.equal(planetStatusFromNodeState('done'), 'done')
  assert.equal(planetStatusFromNodeState('failed'), 'failed')
  assert.equal(planetStatusFromNodeState('submitted'), 'awaiting')
  assert.equal(planetStatusFromNodeState('pending'), 'waiting')
  assert.equal(planetStatusFromNodeState('stopped'), 'stopped')
  // A state the host did not report stays unknown.
  assert.equal(planetStatusFromNodeState(undefined), 'unknown')
  assert.equal(planetStatusFromNodeState('something-new'), 'unknown')
})

test('the state of a route follows the instance it delivers to', () => {
  assert.equal(routeStatusFromPlanetStatus('running'), 'active')
  assert.equal(routeStatusFromPlanetStatus('done'), 'done')
  assert.equal(routeStatusFromPlanetStatus('awaiting'), 'blocked')
  assert.equal(routeStatusFromPlanetStatus('waiting'), 'waiting')
  assert.equal(routeStatusFromPlanetStatus(undefined), 'planned')
})

test('a sample route follows the instance it delivers to', async () => {
  const adapter = createFixtureAdapter()
  const base = createSpace({ id: 'space-1', name: '空间' })
  const planets = [
    createPlanet({ id: 'planet-1', agent: 'codex', name: '一' }),
    createPlanet({ id: 'planet-2', agent: 'codex', name: '二', sessionId: 'demo-session-2' }),
  ]
  const routes = [
    createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'handoff' }),
  ]
  const projection = await adapter.project({ ...base, planets, routes }, 1)
  assert.equal(projection.planets['planet-2'], 'done')
  assert.equal(projection.routes['route-1'], 'done')
});

test('the demonstration adapter marks itself and never claims a real run', async () => {
  const adapter = createFixtureAdapter()
  const projection = await adapter.project(space(3), 1)
  assert.equal(projection.mode, 'fixture')
  assert.match(projection.note, /演示数据/)
  assert.equal(Object.keys(projection.planets).length, 3)
  // An instance without a session is never shown as running.
  assert.equal(projection.planets['planet-1'], 'unlinked')
})
