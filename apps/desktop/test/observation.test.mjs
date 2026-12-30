import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateObservationStatus,
  beginObservation,
  emptyObservation,
  observationStatusLabel,
  selectTaskAfterList,
  settleObservation,
  visibleObservation,
} from '../src/observation.ts'
import {
  deriveUnknownOccupancyReport,
  summarizeUnknownOccupancyObservation,
} from '../src/schedulerModel.ts'

const scope = (projectId, taskId = null, poolId = null) => ({ projectId, taskId, poolId })
const token = (s, selectionEpoch, requestId) => ({ scope: s, selectionEpoch, requestId })
const known = (s, selectionEpoch, requestId, data) =>
  settleObservation(beginObservation(emptyObservation(), s, selectionEpoch, requestId), token(s, selectionEpoch, requestId), { status: 'known', data })

test('F01 snapshot identity: Task A -> B hides A immediately and refuses the late A receipt', () => {
  const sA = scope(1, 1)
  const sB = scope(1, 2)
  let state = known(sA, 1, 1, { task: 1, rows: ['A'] })
  // Changing selection makes A's snapshot invisible even before B's request begins.
  assert.equal(visibleObservation(state, sB, 2), null)
  state = beginObservation(state, sB, 2, 2)
  assert.equal(state.status, 'loading')
  assert.equal(state.data, null, 'A data must not remain under B label while loading')
  // The old Promise resolves late: its request+selection identity no longer matches.
  state = settleObservation(state, token(sA, 1, 1), { status: 'known', data: { task: 1, rows: ['A late'] } })
  assert.equal(state.status, 'loading')
  assert.equal(state.data, null)
  state = settleObservation(state, token(sB, 2, 2), { status: 'known', data: { task: 2, rows: ['B'] } })
  assert.equal(state.status, 'known')
  assert.deepEqual(state.data.rows, ['B'])
})

test('F01 snapshot identity: Pool A -> B hides A quota history before a new response', () => {
  const sA = scope(1, null, 'pool-a')
  const sB = scope(1, null, 'pool-b')
  let state = known(sA, 10, 20, ['pool-a history'])
  assert.equal(visibleObservation(state, sB, 11), null)
  state = beginObservation(state, sB, 11, 21)
  assert.equal(state.data, null)
  assert.equal(visibleObservation(state, sB, 11).status, 'loading')
  state = settleObservation(state, token(sA, 10, 20), { status: 'known', data: ['stale A'] })
  assert.equal(state.data, null)
})

test('F01-F02 status distinctions and error/partial never imply deterministic zero occupancy', () => {
  for (const key of ['not_loaded', 'loading', 'known', 'unknown', 'partial', 'error']) {
    assert.ok(observationStatusLabel[key], key)
  }
  assert.equal(aggregateObservationStatus(['known', 'known']), 'known')
  assert.equal(aggregateObservationStatus(['known', 'error']), 'partial')
  assert.equal(aggregateObservationStatus(['known', 'loading']), 'loading')
  assert.equal(aggregateObservationStatus(['unknown', 'error']), 'partial')

  const base = (status, data) => ({ scope: scope(1, 3), selectionEpoch: 1, requestId: 1, status, data, error: status === 'error' ? 'query failed' : null, missing: status === 'partial' ? ['continuity'] : [] })
  const decision = { blockers: [], handover: null }
  const inspect = { head: null }
  const params = (reservations, decisionObs, inspectObs) => ({ taskId: 3, reservations, decision: decisionObs, inspect: inspectObs })
  const complete = summarizeUnknownOccupancyObservation(params(base('known', []), base('known', decision), base('known', inspect)))
  assert.equal(complete.complete, true)
  assert.equal(complete.count, 0, 'zero is allowed only for complete Known observations')
  const failed = summarizeUnknownOccupancyObservation(params(base('error', null), base('known', decision), base('known', inspect)))
  assert.equal(failed.complete, false)
  assert.equal(failed.count, null, 'query failure must not show deterministic zero occupancy')
  assert.equal(failed.scope.count, null)
  const partial = summarizeUnknownOccupancyObservation(params(base('partial', []), base('known', decision), base('known', inspect)))
  assert.equal(partial.complete, false)
  assert.equal(partial.count, null, 'partial observation must not masquerade as complete')
  assert.equal(partial.status, 'partial')
  const loading = summarizeUnknownOccupancyObservation(params(base('loading', null), base('loading', null), base('loading', null)))
  assert.equal(loading.status, 'loading')
  assert.equal(loading.count, null)
  const unscoped = summarizeUnknownOccupancyObservation(params(base('known', []), base('known', decision), base('known', inspect)))
  assert.equal(unscoped.complete, true)
  const noTask = summarizeUnknownOccupancyObservation({ ...params(base('known', []), base('known', decision), base('known', inspect)), taskId: null })
  assert.equal(noTask.complete, false)
  assert.equal(noTask.count, null)
  assert.equal(noTask.scope.taskScoped, false)
})

