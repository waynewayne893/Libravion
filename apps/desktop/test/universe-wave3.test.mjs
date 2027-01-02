// Wave 3 of the Universe 2.5D front end.
//
// Three promises of the wave are held here: the card says what belongs to
// it and nothing else, the pill of attention points at the instances that
// wait for a human, and the ghost of a proposal keeps every card whole.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtureProjection } from '../src/universe/adapters/fixture.ts'
import { createPlanet, createSpace } from '../src/universe/model.ts'
import {
  attentionSummary,
  attentionTargets,
  podSessionBound,
  podSummary,
  roleMark,
  UNBOUND_SUMMARY,
} from '../src/universe/podView.ts'
import { ghostDrawing, ghostStage, POD_HEIGHT, POD_WIDTH } from '../src/universe/spatial.ts'

// ---- the line of the card -------------------------------------------------

test('an instance that is not bound shows its goal, never an event', () => {
  const summary = podSummary({
    status: 'unlinked',
    goal: '产出接口与数据结构方案',
    events: [{ label: '演示事件：节点完成', state: 'done' }],
  })
  assert.equal(summary, '产出接口与数据结构方案')
})

test('an instance without a goal says that it is bound to nothing', () => {
  assert.equal(podSummary({ status: 'unlinked' }), UNBOUND_SUMMARY)
  assert.equal(podSummary({ status: 'running', goal: '   ' }), UNBOUND_SUMMARY)
})

test('an instance that runs shows the last thing that happened to it', () => {
  // The host hands the events newest first.
  const summary = podSummary({
    status: 'running',
    goal: '复核一致性',
    events: [
      { label: '演示事件：正在复核，一致性检查进行中', state: 'running' },
      { label: '演示事件：开始复核', state: 'running' },
    ],
  })
  assert.equal(summary, '演示事件：正在复核，一致性检查进行中')
})

test('an event that contradicts the state of the instance is not shown', () => {
  // A running instance must not wear the finished event of another one.
  const summary = podSummary({
    status: 'running',
    goal: '复核一致性并给出修订意见',
    events: [{ label: '演示事件：节点完成', state: 'done' }],
  })
  assert.equal(summary, '复核一致性并给出修订意见')
})

test('every instance of the sample speaks in its own voice', () => {
  const base = createSpace({ id: 'space-1', name: '空间' })
  const planets = [
    createPlanet({ id: 'planet-1', agent: 'codex', name: '架构规划', goal: '产出接口与数据结构方案', nodeId: 'node-1' }),
    createPlanet({ id: 'planet-2', agent: 'codex', name: '实现执行', goal: '按方案实现并通过测试', sessionId: 'demo-session-2', nodeId: 'node-2' }),
    createPlanet({ id: 'antigravity', agent: 'antigravity', name: '设计复核', goal: '复核一致性', sessionId: 'demo-session-3', nodeId: 'node-3' }),
  ]
  const space = { ...base, planets, routes: [] }
  const projection = fixtureProjection(space)
  const summaryOf = (id) =>
    podSummary({
      status: projection.planets[id],
      goal: planets.find((planet) => planet.id === id).goal,
      events: projection.details[id]?.events ?? [],
    })
  assert.equal(projection.planets['planet-1'], 'unlinked')
  assert.equal(summaryOf('planet-1'), '产出接口与数据结构方案')
  assert.ok(summaryOf('planet-2').includes('完成'), 'the finished instance shows its own event')
  assert.ok(summaryOf('antigravity').includes('复核'), 'the running instance shows its own event')
  const lines = new Set(planets.map((planet) => summaryOf(planet.id)))
  assert.equal(lines.size, 3, 'no two instances share the same line')
})

// ---- the session of the card ----------------------------------------------

test('the card follows the session the host observed', () => {
  // The host knows a session the space never stored.
  assert.equal(
    podSessionBound({ sessionId: null }, { sessionId: 'demo-session-9' }),
    true,
  )
  // The space remembers a binding the host does not report any more.
  assert.equal(
    podSessionBound({ sessionId: 'demo-session-2' }, { sessionId: null }),
    true,
  )
  // Neither knows a session.
  assert.equal(podSessionBound({ sessionId: null }, { sessionId: null }), false)
  assert.equal(podSessionBound({ sessionId: null }, undefined), false)
})

// ---- the pill of attention ------------------------------------------------

