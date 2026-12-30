// The focus order rule is imported by the contract test. Importing a rule
// must never change the source of the app: a checker that repairs the code
// while it is checking it can report anything at all.
//
//   node --test test/focus-order-cli.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const script = fileURLToPath(new URL('../scripts/ensure-focus-order.mjs', import.meta.url))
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

function digest(dir) {
  const map = {}
  for (const file of sources(dir)) {
    map[path.relative(dir, file)] = createHash('sha256').update(readFileSync(file)).digest('hex')
  }
  return map
}

test('importing the rule never changes the source of the app', () => {
  const before = digest(srcDir)
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', 'import ' + JSON.stringify(pathToFileURL(script).href)],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(digest(srcDir), before, 'importing the rule must not write to the app')
})

function tempSource(content) {
  const dir = mkdtempSync(path.join(tmpdir(), 'lv-focus-order-'))
  mkdirSync(path.join(dir, 'nested'), { recursive: true })
  const file = path.join(dir, 'nested', 'Widget.tsx')
  writeFileSync(file, content)
  return { dir, file }
}

test('the command reports a control that never joins the keyboard order', () => {
  const { dir, file } = tempSource('export const Widget = () => <button type="button">x</button>\n')
  const before = readFileSync(file, 'utf8')
  const result = spawnSync(process.execPath, [script, '--check', '--src', dir], { encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /never join the keyboard order/)
  assert.equal(readFileSync(file, 'utf8'), before, 'the report must not change the file')
})

test('a control that is deliberately not a tab stop is reported and not rewritten', () => {
  const source = 'export const Widget = () => <button type="button" tabIndex={-1}>x</button>\n'
  const { dir, file } = tempSource(source)
  const reported = spawnSync(process.execPath, [script, '--check', '--src', dir], { encoding: 'utf8' })
  assert.equal(reported.status, 1)
  assert.match(reported.stderr, /never join the keyboard order/)
  const repaired = spawnSync(process.execPath, [script, '--src', dir], { encoding: 'utf8' })
  assert.equal(repaired.status, 1)
  assert.match(repaired.stderr, /still sit outside the keyboard order/)
  assert.match(readFileSync(file, 'utf8'), /tabIndex=\{-1\}/)
  assert.doesNotMatch(readFileSync(file, 'utf8'), /tabIndex=\{-1\}[^>]*tabIndex=/)
})

test('the command declares the missing places and then reports none', () => {
  const { dir, file } = tempSource('export const Widget = () => <button type="button">x</button>\n')
  const written = spawnSync(process.execPath, [script, '--src', dir], { encoding: 'utf8' })
  assert.equal(written.status, 0)
  assert.match(written.stdout, /declared 1 controls/)
  assert.match(readFileSync(file, 'utf8'), /<button tabIndex=\{0\}/)
  const checked = spawnSync(process.execPath, [script, '--check', '--src', dir], { encoding: 'utf8' })
  assert.equal(checked.status, 0)
  assert.match(checked.stdout, /every interactive control declares its place/)
})