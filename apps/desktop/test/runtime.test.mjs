import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  beginConnectAttempt,
  completeConnectAttempt,
  connectionPhaseLabel,
  createActivityState,
  createCodexRequest,
  eventCursor,
  failConnectAttempt,
  filterEventsForSession,
  isConnectedPhase,
  markManualDisconnect,
  reduceRuntimeEvent,
  resolveThreadContinuity,
  sessionChoice,
  sortAndDedupeEvents,
  turnStatusLabel,
} from '../src/runtime.ts'

function makeEvent(seq, kind, overrides = {}) {
  return {
    version: 1,
    runtimeId: overrides.runtimeId ?? 'rt-1',
    seq,
    kind,
    sessionId: overrides.sessionId ?? null,
    requestId: overrides.requestId ?? null,
    threadId: overrides.threadId ?? null,
    turnId: overrides.turnId ?? null,
    data: overrides.data ?? null,
  }
}

test('runtime cursor rejects stale, duplicate, cross-process and future-version frames', () => {
  const accept=eventCursor()
  const e={version:1,runtimeId:'r',seq:1}
  assert.equal(accept(e),'next')
  assert.equal(accept(e),'ignored')
  assert.equal(accept({...e,seq:2,version:2}),'ignored')
  assert.equal(accept({...e,seq:2,runtimeId:'other'}),'ignored')
  assert.equal(accept({...e,seq:3}),'gap')
  assert.equal(accept({...e,seq:2}),'ignored')
  assert.equal(accept({...e,seq:4}),'next')
})

test('choices stay per session, including notes after restored model', () => {
  const a={model:'a',effort:'high'}, b={model:'b',effort:'medium'}
  const saved=[{model:'a',requestedEffort:'high'},{model:null,requestedEffort:null}]
  assert.deepEqual(sessionChoice({1:a},2,[],b),b)
  assert.deepEqual(sessionChoice({1:a},1,[],b),a)
  assert.deepEqual(sessionChoice({},1,saved,b),a)
})

test('initialization events emitted before connect resolves are bound and never dropped', () => {
  const accept = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  assert.equal(state.phase, 'connecting')
  assert.equal(state.runtimeId, null)

  const initEvents = [
    makeEvent(1, 'runtime.connecting'),
    makeEvent(2, 'process.started', { data: { pid: 4242 } }),
    makeEvent(3, 'connection.initialized'),
    makeEvent(4, 'runtime.ready'),
  ]
  for (const ev of initEvents) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 1000 + ev.seq * 10)
  }
  // Even BEFORE completeConnectAttempt resolves, runtimeId & pid are bound and all 4 events exist.
  assert.equal(state.runtimeId, 'rt-1')
  assert.equal(state.process.pid, 4242)
  assert.equal(state.process.state, 'running')
  assert.equal(state.phase, 'ready')
  assert.equal(state.events.length, 4)
  assert.deepEqual(state.events.map(e => e.kind), [
    'runtime.connecting',
    'process.started',
    'connection.initialized',
    'runtime.ready',
  ])

  state = completeConnectAttempt(state, 'rt-1', 1050)
  assert.equal(state.connectedAt, 1040)
  assert.equal(isConnectedPhase(state.phase), true)

  // Connection / initialization failures during handshake are also retained.
  const acceptFail = eventCursor()
  let failed = beginConnectAttempt(createActivityState())
  for (const ev of [
    makeEvent(1, 'runtime.connecting', { runtimeId: 'rt-fail' }),
    makeEvent(2, 'process.started', { runtimeId: 'rt-fail', data: { pid: 5151 } }),
    makeEvent(3, 'initialization.failed', { runtimeId: 'rt-fail' }),
    makeEvent(4, 'runtime.closing', { runtimeId: 'rt-fail', data: { reason: 'initialization' } }),
    makeEvent(5, 'process.exit', { runtimeId: 'rt-fail', data: { pid: 5151, code: 1, forced: false } }),
    makeEvent(6, 'runtime.disconnected', { runtimeId: 'rt-fail' }),
  ]) {
    failed = reduceRuntimeEvent(failed, ev, acceptFail(ev), 2000 + ev.seq)
  }
  failed = failConnectAttempt(failed, '初始化失败', 2010)
  assert.equal(failed.phase, 'failed')
  assert.equal(failed.process.exitCode, 1)
  assert.equal(failed.events.length, 6)
})

