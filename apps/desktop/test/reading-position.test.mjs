import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule } from './componentHarness.mjs'

// The place of a reader is kept in the browser's storage, so the module is
// given a storage to write to. It stands in for the storage of a browser
// that was closed and opened again.
const store = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  writable: true,
  value: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: key => { store.delete(key) },
    clear: () => store.clear(),
    key: index => [...store.keys()][index] ?? null,
    get length() { return store.size },
  },
})

const {
  readingAnchor,
  scrollTopForAnchor,
  rememberReadingPosition,
  readingPosition,
  flushReadingPosition,
  clearReadingPositionMemory,
} = await loadDesktopModule('/src/readingPosition.ts')

test('the anchor is the message at the top of the reading surface', () => {
  const rows = [{ id: 'a', top: 24 }, { id: 'b', top: 400 }, { id: 'c', top: 900 }]
  assert.deepEqual(readingAnchor(rows, 420), { anchorId: 'b', offset: 20 })
  assert.deepEqual(readingAnchor(rows, 24), { anchorId: 'a', offset: 0 })
  // Above the first message there is nothing to anchor to but the first one.
  assert.deepEqual(readingAnchor(rows, 0), { anchorId: 'a', offset: -24 })
  assert.equal(readingAnchor([], 100), null)
})

test('older history loaded above does not move the reader', () => {
  // The place is a message, not a distance. Two older messages arriving above
  // push everything down by 260 pixels; the reader has to go down with them,
  // or the message they were reading slides out of view.
  const rows = [{ id: 'b', top: 400 }, { id: 'c', top: 900 }]
  const anchor = readingAnchor(rows, 450)
  assert.deepEqual(anchor, { anchorId: 'b', offset: 50 })
  const position = { anchorId: anchor.anchorId, offset: anchor.offset, top: 450, atBottom: false }

  const after = [{ id: 'x', top: 0 }, { id: 'y', top: 120 }, { id: 'b', top: 660 }, { id: 'c', top: 1160 }]
  const restored = scrollTopForAnchor(position, after, 1400)
  const row = after.find(item => item.id === 'b')
  assert.equal(restored - row.top, position.offset,
    'the same message is at the top, at the same depth into it')
  assert.notEqual(restored, position.top,
    'the distance alone would have left the reader 260 pixels above the message')
})

test('a message that is gone falls back to the remembered distance', () => {
  const position = { anchorId: 'gone', offset: 50, top: 450, atBottom: false }
  assert.equal(scrollTopForAnchor(position, [{ id: 'c', top: 900 }], 1000), 450)
  assert.equal(scrollTopForAnchor(position, [], 1000), 450)
})

test('a reader at the newest message stays there', () => {
  assert.equal(scrollTopForAnchor(undefined, [], 1000), null)
  assert.equal(scrollTopForAnchor({ anchorId: 'c', offset: 0, top: 900, atBottom: true }, [], 1000), null,
    'a reader at the newest message stays there')
})

test('a remembered place comes back, within what the content allows', () => {
  const position = { anchorId: 'b', offset: 50, top: 450, atBottom: false }
  assert.equal(scrollTopForAnchor(position, [{ id: 'b', top: 400 }], 1000), 450)
  assert.equal(scrollTopForAnchor(position, [{ id: 'b', top: 400 }], 100), 100,
    'the content may have shrunk since')
})

test('a reading place is remembered per session', () => {
  clearReadingPositionMemory()
  rememberReadingPosition('session-a', { anchorId: 'm1', offset: 12, top: 300, atBottom: false })
  assert.deepEqual(readingPosition('session-a'), { anchorId: 'm1', offset: 12, top: 300, atBottom: false })
  assert.equal(readingPosition('session-b'), undefined)
})

test('without a session identity nothing is remembered', () => {
  rememberReadingPosition('', { anchorId: 'm1', offset: 12, top: 300, atBottom: false })
  assert.equal(readingPosition(''), undefined)
})

test('the place survives the application being closed', () => {
  clearReadingPositionMemory()
  rememberReadingPosition('session-restart', { anchorId: 'm7', offset: 40, top: 900, atBottom: false })
  flushReadingPosition('session-restart')
  // The process ends: the memory of the run is gone, the storage keeps the
  // place, and the next run reads it back.
  clearReadingPositionMemory()
  assert.deepEqual(readingPosition('session-restart'),
    { anchorId: 'm7', offset: 40, top: 900, atBottom: false })
})

test('a reader at the newest message is kept at once', () => {
  clearReadingPositionMemory()
  rememberReadingPosition('session-bottom', { anchorId: 'm2', offset: 0, top: 900, atBottom: true })
  clearReadingPositionMemory()
  assert.deepEqual(readingPosition('session-bottom'),
    { anchorId: 'm2', offset: 0, top: 900, atBottom: true },
    'the state of a reader at the end is written without waiting')
})

test('only the last sessions are kept', () => {
  for (let index = 0; index < 45; index += 1) {
    rememberReadingPosition('session-' + index, { anchorId: 'm' + index, offset: 0, top: index, atBottom: false })
    flushReadingPosition('session-' + index)
  }
  clearReadingPositionMemory()
  assert.equal(readingPosition('session-0'), undefined, 'the oldest session is dropped')
  assert.deepEqual(readingPosition('session-44'), { anchorId: 'm44', offset: 0, top: 44, atBottom: false })
})
