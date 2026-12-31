import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  INSTANCE_HEIGHT,
  INSTANCE_WIDTH,
  hasSelection,
  relatedIds,
  routeAnchors,
} from '../src/universe/routing.ts'

// The space the routing and the highlight are read against.
const space = {
  planets: [
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 400, y: 0 },
    { id: 'c', x: 0, y: 400 },
    { id: 'd', x: 400, y: 400 },
  ],
  routes: [
    { id: 'r1', sourcePlanetId: 'a', targetPlanetId: 'b' },
    { id: 'r2', sourcePlanetId: 'a', targetPlanetId: 'c' },
    { id: 'r3', sourcePlanetId: 'b', targetPlanetId: 'd' },
  ],
}

test('a relation to the right leaves on the right and enters on the left', () => {
  assert.deepEqual(routeAnchors({ x: 0, y: 0 }, { x: 400, y: 0 }), {
    source: 'right',
    target: 'left',
  })
})

test('a relation downwards leaves through the bottom and enters at the top', () => {
  // The bottom anchor hangs under the name and the status, so a relation
  // that runs downwards never crosses the text of an instance.
  assert.deepEqual(routeAnchors({ x: 0, y: 0 }, { x: 0, y: 400 }), {
    source: 'bottom',
    target: 'top',
  })
})

test('a relation upwards leaves through the top and enters at the bottom', () => {
  assert.deepEqual(routeAnchors({ x: 0, y: 400 }, { x: 0, y: 0 }), {
    source: 'top',
    target: 'bottom',
  })
})

test('a relation to the left leaves on the left and enters on the right', () => {
  assert.deepEqual(routeAnchors({ x: 400, y: 0 }, { x: 0, y: 0 }), {
    source: 'left',
    target: 'right',
  })
})

test('two instances that stand next to each other stay side by side', () => {
  // The gap between the two is measured, not the distance of their
  // centres: an instance that hangs a little lower is still next to the
  // other one, not above it.
  const anchors = routeAnchors({ x: 0, y: 0 }, { x: INSTANCE_WIDTH + 40, y: 60 })
  assert.deepEqual(anchors, { source: 'right', target: 'left' })
  // Two instances that are mostly above each other take the vertical way.
  assert.deepEqual(
    routeAnchors({ x: 0, y: 0 }, { x: 10, y: INSTANCE_HEIGHT + 200 }),
    { source: 'bottom', target: 'top' },
  )
})

test('selecting an instance keeps its direct neighbours lit', () => {
  const keep = relatedIds(space, 'a', null)
  assert.ok(keep.has('a'), 'the instance itself stays lit')
  assert.ok(keep.has('b'), 'the neighbour to the right stays lit')
  assert.ok(keep.has('c'), 'the neighbour below stays lit')
  assert.ok(keep.has('r1'), 'the relation to the right stays lit')
  assert.ok(keep.has('r2'), 'the relation below stays lit')
  assert.ok(!keep.has('d'), 'an instance that is not next to it steps back')
  assert.ok(!keep.has('r3'), 'a relation that is not next to it steps back')
})

test('selecting a relation keeps the two instances it joins lit', () => {
  const keep = relatedIds(space, null, 'r3')
  assert.ok(keep.has('b'))
  assert.ok(keep.has('d'))
  assert.ok(keep.has('r3'))
  assert.ok(!keep.has('a'), 'the rest of the space steps back')
})

test('without a selection nothing is dimmed', () => {
  assert.equal(hasSelection(null, null), false)
  assert.equal(relatedIds(space, null, null).size, 0)
})
