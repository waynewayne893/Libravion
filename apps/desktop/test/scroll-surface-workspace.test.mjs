import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { loadDesktopModule } from './componentHarness.mjs'

// The scroll surfaces of the workspace (LIBRAVION-VISUAL-001, the workspace
// scroll round).
//
// In the engine the macOS app ships with, the Tab key reaches the form
// controls and the elements that carry a tabindex of their own. A button is
// neither: with the platform setting for full keyboard access off, no button
// of the shell is in the Tab order. A scroll container that holds nothing but
// buttons is therefore out of reach, and the user cannot read what is below
// the fold.
//
// Two surfaces were in that state: the workspace page, which carries the
// account and the diagnostics panels, and the body of the quota dialog.

const { overflowsVertically, overflowsEitherWay, pageScrollProps } = await loadDesktopModule('/src/useOverflowFocus.ts')

test('a box that overflows downwards is a scroll, a box that fits is not', () => {
  assert.equal(overflowsVertically({ scrollHeight: 900, clientHeight: 480 }), true)
  assert.equal(overflowsVertically({ scrollHeight: 480, clientHeight: 480 }), false)
  // One pixel of slack, so a rounding difference is not a scroll.
  assert.equal(overflowsVertically({ scrollHeight: 481, clientHeight: 480 }), false)
  assert.equal(overflowsVertically({ scrollHeight: 482, clientHeight: 480 }), true)
})

test('a surface that overflows in either direction is a scroll surface', () => {
  assert.equal(overflowsEitherWay({ scrollWidth: 480, clientWidth: 480, scrollHeight: 900, clientHeight: 480 }), true)
  assert.equal(overflowsEitherWay({ scrollWidth: 900, clientWidth: 480, scrollHeight: 480, clientHeight: 480 }), true)
  assert.equal(overflowsEitherWay({ scrollWidth: 480, clientWidth: 480, scrollHeight: 480, clientHeight: 480 }), false)
  // One pixel of slack, on both axes.
  assert.equal(overflowsEitherWay({ scrollWidth: 481, clientWidth: 480, scrollHeight: 480, clientHeight: 480 }), false)
  assert.equal(overflowsEitherWay({ scrollWidth: 480, clientWidth: 480, scrollHeight: 481, clientHeight: 480 }), false)
})

test('a page that scrolls takes the focus and says what it is', () => {
  const props = pageScrollProps(true, '工作区内容')
  assert.equal(props.tabIndex, 0, 'the page takes the focus')
  assert.equal(props['aria-label'], '工作区内容', 'the page says what it is')
})

test('a page that fits keeps the focus target it had', () => {
  const props = pageScrollProps(false, '工作区内容')
  assert.equal(props.tabIndex, -1, 'the page is no tab stop while it fits')
  assert.equal(props['aria-label'], '工作区内容', 'the page still says what it is')
})

test('the workspace page uses the scroll contract', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/Alpha2App.tsx', import.meta.url)), 'utf8',
  )
  assert.match(source, /useScrollSurface\(/, 'the page measures its own overflow')
  assert.match(source, /<main className="alpha2-content"[\s\S]{0,200}pageScrollProps\(/,
    'the page carries the focus contract')
})

test('the body of the quota dialog carries the focus contract', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/QuotaCenter.tsx', import.meta.url)), 'utf8',
  )
  assert.match(source, /quota-body[\s\S]{0,240}pageScrollProps\(/,
    'the quota body carries the focus contract')
  assert.match(source, /quota-body[\s\S]{0,240}role="region"/,
    'the quota body is a region of its own')
})

test('the task log of the engineering panel carries the focus contract', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/EngineeringWorkbench.tsx', import.meta.url)), 'utf8',
  )
  assert.match(source, /eng-scroll[\s\S]{0,200}pageScrollProps\(/,
    'the task log carries the focus contract')
  const css = readFileSync(
    fileURLToPath(new URL('../src/engineering.css', import.meta.url)), 'utf8',
  )
  assert.match(css, /\.eng-scroll:focus-visible[\s\S]{0,160}outline-offset:\s*-2px/,
    'the task log draws its ring inside')
})

test('a card row that holds a long text can shrink', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../src/alpha2.css', import.meta.url)), 'utf8',
  )
  assert.match(css, /\.alpha2-card-row > \*\s*\{[^}]*min-width:\s*0/,
    'the text block of a card row may shrink, or the row grows out of the card')
  assert.match(css, /\.alpha2-card-row :is\(strong, small, p\)[^}]*overflow-wrap:\s*anywhere/,
    'the text of a card row may break')
})

test('the focus ring of both scroll surfaces is drawn inside', () => {
  const alpha2 = readFileSync(
    fileURLToPath(new URL('../src/alpha2.css', import.meta.url)), 'utf8',
  )
  assert.match(alpha2, /\.alpha2-content:focus-visible[\s\S]{0,160}outline-offset:\s*-2px/,
    'the workspace page draws its ring inside')
  const quota = readFileSync(
    fileURLToPath(new URL('../src/quota.css', import.meta.url)), 'utf8',
  )
  assert.match(quota, /\.quota-body:focus-visible[\s\S]{0,160}outline-offset:\s*-2px/,
    'the quota body draws its ring inside')
})
