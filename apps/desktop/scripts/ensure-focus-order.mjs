// Every interactive control of the app states its place in the sequential
// focus order.
//
// WKWebView - the engine the macOS app ships with - leaves a plain <button>
// or <a> out of the focus order. Only the form controls and the elements
// that carry an explicit tab index are in it. The measurement is in the
// delivery evidence: on the session page the browser engine stops at 36
// buttons and the native engine stops at none of them.
//
//   node scripts/ensure-focus-order.mjs --check   # report, change nothing
//   node scripts/ensure-focus-order.mjs            # declare the missing ones
//
// The rule is the one the contract test holds, and the one the focus order
// of the app depends on: a control that relies on the default order of the
// engine works in the browser and disappears in the app.
//
// Where the declaration sits inside the tag does not matter to the engine.
// A control that declares it after its other attributes is in the focus
// order just the same, and it is reported as missing only when it declares
// nothing at all.

import { readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(here, '..', 'src')

// A control declares its place when it carries a tab index that keeps it in
// the order. A negative tab index says the opposite: the element is focusable
// by script, but the Tab key skips it.
const DECLARATION = /\btabIndex\s*=\s*\{\s*(-?\d+)\s*\}/
const ANY_TABINDEX = /\btabIndex\s*=/

/**
 * The end of an opening tag. A ">" inside an expression or a string belongs
 * to the expression, not to the tag.
 */
function tagEnd(source, from) {
  let quote = null
  let braces = 0
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '{') { braces += 1; continue }
    if (char === '}') { braces = Math.max(0, braces - 1); continue }
    if (char === '>' && braces === 0) return index
  }
  return -1
}

/** The opening tags of the controls of a source. */
function controlTags(source) {
  const found = []
  const opener = /<(button|a)(\s|>)/g
  let match
  while ((match = opener.exec(source))) {
    const name = match[1]
    const end = tagEnd(source, match.index + 1 + name.length)
    if (end === -1) break
    const attrs = source.slice(match.index + 1 + name.length, end)
    opener.lastIndex = end + 1
    // A link only counts when it goes somewhere.
    if (name === 'a' && !/\bhref\s*=/.test(attrs)) continue
    found.push({
      index: match.index,
      name,
      kind: name === 'a' ? 'link' : 'button',
      attrs,
    })
  }
  return found
}

/** Whether a control states its place in the sequential focus order. */
function declaresItsPlace(attrs) {
  const match = attrs.match(DECLARATION)
  return !!match && Number(match[1]) >= 0
}

/** The controls of a source that never join the focus order. */
export function missingDeclarations(source) {
  return controlTags(source)
    .filter(control => !declaresItsPlace(control.attrs))
    .map(control => ({ index: control.index, kind: control.kind }))
}

/** How many controls a source holds, and how many of them declare their place. */
export function controlCounts(source) {
  let controls = 0
  let declared = 0
  for (const control of controlTags(source)) {
    controls += 1
    if (declaresItsPlace(control.attrs)) declared += 1
  }
  return { controls, declared }
}

/** The same source with the missing places declared. */
export function declareFocusOrder(source) {
  const tags = controlTags(source)
  let added = 0
  let out = ''
  let cursor = 0
  for (const control of tags) {
    if (declaresItsPlace(control.attrs)) continue
    // A control that already carries a tab index keeps it: replacing a
    // deliberate "not a tab stop" is a decision for a person, not for a tool.
    if (ANY_TABINDEX.test(control.attrs)) continue
    out += source.slice(cursor, control.index) + '<' + control.name + ' tabIndex={0}'
    cursor = control.index + 1 + control.name.length
    added += 1
  }
  out += source.slice(cursor)
  return { source: out, added }
}

function sources(dir) {
  const found = []
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) found.push(...sources(full))
    else if (name.endsWith('.tsx')) found.push(full)
  }
  return found
}

/**
 * The command line part of the rule.
 *
 * It is only run when this file is the program that is started. A test that
 * imports the rule above must never change the source of the app: a rule
 * that repairs the code while it is being checked cannot be trusted to
 * report anything.
 */
export function run(argv = process.argv.slice(2)) {
  const check = argv.includes('--check')
  const srcIndex = argv.indexOf('--src')
  const dir = srcIndex === -1 ? srcDir : path.resolve(argv[srcIndex + 1] ?? srcDir)
  const files = sources(dir)
  const problems = []
  let added = 0

  for (const file of files) {
    const before = readFileSync(file, 'utf8')
    const missing = missingDeclarations(before)
    if (missing.length > 0) {
      for (const item of missing) {
        const line = before.slice(0, item.index).split('\n').length
        problems.push(path.relative(dir, file) + ':' + line + ' ' + item.kind)
      }
      if (!check) {
        const result = declareFocusOrder(before)
        writeFileSync(file, result.source)
        added += result.added
      }
    }
  }
  // What the repair could not fix: a control that deliberately sits outside
  // the order. A person decides that, not a tool.
  const unrepaired = []
  for (const file of files) {
    const after = readFileSync(file, 'utf8')
    for (const item of missingDeclarations(after)) {
      const line = after.slice(0, item.index).split('\n').length
      unrepaired.push(path.relative(dir, file) + ':' + line + ' ' + item.kind)
    }
  }
  return { problems, unrepaired, added, files: files.length }
}

function startedAsThisProgram() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(path.resolve(entry)) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return path.resolve(entry) === fileURLToPath(import.meta.url)
  }
}

if (startedAsThisProgram()) {
  const result = run()
  if (process.argv.includes('--check')) {
    if (result.problems.length > 0) {
      console.error('these controls never join the keyboard order in WKWebView:')
      for (const problem of result.problems) console.error('  ' + problem)
      process.exit(1)
    }
    console.log('every interactive control declares its place in the focus order')
  } else {
    if (result.unrepaired.length > 0) {
      console.error('declared ' + result.added + ' controls in ' + result.files + ' files')
      console.error('these controls still sit outside the keyboard order and need a decision:')
      for (const problem of result.unrepaired) console.error('  ' + problem)
      process.exit(1)
    }
    console.log('declared ' + result.added + ' controls in ' + result.files + ' files')
  }
}