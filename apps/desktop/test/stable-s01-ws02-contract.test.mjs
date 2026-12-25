// S01-WS02 (v0.3-R T3/T4) — shared event/state contract, adversarial runtime
// sequences, preview stream ordering, and frontend projection fail-closed tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ACTIVITY_STAGES,
  PREVIEW_ATTENTION_TURN_STATES,
  PREVIEW_BUSINESS_RESULTS,
  PREVIEW_STREAM_KINDS,
  PREVIEW_STREAM_NATIVE_TERMINAL_KINDS,
  PREVIEW_STREAM_PROGRESS_KINDS,
  PREVIEW_STREAM_SETTLEMENT_KINDS,
  PREVIEW_TERMINAL_TURN_STATES,
  PREVIEW_TURN_STATES,
  RUNTIME_EVENT_CLASS,
  RUNTIME_EVENT_VERSION,
  RUNTIME_TURN_PROGRESS_KINDS,
  RUNTIME_TURN_SETTLEMENT_KINDS,
  RUNTIME_TURN_START_KINDS,
  RUNTIME_TURN_STATUSES,
  SESSION_STATUSES,
  STATE_CONTRACT_ID,
  STATE_CONTRACT_VERSION,
  TERMINAL_ACTIVITY_STAGES,
  TERMINAL_TURN_STATUSES,
  acceptPreviewStreamFrame,
  activityStageIsActive,
  classifyRuntimeEvent,
  previewSessionStatus,
  previewStreamDisablesCancel,
  previewStreamObservedStage,
  previewStreamPhase,
  previewStreamProgress,
  previewStreamIsActive,
  previewStreamMatches,
  previewStreamTargetsSession,
  previewTurnRequiresAttention,
  previewTurnState,
} from '../src/stateContract.ts'
import {
  beginConnectAttempt,
  createActivityState,
  describeRuntimeEvent,
  eventCursor,
  reduceRuntimeEvent,
} from '../src/runtime.ts'
import { previewSessionsToUnified } from '../src/unifiedSession.ts'

const contract = JSON.parse(readFileSync(
  new URL('../src/contracts/s01-ws02-contract.json', import.meta.url), 'utf8',
))

function makeEvent(seq, kind, overrides = {}) {
  const requestId = overrides.requestId ?? null
  return {
    version: RUNTIME_EVENT_VERSION,
    runtimeId: overrides.runtimeId ?? 'rt-1',
    seq,
    kind,
    sessionId: overrides.sessionId ?? null,
    requestId,
    threadId: overrides.threadId ?? null,
    turnId: overrides.turnId ?? null,
    data: overrides.data ?? null,
  }
}

function feed(state, cursor, events, start = 1000) {
  let next = state
  for (const event of events) next = reduceRuntimeEvent(next, event, cursor(event), start + event.seq)
  return next
}

function replay(events) {
  const cursor = eventCursor()
  return feed(beginConnectAttempt(createActivityState()), cursor, events)
}

function previewSession(history, locked = false) {
  return {
    id: 's', agent: 'dsh', title: 's', createdAt: 1, model: 'm', effort: 'high', config: {},
    open: true, present: true, locked, history,
  }
}

