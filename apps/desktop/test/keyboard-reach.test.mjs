import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { controlCounts, missingDeclarations } from '../scripts/ensure-focus-order.mjs'

// WKWebView - the engine the macOS app ships with - leaves a plain <button>
// or <a> out of the sequential focus order. Only the form controls and the
// elements that carry an explicit tab index are in it.
//
// The measurement is in the delivery evidence: on the session page the
// browser engine stopped at 36 buttons and the native engine stopped at
// none of them, and the only difference between the two pages was the tab
// index the buttons declare.
//
// So every interactive control of the app states its place in the order.
// A control that forgets it is unreachable by keyboard in the app the user
// actually runs, and that is a defect no later fix can undo quietly.

const srcDir = fileURLToPath(new URL('../src/', import.meta.url))

function sources(dir) {
  const found = []
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) found.push(...sources(full))
    else if (name.endsWith('.tsx')) found.push(full)
  }
  return found
}

const files = sources(srcDir)

test('every button and link of the app states its place in the focus order', () => {
  const missing = []
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    for (const item of missingDeclarations(source)) {
      const line = source.slice(0, item.index).split('\n').length
      missing.push(path.basename(file) + ':' + line + ' ' + item.kind)
    }
  }
  assert.deepEqual(
    missing,
    [],
    'these controls never join the keyboard order in WKWebView: ' + missing.join(', '),
  )
})

test('the rule of the focus order is not written too loose', () => {
  // The rule has to catch a control that relies on the default order of the
  // engine, and it has to leave a declared control alone.
  assert.equal(missingDeclarations('<button type="button">x</button>').length, 1)
  assert.equal(missingDeclarations('<button tabIndex={0} type="button">x</button>').length, 0)
  assert.equal(missingDeclarations('<a href="#x">x</a>').length, 1)
  assert.equal(missingDeclarations('<a tabIndex={0} href="#x">x</a>').length, 0)
  // A form control is in the order of the engine on its own.
  assert.equal(missingDeclarations('<input aria-label="x" />').length, 0)
  assert.equal(missingDeclarations('<summary>head</summary>').length, 0)
  // Where the declaration sits inside the tag does not matter to the engine.
  assert.equal(missingDeclarations('<button type="button" tabIndex={0}>x</button>').length, 0)
  assert.equal(missingDeclarations('<a href="#x" tabIndex={0}>x</a>').length, 0)
  // A negative tab index says the opposite: the Tab key skips that control.
  assert.equal(missingDeclarations('<button type="button" tabIndex={-1}>x</button>').length, 1)
  assert.equal(missingDeclarations('<a href="#x" tabIndex={-1}>x</a>').length, 1)
  // A control that declares nothing is still missing, arrow and all.
  assert.equal(missingDeclarations('<button type="button" onClick={() => x}>y</button>').length, 1)
  assert.equal(missingDeclarations('<button type="button" onClick={() => x} tabIndex={0}>y</button>').length, 0)
})

test('the declarations and the controls of the app add up', () => {
  // The same invariant, counted a second way: a control that is written
  // somewhere else - through a shared element, a spread of props or a
  // fragment - shows up as a difference between the two counts.
  let controls = 0
  let declared = 0
  for (const file of files) {
    const counts = controlCounts(readFileSync(file, 'utf8'))
    controls += counts.controls
    declared += counts.declared
  }
  assert.ok(controls > 200, 'the app has this many interactive controls: ' + controls)
  assert.equal(declared, controls, 'every control has to declare its place in the focus order')
})
