// The details of an instance: what the host reports about it, and what it
// did not report. A field without evidence stays empty.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectFlow } from '../src/universe/adapters/workflowProjection.ts'
import { createPlanet, createSpace } from '../src/universe/model.ts'

function flow(nodes, specs = [], events = [], controls = []) {
  return {
    id: 7,
    projectId: 1,
    revision: 1,
    name: '流程',
    state: 'active',
    updatedAt: 1,
    definition: { name: '流程', goal: '目标', nodes: specs, policy: {} },
    nodes,
    events,
    usedAgentTurns: 0,
    expiresAt: null,
    controls,
  }
}

function spaceOf() {
  return {
    ...createSpace({ id: 'space-1', name: '空间' }),
    planets: [createPlanet({ id: 'planet-1', agent: 'codex', name: '一', nodeId: 'n1' })],
  }
}

test('the inputs of an instance are the notes and the references of its node', () => {
  const projection = projectFlow(
    flow(
      [{ id: 'n1', state: 'running', detail: '', sessionId: null }],
      [
        {
          id: 'n1',
          title: '一',
          kind: 'agent',
          projectNotes: [{ id: 'note-1', version: 1, stamp: '2026-01-01', mode: 'extract' }],
          links: ['https://example.invalid/1'],
        },
      ],
    ),
    spaceOf(),
  )
  const details = projection.details['planet-1']
  assert.equal(details.inputs.length, 2)
  assert.equal(details.inputs[0].kind, 'note')
  assert.equal(details.inputs[1].kind, 'link')
})

test('the outputs of an instance are its result and its evidence', () => {
  const projection = projectFlow(
    flow(
      [
        {
          id: 'n1',
          state: 'done',
          detail: '',
          sessionId: null,
          result: '一份小结',
          evidence: ['证明 1'],
        },
      ],
      [{ id: 'n1', title: '一', kind: 'agent' }],
    ),
    spaceOf(),
  )
  const details = projection.details['planet-1']
  assert.equal(details.outputs.length, 2)
  assert.equal(details.outputs[0].kind, 'result')
  assert.equal(details.outputs[0].label, '一份小结')
  assert.equal(details.outputs[1].kind, 'evidence')
})

test('the events of an instance are the ones of its node, newest first', () => {
  const events = [
    { seq: 1, time: 10, nodeId: 'n1', label: '开始', state: 'running', attempt: 1, agent: 'codex', evidence: [] },
    { seq: 2, time: 20, nodeId: 'n2', label: '别的节点', state: 'running', attempt: 1, agent: 'codex', evidence: [] },
    { seq: 3, time: 30, nodeId: 'n1', label: '完成', state: 'done', attempt: 1, agent: 'codex', evidence: [] },
  ]
  const projection = projectFlow(
    flow([{ id: 'n1', state: 'done', detail: '', sessionId: null }], [{ id: 'n1', title: '一', kind: 'agent' }], events),
    spaceOf(),
  )
  const details = projection.details['planet-1']
  assert.equal(details.events.length, 2)
  assert.equal(details.events[0].label, '完成')
  assert.equal(details.events[1].label, '开始')
})

test('the actions of an instance are the ones the host allows', () => {
  const projection = projectFlow(
    flow(
      [{ id: 'n1', state: 'submitted', detail: '', sessionId: null, allowed: ['approve', 'reject'] }],
      [{ id: 'n1', title: '一', kind: 'agent' }],
    ),
    spaceOf(),
  )
  assert.deepEqual(projection.details['planet-1'].allowed, ['approve', 'reject'])
})

test('the tools and the quota stay empty when the host does not report them', () => {
  const projection = projectFlow(
    flow([{ id: 'n1', state: 'running', detail: '', sessionId: null }], [{ id: 'n1', title: '一', kind: 'agent' }]),
    spaceOf(),
  )
  const details = projection.details['planet-1']
  assert.equal(details.tools, null)
  assert.equal(details.quota, null)
})

test('the controls of the run come from the host', () => {
  const projection = projectFlow(
    flow(
      [{ id: 'n1', state: 'running', detail: '', sessionId: null }],
      [{ id: 'n1', title: '一', kind: 'agent' }],
      [],
      ['pause', 'stop'],
    ),
    spaceOf(),
  )
  assert.deepEqual(projection.controls, ['pause', 'stop'])
})

test('an instance the host did not report has no details at all', () => {
  const projection = projectFlow(
    flow([{ id: 'n9', state: 'done', detail: '', sessionId: null }]),
    spaceOf(),
  )
  assert.equal(projection.planets['planet-1'], 'unknown')
  assert.equal(projection.details['planet-1'], undefined)
})
