// Wave 2 of the Universe 2.5D front end.
//
// Three promises of the wave are held here: the handover places the next
// pod and joins it with a handover line, the small map of a constellation
// keeps the relative place of its instances, and the ghost of a proposal
// shows the shape of the plan without ever touching the space.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  act,
  closeComponentServer,
  loadDesktopModule,
  React,
  TestRenderer,
} from './componentHarness.mjs'
import { createUniverseStore, activeSpace } from '../src/universe/store.ts'
import {
  POD_ACCENTS,
  POD_GAP,
  POD_HEIGHT,
  POD_WIDTH,
  ghostDrawing,
  handoffPlacement,
  linkDash,
  normalizeLayout,
  normalizeLinks,
  podAccent,
} from '../src/universe/spatial.ts'

after(closeComponentServer)

// ---- the handover -------------------------------------------------------

test('the next pod of a handover stands beside the one that hands over', () => {
  const planets = [
    { id: 'a', x: 40, y: 60 },
    { id: 'b', x: 600, y: 60 },
  ]
  const spot = handoffPlacement(planets, 'a')
  assert.equal(spot.x, 40 + POD_WIDTH + POD_GAP, 'the pod stands to the right')
  assert.equal(spot.y, 60, 'the pod stands on the same line')
})

test('a handover that finds the place taken steps down', () => {
  const planets = [
    { id: 'a', x: 0, y: 0 },
    // The place to the right of a is taken.
    { id: 'b', x: POD_WIDTH + POD_GAP, y: 0 },
  ]
  const spot = handoffPlacement(planets, 'a')
  assert.equal(spot.x, POD_WIDTH + POD_GAP, 'the pod keeps the place beside')
  assert.ok(spot.y > 0, 'the pod steps down instead of standing on the other one')
  assert.ok(
    spot.y >= POD_HEIGHT + POD_GAP,
    'the pod clears the card below it',
  )
})

test('a handover never lands on a card it would cover', () => {
  // The card to the right stands a little lower: the place beside the
  // source would cover it.
  const planets = [
    { id: 'a', x: 420, y: 40 },
    { id: 'b', x: 780, y: 160 },
  ]
  const spot = handoffPlacement(planets, 'a')
  const covered = planets
    .filter(planet => planet.id !== 'a')
    .some(planet =>
      Math.abs(planet.x - spot.x) < POD_WIDTH &&
      Math.abs(planet.y - spot.y) < POD_HEIGHT,
    )
  assert.equal(covered, false, 'the new pod does not cover any other pod')
  assert.ok(spot.y > 40, 'the new pod steps down instead of covering it')
})

test('a handover from an unknown pod goes nowhere', () => {
  assert.deepEqual(handoffPlacement([{ id: 'a', x: 0, y: 0 }], 'zzz'), { x: 0, y: 0 })
})

test('the handover line is a dashed line', () => {
  assert.ok(linkDash('handoff'), 'a handover is drawn with a dash')
  assert.equal(linkDash('dependency'), '', 'a dependency is a solid line')
  assert.ok(linkDash('parallel'), 'a parallel run is dotted')
})

test('the space accepts the two actions the handover is made of', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '一', x: 0, y: 0 })
  const space = activeSpace(store.getState())
  const source = space.planets[0]
  const spot = handoffPlacement(space.planets, source.id)

  store.dispatch({
    type: 'planet/add',
    agent: 'antigravity',
    name: '二',
    x: spot.x,
    y: spot.y,
  })
  const created = store.getState().selectedPlanetId
  assert.ok(created, 'the new pod is the one that is selected')
  const linked = store.dispatch({
    type: 'route/add',
    source: source.id,
    target: created,
    kind: 'handoff',
    label: '上下文交接',
  })
  assert.equal(linked.error, null, 'the handover line is accepted')

  const after = activeSpace(store.getState())
  assert.equal(after.planets.length, 2)
  assert.equal(after.routes.length, 1)
  assert.equal(after.routes[0].kind, 'handoff')
  assert.equal(after.routes[0].sourcePlanetId, source.id)
  assert.equal(after.routes[0].targetPlanetId, created)
})

// ---- the small map of a constellation ------------------------------------

test('the small map keeps the relative place of the instances', () => {
  const layout = normalizeLayout([
    { key: 'a', x: 100, y: 200 },
    { key: 'b', x: 300, y: 200 },
  ])
  assert.equal(layout.points[0].x, 0, 'the origin is the left edge of the drawing')
  assert.equal(layout.points[1].x, 200, 'the distance between two instances is kept')
  assert.equal(layout.width, 200)
  assert.equal(layout.height, 0)
  assert.deepEqual(normalizeLayout([]), { points: [], width: 0, height: 0 })
})

