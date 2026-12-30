// The delivery record, checked against the branch.
//
// The record is what a reviewer reads before merging. A record that has
// drifted from the branch is worse than no record. This script reads the
// record and the branch and compares them.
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
const recordPath = join(repoRoot, 'LIBRAVION-NEXT-VERSION-UX-DELIVERY.md')
const evidenceDir = join(repoRoot, 'docs/delivery/evidence/next-version-471')
const BASE = 'f7721963'

const record = readFileSync(recordPath, 'utf8')
const git = (...args) => execFileSync('bash', ['-lc', 'git ' + args.map(a => "'" + a.replace(/'/g, "'\\''") + "'").join(' ')], { cwd: repoRoot, encoding: 'utf8' }).trim()

// 1. every commit that changes the product or its tests is named in the
// record. The record's own commits — the documentation and the gates that
// keep it true — are the only ones it leaves out.
const commits = git('log', '--format=%h %s', BASE + '..HEAD').split('\n').filter(Boolean)
const product = git('log', '--format=%h', BASE + '..HEAD', '--', 'apps/desktop/src', 'apps/desktop/test').split('\n').filter(Boolean)
const listed = new Set([...record.matchAll(/`([0-9a-f]{7,40})`/g)].map(match => match[1].slice(0, 7)))
const unnamed = product.filter(sha => !listed.has(sha))
assert.deepEqual(unnamed, [], 'every product commit is named in the record')

// 2. every commit the record names is on this branch. The record also
// names trees, and commits that predate the base; a commit must be an
// ancestor of the head, a tree is simply a tree.
const ghosts = []
for (const sha of listed) {
  let kind = ''
  try {
    kind = git('cat-file', '-t', sha)
  } catch {
    ghosts.push(sha + ' is not in this repository')
    continue
  }
  if (kind !== 'commit') continue
  if (git('merge-base', '--is-ancestor', sha, 'HEAD') !== '') ghosts.push(sha + ' is not on this branch')
}
assert.deepEqual(ghosts, [], 'the record names commits that are not on this branch')

// 3. the screenshots the record names are exactly the ones it shipped
const named = [...new Set([...record.matchAll(/`([0-9]{2}-[a-z0-9-]+\.png)`/g)].map(match => match[1]))]
const shipped = readdirSync(evidenceDir).filter(name => /^[0-9]{2}-.*\.png$/.test(name))
assert.deepEqual(named.slice().sort(), shipped.slice().sort(), 'the record and the evidence directory name the same screenshots')

// 4. the count the record claims is the count it shipped
const claimed = record.match(/已入库 (\d+) 张/)
assert.ok(claimed, 'the record says how many screenshots it shipped')
assert.equal(Number(claimed[1]), shipped.length, 'the record counts the screenshots it shipped')

// 5. every gate the record lists is really there
const gates = [...new Set([...record.matchAll(/harness\/[\w.-]+\.mjs/g)].map(match => match[0]))]
const missing = gates.filter(gate => !existsSync(join(desktopRoot, gate)))
assert.deepEqual(missing, [], 'the record lists gates that are not there')

console.log('delivery record: ' + BASE + ' → ' + git('rev-parse', 'HEAD').slice(0, 7) + ', ' +
  commits.length + ' commits, ' + shipped.length + ' screenshots, ' + gates.length + ' gates — the record and the branch agree')