test('shared contract JSON and TypeScript definitions are the same immutable v1 vocabulary', () => {
  assert.equal(contract.contract, STATE_CONTRACT_ID)
  assert.equal(contract.version, STATE_CONTRACT_VERSION)
  assert.equal(contract.runtime_event_version, RUNTIME_EVENT_VERSION)
  const kinds = Object.keys(contract.runtime_event_classes)
  assert.equal(kinds.length, 42)
  assert.deepEqual(Object.keys(RUNTIME_EVENT_CLASS).sort(), kinds.sort())
  for (const [kind, expected] of Object.entries(contract.runtime_event_classes)) {
    assert.equal(RUNTIME_EVENT_CLASS[kind], expected, kind)
    assert.equal(classifyRuntimeEvent(kind), expected, kind)
    assert.notEqual(classifyRuntimeEvent(kind), 'unknown')
    const described = describeRuntimeEvent(makeEvent(1, kind))
    assert.equal(described.isUnknownKind, false, `${kind} must be handled by the reducer description`)
  }
  assert.equal(classifyRuntimeEvent('future.unclassified.kind'), 'unknown')

  assert.deepEqual(RUNTIME_TURN_STATUSES, contract.runtime_states.turn_statuses)
  assert.deepEqual([...TERMINAL_TURN_STATUSES].sort(), [...contract.runtime_states.terminal_turn_statuses].sort())
  assert.deepEqual(ACTIVITY_STAGES, contract.runtime_states.activity_stages)
  assert.deepEqual([...TERMINAL_ACTIVITY_STAGES].sort(), [...contract.runtime_states.terminal_activity_stages].sort())
  assert.deepEqual(SESSION_STATUSES, contract.runtime_states.session_statuses)
  assert.deepEqual([...RUNTIME_TURN_START_KINDS].sort(), [...contract.runtime_turn_events.start_or_reset].sort())
  assert.deepEqual([...RUNTIME_TURN_PROGRESS_KINDS].sort(), [...contract.runtime_turn_events.progress].sort())
  assert.deepEqual([...RUNTIME_TURN_SETTLEMENT_KINDS].sort(), [...contract.runtime_turn_events.settlement].sort())
  for (const kind of RUNTIME_TURN_SETTLEMENT_KINDS) {
    assert.ok(['turn', 'session'].includes(classifyRuntimeEvent(kind)), kind)
  }

  assert.deepEqual(PREVIEW_TURN_STATES, contract.preview_states.turn_states)
  assert.deepEqual(PREVIEW_ATTENTION_TURN_STATES, contract.preview_states.attention_turn_states)
  assert.deepEqual(PREVIEW_TERMINAL_TURN_STATES, contract.preview_states.terminal_turn_states)
  assert.deepEqual(PREVIEW_BUSINESS_RESULTS, contract.preview_states.business_results)
  assert.deepEqual(PREVIEW_STREAM_KINDS, contract.preview_states.stream_kinds)
  assert.deepEqual([...PREVIEW_STREAM_PROGRESS_KINDS], contract.preview_states.stream_progress_kinds)
  assert.deepEqual([...PREVIEW_STREAM_NATIVE_TERMINAL_KINDS], contract.preview_states.stream_native_terminal_kinds)
  assert.deepEqual([...PREVIEW_STREAM_SETTLEMENT_KINDS], contract.preview_states.stream_settlement_kinds)
  for (const [kind, stage] of Object.entries(contract.preview_states.stream_stages)) {
    assert.equal(previewStreamObservedStage(kind, null), stage, kind)
    assert.equal(typeof previewStreamPhase(kind), 'string')
    assert.ok(previewStreamPhase(kind).length > 0)
  }
})