test('the small map drops a line to an instance that is not there', () => {
  const links = normalizeLinks(
    [
      { from: 'a', to: 'b', kind: 'dependency' },
      { from: 'a', to: 'zzz', kind: 'dependency' },
    ],
    ['a', 'b'],
  )
  assert.equal(links.length, 1)
  assert.equal(links[0].to, 'b')
})

test('every agent has its own colour', () => {
  assert.equal(podAccent('codex'), '#3B5BDB')
  assert.equal(podAccent('antigravity'), '#7460F5')
  assert.equal(podAccent('deepseek-harness'), '#2DD4BF')
  assert.equal(podAccent('minimax-code'), '#EAB308')
  assert.equal(podAccent('grok-build'), '#94A3B8')
  assert.equal(podAccent('someone-new'), POD_ACCENTS.codex, 'an unknown agent keeps the anchor colour')
})

test('the small map draws every instance and every relation', async () => {
  const { ConstellationMiniMap } = await loadDesktopModule('/src/universe/ConstellationMiniMap.tsx')
  let renderer = null
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(ConstellationMiniMap, {
        planets: [
          { key: 'a', agent: 'codex', x: 0, y: 0 },
          { key: 'b', agent: 'antigravity', x: 300, y: 120 },
          { key: 'c', agent: 'minimax-code', x: 120, y: 300 },
        ],
        routes: [
          { sourceKey: 'a', targetKey: 'b', kind: 'dependency' },
          { sourceKey: 'b', targetKey: 'c', kind: 'handoff' },
        ],
      }),
    )
  })
  const circles = renderer.root.findAllByType('circle')
  assert.equal(circles.length, 3, 'every instance is a point of the map')
  assert.equal(circles[0].props.fill, '#3B5BDB', 'a point wears the colour of its agent')
  assert.equal(circles[1].props.fill, '#7460F5')
  const lines = renderer.root.findAllByType('line')
  assert.equal(lines.length, 2, 'every relation is a line of the map')
  assert.equal(lines[0].props.strokeDasharray, '', 'a dependency is a solid line')
  assert.equal(lines[1].props.strokeDasharray, '6 4', 'a handover is a dashed line')
  // The drawing is normalised into the box of the picture.
  for (const circle of circles) {
    assert.ok(circle.props.cx >= 0 && circle.props.cx <= 132, 'the point stays in the picture')
    assert.ok(circle.props.cy >= 0 && circle.props.cy <= 76, 'the point stays in the picture')
  }
})

// ---- the ghost of a proposal ---------------------------------------------

test('the ghost of a proposal keeps the shape of the plan', () => {
  const drawing = ghostDrawing({
    planets: [
      { key: 'p1', agent: 'codex', name: '取证', role: null, x: 0, y: 0 },
      { key: 'p2', agent: 'antigravity', name: '复核', role: null, x: 200, y: 100 },
    ],
    routes: [{ sourceKey: 'p1', targetKey: 'p2', kind: 'dependency' }],
  })
  assert.equal(drawing.pods.length, 2)
  assert.equal(drawing.pods[0].x, 0, 'the first instance of the plan is the origin')
  assert.equal(drawing.pods[1].x, 1, 'the last instance of the plan is the far edge')
  assert.equal(drawing.pods[1].y, 1)
  assert.equal(drawing.links.length, 1)
  assert.equal(drawing.links[0].from, 'p1')
  assert.equal(drawing.links[0].to, 'p2')
})

test('the ghost of a proposal never points at an instance that is not there', () => {
  const drawing = ghostDrawing({
    planets: [{ key: 'p1', agent: 'codex', name: '取证', role: null, x: 10, y: 10 }],
    routes: [{ sourceKey: 'p1', targetKey: 'p2', kind: 'dependency' }],
  })
  assert.equal(drawing.links.length, 0, 'a line to nowhere is not drawn')
  assert.equal(drawing.pods.length, 1)
})

test('the ghost of an empty proposal is empty', () => {
  const drawing = ghostDrawing({ planets: [], routes: [] })
  assert.deepEqual(drawing.pods, [])
  assert.deepEqual(drawing.links, [])
})

test('the ghost of a proposal never enters the space', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '一' })
  const before = activeSpace(store.getState())
  ghostDrawing({
    planets: [{ key: 'p1', agent: 'codex', name: '虚影', role: null, x: 0, y: 0 }],
    routes: [],
  })
  const after = activeSpace(store.getState())
  assert.deepEqual(after.planets, before.planets, 'the space is untouched')
  assert.deepEqual(after.routes, before.routes, 'the space is untouched')
})
