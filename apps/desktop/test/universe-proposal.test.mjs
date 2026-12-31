// A proposal: the shape an agent suggests, before a human confirms it.
//
// The proposal is a plan, never a run. It is read, edited by the human and
// only then does it become a template.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  builtinConstellations,
  constellationToSpace,
  parseConstellationProposal,
  proposalToTemplate,
} from '../src/universe/templates.ts'
import { emptyCounters } from '../src/universe/model.ts'

test('the built in constellations cover the scenes the product names', () => {
  const names = builtinConstellations().map((template) => template.name)
  for (const expected of ['软件交付链', '金融研究', '数学研究', '学术研究', '内容创作']) {
    assert.ok(names.includes(expected), expected)
  }
})

test('a proposal without a name takes the goal as its name', () => {
  const parsed = parseConstellationProposal({
    goal: '把季度研究做成结论',
    rationale: '先取证再复核',
    planets: [{ key: 'p1', agent: 'codex', name: '取证' }],
    routes: [],
  })
  assert.ok(parsed.proposal)
  assert.match(parsed.proposal.name, /季度研究/)
  assert.equal(parsed.proposal.rationale, '先取证再复核')
  assert.equal(parsed.proposal.planets.length, 1)
})

test('a proposal without a name and without a goal is refused', () => {
  const parsed = parseConstellationProposal({ planets: [] })
  assert.equal(parsed.proposal, null)
  assert.match(parsed.issues[0], /名称/)
})

test('a proposal that is not an object is refused', () => {
  assert.equal(parseConstellationProposal('text').proposal, null)
  assert.equal(parseConstellationProposal(null).proposal, null)
})

test('a broken proposal is repaired and reported', () => {
  const parsed = parseConstellationProposal({
    name: '方案',
    planets: [{ key: 'p1', agent: 'codex', name: '一' }],
    routes: [{ key: 'r1', sourceKey: 'p1', targetKey: 'p9', kind: 'dependency' }],
  })
  assert.ok(parsed.proposal)
  assert.equal(parsed.proposal.routes.length, 0)
  assert.equal(parsed.issues.length, 1)
})

test('a confirmed proposal becomes a template and then a space', () => {
  const parsed = parseConstellationProposal({
    name: '方案',
    rationale: '理由',
    planets: [
      { key: 'p1', agent: 'codex', name: '一', goal: 'g1', x: 0, y: 0 },
      { key: 'p2', agent: 'antigravity', name: '二', goal: 'g2', x: 100, y: 0 },
    ],
    routes: [{ key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency' }],
  })
  const template = proposalToTemplate(parsed.proposal, 'constellation-1')
  assert.equal(template.name, '方案')
  assert.equal(template.rationale, '理由')
  assert.equal(template.builtin, false)
  const parts = constellationToSpace(template, emptyCounters())
  assert.equal(parts.planets.length, 2)
  assert.equal(parts.routes.length, 1)
  assert.equal(parts.routes[0].kind, 'dependency')
  // A proposal never carries a run.
  const text = JSON.stringify(template)
  assert.ok(!text.includes('"status"'))
  assert.ok(!text.includes('sessionId'))
})
