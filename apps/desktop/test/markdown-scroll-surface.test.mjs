import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { loadDesktopModule } from './componentHarness.mjs'

// The reading surface of an answer (LIBRAVION-VISUAL-001, the scroll-surface
// round).
//
// A code block that is wider than its box, and a table that is wider than
// its box, are scroll surfaces. In the engine the macOS app ships with, a
// scroll container without focusable children is left out of the Tab order,
// so the rest of a long code line could not be read with the keyboard at
// all. Both surfaces therefore carry the focus and a name of their own,
// but only while they overflow: a tab stop that does nothing is noise.

const { overflowsHorizontally, scrollSurfaceProps } = await loadDesktopModule('/src/useOverflowFocus.ts')

test('a box that overflows sideways is focusable, a box that fits is not', () => {
  assert.equal(overflowsHorizontally({ scrollWidth: 900, clientWidth: 480 }), true)
  assert.equal(overflowsHorizontally({ scrollWidth: 480, clientWidth: 480 }), false)
  // One pixel of slack, so a rounding difference is not a scroll.
  assert.equal(overflowsHorizontally({ scrollWidth: 481, clientWidth: 480 }), false)
  assert.equal(overflowsHorizontally({ scrollWidth: 482, clientWidth: 480 }), true)
})

test('a scroll surface that overflows carries the focus and a name', () => {
  const props = scrollSurfaceProps(true, '代码块（ts）')
  assert.equal(props.tabIndex, 0, 'the surface takes the focus')
  assert.equal(props.role, 'group', 'the surface is a group')
  assert.equal(props['aria-label'], '代码块（ts）', 'the surface says what it is')
})

test('a scroll surface that fits adds no stop to the Tab order', () => {
  const props = scrollSurfaceProps(false, '代码块（ts）')
  assert.equal(props.tabIndex, undefined, 'no tab stop')
  assert.equal(props.role, undefined, 'no role')
  assert.equal(props['aria-label'], undefined, 'no name')
})

test('the code block and the table use the focus contract', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/Markdown.tsx', import.meta.url)), 'utf8',
  )
  assert.match(source, /lr-md-pre[\s\S]{0,200}scrollSurfaceProps\(/,
    'the code block carries the focus contract')
  assert.match(source, /lr-md-tablewrap[\s\S]{0,200}scrollSurfaceProps\(/,
    'the table wrapper carries the focus contract')
})

test('the focus ring of both scroll surfaces is drawn', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../src/markdown.css', import.meta.url)), 'utf8',
  )
  for (const selector of ['.lr-md-pre', '.lr-md-tablewrap']) {
    assert.match(css, new RegExp(selector.replace('.', '\\.') + ':focus-visible'))
  }
  assert.match(css, /:focus-visible[\s\S]*?outline-offset:\s*-2px/)
})