test('runtime reducer keeps the first terminal outcome against late, duplicate or conflicting events', () => {
  const req1 = { sessionId: 1, requestId: 'req-1', threadId: 'thr-1', turnId: 'turn-1' }
  const cursor = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  state = feed(state, cursor, [
    makeEvent(1, 'runtime.connecting'),
    makeEvent(2, 'runtime.ready'),
    makeEvent(3, 'session.checking', req1),
    makeEvent(4, 'thread.started', req1),
    makeEvent(5, 'turn.started', req1),
    makeEvent(6, 'text.delta', { ...req1, data: { text: 'O', itemId: 'm1' } }),
    makeEvent(7, 'turn.terminated', { ...req1, data: { status: 'completed' } }),
    makeEvent(8, 'turn.completed', req1),
  ])
  assert.equal(state.sessionTurns[1].status, 'completed')
  assert.equal(state.sessionTurns[1].deltaCount, 1)
  assert.equal(state.stopState.turnTerminated.status, 'completed')
  assert.equal(state.activeTurnBinding, null)

  // Ready phase after completion must not be revived by a late text frame.
  state = feed(state, cursor, [makeEvent(9, 'runtime.ready')])
  assert.equal(state.phase, 'ready')
  const beforeLate = state
  state = feed(state, cursor, [
    makeEvent(10, 'text.delta', { ...req1, data: { text: 'LATE', itemId: 'm1' } }),
    makeEvent(11, 'provider.activity', { ...req1, data: { method: 'item/started', itemType: 'agentMessage', itemId: 'm1' } }),
    makeEvent(12, 'turn.unknown', req1),
    makeEvent(13, 'turn.failed', { ...req1, data: { status: 'failed' } }),
  ])
  assert.equal(state.phase, 'ready')
  assert.equal(state.sessionTurns[1].status, 'completed')
  assert.equal(state.sessionTurns[1].deltaCount, 1)
  assert.equal(state.lastError, null)
  const late = state.events.find(item => item.seq === 10)
  assert.equal(late.turnDisposition, 'late-after-terminal')
  assert.equal(state.events.find(item => item.seq === 12).turnDisposition, 'late-after-terminal')
  assert.equal(beforeLate.sessionTurns[1].status, 'completed')

  // A new request after a terminal outcome is allowed; an old request's late
  // progress cannot pollute the new active turn.
  const req2 = { sessionId: 1, requestId: 'req-2', threadId: 'thr-2', turnId: 'turn-2' }
  state = feed(state, cursor, [
    makeEvent(14, 'session.checking', req2),
    makeEvent(15, 'thread.started', req2),
    makeEvent(16, 'turn.started', req2),
    makeEvent(17, 'text.delta', { ...req2, data: { text: 'A', itemId: 'm2' } }),
    makeEvent(18, 'text.delta', { ...req1, data: { text: 'STALE', itemId: 'm1' } }),
    makeEvent(19, 'provider.activity', { ...req1, data: { method: 'item/started', itemType: 'agentMessage', itemId: 'm1' } }),
  ])
  assert.equal(state.sessionTurns[1].status, 'running')
  assert.equal(state.sessionTurns[1].requestId, 'req-2')
  assert.equal(state.sessionTurns[1].deltaCount, 1)
  assert.equal(state.events.find(item => item.seq === 18).turnDisposition, 'active-request-conflict')

  // A duplicate frame rejected by the cursor is byte-for-byte inert.
  const cursor2 = eventCursor()
  let s = beginConnectAttempt(createActivityState())
  const first = makeEvent(1, 'runtime.connecting')
  s = reduceRuntimeEvent(s, first, cursor2(first), 10)
  const frozen = s
  assert.equal(reduceRuntimeEvent(s, first, cursor2(first), 20), frozen)
})

test('unknown and failure settlements reopen only through the legal reconciliation path', () => {
  const unknownReq = { sessionId: 2, requestId: 'req-u', threadId: 'thr-u', turnId: 'turn-u' }
  let state = replay([
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'turn.unknown', unknownReq),
    makeEvent(3, 'text.delta', { ...unknownReq, data: { text: 'LATE', itemId: 'm1' } }),
    makeEvent(4, 'turn.completed', unknownReq),
    makeEvent(5, 'turn.failed', { ...unknownReq, data: { status: 'failed' } }),
  ])
  assert.equal(state.sessionTurns[2].status, 'unknown')
  assert.equal(state.sessionTurns[2].deltaCount, 0, 'late text must not be accumulated')
  assert.equal(state.events.find(item => item.seq === 3).turnDisposition, 'late-after-terminal')

  // An unresolved turn blocks a new request for the same session until a legal
  // reconciliation resolves it.
  state = replay([
    makeEvent(1, 'session.checking', unknownReq),
    makeEvent(2, 'turn.unknown', unknownReq),
    makeEvent(3, 'session.checking', { ...unknownReq, requestId: 'req-new' }),
    makeEvent(4, 'turn.started', { ...unknownReq, requestId: 'req-new', turnId: 'turn-new' }),
  ])
  assert.equal(state.sessionTurns[2].status, 'unknown')
  assert.equal(state.sessionTurns[2].requestId, 'req-u')
  assert.equal(state.events.find(item => item.seq === 3).turnDisposition, 'previous-request-unresolved')
  assert.equal(state.events.find(item => item.seq === 4).turnDisposition, 'previous-request-unresolved')

  // Replay the same prefix plus the legal reconciliation path.
  const events = [
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'turn.unknown', unknownReq),
    makeEvent(3, 'text.delta', { ...unknownReq, data: { text: 'LATE', itemId: 'm1' } }),
    makeEvent(4, 'turn.completed', unknownReq),
    makeEvent(5, 'turn.failed', { ...unknownReq, data: { status: 'failed' } }),
    makeEvent(6, 'reconciliation.started', unknownReq),
    makeEvent(7, 'text.delta', { ...unknownReq, data: { text: 'STILL_LATE', itemId: 'm1' } }),
    makeEvent(8, 'reconciliation.blocked', unknownReq),
    makeEvent(9, 'reconciliation.started', unknownReq),
    makeEvent(10, 'reconciliation.completed', unknownReq),
    makeEvent(11, 'text.delta', { ...unknownReq, data: { text: 'AFTER_RECONCILE', itemId: 'm1' } }),
  ]
  state = replay(events)
  assert.equal(state.sessionTurns[2].status, 'reconciled')
  assert.equal(state.sessionTurns[2].deltaCount, 0)
  assert.equal(state.events.find(item => item.seq === 7).turnDisposition, 'late-after-terminal')
  assert.equal(state.events.find(item => item.seq === 11).turnDisposition, 'late-after-terminal')

  // Native failure is followed by the runtime's final unknown settlement, but
  // late progress after the failure is not allowed to revive a running turn.
  const failReq = { sessionId: 3, requestId: 'req-f', threadId: 'thr-f', turnId: 'turn-f' }
  state = replay([
    makeEvent(1, 'session.checking', failReq),
    makeEvent(2, 'turn.started', failReq),
    makeEvent(3, 'turn.failed', { ...failReq, data: { status: 'failed' } }),
    makeEvent(4, 'text.delta', { ...failReq, data: { text: 'LATE', itemId: 'm1' } }),
    makeEvent(5, 'turn.unknown', failReq),
    makeEvent(6, 'text.delta', { ...failReq, data: { text: 'LATE2', itemId: 'm1' } }),
  ])
  assert.equal(state.sessionTurns[3].status, 'unknown')
  assert.equal(state.sessionTurns[3].deltaCount, 0)
  assert.equal(state.events.find(item => item.seq === 4).turnDisposition, 'late-after-terminal')

  // Preflight rejection is terminal for that request and a new request can start.
  const rejReq = { sessionId: 4, requestId: 'req-r', threadId: 'thr-r', turnId: 'turn-r' }
  state = replay([
    makeEvent(1, 'session.checking', rejReq),
    makeEvent(2, 'request.rejected', rejReq),
    makeEvent(3, 'turn.started', rejReq),
    makeEvent(4, 'session.checking', { ...rejReq, requestId: 'req-r2' }),
    makeEvent(5, 'turn.started', { ...rejReq, requestId: 'req-r2', turnId: 'turn-r2' }),
  ])
  assert.equal(state.sessionTurns[4].status, 'running')
  assert.equal(state.sessionTurns[4].requestId, 'req-r2')
})

