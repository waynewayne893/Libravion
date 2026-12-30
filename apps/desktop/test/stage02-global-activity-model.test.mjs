import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACTIVITY_STAGES } from '../src/stateContract.ts'
import { codexSessionsToUnified, previewSessionsToUnified } from '../src/unifiedSession.ts'
import { createActivityState, createCodexRequest, eventCursor, reduceRuntimeEvent } from '../src/runtime.ts'
import { canStopActivityTask, selectActivityTasks, updateGlobalActivity } from '../src/globalActivityModel.ts'

const binding = { runtimeId: 'runtime-A', sessionId: 7, requestId: 'req', threadId: 'thread', turnId: 'turn' }
const stream = { agent: 'dsh', id: '7', request: 'req', observedStage: 'replying', cancelRegistered: false }
const host = { agent: 'dsh', id: '7', projectId: null, title: '后台会话', history: [], locked: false }
const [preview] = previewSessionsToUnified({ sessions: [host] }, stream)
const [other] = previewSessionsToUnified({ sessions: [{ ...host, agent: 'antigravity', projectId: 9 }] },
  { ...stream, agent: 'antigravity' })
const started = { version: 1, seq: 1, ...binding, kind: 'turn.started', data: null }

function runtimeWith(...events) {
  const accept = eventCursor()
  return [started, ...events.map(([kind, data], i) => ({ ...started, seq: i + 2, kind, data }))]
    .reduce((state, event) => reduceRuntimeEvent(state, event, accept(event), event.seq), createActivityState())
}
const runtime = runtimeWith()
const [codex] = codexSessionsToUnified({
  sessions: [{ id: 7, name: '项目会话' }], selectedSessionId: null, turns: [],
  activityState: runtime, projectId: 9, busy: false,
})
function observe(sessions, revision = 1, previous = null, extra = {}) {
  return updateGlobalActivity(previous, { sessions: Object.freeze(sessions), revision, ...extra })
}
function at(stage, session = preview, requestId = 'req') {
  return { ...session, activity: { ...session.activity, stage, requestId } }
}

test('unobserved and empty scopes never turn into a global zero or a fabricated idle task', () => {
  for (const view of [
    updateGlobalActivity(null, null), observe([]), observe([{ ...preview, status: 'idle', activity: undefined }]),
    observe([preview], NaN), observe([preview], -1),
  ]) {
    assert.equal(view.globalTotal, 'UNKNOWN')
    assert.deepEqual(view.tasks, [])
  }
  for (const entry of [
    { ...preview, status: 'needs_human', activity: undefined }, at('replying', preview, null),
    at('replying', preview, '  '), at('unexpected'), at('unknown'), { ...preview, status: 'error' },
    { ...preview, activity: { ...preview.activity, finishedAt: 42 } },
  ]) {
    const view = observe([entry])
    assert.equal(view.tasks[0].status, 'UNKNOWN')
    assert.equal(view.globalTotal, 'UNKNOWN')
  }
})

test('switching among agents, projects and tasks only filters the observed rows', () => {
  const view = observe([codex, preview, other])
  const before = structuredClone(view)
  assert.deepEqual(view.tasks.map(t => t.status), ['RUNNING', 'RUNNING', 'RUNNING'])
  assert.equal(new Set(view.tasks.map(t => t.id)).size, 3, 'same source id and request across agents')
  assert.deepEqual(selectActivityTasks(view, { projectId: 9 }).map(t => t.agentId), ['codex', 'antigravity'])
  assert.deepEqual(selectActivityTasks(view, { projectId: null }), [view.tasks[1]])
  assert.deepEqual(selectActivityTasks(view, { sessionKey: preview.key }), [view.tasks[1]])
  assert.deepEqual(selectActivityTasks(view, { agentId: 'codex', taskId: view.tasks[0].id }), [view.tasks[0]])
  assert.deepEqual(selectActivityTasks(view, { status: 'STOPPED' }), [])
  assert.deepEqual(view, before)
  assert.doesNotMatch(JSON.stringify(view), /runtime-A|stopToken|thread|cwd/)
  const missing = observe([{ ...preview, projectId: undefined }])
  assert.equal(selectActivityTasks(missing, { projectId: 'UNKNOWN' }).length, 1)
  assert.equal(selectActivityTasks(missing, { projectId: null }).length, 0)
})

