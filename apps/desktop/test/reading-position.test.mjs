import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule } from './componentHarness.mjs'

const { rememberReadingPosition, readingPosition, restoredScrollTop } =
  await loadDesktopModule('/src/UnifiedSessionView.tsx')

test('a reading position is remembered per session', () => {
  rememberReadingPosition('session-a', 1200, false)
  assert.deepEqual(readingPosition('session-a'), { top: 1200, atBottom: false })
  assert.equal(readingPosition('session-b'), undefined)
})

test('without a session identity nothing is remembered', () => {
  rememberReadingPosition('', 500, false)
  assert.equal(readingPosition(''), undefined)
})

test('the position is a distance, so older history loaded above moves the reader', () => {
  // Pinned on purpose. The position is a distance, not an anchor: when older
  // messages arrive above, the reader ends up that much further down. An
  // anchor by message id is the fix, and it needs the message rows to carry
  // a stable id, which they do not carry today.
  const remembered = { top: 400, atBottom: false }
  assert.equal(restoredScrollTop(remembered, 1000), 400)
  assert.equal(restoredScrollTop(remembered, 1400), 400)
})

test('a remembered place comes back, within what the content allows', () => {
  assert.equal(restoredScrollTop(undefined, 1000), null)
  assert.equal(restoredScrollTop({ top: 400, atBottom: true }, 1000), null,
    'a reader at the newest message stays there')
  assert.equal(restoredScrollTop({ top: 400, atBottom: false }, 1000), 400)
  assert.equal(restoredScrollTop({ top: 400, atBottom: false }, 100), 100,
    'the content may have shrunk since')
  assert.equal(restoredScrollTop({ top: -50, atBottom: false }, 1000), 0)
})