test('cancel, stop proof, turn failure and approval remain separate state channels', () => {
  const req = { sessionId: 5, requestId: 'req-c', threadId: 'thr-c', turnId: 'turn-c' }
  let state = replay([
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'session.checking', req),
    makeEvent(3, 'turn.started', req),
    makeEvent(4, 'cancel.requested', req),
    makeEvent(5, 'cancel.acknowledged', req),
    makeEvent(6, 'approval.requested', { ...req, data: { action: 'command', available: false, source: 'fixture', expires: 99 } }),
    makeEvent(7, 'approval.resolved', { ...req, data: { requestSeq: 6, decision: 'denied', reason: 'disabled', source: 'fixture' } }),
    makeEvent(8, 'turn.terminated', { ...req, data: { status: 'completed' } }),
  ])
  assert.equal(state.sessionTurns[5].status, 'running', 'approval/cancel acknowledgement are not a turn terminal')
  assert.notEqual(state.stopState.cancelRequested, null)
  assert.notEqual(state.stopState.providerAcknowledged, null)
  assert.equal(state.stopState.stopConfirmed, null, 'cancel acknowledgement is not stop proof')
  assert.equal(state.stopState.stopUnknown, null)
  assert.equal(state.stopState.turnTerminated.status, 'completed')
  assert.equal(state.approvals.length, 1)
  assert.equal(state.approvals[0].decision, 'denied')
  assert.equal(state.approvals[0].localDecisionOnly, true)
  assert.equal(state.approvals[0].available, false)

  const settled = replay([
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'session.checking', req),
    makeEvent(3, 'turn.started', req),
    makeEvent(4, 'cancel.requested', req),
    makeEvent(5, 'cancel.acknowledged', req),
    makeEvent(6, 'approval.requested', { ...req, data: { action: 'command', available: false, source: 'fixture', expires: 99 } }),
    makeEvent(7, 'approval.resolved', { ...req, data: { requestSeq: 6, decision: 'denied', reason: 'disabled', source: 'fixture' } }),
    makeEvent(8, 'turn.terminated', { ...req, data: { status: 'completed' } }),
    makeEvent(9, 'turn.completed', req),
    makeEvent(10, 'stop.confirmed', { ...req, data: { reason: 'x' } }),
  ])
  state = settled
  assert.equal(state.sessionTurns[5].status, 'completed')
  assert.notEqual(state.stopState.stopConfirmed, null)
  assert.equal(state.stopState.stopConfirmed.preemptedByCompletion, true)
  assert.equal(state.stopState.stopUnknown, null)

  let unknownStop = replay([
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'session.checking', req),
    makeEvent(3, 'turn.started', req),
    makeEvent(4, 'turn.terminated', { ...req, data: { status: 'interrupted' } }),
    makeEvent(5, 'stop.unknown', req),
  ])
  assert.equal(unknownStop.sessionTurns[5].status, 'running')
  assert.equal(unknownStop.stopState.stopUnknown.active, true)
  assert.equal(unknownStop.stopState.stopConfirmed, null)
  assert.equal(unknownStop.stopState.turnTerminated.status, 'interrupted')
})

