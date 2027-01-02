// The command center reads the collaboration; it never claims a state the
// host did not report.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCommandCenterItems,
  groupCommandCenterItems,
  commandCenterGroupLabels,
} from '../src/universe/commandCenterItems.ts'
import { groupContextEntries, sortContextEntries } from '../src/universe/sharedContext.ts'
import { createPlanet, createSpace, createRoute } from '../src/universe/model.ts'

function space() {
  const base = createSpace({ id: 'space-1', name: '空间' })
  return {
    ...base,
    planets: [
      createPlanet({ id: 'planet-1', agent: 'codex', name: '规划', role: 'planner' }),
      createPlanet({ id: 'planet-2', agent: 'codex', name: '执行', role: 'executor', sessionId: 's-2' }),
      createPlanet({ id: 'planet-3', agent: 'antigravity', name: '复核', role: 'auditor', nodeId: 'node-3' }),
    ],
    routes: [
      createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency' }),
    ],
  }
}

test('the command center reads every instance of the space', () => {
  const items = buildCommandCenterItems(space(), { 'planet-1': 'done', 'planet-2': 'running' })
  assert.equal(items.length, 3)
  assert.equal(items[0].name, '规划')
  assert.equal(items[0].status, 'done')
  assert.equal(items[1].sessionId, 's-2')
  assert.equal(items[2].nodeId, 'node-3')
  assert.equal(items[2].roleLabel, '复核者')
})

test('an instance the host did not report stays unknown', () => {
  const items = buildCommandCenterItems(space(), {})
  assert.deepEqual(
    items.map((item) => item.status),
    ['unknown', 'unknown', 'unknown'],
  )
  assert.equal(items[0].needsHuman, true)
})

test('what needs a human comes first', () => {
  const items = buildCommandCenterItems(space(), {
    'planet-1': 'done',
    'planet-2': 'running',
    'planet-3': 'awaiting',
  })
  const groups = groupCommandCenterItems(items)
  assert.equal(groups.attention.length, 1)
  assert.equal(groups.attention[0].planetId, 'planet-3')
  assert.equal(groups.active.length, 1)
  assert.equal(groups.active[0].planetId, 'planet-2')
  assert.equal(groups.settled.length, 1)
  assert.equal(groups.idle.length, 0)
  assert.equal(commandCenterGroupLabels.attention, '需要你处理')
})

test('a failure and an unknown state are read as needing a human', () => {
  const items = buildCommandCenterItems(space(), {
    'planet-1': 'failed',
    'planet-2': 'unknown',
    'planet-3': 'waiting',
  })
  const groups = groupCommandCenterItems(items)
  assert.equal(groups.attention.length, 2)
  assert.equal(groups.waiting.length, 1)
})

test('an instance without a session is never shown as connected', () => {
  const items = buildCommandCenterItems(space(), { 'planet-1': 'running' })
  const planning = items.find((item) => item.planetId === 'planet-1')
  assert.equal(planning.sessionId, null)
})

test('the shared context is read in the order of the categories', () => {
  const entries = [
    { id: 'c-1', category: 'summary', label: '交接摘要', body: 'b', updatedAt: 1 },
    { id: 'c-2', category: 'goal', label: '目标与背景', body: 'a', updatedAt: 1 },
    { id: 'c-3', category: 'decision', label: '已确认决策', body: 'c', updatedAt: 1 },
  ]
  const sorted = sortContextEntries(entries)
  assert.deepEqual(
    sorted.map((entry) => entry.category),
    ['goal', 'decision', 'summary'],
  )
  const groups = groupContextEntries(entries)
  assert.equal(groups.length, 3)
  assert.equal(groups[0].label, '目标与背景')
})
