// Wave 4 of the Universe 2.5D front end.
//
// The native multi agent contract names states the view has to tell apart,
// an execution identity the view has to trace, a runtime route the view has
// to tell from a layout line and an energy evidence the view must never
// invent. Every rule here is pure and pinned by a test.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { closeComponentServer, loadDesktopModule, act, React, TestRenderer } from './componentHarness.mjs'

// The text of a rendered tree.
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (Array.isArray(node.children)) return node.children.map(textOf).join(' ')
  return ''
}
import {
  canReconcileResult,
  FLOW_STATE_LABELS,
  LAYOUT_ROUTE_HINT,
  POD_STATUS_LABELS,
  attentionSummary,
  attentionTargets,
  executionLabel,
  hasEnergyEvidence,
  isRuntimeRoute,
  nodeKindLabel,
  podStatusLabel,
  podSummary,
  readEnergyEvidence,
  roleMark,
  sortTraceEvents,
  structureLabels,
  traceFields,
  traceTime,
  UNKNOWN,
} from '../src/universe/podView.ts'

after(closeComponentServer)

// ---- the states of a node ----------------------------------------------

test('a result that waits for a human is not a finished result', () => {
  assert.equal(POD_STATUS_LABELS.submitted, '成果待验收')
  assert.equal(podStatusLabel({ status: 'submitted' }), '成果待验收')
  assert.notEqual(POD_STATUS_LABELS.submitted, POD_STATUS_LABELS.done)
  assert.equal(POD_STATUS_LABELS.stopping, '等待在途回执')
  assert.equal(POD_STATUS_LABELS.pending, '待排')
  assert.equal(POD_STATUS_LABELS.blocked, '等待依赖')
  assert.equal(FLOW_STATE_LABELS.stopping, '等待在途回执')
})

test('a run the host did not confirm is in flight, an instance it never reported is unknown', () => {
  // The host says the node runs and reports no execution: the run is in
  // flight, and nothing more is claimed.
  assert.equal(
    podStatusLabel({ status: 'unknown', nodeState: 'running', executionObserved: false }),
    '在途 · 未观测',
  )
  // The host reported no node at all: the state is unknown.
  assert.equal(podStatusLabel({ status: 'unknown' }), '状态未知')
  assert.equal(podStatusLabel({ status: 'unknown', nodeState: undefined }), '状态未知')
  // A node that is not running says nothing about a run in flight.
  assert.equal(
    podStatusLabel({ status: 'unknown', nodeState: 'done', executionObserved: false }),
    '状态未知',
  )
  // The view calls a run unobserved only when the host reported no
  // execution at all: an execution it cannot read is still an execution.
  assert.equal(
    podStatusLabel({ status: 'unknown', nodeState: 'running', executionObserved: true }),
    '状态未知',
  )
  assert.equal(
    podStatusLabel({ status: 'unknown', nodeState: 'running', executionObserved: true, phase: 'dispatched' }),
    '已派发等待响应',
  )
})

test('the binding dropdown says what kind of node it offers', () => {
  assert.equal(nodeKindLabel('human'), '人工节点')
  assert.equal(nodeKindLabel('approval'), '审批节点')
  assert.equal(nodeKindLabel('agent'), 'Agent 节点')
  assert.equal(nodeKindLabel('checkpoint'), '检查点')
  // A kind the contract does not name stays as it is.
  assert.equal(nodeKindLabel('future-kind'), 'future-kind')
  assert.equal(nodeKindLabel(null), UNKNOWN)
  assert.equal(nodeKindLabel(undefined), UNKNOWN)
})

test('the states the contract names are all different', () => {
  const labels = ['submitted', 'stopping', 'pending', 'blocked', 'done', 'running'].map(
    (status) => POD_STATUS_LABELS[status],
  )
  assert.equal(new Set(labels).size, labels.length, 'no two states share a word')
})

// ---- the identity of an execution --------------------------------------

test('a run the host only registered is not a run that executes', () => {
  assert.equal(
    executionLabel({ status: 'running', phase: 'dispatched' }),
    '已派发等待响应',
  )
  assert.equal(executionLabel({ status: 'running', phase: 'running' }), '执行中')
})

