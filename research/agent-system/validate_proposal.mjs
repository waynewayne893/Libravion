// Run against reviewed, locally pinned Build 320 TypeScript only. No product IPC.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const dir = resolve(process.argv[2], 'apps/desktop/src')
const pins = {
  'workflow/model.ts': '15a9b92436156ff6a2a6e842ef97026edcf0878e',
  'agentAccountModel.ts': '9b9ffa86cdd43f101c92a5b40a8b9f51cab8f46d'
}
for (const [file, pin] of Object.entries(pins)) {
  const data = readFileSync(resolve(dir, file))
  const blob = createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex')
  assert.equal(blob, pin, file)
}
const { issue } = await import(pathToFileURL(resolve(dir, 'workflow/model.ts')))
const { definition } = JSON.parse(readFileSync(process.argv[3], 'utf8'))
assert.equal(issue(definition), '')
assert.equal(definition.policy.maxAgentTurns, 0)
assert.equal(definition.policy.delegation, false)
const mutations = [
  d => { d.nodes[2].context = 'answer marker' },
  d => { d.nodes[2].dependsOn = ['produce'] },
  d => { d.nodes[1].agent = d.nodes[2].agent = 'codex' },
  d => { d.nodes[3].dependsOn = ['produce'] },
  d => { d.nodes[1].role = 'planner' },
  d => { d.nodes[2].links = ['worktree:extra'] }
]
if (definition.nodes.some(n => n.blindPeer)) {
  for (const change of mutations) {
    const bad = structuredClone(definition)
    change(bad)
    assert.ok(issue(bad), 'expected UI rejection')
  }
  console.log('paired draft accepted, six invalid variants rejected')
} else {
  console.log('single draft accepted')
}
