// Standalone V8 regression, run with node --expose-gc. Keep the string
// references used by a renderer, never a history of source inputs or ASTs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(typeof global.gc, 'function', 'run this probe with --expose-gc')
const before = process.argv[2]
const parser = 'apps/desktop/src/markdownParser.ts'
if (before) {
  const sha = 'c284e4a36b978a9c2d117404fba74f43fbcfd808'
  assert.deepEqual(readFileSync(join(before, parser)), execFileSync('git', ['show', sha + ':' + parser]))
}
const md = await import(before ? pathToFileURL(join(before, parser)).href : '../../src/markdownParser.ts')

function leaves(block) {
  return block.children.map(leaf => {
    assert.equal(leaf.kind, 'text')
    return leaf.value
  })
}
function stream(count) {
  let source = ''
  let prior
  const saved = []
  for (let n = 0; n < count; n++) {
    source += '合成段落 ' + n + ' · Each new block has its own line of text with numbers and distinct content.\n\n'
    const { cursor, reused, suffix } = md.markdownTail(source, prior)
    saved.length = reused
    for (const block of suffix) saved.push(leaves(block))
    prior = cursor
  }
  return { source, saved }
}
function heap() {
  global.gc()
  global.gc()
  return process.memoryUsage().heapUsed
}
stream(16)
const start = heap()
const { source, saved } = stream(880)
const bytes = heap() - start
assert.equal(saved.length, 880)
assert.deepEqual(saved, md.parseMarkdown(source).map(leaves))
console.log(JSON.stringify({ version: before ? 'P2' : 'candidate', blocks: saved.length, utf16: source.length, bytes }))
// A short regression probe with ample headroom for legitimate live text and
// VM noise. Only the four-process Mac test determines the desktop budget.
if (!before) assert.ok(bytes < 16 * 1024 * 1024, 'old growing source strings are still retained')
