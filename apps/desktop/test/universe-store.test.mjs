// The store behaviour that the canvas depends on: a gesture is one undo step,
// a layout moves every instance at once and the viewport is kept with the space.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createUniverseStore, activeSpace } from '../src/universe/store.ts'

function seeded() {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '一' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '二' })
  return store
}

test('a drag reports many positions but is one undo step', () => {
  const store = seeded()
  const id = activeSpace(store.getState()).planets[0].id
  const depth = store.getState().past.length
  store.dispatch({ type: 'history/checkpoint' })
  for (let step = 1; step <= 20; step += 1)
    store.dispatch({ type: 'planet/move', id, x: step * 5, y: step * 3, transient: true })
  assert.equal(activeSpace(store.getState()).planets[0].x, 100)
  // The frames of the drag did not fill the history.
  assert.equal(store.getState().past.length, depth + 1)
  store.dispatch({ type: 'undo' })
  assert.equal(activeSpace(store.getState()).planets[0].x, 0)
})

test('a layout moves every instance in one step', () => {
  const store = seeded()
  const ids = activeSpace(store.getState()).planets.map((planet) => planet.id)
  store.dispatch({
    type: 'planet/layout',
    positions: [
      { id: ids[0], x: 10, y: 20 },
      { id: ids[1], x: 300, y: 400 },
    ],
  })
  const planets = activeSpace(store.getState()).planets
  assert.equal(planets[0].x, 10)
  assert.equal(planets[1].y, 400)
  store.dispatch({ type: 'undo' })
  assert.equal(activeSpace(store.getState()).planets[0].x, 0)
})

test('the viewport is kept with the space', () => {
  const store = seeded()
  const id = activeSpace(store.getState()).id
  store.dispatch({ type: 'space/setViewport', id, viewport: { x: 12, y: 34, zoom: 1.5 } })
  assert.deepEqual(activeSpace(store.getState()).viewport, { x: 12, y: 34, zoom: 1.5 })
  const refused = store.dispatch({ type: 'space/setViewport', id, viewport: { x: 0, y: 0, zoom: 0 } })
  assert.equal(refused.error, '缩放比例必须是正数')
})

test('a space keeps its own viewport', () => {
  const store = seeded()
  const first = activeSpace(store.getState()).id
  store.dispatch({ type: 'space/setViewport', id: first, viewport: { x: 5, y: 5, zoom: 2 } })
  store.dispatch({ type: 'space/create', name: '第二个' })
  assert.equal(activeSpace(store.getState()).viewport.zoom, 1)
  store.dispatch({ type: 'space/activate', id: first })
  assert.equal(activeSpace(store.getState()).viewport.zoom, 2)
})
