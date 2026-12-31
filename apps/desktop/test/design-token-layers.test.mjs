import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The sheets used to declare the same short name in more than one file, and
// the brand names were a third spelling of the same tokens. This gate keeps
// the layers from drifting apart again.
const src = fileURLToPath(new URL('../src/', import.meta.url))

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (name.endsWith('.css')) out.push(full)
  }
  return out
}

function declarations() {
  const found = new Map()
  for (const file of walk(src)) {
    const name = file.split('/').pop()
    let selector = ''
    let block = 0
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      if (block === 0 && trimmed.includes('{')) {
        selector = trimmed.replace('{', '').trim()
        block = 1
        continue
      }
      if (trimmed === '}') { block = 0; selector = ''; continue }
      const match = trimmed.match(/^(--[a-z0-9-]+)\s*:\s*(.+);$/i)
      if (!match) continue
      if (!found.has(match[1])) found.set(match[1], [])
      found.get(match[1]).push({ file: name, selector, value: match[2].replace(/\s+/g, ' ') })
    }
  }
  return found
}

const tokens = declarations()

test('a token is never declared at the root in two different files', () => {
  const drift = []
  for (const [name, list] of tokens) {
    const roots = list.filter(entry => entry.selector === ':root' || entry.selector.startsWith(':root['))
    const files = new Set(roots.map(entry => entry.file))
    if (files.size > 1) drift.push(name + ' -> ' + roots.map(entry => entry.file).join(', '))
  }
  assert.deepEqual(drift, [], 'the same token is declared in two sheets')
})

test('no token points at itself', () => {
  const broken = []
  for (const [name, list] of tokens) {
    for (const entry of list) {
      if (entry.value.includes('var(' + name + ')')) broken.push(name + ' in ' + entry.file)
    }
  }
  assert.deepEqual(broken, [])
})

test('an alias that names a step resolves to the same step', () => {
  const mismatched = []
  for (const [name, list] of tokens) {
    const step = name.match(/-(sm|md|lg|xl)$/)
    if (!step) continue
    for (const entry of list) {
      const target = entry.value.match(/^var\((--[a-z0-9-]+)\)$/i)
      if (!target) continue
      if (!target[1].endsWith('-' + step[1])) {
        mismatched.push(name + ' -> ' + target[1] + ' in ' + entry.file)
      }
    }
  }
  assert.deepEqual(mismatched, [], 'a short name resolves to a different step')
})

test('every alias points at a token that exists', () => {
  const missing = []
  for (const [name, list] of tokens) {
    for (const entry of list) {
      for (const target of entry.value.matchAll(/var\((--[a-z0-9-]+)/gi)) {
        if (!tokens.has(target[1])) missing.push(name + ' -> ' + target[1] + ' in ' + entry.file)
      }
    }
  }
  assert.deepEqual(missing, [])
})

test('the alias layer is declared in one file only', () => {
  // The short names live in aliases.css. A sheet that declares one of them
  // again would let the two drift apart, which is how the drift started.
  const layer = declarations()
  const shared = new Set()
  for (const [name, list] of layer) {
    if (!list.some(entry => entry.file === 'aliases.css')) continue
    shared.add(name)
  }
  const spread = []
  for (const name of shared) {
    const elsewhere = tokens.get(name).filter(entry => entry.file !== 'aliases.css'
      && (entry.selector === ':root' || entry.selector.startsWith(':root[')))
    if (elsewhere.length) spread.push(name + ' -> ' + elsewhere.map(entry => entry.file).join(', '))
  }
  assert.deepEqual(spread, [], 'the alias layer is declared outside aliases.css')
  assert.ok(shared.has('--bg') && shared.has('--ink') && shared.has('--line'),
    'the alias layer still carries the names the sheets use')
})
