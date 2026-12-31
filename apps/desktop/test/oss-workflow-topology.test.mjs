import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

after(closeComponentServer)

const { buildWorkflowTopology, TopologyGraph } = await loadDesktopModule('/src/workflow/TopologyGraph.tsx')

const specs = [
  { id: 'n1', title: '需求分析', kind: 'agent', agent: 'codex', prompt: 'p1', dependsOn: [], requiresReview: false },
  { id: 'n2', title: '人工批准', kind: 'approval', agent: null, prompt: 'p2', dependsOn: ['n1'], requiresReview: true },
  { id: 'n3', title: '实现与验证', kind: 'agent', agent: 'codex', prompt: 'p3', dependsOn: ['n2', 'missing-id'], requiresReview: false },
]

const runs = [
  { id: 'n1', state: 'done', attempt: 1, output: null, error: null, sessionId: null, requestId: null, updatedAt: 1 },
  { id: 'n2', state: 'waiting', attempt: 0, output: null, error: null, sessionId: null, requestId: null, updatedAt: 2 },
  { id: 'n3', state: 'blocked', attempt: 0, output: null, error: null, sessionId: null, requestId: null, updatedAt: 3 },
]

test('buildWorkflowTopology computes left-to-right DAG coordinates and filters orphan edges', () => {
  const layout = buildWorkflowTopology(specs, runs, 'n2')
  assert.equal(layout.nodes.length, 3)
  assert.equal(layout.edges.length, 2)
  assert.deepEqual(layout.edges.map(e => e.id), ['n1->n2', 'n2->n3'])
  assert.ok(layout.nodes[0].position.x < layout.nodes[1].position.x)
  assert.ok(layout.nodes[1].position.x < layout.nodes[2].position.x)
  assert.equal(layout.nodes[1].selected, true)
  assert.equal(layout.nodes[1].data.stateLabel, '待批准')
  assert.equal(layout.nodes[0].data.stateLabel, '已完成')
})

test('topology distinguishes a registered request from observed progress and accepted delivery', () => {
  for (const [state, phase, label] of [['running', undefined, '在途'], ['running', 'dispatched', '已派发'],
    ['running', 'running', '运行中'], ['done', 'accepted', '已验收']]) {
    const run = { ...runs[0], state, execution: phase && { phase } }
    const layout = buildWorkflowTopology(specs, [run], 'n1')
    assert.equal(layout.nodes[0].data.stateLabel, label)
  }
})

test('TopologyGraph renders keyboard-accessible fallback buttons and handles selection', () => {
  const selected = []
  let view
  act(() => {
    view = TestRenderer.create(
      React.createElement(TopologyGraph, {
        nodes: specs,
        runs,
        selected: 'n1',
        choose: id => selected.push(id),
      }),
    )
  })
  const buttons = view.root.findAllByType('button')
  assert.equal(buttons.length, 3)
  for (const button of buttons) {
    assert.equal(button.props.tabIndex, 0)
  }
  assert.equal(buttons[0].props['aria-pressed'], true)
  act(() => buttons[2].props.onClick())
  assert.deepEqual(selected, ['n3'])
  assert.match(textOf(view.root), /实现与验证/)
})

test('buildWorkflowTopology survives cyclic dependency input without throwing', () => {
  const cyclic = [
    { id: 'a', title: 'A', kind: 'human', agent: null, prompt: '', dependsOn: ['b'], requiresReview: false },
    { id: 'b', title: 'B', kind: 'human', agent: null, prompt: '', dependsOn: ['a'], requiresReview: false },
  ]
  const layout = buildWorkflowTopology(cyclic, undefined, 'a')
  assert.equal(layout.nodes.length, 2)
  assert.ok(Number.isFinite(layout.nodes[0].position.x))
  assert.ok(Number.isFinite(layout.nodes[1].position.x))
})
