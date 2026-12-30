import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

const { canTakeFocus, focusReturnTarget, focusTargetIn } = await loadDesktopModule('/src/floatingFocus.ts')
after(closeComponentServer)

// A panel that is rendered at the end of the document is not in the Tab
// order of the page that opened it. Two rules make it reachable: the focus
// goes into the panel when it opens, and it goes back to the control that
// opened it when the panel closes.
//
// The rules are the contract, so they are held here and not only in the
// component that uses them.

function element(overrides = {}) {
  return {
    tagName: 'BUTTON',
    disabled: false,
    type: undefined,
    attributes: {},
    focused: 0,
    getAttribute(name) {
      return name in this.attributes ? this.attributes[name] : null
    },
    focus() {
      this.focused += 1
    },
    ...overrides,
  }
}

function panel(children = []) {
  const nodes = children.slice()
  return {
    tagName: 'DIV',
    focused: 0,
    focus() {
      this.focused += 1
    },
    contains(node) {
      return nodes.includes(node)
    },
    querySelector(selector) {
      const wanted = /aria-selected="([^"]+)"/.exec(selector)
      if (wanted) {
        return nodes.find(node => node.attributes?.['aria-selected'] === wanted[1]) ?? null
      }
      return nodes[0] ?? null
    },
    querySelectorAll() {
      return nodes
    },
  }
}

test('the focus goes into the panel, on the element that should take it', () => {
  const preferred = element({ attributes: { 'aria-selected': 'true' } })
  const first = element()
  const open = panel([first, preferred])

  assert.equal(focusTargetIn(open, '[aria-selected="true"]'), preferred)
  // Without a preference the first control of the panel takes it.
  assert.equal(focusTargetIn(open), first)
  // A preference that matches nothing does not steal the focus.
  assert.equal(focusTargetIn(open, '[aria-selected="true"]'.replace('true', 'missing')), first)
})

test('a panel without a control takes the focus itself', () => {
  const empty = panel([])
  assert.equal(focusTargetIn(empty), empty)
})

test('the focus goes back to the opener only when it was still inside', () => {
  const anchor = element({ tagName: 'BUTTON' })
  const inside = element()
  const open = panel([inside])

  assert.equal(focusReturnTarget(open, inside, anchor), anchor)
  // The focus went somewhere else while the panel was open.
  assert.equal(focusReturnTarget(open, element(), anchor), null)
  // The panel was closed without a focus.
  assert.equal(focusReturnTarget(open, null, anchor), null)
  // There is no opener to go back to.
  assert.equal(focusReturnTarget(open, inside, null), null)
})

test('the rule of the focusable element is not written too loose', () => {
  // A form control and a link with a target take the focus on their own.
  assert.equal(canTakeFocus(element({ tagName: 'BUTTON' })), true)
  assert.equal(canTakeFocus(element({ tagName: 'INPUT', type: 'text' })), true)
  assert.equal(canTakeFocus(element({ tagName: 'SELECT' })), true)
  assert.equal(canTakeFocus(element({ tagName: 'TEXTAREA' })), true)
  assert.equal(canTakeFocus(element({ tagName: 'SUMMARY' })), true)
  assert.equal(canTakeFocus(element({ tagName: 'A', attributes: { href: '#x' } })), true)

  // A link without a target, a disabled control, a hidden input and a
  // plain element do not take the focus.
  assert.equal(canTakeFocus(element({ tagName: 'A' })), false)
  assert.equal(canTakeFocus(element({ tagName: 'BUTTON', disabled: true })), false)
  assert.equal(canTakeFocus(element({ tagName: 'INPUT', type: 'hidden' })), false)
  assert.equal(canTakeFocus(element({ tagName: 'DIV' })), false)
  assert.equal(canTakeFocus(element({ tagName: 'DIV', attributes: { tabindex: '-1' } })), false)
  assert.equal(canTakeFocus(null), false)

  // An element that says it takes the focus does.
  assert.equal(canTakeFocus(element({ tagName: 'DIV', attributes: { tabindex: '0' } })), true)
})