test('task identities survive moves, partial refreshes and delimiter collisions', () => {
  const a = at('replying', { ...preview, key: 'dsh:a:b', sourceId: 'a:b' }, 'c')
  const b = at('replying', { ...preview, key: 'dsh:a', sourceId: 'a' }, 'b:c')
  const initial = observe([Object.freeze(a), Object.freeze(b), codex], 3)
  assert.notEqual(initial.tasks[0].id, initial.tasks[1].id)
  const next = observe([{ ...at('completed', a, 'c'), projectId: 17, title: '已移动' }], 4, initial)
  assert.equal(next.tasks[0].id, initial.tasks[0].id)
  assert.equal(next.tasks[0].projectId, 17)
  assert.equal(next.tasks[0].title, '已移动')
  assert.equal(next.tasks[0].status, 'COMPLETED')
  assert.equal(initial.tasks[0].status, 'RUNNING')
  assert.deepEqual(next.tasks.slice(1), initial.tasks.slice(1))
  assert.deepEqual(observe([a, b], 2, next), next)
  assert.deepEqual(observe([a], 4, next), next)
  assert.deepEqual(observe([a], 5, next).tasks, next.tasks, 'late progress must not reopen a closed task')
})

test('a new request retires the old identity without claiming success, cancellation or a still-running job', () => {
  const first = observe([preview])
  const second = observe([at('replying', preview, 'next')], 2, first)
  assert.equal(second.tasks[0].status, 'UNKNOWN')
  assert.equal(second.tasks[0].current, false)
  assert.equal(second.tasks[1].requestId, 'next')
  assert.deepEqual(selectActivityTasks(second, { current: true }), [second.tasks[1]])
  assert.deepEqual(observe([preview], 3, second).tasks, second.tasks)
  const placeholder = observe([at('submitting', preview, null)])
  assert.equal(placeholder.tasks[0].status, 'UNKNOWN')
  assert.deepEqual(observe([preview], 2, placeholder).tasks.map(t => t.id), [first.tasks[0].id])
})

test('missing facts can be filled in without reopening a WS02 unknown settlement or inventing an idle row', () => {
  const missing = observe([at('future')])
  assert.equal(missing.tasks[0].stage, null)
  const recovered = observe([preview], 2, missing)
  assert.equal(recovered.tasks[0].id, missing.tasks[0].id)
  assert.equal(recovered.tasks[0].status, 'RUNNING')
  const idle = { ...preview, status: 'idle', activity: undefined }
  assert.deepEqual(observe([idle], 3, recovered).tasks.map(t => t.status), ['UNKNOWN'])
  const complete = observe([at('completed')])
  assert.deepEqual(observe([idle], 2, complete).tasks, complete.tasks)
  const locked = observe([at('unknown')])
  assert.deepEqual(observe([preview], 3, observe([at('future')], 2, locked)).tasks, locked.tasks)
})

test('activity stages retain distinct terminal results and allow only read-only recovery from unknown', () => {
  const expected = {
    submitting: 'WAITING', checking: 'RUNNING', registered: 'WAITING', replying: 'RUNNING', saving: 'RUNNING',
    cancelling: 'STOPPING', cancelled: 'STOPPED', completed: 'COMPLETED', incomplete: 'INCOMPLETE',
    failed: 'FAILED', notSent: 'NOT_SENT', unknown: 'UNKNOWN', reconciling: 'RUNNING', reconciled: 'RECONCILED',
  }
  for (const stage of ACTIVITY_STAGES) assert.equal(observe([at(stage)]).tasks[0].status, expected[stage])
  const failed = observe([at('failed')])
  const unknown = observe([{ ...at('unknown'), status: 'needs_human' }], 2, failed)
  assert.equal(unknown.tasks[0].status, 'UNKNOWN')
  assert.equal(unknown.tasks[0].needsAttention, true)
  assert.deepEqual(observe([preview], 3, unknown).tasks, unknown.tasks)
  const checking = observe([at('reconciling')], 4, unknown)
  const done = observe([at('reconciled')], 5, checking)
  assert.equal(done.tasks[0].status, 'RECONCILED')
  assert.equal(done.tasks[0].id, failed.tasks[0].id)
  assert.deepEqual(observe([preview], 6, done).tasks, done.tasks)
})