test('events are ordered and deduplicated by (runtimeId, seq) and isolate sessions cleanly', () => {
  const unsorted = [
    makeEvent(3, 'turn.started', { runtimeId: 'rt-b', sessionId: 2 }),
    makeEvent(1, 'runtime.connecting', { runtimeId: 'rt-b' }),
    makeEvent(2, 'turn.completed', { runtimeId: 'rt-a', sessionId: 1 }),
    makeEvent(2, 'turn.completed', { runtimeId: 'rt-a', sessionId: 1 }),
    makeEvent(1, 'runtime.ready', { runtimeId: 'rt-a' }),
  ]
  const ordered = sortAndDedupeEvents(unsorted, { 'rt-a': 1, 'rt-b': 2 })
  assert.deepEqual(
    ordered.map(e => `${e.runtimeId}:${e.seq}`),
    ['rt-a:1', 'rt-a:2', 'rt-b:1', 'rt-b:3'],
  )

  const accept = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  const feed = [
    makeEvent(1, 'runtime.connecting'),
    makeEvent(2, 'runtime.ready'),
    makeEvent(3, 'session.checking', { sessionId: 1, requestId: 'req-1' }),
    makeEvent(4, 'thread.started', { sessionId: 1, requestId: 'req-1', threadId: 'thr-1' }),
    makeEvent(5, 'turn.started', { sessionId: 1, requestId: 'req-1', threadId: 'thr-1', turnId: 'turn-1' }),
    makeEvent(6, 'text.delta', { sessionId: 1, requestId: 'req-1', threadId: 'thr-1', turnId: 'turn-1', data: { itemId: 'm1', text: 'a' } }),
    makeEvent(7, 'text.delta', { sessionId: 1, requestId: 'req-1', threadId: 'thr-1', turnId: 'turn-1', data: { itemId: 'm1', text: 'a' } }),
    makeEvent(8, 'turn.completed', { sessionId: 1, requestId: 'req-1', threadId: 'thr-1', turnId: 'turn-1' }),
    makeEvent(9, 'runtime.ready'),
    makeEvent(10, 'session.checking', { sessionId: 2, requestId: 'req-2', threadId: 'thr-2' }),
    makeEvent(11, 'thread.resumed', { sessionId: 2, requestId: 'req-2', threadId: 'thr-2' }),
    makeEvent(12, 'turn.started', { sessionId: 2, requestId: 'req-2', threadId: 'thr-2', turnId: 'turn-2' }),
  ]
  for (const ev of feed) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 5000 + ev.seq * 100)
  }
  // Duplicate seq 12 must not duplicate.
  state = reduceRuntimeEvent(state, feed[feed.length - 1], accept(feed[feed.length - 1]), 7000)

  assert.equal(state.sessionTurns[1].status, 'completed')
  assert.equal(state.sessionTurns[1].deltaCount, 2)
  assert.equal(state.sessionTurns[2].status, 'running')
  assert.equal(state.sessionTurns[2].turnId, 'turn-2')

  // Only one timeline milestone should be recorded for multiple text.delta frames.
  // Session filter must strictly isolate sessionId === 1 without attributing null events to it.
  const s1Events = filterEventsForSession(state.events, 1, 'session')
  assert.equal(s1Events.filter(e => e.kind === 'text.delta').length, 1)
  assert.equal(s1Events.some(e => e.sessionId === 2), false)
  assert.equal(s1Events.some(e => e.sessionId === null), false)

  const unassociatedEvents = filterEventsForSession(state.events, 1, 'unassociated')
  assert.equal(unassociatedEvents.every(e => e.sessionId === null), true)
  assert.equal(unassociatedEvents.some(e => e.kind === 'runtime.ready'), true)

  const allEvents = filterEventsForSession(state.events, 1, 'all')
  assert.equal(allEvents.some(e => e.sessionId === 2), true)
  assert.equal(allEvents.some(e => e.sessionId === null && e.kind === 'runtime.ready'), true)
})

