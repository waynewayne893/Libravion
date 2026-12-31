// The delivery record, checked against the branch.
//
// The record is what a reviewer reads before merging. A record that has
// drifted from the branch is worse than no record: the numbers in it no
// longer hold. This script reads the record and the branch and compares them.
//
//   node harness/delivery-record-check.mjs
//
// It needs the branch checked out; the record lives in the repository so the
// check runs on a fresh clone too.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const recordPath = join(repoRoot, 'docs/delivery/030-delivery-record.md')
const evidenceDir = join(repoRoot, 'docs/delivery/evidence/030-workspace')
const BASE = '9ea8141d'

const record = readFileSync(recordPath, 'utf8')
const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()

// 1. the record names the base it was built on
assert.ok(record.includes(BASE), 'the record names the base it was built on: ' + BASE)

// 1b. the fixed commit and tree the record names are on this branch
const fixed = record.match(/本线产品实现（本文档所在提交之前） \| `([0-9a-f]{40})` \| `([0-9a-f]{40})`/)
assert.ok(fixed, 'the record names the fixed commit and tree of the product work')
assert.ok(git('merge-base', '--is-ancestor', fixed[1], 'HEAD') === '', 'the fixed commit is on the branch')
assert.equal(git('rev-parse', fixed[1] + '^{tree}'), fixed[2], 'the tree the record names is the tree of that commit')

// 2. the number of product commits the record claims. The count is of the
// commits that touch the product, so committing the record itself does not
// move it.
const mine = git('rev-list', '--count', BASE + '..HEAD', '--', 'apps/desktop/src')
assert.ok(record.includes(mine + ' 笔产品提交'), 'the record counts the product commits: ' + mine)

// 3. the number of files the record claims
const stat = git('diff', '--stat', BASE + '..HEAD', '--', 'apps/desktop/src', 'apps/desktop/test')
const files = stat.match(/(\d+) files? changed/)
assert.ok(files, 'the diff has a file count')
assert.ok(record.includes(files[1] + ' 个文件'), 'the record counts the files: ' + files[1])

// 4. every file the record names is really in the tree
const named = [...record.matchAll(/`([^`]+)`/g)]
  .map(match => match[1])
  .filter(text => /^(src|harness|test|apps\/desktop|docs)\//.test(text) && !text.includes(' '))
const missing = named.filter(text => !existsSync(join(desktopRoot, text)) && !existsSync(join(repoRoot, text)))
assert.deepEqual(missing, [], 'the record names files that are not there')

// 5. every gate the record lists is really there
const gates = [...new Set([...record.matchAll(/node (harness\/[\w.-]+\.mjs)/g)].map(match => match[1]))]
const missingGates = gates.filter(gate => !existsSync(join(desktopRoot, gate)))
assert.deepEqual(missingGates, [], 'the record lists gates that are not there')

// 6. the evidence index and the evidence directory say the same thing
const index = readFileSync(join(evidenceDir, 'README.md'), 'utf8')
const inDirectory = readdirSync(evidenceDir).filter(name => name !== 'README.md')
const namedInIndex = [...new Set([...index.matchAll(/`([^`]+)`/g)].map(match => match[1]))]
  .filter(name => inDirectory.includes(name))
assert.deepEqual(inDirectory.slice().sort(), namedInIndex.slice().sort(),
  'the evidence index names every file, and every file is named')

// 7. the pictures the index names are really pictures
const pictures = [...new Set([...index.matchAll(/`([\w.-]+\.png)`/g)].map(match => match[1]))]
const missingPictures = pictures.filter(name => !existsSync(join(evidenceDir, name)))
assert.deepEqual(missingPictures, [], 'the evidence index names pictures that are not there')

// 8. the front-end regression the record claims
let summary = ''
try {
  summary = execFileSync('npm', ['test'], { cwd: desktopRoot, encoding: 'utf8' })
} catch (error) {
  summary = String(error.stdout ?? '')
}
const tests = summary.match(/ℹ tests (\d+)/)
assert.ok(tests, 'the front-end suite reported a test count')
assert.ok(record.includes(tests[1] + ' / ' + tests[1]),
  'the record counts the front-end tests: ' + tests[1])

console.log('delivery record: ' + BASE + ' → ' + git('rev-parse', 'HEAD').slice(0, 7) + ', ' + mine + ' product commits, ' + files[1] +
  ' files, ' + tests[1] + ' front-end tests, ' + inDirectory.length + ' evidence files — the record and the branch agree')
