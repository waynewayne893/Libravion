import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

// The inbox is a plain element with role="dialog". The browser does not keep
// the focus inside such an element, so the rule lives in one place and is
// tested here: the keyboard may not reach the page behind the overlay.
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
}

const { nextOverlayTarget, trapOverlayFocus } = await loadDesktopModule('/src/overlayFocus.ts')
after(closeComponentServer)

function control(name) {
  return {
    name,
    focused: 0,
    focus() { this.focused += 1 },
    hasAttribute() { return false },
    getAttribute() { return null },
    getClientRects() { return [{}] },
  }
}

function overlay(children) {
  return {
    focused: 0,
    focus() { this.focused += 1 },
    querySelectorAll() { return children },
  }
}

test('the overlay wraps the focus at both ends of its own order', () => {
  const first = control('first')
  const last = control('last')
  const targets = [first, last]
  assert.equal(nextOverlayTarget(targets, last, false), first, 'Tab on the last control returns to the first')
  assert.equal(nextOverlayTarget(targets, first, true), last, 'Shift+Tab on the first control returns to the last')
  assert.equal(nextOverlayTarget(targets, first, false), null, 'the browser moves the focus inside the overlay')
  assert.equal(nextOverlayTarget(targets, last, true), null)
})

test('a focus outside the overlay is pulled back to its own controls', () => {
  const first = control('first')
  const last = control('last')
  const outside = control('outside')
  assert.equal(nextOverlayTarget([first, last], outside, false), first)
  assert.equal(nextOverlayTarget([first, last], outside, true), last)
  assert.equal(nextOverlayTarget([first, last], null, false), first)
})

test('Tab inside the overlay never reaches the page behind it', () => {
  const first = control('first')
  const last = control('last')
  const container = overlay([first, last])
  globalThis.document.activeElement = last
  let prevented = 0
  const handled = trapOverlayFocus(container, {
    key: 'Tab', shiftKey: false, preventDefault() { prevented += 1 },
  })
  assert.equal(handled, true)
  assert.equal(prevented, 1, 'the browser must not move the focus on its own')
  assert.equal(first.focused, 1)
  assert.equal(last.focused, 0)
  globalThis.document.activeElement = first
  trapOverlayFocus(container, { key: 'Tab', shiftKey: true, preventDefault() {} })
  assert.equal(last.focused, 1, 'Shift+Tab wraps to the last control')
})

test('an overlay without a reachable control keeps the focus on itself', () => {
  const container = overlay([])
  let prevented = 0
  const handled = trapOverlayFocus(container, { key: 'Tab', preventDefault() { prevented += 1 } })
  assert.equal(handled, true)
  assert.equal(prevented, 1)
  assert.equal(container.focused, 1)
})

test('keys other than Tab are left to the overlay', () => {
  const container = overlay([control('first')])
  const handled = trapOverlayFocus(container, {
    key: 'Escape',
    preventDefault() { throw new Error('Escape must not be swallowed here') },
  })
  assert.equal(handled, false)
})