test('without an observation the view says only that the run is in flight', () => {
  assert.equal(executionLabel({ status: 'running' }), '在途')
  assert.equal(executionLabel({ status: 'running', phase: null }), '在途')
  assert.equal(executionLabel({ status: 'done' }), null)
  assert.equal(executionLabel({ status: 'submitted' }), null)
})

test('the card shows the newest event of its own instance', () => {
  const summary = podSummary({
    status: 'running',
    goal: '复核一致性',
    events: [
      { label: '较早', state: 'running', seq: 11 },
      { label: '最新', state: 'running', seq: 13 },
      { label: '中间', state: 'running', seq: 12 },
    ],
  })
  assert.equal(summary, '最新')
})

test('an unknown result is reconciled, never sent again', () => {
  assert.equal(canReconcileResult({ status: 'unknown', allowed: ['reconcile'] }), true)
  assert.equal(canReconcileResult({ status: 'unknown', allowed: [] }), false, 'without the host asking, nothing happens')
  assert.equal(canReconcileResult({ status: 'failed', allowed: ['reconcile'] }), false, 'a failure is not an unknown result')
  assert.equal(canReconcileResult({ status: 'done', allowed: ['reconcile'] }), false)
})

test('the trace says that the host did not report a field', () => {
  const fields = traceFields({ attempt: 2, requestId: 'req-1' })
  const byKey = new Map(fields.map((field) => [field.key, field.value]))
  assert.equal(byKey.get('attempt'), '#2')
  assert.equal(byKey.get('request'), 'req-1')
  assert.equal(byKey.get('runtime'), UNKNOWN)
  assert.equal(byKey.get('session'), UNKNOWN)
  assert.equal(traceFields({}).every((field) => field.value === UNKNOWN), true)
})

test('the events are read in the order of the host', () => {
  const events = sortTraceEvents([
    { id: 'a', seq: 11, label: '较早' },
    { id: 'b', seq: 13, label: '最新' },
    { id: 'c', seq: 12, label: '中间' },
  ])
  assert.deepEqual(events.map((event) => event.label), ['最新', '中间', '较早'])
  const without = sortTraceEvents([{ id: 'x', label: '无序' }, { id: 'y', label: '无序二' }])
  assert.deepEqual(without.map((event) => event.label), ['无序', '无序二'])
})

test('a moment the host did not report says so', () => {
  assert.equal(traceTime(undefined), UNKNOWN)
  assert.match(traceTime(1767000000000), /^[0-9]{2}:[0-9]{2}:[0-9]{2}$/)
})

// ---- the pill of attention ----------------------------------------------

test('a result that waits for an acceptance joins the pill', () => {
  const planets = [
    { id: 'a', name: '取证' },
    { id: 'b', name: '复核' },
    { id: 'c', name: '失败' },
  ]
  const attention = attentionTargets(planets, { a: 'submitted', b: 'awaiting', c: 'failed' })
  assert.equal(attention.length, 3)
  assert.equal(attention[0].planetId, 'c', 'a failure comes first')
  assert.equal(attention[0].tone, 'failed')
  const summary = attentionSummary(attention)
  assert.match(summary.text, /1 个节点失败/)
  assert.match(summary.text, /1 个成果待验收/)
  assert.equal(summary.tone, 'failed')
})

test('a space without a decision has no pill', () => {
  assert.equal(attentionSummary(attentionTargets([{ id: 'a', name: 'x' }], { a: 'done' })).text, '')
})

// ---- the routes ----------------------------------------------------------

test('only a relation the core reports as running carries the run', () => {
  // The core decides: a line that only shows where an instance stands is
  // projected as planned.
  assert.equal(isRuntimeRoute('active'), true)
  assert.equal(isRuntimeRoute('done'), true)
  assert.equal(isRuntimeRoute('planned'), false, 'a planned relation carries no run')
  // Only a dependency and a gate can carry a run.
  assert.equal(isRuntimeRoute('active', 'dependency'), true)
  assert.equal(isRuntimeRoute('active', 'gate'), true)
  assert.equal(isRuntimeRoute('active', 'handoff'), false, 'a transfer is not a dependency')
  assert.equal(isRuntimeRoute('active', 'delivery'), false)
  assert.equal(isRuntimeRoute('active', 'parallel'), false, 'a fork never carries a run')
  assert.equal(isRuntimeRoute('active', 'branch'), false)
  assert.equal(LAYOUT_ROUTE_HINT, '仅布局示意，非执行依赖')
})

