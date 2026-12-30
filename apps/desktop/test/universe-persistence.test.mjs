// The local layout store: a versioned record, honest refusals and repairs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  UNIVERSE_FORMAT,
  UNIVERSE_STORAGE_KEY,
  clearUniverse,
  loadUniverse,
  saveUniverse,
} from '../src/universe/persistence.ts'
import { UNIVERSE_VERSION, createPlanet, createRoute, createSpace } from '../src/universe/model.ts'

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

function sample() {
  const space = createSpace({ id: 'space-1', name: '空间', now: 10 })
  return {
    version: UNIVERSE_VERSION,
    spaces: [
      {
        ...space,
        planets: [
          createPlanet({ id: 'planet-1', agent: 'codex', name: '一', x: 12, y: 24, goal: '产出方案' }),
          createPlanet({ id: 'planet-2', agent: 'codex', name: '二', x: 220, y: 24 }),
        ],
        routes: [
          createRoute({ id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency' }),
        ],
      },
    ],
    activeSpaceId: 'space-1',
    counters: { space: 1, planet: 2, route: 1 },
  }
}

test('an empty store loads an empty universe', () => {
  const load = loadUniverse(fakeStorage())
  assert.equal(load.status, 'empty')
  assert.equal(load.document.spaces.length, 0)
  assert.equal(load.issues.length, 0)
})

test('a layout survives a round trip', () => {
  const storage = fakeStorage()
  const document = sample()
  assert.equal(saveUniverse(storage, document).ok, true)
  const load = loadUniverse(storage)
  assert.equal(load.status, 'loaded')
  assert.equal(load.document.spaces.length, 1)
  assert.equal(load.document.spaces[0].planets.length, 2)
  assert.equal(load.document.spaces[0].routes.length, 1)
  assert.equal(load.document.spaces[0].planets[0].goal, '产出方案')
  assert.equal(load.document.spaces[0].planets[0].x, 12)
  assert.equal(load.document.activeSpaceId, 'space-1')
})

test('the stored record carries a version and a time', () => {
  const storage = fakeStorage()
  saveUniverse(storage, sample())
  const record = JSON.parse(storage.read(UNIVERSE_STORAGE_KEY))
  assert.equal(record.format, UNIVERSE_FORMAT)
  assert.equal(record.version, UNIVERSE_VERSION)
  assert.equal(record.document.version, UNIVERSE_VERSION)
  assert.ok(typeof record.savedAt === 'number')
})

test('the stored record holds the layout only, never a run state', () => {
  const storage = fakeStorage()
  saveUniverse(storage, sample())
  const record = JSON.parse(storage.read(UNIVERSE_STORAGE_KEY))
  const text = JSON.stringify(record.document)
  assert.ok(!text.includes('"status"'), 'a run state reached the disk')
  assert.ok(!text.includes('"statuses"'), 'a run state reached the disk')
  assert.ok(!text.includes('"quota"'), 'an account detail reached the disk')
})

test('a record that cannot be parsed is refused, not guessed', () => {
  const storage = fakeStorage({ [UNIVERSE_STORAGE_KEY]: '{not json' })
  const load = loadUniverse(storage)
  assert.equal(load.status, 'refused')
  assert.equal(load.document.spaces.length, 0)
  assert.match(load.issues[0].message, /无法解析/)
})

test('a record from a future version is refused', () => {
  const storage = fakeStorage({
    [UNIVERSE_STORAGE_KEY]: JSON.stringify({
      format: UNIVERSE_FORMAT,
      version: 99,
      savedAt: 0,
      document: { version: 99, spaces: [] },
    }),
  })
  const load = loadUniverse(storage)
  assert.equal(load.status, 'refused')
  assert.equal(load.document.spaces.length, 0)
  assert.match(load.issues[0].message, /高于当前支持/)
})

test('a record in an unknown format is refused', () => {
  const storage = fakeStorage({
    [UNIVERSE_STORAGE_KEY]: JSON.stringify({
      format: 99,
      version: 1,
      savedAt: 0,
      document: { version: 1, spaces: [] },
    }),
  })
  const load = loadUniverse(storage)
  assert.equal(load.status, 'refused')
  assert.match(load.issues[0].message, /格式/)
})

test('a damaged layout is repaired and reported', () => {
  const broken = {
    version: 1,
    spaces: [
      {
        id: 'space-1',
        name: '空间',
        planets: [{ id: 'planet-1', agent: 'codex', name: '一' }],
        routes: [
          { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-9', kind: 'dependency' },
        ],
      },
    ],
    activeSpaceId: 'space-1',
    counters: { space: 1, planet: 1, route: 1 },
  }
  const storage = fakeStorage({
    [UNIVERSE_STORAGE_KEY]: JSON.stringify({
      format: UNIVERSE_FORMAT,
      version: 1,
      savedAt: 0,
      document: broken,
    }),
  })
  const load = loadUniverse(storage)
  assert.equal(load.status, 'recovered')
  assert.equal(load.document.spaces.length, 1)
  assert.equal(load.document.spaces[0].planets.length, 1)
  // The route pointed at an instance that is not there, so it is dropped.
  assert.equal(load.document.spaces[0].routes.length, 0)
  assert.ok(load.issues.length > 0)
})

test('a storage that refuses to be written is reported', () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota exceeded')
    },
    removeItem: () => {},
  }
  const result = saveUniverse(storage, sample())
  assert.equal(result.ok, false)
  assert.match(result.error, /本地保存失败/)
})

test('a storage that cannot be read leaves the surface usable', () => {
  const storage = {
    getItem: () => {
      throw new Error('access denied')
    },
    setItem: () => {},
    removeItem: () => {},
  }
  const load = loadUniverse(storage)
  assert.equal(load.status, 'empty')
  assert.equal(load.document.spaces.length, 0)
  assert.match(load.issues[0].message, /无法读取本地存储/)
})

test('without a storage nothing is written and nothing is claimed', () => {
  const result = saveUniverse(null, sample())
  assert.equal(result.ok, false)
  assert.equal(loadUniverse(null).status, 'empty')
  assert.equal(loadUniverse(undefined).document.spaces.length, 0)
})

test('clearing removes the record', () => {
  const storage = fakeStorage()
  saveUniverse(storage, sample())
  clearUniverse(storage)
  assert.equal(storage.read(UNIVERSE_STORAGE_KEY), undefined)
  assert.equal(loadUniverse(storage).status, 'empty')
})