const planets = [
  { id: 'a', name: '架构规划' },
  { id: 'b', name: '设计复核' },
  { id: 'c', name: '文档整合' },
  { id: 'd', name: '实现执行' },
]

test('the pill points at the instances that wait for a human', () => {
  const attention = attentionTargets(planets, {
    a: 'done',
    b: 'awaiting',
    c: 'failed',
    d: 'running',
  })
  assert.equal(attention.length, 2)
  // The most urgent comes first: a failure before a result that waits.
  assert.equal(attention[0].planetId, 'c')
  assert.equal(attention[0].tone, 'failed')
  assert.equal(attention[1].planetId, 'b')
  assert.equal(attention[1].tone, 'awaiting')
})

test('a space without anything to decide has no pill', () => {
  const attention = attentionTargets(planets, { a: 'done', b: 'running', c: 'unlinked', d: 'done' })
  assert.equal(attention.length, 0)
  assert.equal(attentionSummary(attention).text, '')
})

test('the pill says what waits and what failed', () => {
  const summary = attentionSummary(attentionTargets(planets, { b: 'awaiting', c: 'failed' }))
  assert.match(summary.text, /1 个节点等待人工确认/)
  assert.match(summary.text, /1 个节点失败/)
  assert.match(summary.text, /点击定位/)
  assert.equal(summary.tone, 'failed', 'a failure is the stronger tone')
})

test('the tone of a pill without a failure is the waiting one', () => {
  const summary = attentionSummary(attentionTargets(planets, { b: 'awaiting' }))
  assert.equal(summary.tone, 'awaiting')
})

// ---- the role that leads --------------------------------------------------

test('the roles that lead wear a mark', () => {
  assert.deepEqual(roleMark('coordinator'), { mark: '协', lead: true })
  assert.deepEqual(roleMark('planner'), { mark: '规', lead: true })
  assert.equal(roleMark('executor'), null)
  assert.equal(roleMark(null), null)
})

// ---- the ghost of a proposal ----------------------------------------------

const proposal = {
  planets: [
    { key: 'p1', agent: 'codex', name: '资料取证', role: 'coordinator', x: 0, y: 0 },
    { key: 'p2', agent: 'codex', name: '模型推演', role: 'executor', x: 320, y: 40 },
    { key: 'p3', agent: 'antigravity', name: '独立复核', role: 'auditor', x: 320, y: 260 },
  ],
  routes: [
    { sourceKey: 'p1', targetKey: 'p2', kind: 'dependency' },
    { sourceKey: 'p2', targetKey: 'p3', kind: 'delivery' },
  ],
}

test('every card of the ghost stays whole inside the picture', () => {
  const stage = ghostStage(ghostDrawing(proposal))
  assert.equal(stage.pods.length, 3)
  for (const pod of stage.pods) {
    const left = pod.x - pod.width / 2
    const right = pod.x + pod.width / 2
    const top = pod.y - pod.height / 2
    const bottom = pod.y + pod.height / 2
    assert.ok(left >= 0, 'the card is not cut on its left')
    assert.ok(right <= stage.width, 'the card is not cut on its right')
    assert.ok(top >= 0, 'the card is not cut on its top')
    assert.ok(bottom <= stage.height, 'the card is not cut on its bottom')
  }
})

test('the ghost keeps the relations of the plan', () => {
  const stage = ghostStage(ghostDrawing(proposal))
  assert.equal(stage.links.length, 2)
  assert.equal(stage.links[0].from, 'p1')
  assert.equal(stage.links[1].to, 'p3')
})

test('a ghost of a single card is whole as well', () => {
  const stage = ghostStage(
    ghostDrawing({
      planets: [{ key: 'only', agent: 'codex', name: '独苗', role: null, x: 10, y: 10 }],
      routes: [],
    }),
  )
  const pod = stage.pods[0]
  assert.ok(pod.x - pod.width / 2 >= 0)
  assert.ok(pod.x + pod.width / 2 <= stage.width)
})

// ---- the size of the card -------------------------------------------------

test('the card of an instance is a compact card', () => {
  assert.equal(POD_WIDTH, 248)
  assert.ok(POD_HEIGHT <= 120, 'the card is not taller than a short note')
  assert.ok(POD_HEIGHT >= 100, 'the card still holds its head, its line and its foot')
})