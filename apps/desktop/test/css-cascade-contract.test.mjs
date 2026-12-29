// Cascade contract (Meridian Atelier). The sheets are read as they ship,
// so a rule that is shadowed by a later one fails here instead of quietly
// costing a second declaration and a second place to change.
//
// The rule the product keeps: inside one sheet and one at-rule context, a
// selector never states the same property twice with different values. A
// selector may appear in several rules as long as each rule owns different
// properties; that is how a base recipe and its refinement are written.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const srcDir = new URL('../src/', import.meta.url)
const sheets = readdirSync(srcDir).filter(name => name.endsWith('.css')).sort()

const splitTop = text => {
  const out = []
  let depth = 0
  let current = ''
  for (const character of text) {
    if (character === '(') depth += 1
    else if (character === ')') depth -= 1
    if (character === ',' && depth === 0) {
      out.push(current.trim())
      current = ''
    } else current += character
  }
  if (current.trim()) out.push(current.trim())
  return out
}

const normalise = text => text.replace(/"/g, "'").replace(/\s+/g, ' ').trim()

// A small CSS reader: comments are blanked so a comment never becomes part
// of a selector, and every style rule reports the at-rule context it sits in.
const readRules = text => {
  const blanked = text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
  const rules = []
  const stack = []
  const contexts = []
  let buffer = ''
  let index = 0
  while (index < blanked.length) {
    const character = blanked[index]
    if (character === '{') {
      const selector = buffer.replace(/\s+/g, ' ').trim()
      buffer = ''
      const atRule = selector.startsWith('@')
      stack.push(atRule)
      if (atRule) contexts.push(selector)
      else rules.push({ selector, selectors: splitTop(selector).map(normalise), context: contexts.join(' > '), body: [] })
      index += 1
    } else if (character === '}') {
      const atRule = stack.pop()
      if (atRule) contexts.pop()
      const open = rules.length - 1
      if (open >= 0 && rules[open].body.length === 0) rules[open].body.push(buffer.trim())
      buffer = ''
      index += 1
    } else {
      buffer += character
      index += 1
    }
  }
  return rules.map(rule => {
    const declarations = new Map()
    for (const declaration of rule.body.join(' ').split(';')) {
      const colon = declaration.indexOf(':')
      if (colon <= 0) continue
      const property = declaration.slice(0, colon).trim()
      const value = declaration.slice(colon + 1).trim()
      if (property && !declarations.has(property)) declarations.set(property, value)
    }
    return { ...rule, declarations }
  })
}

test('every shipped sheet is wired into the app, and the global sheets load in one order', () => {
  assert.ok(sheets.length >= 18, 'sheet count ' + sheets.length)
  const sources = readdirSync(srcDir)
    .filter(name => name.endsWith('.css') || name.endsWith('.ts') || name.endsWith('.tsx'))
    .map(name => readFileSync(new URL(name, srcDir), 'utf8'))
    .join('\n')
  for (const sheet of sheets) {
    const wired = sources.includes("'./" + sheet + "'") || sources.includes('"./' + sheet + '"')
    assert.ok(wired, 'a module or a sheet imports ' + sheet)
  }
  // The five global sheets set the shell itself: the harness must load them
  // in the shipped order, or a browser check would measure the old layout.
  const globals = ['design-tokens.css', 'styles.css', 'alpha2-narrow-window.css', 'workbench.css', 'patterns.css']
  const entry = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const harness = readFileSync(new URL('../harness/main.tsx', import.meta.url), 'utf8')
  const order = text => globals
    .map(sheet => ({ sheet, index: text.indexOf(sheet) }))
    .sort((a, b) => a.index - b.index)
    .map(item => item.sheet)
  const shipped = order(entry)
  assert.ok(shipped.length === globals.length && entry.includes(globals[0]), 'main.tsx loads the global sheets')
  assert.deepEqual(order(harness), shipped, 'the harness loads the global sheets in the shipped order')
})

test('no selector states the same property twice with different values', () => {
  const conflicts = []
  for (const sheet of sheets) {
    const text = readFileSync(new URL(sheet, srcDir), 'utf8')
    const seen = new Map()
    for (const rule of readRules(text)) {
      for (const selector of rule.selectors) {
        if (!selector || selector.startsWith('@')) continue
        const key = rule.context + '||' + selector
        if (!seen.has(key)) seen.set(key, new Map())
        const properties = seen.get(key)
        for (const [property, value] of rule.declarations) {
          if (properties.has(property) && properties.get(property) !== value) {
            conflicts.push(
              sheet + ' · ' + (rule.context ? '@' + rule.context + ' · ' : '') + selector +
              ' · ' + property + ': ' + properties.get(property) + ' then ' + value)
          }
          properties.set(property, value)
        }
      }
    }
  }
  assert.deepEqual(conflicts, [], 'shadowed declarations: ' + conflicts.join(' | '))
})

test('the theme colour scheme is owned by the token layer only', () => {
  const owners = []
  for (const sheet of sheets) {
    const text = readFileSync(new URL(sheet, srcDir), 'utf8')
    for (const rule of readRules(text)) {
      if (!rule.declarations.has('color-scheme')) continue
      owners.push(sheet + ' · ' + rule.selector)
    }
  }
  assert.deepEqual(owners.sort(), [
    'design-tokens.css · :root',
    "design-tokens.css · :root[data-theme='light']",
  ], 'color-scheme owners: ' + owners.join(' | '))
});