test('only a matching unresolved approval can place an active request in the approval queue', () => {
  const request = ['approval.requested', { source: 'fixture', action: 'read', expires: 30 }]
  const pending = runtimeWith(request)
  const state = (runtime, observedAt) => observe([codex, preview], 1, null, { runtime, observedAt }).tasks
  assert.deepEqual(state(pending, 29).map(t => t.status), ['WAITING_APPROVAL', 'RUNNING'])
  assert.equal(state(pending, 29)[0].needsAttention, true)
  assert.equal(state(pending, undefined)[0].status, 'UNKNOWN')
  assert.equal(state(pending, 30)[0].status, 'RUNNING')
  for (const key of Object.keys(binding)) {
    const foreign = { ...pending, approvals: [{ ...pending.approvals[0], [key]: 'other' }] }
    assert.equal(state(foreign, 20)[0].status, 'RUNNING')
  }
  const denied = runtimeWith(request, ['approval.resolved', { requestSeq: 2, decision: 'denied' }])
  assert.equal(state(denied, 10)[0].status, 'RUNNING')
  assert.equal(state(runtimeWith(['approval.requested', { available: false }]), 10)[0].status, 'RUNNING')
  assert.equal(observe([at('completed', codex)], 2, null, { runtime: pending, observedAt: 20 }).tasks[0].status, 'COMPLETED')
})

test('cancellation acknowledgement, missing proof, natural completion and confirmed stop remain distinct', () => {
  const pending = [['cancel.requested'], ['cancel.acknowledged']]
  const state = (...events) => observe([codex], 1, null, { runtime: runtimeWith(...events) })
  assert.equal(state(...pending).tasks[0].status, 'STOPPING')
  assert.equal(state(...pending, ['stop.unknown']).tasks[0].status, 'UNKNOWN')
  assert.equal(state(...pending, ['turn.terminated', { status: 'completed' }], ['stop.confirmed']).tasks[0].status, 'UNKNOWN')
  const stopped = state(...pending, ['turn.terminated', { status: 'interrupted' }], ['stop.confirmed'])
  assert.equal(stopped.tasks[0].status, 'STOPPED')
  assert.equal(observe([codex], 2, stopped).tasks[0].status, 'STOPPED')
  assert.equal(observe([at('completed', codex)], 2, state(...pending)).tasks[0].status, 'COMPLETED')
})

test('idle and rejected observations fence old snapshots per session, including a stale stop target', () => {
  const [idle] = previewSessionsToUnified({ sessions: [host] }, null)
  const fresh = observe([idle], 10)
  const late = observe([preview, other], 9, fresh)
  assert.deepEqual(late.tasks.map(t => t.agentId), ['antigravity'])
  const a = observe([preview], 11, late)
  const b = observe([at('replying', preview, 'new')], 12, a)
  const stale = observe([preview], 15, b)
  const bTask = selectActivityTasks(b, { sessionKey: preview.key, current: true })[0]
  const live = { ...at('replying', preview, 'new'), stopToken: 'new' }
  const proof = { kind: 'preview', stream: { ...stream, request: 'new' }, cancelAvailable: true }
  assert.equal(canStopActivityTask(b, bTask, live, proof), true)
  assert.equal(canStopActivityTask(stale, bTask, live, proof), false)
  assert.deepEqual(observe([at('completed', preview, 'new')], 14, stale), stale)
})

test('a Codex ledger needing attention can have an active, non-cancellable reconciliation', () => {
  const runtime = runtimeWith(['turn.unknown'], ['reconciliation.started'])
  const [session] = codexSessionsToUnified({
    sessions: [{ id: 7, name: '核对' }], selectedSessionId: 7, turns: [{ id: 1, state: 'unknown' }],
    activityState: runtime, projectId: 9, busy: false,
  })
  assert.equal(session.status, 'needs_human')
  const view = observe([session], 1, null, { runtime })
  assert.equal(view.tasks[0].stage, 'reconciling')
  assert.equal(view.tasks[0].status, 'RUNNING')
  assert.equal(view.tasks[0].needsAttention, true)
  assert.equal(canStopActivityTask(view, view.tasks[0], session, null), false)
})

