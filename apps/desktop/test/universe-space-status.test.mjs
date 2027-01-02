// The state of a space as a whole, apart from the state of one instance.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spaceStatusFromPlanets, spaceStatusLabels } from '../src/universe/model.ts'
import { recoverDocument } from '../src/universe/validation.ts'

test('a space without an instance is not connected', () => {
  assert.equal(spaceStatusFromPlanets({}, []), 'unlinked')
  assert.equal(spaceStatusLabels.unlinked, '未连接')
})

test('the state of the space follows the instances that need a human first', () => {
  assert.equal(
    spaceStatusFromPlanets({ a: 'done', b: 'failed' }, ['a', 'b']),
    'failed',
  )
  assert.equal(
    spaceStatusFromPlanets({ a: 'running', b: 'awaiting' }, ['a', 'b']),
    'awaiting',
  )
  assert.equal(spaceStatusFromPlanets({ a: 'running', b: 'done' }, ['a', 'b']), 'running')
  assert.equal(spaceStatusFromPlanets({ a: 'waiting', b: 'done' }, ['a', 'b']), 'waiting')
  assert.equal(spaceStatusFromPlanets({ a: 'done', b: 'done' }, ['a', 'b']), 'done')
  assert.equal(spaceStatusFromPlanets({ a: 'unlinked', b: 'unlinked' }, ['a', 'b']), 'unlinked')
})

test('an instance the host did not report keeps the space unknown', () => {
  assert.equal(spaceStatusFromPlanets({ a: 'done' }, ['a', 'b']), 'unknown')
})

test('instances that disagree say so instead of picking one', () => {
  assert.equal(spaceStatusFromPlanets({ a: 'done', b: 'unlinked' }, ['a', 'b']), 'mixed')
  assert.equal(spaceStatusLabels.mixed, '状态不一')
})

test('the working directory of an instance survives a record', () => {
  const recovered = recoverDocument({
    version: 1,
    spaces: [
      {
        id: 'space-1',
        name: '空间',
        planets: [
          {
            id: 'planet-1',
            agent: 'codex',
            name: '一',
            x: 0,
            y: 0,
            model: 'model-x',
            workingDirectory: '/tmp/project',
          },
        ],
        routes: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    ],
    activeSpaceId: 'space-1',
    counters: { space: 1, planet: 1, route: 0 },
  })
  const planet = recovered.document.spaces[0].planets[0]
  assert.equal(planet.workingDirectory, '/tmp/project')
  assert.equal(planet.model, 'model-x')
  assert.equal(recovered.issues.length, 0)
})
