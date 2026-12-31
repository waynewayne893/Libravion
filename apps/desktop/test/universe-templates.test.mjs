// The constellations: a shape that can be saved, used, replaced, imported
// and exported. Never a run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  builtinConstellations,
  constellationFromSpace,
  constellationToSpace,
  loadConstellations,
  parseConstellation,
  saveConstellations,
  serializeConstellation,
} from '../src/universe/templates.ts'
import { createPlanet, createRoute, createSpace, emptyCounters } from '../src/universe/model.ts'
import { createUniverseStore, activeSpace } from '../src/universe/store.ts'

function space() {
  return {
    ...createSpace({ id: 'space-1', name: '空间' }),
    planets: [
      createPlanet({ id: 'planet-1', agent: 'codex', name: '规划', role: 'planner', x: 10, y: 20 }),
      createPlanet({ id: 'planet-2', agent: 'codex', name: '执行', role: 'executor', x: 200, y: 20, sessionId: 's-2' }),
    ],
    routes: [
      createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency', label: '任务依赖' }),
    ],
  }
}

function fakeStorage(initial) {
  const map = new Map(Object.entries(initial ?? {}))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    removeItem: (key) => {
      map.delete(key)
    },
    read: (key) => map.get(key),
  }
}

test('a space becomes a shape without its identifiers', () => {
  const template = constellationFromSpace(space(), 'constellation-1', '说明')
  assert.equal(template.name, '空间')
  assert.equal(template.planets.length, 2)
  assert.deepEqual(template.planets.map((planet) => planet.key), ['p1', 'p2'])
  assert.equal(template.routes.length, 1)
  assert.equal(template.routes[0].sourceKey, 'p1')
  assert.equal(template.routes[0].targetKey, 'p2')
  // The identifiers of the space do not travel with the template.
  assert.ok(!JSON.stringify(template).includes('planet-1'))
  assert.ok(!JSON.stringify(template).includes('s-2'))
})

test('a shape becomes a space with fresh identifiers', () => {
  const template = constellationFromSpace(space(), 'constellation-1')
  // The counters of the document are already past the identifiers of the
  // space the shape came from, so the new instances cannot collide.
  const counters = { space: 1, planet: 2, route: 1 }
  const parts = constellationToSpace(template, counters)
  assert.equal(parts.planets.length, 2)
  assert.equal(parts.routes.length, 1)
  assert.equal(parts.planets[0].id, 'planet-3')
  assert.equal(parts.planets[1].id, 'planet-4')
  assert.equal(parts.routes[0].sourcePlanetId, parts.planets[0].id)
  assert.equal(parts.routes[0].targetPlanetId, parts.planets[1].id)
  assert.equal(counters.planet, 4)
  assert.equal(counters.route, 2)
  // A fresh document starts at the beginning of its own counters.
  const fresh = constellationToSpace(template, emptyCounters())
  assert.equal(fresh.planets[0].id, 'planet-1')
})

test('a template that is not a template is refused with a reason', () => {
  assert.equal(parseConstellation(null).template, null)
  assert.equal(parseConstellation('text').template, null)
  assert.match(parseConstellation({ planets: [] }).issues[0], /名称/)
})

test('a template from the future is refused', () => {
  const parsed = parseConstellation({ name: '未来', version: 99, planets: [] })
  assert.equal(parsed.template, null)
  assert.match(parsed.issues[0], /高于当前支持/)
})

test('a damaged shape is repaired and reported', () => {
  const parsed = parseConstellation({
    name: '损坏',
    version: 1,
    planets: [{ key: 'p1', agent: 'codex', name: '一' }],
    routes: [
      { key: 'r1', sourceKey: 'p1', targetKey: 'p9', kind: 'dependency' },
      { key: 'r2', sourceKey: 'p1', targetKey: 'p1', kind: 'dependency' },
      { key: 'r3', sourceKey: 'p1', targetKey: 'p1', kind: 'unknown-kind' },
    ],
  })
  assert.ok(parsed.template)
  assert.equal(parsed.template.planets.length, 1)
  assert.equal(parsed.template.routes.length, 0)
  assert.equal(parsed.issues.length, 3)
})

test('a template survives a round trip through its text', () => {
  const template = constellationFromSpace(space(), 'constellation-1', '说明')
  const parsed = parseConstellation(JSON.parse(serializeConstellation(template)))
  assert.ok(parsed.template)
  assert.equal(parsed.template.name, template.name)
  assert.equal(parsed.template.planets.length, 2)
  assert.equal(parsed.template.routes.length, 1)
  assert.equal(parsed.template.routes[0].kind, 'dependency')
})

test('the built in constellations carry no run state', () => {
  for (const template of builtinConstellations()) {
    assert.ok(template.planets.length > 0)
    const text = JSON.stringify(template)
    assert.ok(!text.includes('"status"'))
    assert.ok(!text.includes('"sessionId"'))
  }
})

test('the saved templates are kept next to the layout', () => {
  const storage = fakeStorage()
  const template = constellationFromSpace(space(), 'constellation-1')
  const saved = saveConstellations(storage, [template, builtinConstellations()[0]])
  assert.equal(saved.ok, true)
  const loaded = loadConstellations(storage)
  // The built in template is never stored.
  assert.equal(loaded.templates.length, 1)
  assert.equal(loaded.templates[0].name, template.name)
  assert.ok(storage.read('libravion.universe.constellations'))
})

test('a local template record in an unknown format is refused', () => {
  const storage = fakeStorage({
    'libravion.universe.constellations': JSON.stringify({ format: 99, templates: [] }),
  })
  const loaded = loadConstellations(storage)
  assert.equal(loaded.templates.length, 0)
  assert.match(loaded.issues[0], /格式/)
})

test('a space can be built from a template and replaced by one', () => {
  const store = createUniverseStore()
  store.dispatch({ type: 'space/create', name: '原始' })
  const template = constellationFromSpace(space(), 'constellation-1')
  store.dispatch({ type: 'space/fromTemplate', template, projectId: 1 })
  const created = activeSpace(store.getState())
  assert.equal(created.name, template.name)
  assert.equal(created.planets.length, 2)
  assert.equal(created.routes.length, 1)
  assert.equal(created.projectId, 1)

  const smaller = { ...template, planets: [template.planets[0]], routes: [] }
  store.dispatch({ type: 'space/replaceTemplate', template: smaller })
  const replaced = activeSpace(store.getState())
  assert.equal(replaced.id, created.id)
  assert.equal(replaced.planets.length, 1)
  assert.equal(replaced.routes.length, 0)
})