test('distinguishes local SQLite history recovery from verified native thread.resumed', () => {
  const persistedTurns = [{ model: 'gpt-6.3-astra', requestedEffort: 'low', threadId: 'thr-persisted', state: 'completed' }]
  let state = createActivityState()

  // Before connect or without thread.resumed, persisted threadId is strictly local history.
  let view = resolveThreadContinuity(1, persistedTurns, state)
  assert.equal(view.status, 'local-history')
  assert.match(view.label, /本地历史恢复/)

  // Connected runtime without running session 1 yet is STILL local-history.
  const accept = eventCursor()
  state = beginConnectAttempt(state)
  for (const ev of [
    makeEvent(1, 'runtime.connecting'),
    makeEvent(2, 'runtime.ready'),
  ]) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 1000)
  }
  view = resolveThreadContinuity(1, persistedTurns, state)
  assert.equal(view.status, 'local-history')

  // Real thread.resumed upgrades session 1 continuity to native-resumed.
  state = reduceRuntimeEvent(
    state,
    makeEvent(3, 'thread.resumed', { sessionId: 1, requestId: 'req-1', threadId: 'thr-persisted' }),
    accept(makeEvent(3, 'thread.resumed')),
    1200,
  )
  view = resolveThreadContinuity(1, persistedTurns, state)
  assert.equal(view.status, 'native-resumed')
  assert.match(view.label, /thread\.resumed/)

  // Session 2 starting fresh gets native-started.
  state = reduceRuntimeEvent(
    state,
    makeEvent(4, 'thread.started', { sessionId: 2, requestId: 'req-2', threadId: 'thr-new' }),
    accept(makeEvent(4, 'thread.started')),
    1300,
  )
  const view2 = resolveThreadContinuity(2, [], state)
  assert.equal(view2.status, 'native-started')
  assert.equal(view2.threadId, 'thr-new')

  // Once runtime disconnects, session 1 reverts to local-history honestly.
  state = reduceRuntimeEvent(
    state,
    makeEvent(5, 'runtime.closing', { data: { reason: 'user' } }),
    accept(makeEvent(5, 'runtime.closing')),
    1400,
  )
  state = reduceRuntimeEvent(
    state,
    makeEvent(6, 'runtime.disconnected'),
    accept(makeEvent(6, 'runtime.disconnected')),
    1500,
  )
  assert.equal(resolveThreadContinuity(1, persistedTurns, state).status, 'local-history')
})

test('tracks manual disconnect, idle reclaim, abnormal exit, and process.unknown distinctly', () => {
  function runExitSequence(closeReason, extra = []) {
    const accept = eventCursor()
    let s = beginConnectAttempt(createActivityState())
    const seqs = [
      makeEvent(1, 'runtime.connecting'),
      makeEvent(2, 'process.started', { data: { pid: 777 } }),
      makeEvent(3, 'runtime.ready'),
      makeEvent(4, 'runtime.closing', { data: { reason: closeReason } }),
      ...extra,
    ]
    for (const ev of seqs) {
      s = reduceRuntimeEvent(s, ev, accept(ev), 3000 + ev.seq * 10)
    }
    return s
  }

  const manual = runExitSequence('user', [
    makeEvent(5, 'process.exit', { data: { pid: 777, code: 0, forced: false } }),
    makeEvent(6, 'runtime.disconnected'),
  ])
  assert.equal(manual.phase, 'exited_user')
  assert.equal(connectionPhaseLabel(manual.phase), '已主动断开')

  const idle = runExitSequence('idle', [
    makeEvent(5, 'process.exit', { data: { pid: 777, code: 0, forced: false } }),
    makeEvent(6, 'runtime.disconnected'),
  ])
  assert.equal(idle.phase, 'exited_idle')
  assert.equal(connectionPhaseLabel(idle.phase), '空闲自动回收')

  const abnormal = runExitSequence('exit', [
    makeEvent(5, 'process.exit', { data: { pid: 777, code: 1, forced: false } }),
    makeEvent(6, 'runtime.disconnected'),
  ])
  assert.equal(abnormal.phase, 'exited_abnormal')
  assert.equal(abnormal.process.exitCode, 1)
  assert.equal(connectionPhaseLabel(abnormal.phase), '异常退出已断开')

  const unknownExit = runExitSequence('user', [
    makeEvent(5, 'process.unknown'),
  ])
  assert.equal(unknownExit.phase, 'process_unknown')
  assert.equal(unknownExit.process.state, 'unknown')
  assert.equal(markManualDisconnect(idle).phase, 'exited_idle')
})