// ---- the energy evidence -------------------------------------------------

test('without an observation there is no energy evidence', () => {
  assert.equal(readEnergyEvidence(null), null)
  assert.equal(readEnergyEvidence({}), null)
  assert.equal(hasEnergyEvidence(null), false)
  assert.equal(hasEnergyEvidence({}), false)
  assert.equal(hasEnergyEvidence({ model: 'fixture-model' }), true)
})

test('the energy card says what the host did not report', async () => {
  const { EnergyCard } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  let renderer = null
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(EnergyCard, {}))
  })
  const text = textOf(renderer.toJSON())
  assert.match(text, /宿主未报告/)
  assert.doesNotMatch(text, /Token/)
})

test('the energy card never counts what the host did not report', async () => {
  const { EnergyCard } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  let renderer = null
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(EnergyCard, { stats: { elapsedMs: 1000 } }),
    )
  })
  const text = textOf(renderer.toJSON())
  assert.doesNotMatch(text, /待验收 0/, 'a count the host did not report is not a zero')
  assert.doesNotMatch(text, /已验收 0/)
  assert.match(text, /验收统计 宿主未报告/, 'the statistic that is missing says so')
})

test('the energy card names the capability the contract gives', async () => {
  const { EnergyCard } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  let renderer = null
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(EnergyCard, {
        agent: 'deepseek-harness',
        model: 'deepseek-v4.1-flash',
        suggestion: { agent: 'codex', reason: '额度偏紧' },
      }),
    )
  })
  const text = textOf(renderer.toJSON())
  assert.match(text, /V4\.1 Flash/)
  assert.match(text, /不会自动切换/)
})

// ---- the constellation ----------------------------------------------------

test('the structure of a constellation is written on its card', () => {
  const structure = structureLabels({
    planets: [
      { role: 'coordinator' },
      { role: 'executor' },
      { role: 'executor' },
    ],
    routes: [
      { kind: 'dependency' },
      { kind: 'gate' },
      { kind: 'gate' },
    ],
  })
  assert.equal(structure.nodes, 3)
  assert.equal(structure.links, 3)
  assert.equal(structure.gates, 2)
  assert.deepEqual(structure.roles, ['coordinator', 'executor'])
})

test('the roles that lead still wear their mark', () => {
  assert.deepEqual(roleMark('coordinator'), { mark: '协', lead: true })
  assert.equal(roleMark('executor'), null)
})

// ---- the light that travels along the rim ---------------------------------

test('a layout line never carries the light of a run', () => {
  const css = readFileSync(new URL('../src/universe/universe.css', import.meta.url), 'utf8')
  const layout = css.match(/\n\.uni-route\.is-layout\s*\{[^}]*\}/)
  assert.ok(layout, 'the layout line has a rule')
  assert.match(layout[0], /animation:\s*none/, 'the layout line does not travel')
  assert.match(layout[0], /filter:\s*none/, 'the layout line does not glow')
  assert.doesNotMatch(
    css,
    /\n\.uni-route\.is-active\s*\{/,
    'the light of an active route belongs to the real routes only',
  )
})

test('the arc of a running pod stays inside its core', () => {
  const css = readFileSync(new URL('../src/universe/universe.css', import.meta.url), 'utf8')
  const spin = css.match(/\n\.uni-star-spin\s*\{[^}]*\}/)
  assert.ok(spin, 'the turning arc has a rule')
  assert.match(spin[0], /will-change:\s*transform/, 'the arc turns on its own layer')
  const plate = css.match(/\n\.uni-star-plate\s*\{[^}]*\}/)
  assert.ok(plate, 'the plate has a rule')
  assert.match(plate[0], /border-radius:\s*2px/, 'the plate keeps the round edge of the band')
  const card = css.match(/\n\.uni-planet\s*\{[^}]*\}/)
  assert.ok(card, 'the marker has a rule')
  assert.doesNotMatch(card[0], /overflow:\s*hidden/, 'the marker itself never cuts its content')
})