test('a partial refresh cannot erase unresolved runtime evidence', () => {
  for (const [facts, status] of [
    [runtimeWith(['cancel.requested'], ['stop.unknown']), 'UNKNOWN'],
    [runtimeWith(['cancel.requested']), 'STOPPING'],
    [runtimeWith(['approval.requested', { source: 'fixture' }]), 'WAITING_APPROVAL'],
  ]) {
    const initial = observe([codex], 1, null, { runtime: facts })
    const partial = observe([codex], 2, initial)
    const unrelated = observe([codex], 3, partial, { runtime: createActivityState() })
    for (const view of [initial, partial, unrelated]) assert.equal(view.tasks[0].status, status)
  }
})

test('Codex stop eligibility requires current ownership, the existing capability gate and the exact unsent binding', () => {
  const view = observe([codex, preview])
  const task = view.tasks[0]
  const owner = createCodexRequest(binding.runtimeId, binding.sessionId, binding.requestId)
  assert.ok(owner.accept(started))
  const evidence = {
    kind: 'codex', runtime, ownsStop: owner.ownsStop(binding), turnActive: true, sentCancelKey: null,
    capState: { status: 'ready', capabilities: { cancelActiveTurn: true } },
  }
  const can = (proof, session = codex) => canStopActivityTask(view, task, session, proof)
  assert.equal(can(evidence), true)
  for (const change of [
    { ownsStop: false }, { sentCancelKey: codex.stopToken }, { turnActive: false },
    { capState: { status: 'blocked' } }, { capState: { status: 'ready', capabilities: { cancelActiveTurn: false } } },
    { runtime: { ...runtime, runtimeId: 'other' } }, { runtime: runtimeWith(['cancel.requested']) },
    { runtime: { ...runtime, phase: 'process_unknown' } }, { runtime: { ...runtime, activeRequestId: 'other' } },
    { runtime: { ...runtime, activeTurn: { ...runtime.activeTurn, turnId: 'other' } } },
    { runtime: runtimeWith(['stop.unknown']) }, { runtime: runtimeWith(['approval.requested', { source: 'fixture' }]) },
  ]) assert.equal(can({ ...evidence, ...change }), false)
  assert.equal(can(evidence, { ...codex, stopToken: 'wrong' }), false)
  assert.equal(can(evidence, preview), false)
  assert.equal(can(null), false)
  assert.equal(canStopActivityTask(observe([codex], 2, view), task, codex, evidence), false)
  owner.settle()
  assert.equal(can({ ...evidence, ownsStop: owner.ownsStop(binding) }), false)
})

test('preview stop eligibility follows the active owner even if a different view is selected', () => {
  const view = observe([other, preview])
  const evidence = { kind: 'preview', stream, cancelAvailable: true }
  const task = view.tasks[1]
  assert.deepEqual(selectActivityTasks(view, { projectId: 9 }), [view.tasks[0]])
  assert.equal(canStopActivityTask(view, task, preview, evidence), true)
  for (const change of [
    { id: '8' }, { agent: 'antigravity' }, { request: 'other' }, { observedStage: 'saving' }, { cancelRegistered: true },
  ]) assert.equal(canStopActivityTask(view, task, preview, { ...evidence, stream: { ...stream, ...change } }), false)
  assert.equal(canStopActivityTask(view, task, preview, { ...evidence, cancelAvailable: false }), false)
  assert.equal(canStopActivityTask(view, task, { ...preview, stopToken: '' }, evidence), false)
  for (const stage of ACTIVITY_STAGES.filter(s => s !== 'replying')) {
    const changed = at(stage)
    const current = observe([changed])
    assert.equal(canStopActivityTask(current, current.tasks[0], changed, evidence), false, stage)
  }
})
