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

test('a remembered place comes back, within what the content allows', () => {
  assert.equal(restoredScrollTop(undefined, 1000), null)
  assert.equal(restoredScrollTop({ top: 400, atBottom: true }, 1000), null,
    'a reader at the newest message stays there')
  assert.equal(restoredScrollTop({ top: 400, atBottom: false }, 1000), 400)
  assert.equal(restoredScrollTop({ top: 400, atBottom: false }, 100), 100,
    'the content may have shrunk since')
  assert.equal(restoredScrollTop({ top: -50, atBottom: false }, 1000), 0)
})