test('illegal reconciliation and duplicate-start transitions cannot mutate an active turn', () => {
  const req = { sessionId: 6, requestId: 'req-i', threadId: 'thr-i', turnId: 'turn-i' }
  const state = replay([
    makeEvent(1, 'session.checking', req),
    makeEvent(2, 'turn.started', req),
    makeEvent(3, 'reconciliation.started', req),
    makeEvent(4, 'reconciliation.completed', req),
    makeEvent(5, 'request.rejected', req),
    makeEvent(6, 'turn.started', { ...req, turnId: 'turn-duplicate' }),
    makeEvent(7, 'text.delta', { ...req, data: { text: 'still one', itemId: 'm1' } }),
  ])
  assert.equal(state.sessionTurns[6].status, 'running')
  assert.equal(state.sessionTurns[6].turnId, 'turn-i')
  assert.equal(state.sessionTurns[6].deltaCount, 1)
  for (const seq of [3, 4, 5, 6]) {
    assert.equal(state.events.find(item => item.seq === seq).turnDisposition, 'duplicate-or-illegal', `seq ${seq}`)
  }
})

test('preview stream contract enforces contiguous sequence and refuses post-terminal mutation', () => {
  // Normal terminal settlement.
  let p = previewStreamProgress()
  for (const [kind, seq] of [['registered', 1], ['delta', 2], ['usage', 3], ['cancelRegistered', 4], ['terminal', 5], ['committed', 6]]) {
    const verdict = acceptPreviewStreamFrame(p, { kind, sequence: seq })
    assert.equal(verdict.accepted, true, `${kind}@${seq}`)
    p = verdict.progress
  }
  assert.equal(p.settled, true)
  assert.equal(acceptPreviewStreamFrame(p, { kind: 'delta', sequence: 7 }).reason, 'after-settlement')
  assert.equal(acceptPreviewStreamFrame(p, { kind: 'committed', sequence: 7 }).reason, 'after-settlement')

  // Duplicate and out-of-order frames leave the sequence expectation intact.
  p = previewStreamProgress()
  assert.equal(acceptPreviewStreamFrame(p, { kind: 'registered', sequence: 1 }).accepted, true)
  p = { expectedSequence: 2, nativeTerminalSeen: false, settled: false }
  assert.equal(acceptPreviewStreamFrame(p, { kind: 'delta', sequence: 1 }).reason, 'duplicate')
  assert.equal(acceptPreviewStreamFrame(p, { kind: 'delta', sequence: 3 }).reason, 'out-of-order')
  let verdict = acceptPreviewStreamFrame(p, { kind: 'delta', sequence: 2 })
  assert.equal(verdict.accepted, true)
  p = verdict.progress
  verdict = acceptPreviewStreamFrame(p, { kind: 'terminal', sequence: 3 })
  assert.equal(verdict.accepted, true)
  p = verdict.progress
  // A frame after terminal that is not the durable committed frame is refused
  // without advancing, so the valid committed frame can still settle.
  assert.equal(acceptPreviewStreamFrame(p, { kind: 'delta', sequence: 4 }).reason, 'after-terminal')
  verdict = acceptPreviewStreamFrame(p, { kind: 'committed', sequence: 4 })
  assert.equal(verdict.accepted, true)
  assert.equal(verdict.progress.settled, true)

  // notSent / unknown are honest settlements and cannot be followed by committed.
  for (const terminalKind of ['notSent', 'unknown']) {
    p = previewStreamProgress()
    let v = acceptPreviewStreamFrame(p, { kind: 'registered', sequence: 1 })
    v = acceptPreviewStreamFrame(v.progress, { kind: terminalKind, sequence: 2 })
    assert.equal(v.accepted, true)
    assert.equal(v.progress.settled, true)
    assert.equal(acceptPreviewStreamFrame(v.progress, { kind: 'committed', sequence: 3 }).reason, 'after-settlement')
  }

  // Unrecognized kinds are ignored without changing state or advancing sequence.
  p = previewStreamProgress()
  const unknownKind = acceptPreviewStreamFrame(p, { kind: 'future-kind', sequence: 1 })
  assert.equal(unknownKind.accepted, false)
  assert.equal(unknownKind.reason, 'unknown-kind')
  assert.deepEqual(unknownKind.progress, p)

  for (const kind of ['terminal', 'committed', 'unknown', 'notSent', 'cancelRegistered']) {
    assert.equal(previewStreamDisablesCancel(kind), true, kind)
  }
  for (const kind of ['registered', 'delta', 'usage']) {
    assert.equal(previewStreamDisablesCancel(kind), false, kind)
  }
  assert.equal(previewStreamObservedStage('committed', 'text'), 'completed')
  assert.equal(previewStreamObservedStage('committed', 'cancelled'), 'cancelled')
  assert.equal(previewStreamObservedStage('committed', 'empty'), 'incomplete')
  assert.equal(previewStreamObservedStage('committed', 'future'), 'incomplete')
  assert.equal(previewStreamObservedStage('registered', null), 'registered')
  assert.equal(previewStreamObservedStage('unknown-kind', null), null)
})

