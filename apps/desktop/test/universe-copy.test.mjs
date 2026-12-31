// Copying an instance: a new instance that starts without a session.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createUniverseStore, activeSpace } from '../src/universe/store.ts'

function spaceWith() {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '空间' })
  store.dispatch({ type: 'planet/add', agent: 'codex', name: '规划', x: 10, y: 20 })
  const planet = activeSpace(store.getState()).planets[0]
  store.dispatch({ type: 'planet/update', id: planet.id, patch: { sessionId: 'session-a', model: 'model-x' } })
  return { store, id: planet.id }
}

test('a copy is a new instance without the session of the original', () => {
  const { store, id } = spaceWith()
  const result = store.dispatch({ type: 'planet/copy', id })
  assert.equal(result.error, null)
  const space = activeSpace(store.getState())
  assert.equal(space.planets.length, 2)
  const copy = space.planets[1]
  assert.notEqual(copy.id, id)
  assert.equal(copy.agent, 'codex')
  assert.equal(copy.model, 'model-x')
  assert.equal(copy.sessionId, null)
  assert.notEqual(copy.x, space.planets[0].x)
  assert.notEqual(copy.y, space.planets[0].y)
})

test('a copy is one undo step', () => {
  const { store, id } = spaceWith()
  store.dispatch({ type: 'planet/copy', id })
  assert.equal(activeSpace(store.getState()).planets.length, 2)
  store.dispatch({ type: 'undo' })
  assert.equal(activeSpace(store.getState()).planets.length, 1)
})

test('copying an instance that is not there is refused', () => {
  const { store } = spaceWith()
  const result = store.dispatch({ type: 'planet/copy', id: 'planet-404' })
  assert.equal(result.error, '实例不存在')
})