test('tracks turn.unknown and reconciliation lifecycle accurately', () => {
  const accept = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  const flow = [
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'turn.unknown', { sessionId: 3, requestId: 'req-u', threadId: 'thr-3', turnId: 'turn-u' }),
    makeEvent(3, 'reconciliation.started', { sessionId: 3, requestId: 'req-u', threadId: 'thr-3', turnId: 'turn-u' }),
    makeEvent(4, 'reconciliation.completed', { sessionId: 3, requestId: 'req-u', threadId: 'thr-3', turnId: 'turn-u' }),
    makeEvent(5, 'runtime.ready'),
  ]
  for (const ev of flow) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 4000 + ev.seq * 50)
  }
  assert.equal(state.phase, 'ready')
  assert.equal(state.sessionTurns[3].status, 'reconciled')
  assert.equal(turnStatusLabel(state.sessionTurns[3].status), '对账已补录')
})

test('Desktop.tsx and ActivityPanel.tsx bind runtime v1 contract without dropping init events', () => {
  const desktop = readFileSync(new URL('../src/Desktop.tsx', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../src/ActivityPanel.tsx', import.meta.url), 'utf8')
  assert.match(desktop, /beginConnectAttempt/)
  assert.match(desktop, /boundRuntime = event\.runtimeId/)
  assert.match(desktop, /ActivityPanel/)
  assert.match(desktop, /resolveThreadContinuity/)
  assert.match(desktop, /reconcile/)
  // The read-only reconcile entry is offered by the unified session view.
  const unified = readFileSync(new URL('../src/UnifiedSessionView.tsx', import.meta.url), 'utf8')
  assert.match(unified, /检查连接状态/)
  assert.match(panel, /Agent Activity Panel/)
  assert.match(panel, /filterEventsForSession/)
  assert.match(panel, /closeReasonLabel/)
})

test('only the live Codex owner can publish output or authorize a stop', () => {
  const target = { runtimeId: 'rt', sessionId: 11, requestId: 'new', threadId: 'th', turnId: 'turn' }
  const owner = createCodexRequest('rt', 11, 'new')
  assert.equal(owner.ownsStop(target), false)
  assert.equal(owner.accept(makeEvent(1, 'turn.started', target)), true)
  for (const stale of [{ runtimeId: 'retired' }, { sessionId: 12 }, { requestId: 'old' },
    { threadId: 'other' }, { turnId: 'prior' }]) {
    const wrong = { ...target, ...stale }
    assert.equal(owner.ownsStop(wrong), false)
    assert.equal(owner.accept(makeEvent(2, 'text.delta', wrong)), false)
    assert.equal(owner.accept(makeEvent(3, 'turn.completed', wrong)), false)
  }
  assert.equal(owner.ownsStop(target), true)
  assert.equal(owner.accept(makeEvent(4, 'turn.terminated', target)), true)
  assert.equal(owner.ownsStop(target), false)
  assert.equal(owner.accept(makeEvent(5, 'text.delta', target)), false)
  owner.settle()
  assert.equal(owner.accept(makeEvent(6, 'turn.completed', target)), true)
  assert.equal(owner.accept(makeEvent(7, 'turn.started', target)), false)
  assert.equal(owner.accept(makeEvent(8, 'turn.unknown', target)), false)
})

test('a passive quota warning leaves idle and in-flight ownership and stop binding intact', () => {
  const ready = reduceRuntimeEvent(createActivityState(), makeEvent(1, 'runtime.ready'), 'next')
  const binding = { sessionId: 7, requestId: 'request', threadId: 'thread', turnId: 'turn' }
  const running = reduceRuntimeEvent(ready, makeEvent(2, 'turn.started', binding), 'next')
  for (const state of [ready, running]) {
    const next = reduceRuntimeEvent(state, makeEvent(3, 'resource.checked', {
      sessionId: 8, requestId: 'retired', data: { reason: 'quotaChanged' },
    }), 'next')
    assert.equal(next.phase, state.phase)
    assert.deepEqual(next.activeTurnBinding, state.activeTurnBinding)
    assert.deepEqual(next.sessionTurns, state.sessionTurns)
    assert.equal(next.activeRequestId, state.activeRequestId)
    assert.match(next.events.at(-1).label, /额度已变化/)
  }
})