test('frontend projection treats unrecognized persistent state as attention and decouples stream target', () => {
  assert.equal(previewTurnState('completed'), 'completed')
  assert.equal(previewTurnState('garbled'), 'invalid')
  assert.equal(previewTurnRequiresAttention('completed'), false)
  assert.equal(previewTurnRequiresAttention('notSent'), false)
  assert.equal(previewTurnRequiresAttention('pending'), true)
  assert.equal(previewTurnRequiresAttention('unknown'), true)
  assert.equal(previewTurnRequiresAttention('garbled'), true)

  const completed = { request: 'r1', prompt: 'hi', state: 'completed', cancelRegistered: false, reconciled: false, outcome: null }
  const invalid = { ...completed, state: 'garbled' }
  const session = previewSession([completed])
  assert.equal(previewSessionStatus(session, false), 'idle')
  assert.equal(previewSessionStatus(session, true), 'running')
  assert.equal(previewSessionStatus({ ...session, locked: true }, false), 'needs_human')
  assert.equal(previewSessionStatus(previewSession([invalid]), false), 'needs_human')
  assert.equal(previewSessionStatus(previewSession([{ ...completed, state: 'pending' }]), false), 'needs_human')
  assert.equal(previewSessionStatus(previewSession([]), false), 'idle')

  const stream = { agent: 'dsh', id: 's', request: 'r2', observedStage: 'replying', startedAt: 10, cancelRegistered: true }
  assert.equal(previewStreamIsActive(stream), true)
  assert.equal(previewStreamIsActive({ ...stream, observedStage: 'completed' }), false)
  assert.equal(previewStreamMatches(stream, 'dsh', 's'), true)
  assert.equal(previewStreamMatches(stream, 'dsh', 'other'), false)
  assert.equal(previewStreamTargetsSession(stream, 'dsh', 's'), true)
  assert.equal(previewStreamTargetsSession({ ...stream, observedStage: 'cancelled' }, 'dsh', 's'), false)
  assert.equal(previewStreamTargetsSession(null, 'dsh', 's'), false)
  assert.equal(activityStageIsActive('saving'), true)
  assert.equal(activityStageIsActive('unknown'), false)

  const unified = previewSessionsToUnified({ sessions: [previewSession([invalid])] }, null)
  assert.equal(unified[0].status, 'needs_human')
  assert.equal(unified[0].activity.stage, 'unknown')
})