test('F02 explicit clear selection preserves intent; a late list response cannot re-select a task', () => {
  const tasks = [{ id: 1 }, { id: 2 }]
  let selectedTaskId = 1
  let taskCleared = false
  // User explicitly clears, then an earlier list Promise resolves with tasks[0]=1.
  selectedTaskId = null
  taskCleared = true
  const afterList = selectTaskAfterList(selectedTaskId, taskCleared, tasks, tasks[0])
  assert.equal(afterList, null)
  // Choosing a task explicitly turns the intent off and a later list can keep it.
  selectedTaskId = 2
  taskCleared = false
  assert.equal(selectTaskAfterList(selectedTaskId, taskCleared, tasks, tasks[0])?.id, 2)
})

test('F02 late mutation receipt is bound to its original Project and selection context', async () => {
  // Mirrors Desktop.runContinuityWrite: capture a context key, apply nothing unless
  // it is still current, and only clear busy state for the same context.
  let context = { projectId: 1, contextEpoch: 4 }
  let busyFor = null
  let ambiguousReceipt = ''
  let selectedGoalId = null
  let projectBData = ['B existing']
  const keyOf = c => `${c.projectId ?? 'none'}:${c.contextEpoch}`
  const guard = keyOf(context)
  const pending = Promise.resolve({ ok: false, error: 'A failed late' })
  busyFor = guard
  context = { projectId: 2, contextEpoch: 5 }
  busyFor = keyOf(context)
  projectBData = ['B refreshed']
  const result = await pending
  if (keyOf(context) === guard) {
    ambiguousReceipt = result.error
    selectedGoalId = 99
  }
  if (busyFor === guard) busyFor = null
  assert.equal(ambiguousReceipt, '', 'A error must not overwrite Project B error state')
  assert.equal(selectedGoalId, null, 'A receipt must not overwrite Project B selection')
  assert.equal(busyFor, keyOf(context), 'A finally must not clear B busy state')
  assert.deepEqual(projectBData, ['B refreshed'])
})

test('F03 A -> B -> A rapid switching: only the latest request belongs to the new A generation', () => {
  const a1 = scope(1, 7)
  const b = scope(1, 8)
  const a2 = scope(1, 7)
  let state = known(a1, 10, 100, ['A1 old'])
  state = beginObservation(state, b, 11, 101)
  state = beginObservation(state, a2, 12, 102)
  assert.equal(state.status, 'loading')
  assert.equal(state.data, null)
  // Out-of-order receipts: A1 then B; both are invalid for the new A generation.
  state = settleObservation(state, token(a1, 10, 100), { status: 'known', data: ['A1 late'] })
  state = settleObservation(state, token(b, 11, 101), { status: 'known', data: ['B late'] })
  assert.equal(state.status, 'loading')
  assert.equal(state.data, null)
  state = settleObservation(state, token(a2, 12, 102), { status: 'known', data: ['A2 current'] })
  assert.deepEqual(state.data, ['A2 current'])
})

test('F03 occupancy: same dispatch is deduplicated; blocker count is named separately', () => {
  const reservation = { dispatch: 'd-shared', instance: 'i-1', pool: 'shared', units: 2, state: 'bound', execution: 'UNKNOWN', ownership: 'HELD', plan: { runtime: 'rt-1' } }
  const inspect = { head: { dispatch: 'd-shared', runtime: 'rt-1', execution: 'UNKNOWN', ownership: 'HELD', stop: 'STOP_UNKNOWN', conflict: 0, pause: null } }
  const decision = { blockers: ['legacy_occupancy_unknown'], handover: null }
  const report = deriveUnknownOccupancyReport({ reservations: [reservation], decision, inspect })
  assert.equal(report.instanceCount, 1)
  assert.deepEqual(report.instances[0].sources, ['reservation', 'continuity'])
  assert.equal(report.signals.length, 3)
  assert.equal(report.signalCount, 3)
  assert.equal(report.instances.length, 1, 'claiming blocker signal count as instance count is forbidden')
  const s = scope(1, 5)
  const obs = data => ({ scope: s, selectionEpoch: 3, requestId: 4, status: 'known', data, error: null, missing: [] })
  const summary = summarizeUnknownOccupancyObservation({
    taskId: 5,
    reservations: obs([reservation]),
    decision: obs(decision),
    inspect: obs(inspect),
  })
  assert.equal(summary.count, 1)
  assert.equal(summary.signalCount, 3)
})
