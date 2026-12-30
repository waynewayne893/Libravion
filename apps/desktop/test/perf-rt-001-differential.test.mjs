// PERF-RT-001 differential test.
//
// The optimized reducer must be observationally identical to the frozen one.
// The frozen reducer is checked in as a verbatim fixture so the comparison runs
// on identical workloads: same frames, same cursor verdicts, same order.
//
// Each scenario states an absolute property (what the state must look like) and
// additionally compares the optimized and the frozen state segment by segment.
// The properties cover the semantics the Stage 01 authorization requires to
// survive the optimization: arbitrarily late duplicates, stale and cross-runtime
// events, gaps, terminal protection and first-settlement semantics.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as optimized from '../src/runtime.ts'
import * as frozen from './fixtures/runtime-frozen.ts'

function frame(runtimeId, seq, kind, extra = {}) {
  return {
    version: 1,
    runtimeId,
    seq,
    kind,
    sessionId: extra.sessionId ?? null,
    requestId: extra.requestId ?? null,
    threadId: extra.threadId ?? null,
    turnId: extra.turnId ?? null,
    data: extra.data ?? null,
  }
}

// Both reducers must see the same cursor verdicts, so one cursor per runtime
// channel is shared by the two runs.
function reduceBoth(segments) {
  let optimizedState = optimized.createActivityState()
  let frozenState = frozen.createActivityState()
  const optimizedCursor = optimized.eventCursor()
  const frozenCursor = frozen.eventCursor()
  const states = []
  for (const frames of segments) {
    for (const event of frames) {
      const optimizedResult = optimizedCursor(event)
      const frozenResult = frozenCursor(event)
      assert.equal(optimizedResult, frozenResult, 'cursor verdicts must agree')
      optimizedState = optimized.reduceRuntimeEvent(optimizedState, event, optimizedResult, 1000 + event.seq)
      frozenState = frozen.reduceRuntimeEvent(frozenState, event, frozenResult, 1000 + event.seq)
    }
    states.push({ optimizedState, frozenState })
  }
  return states
}

function normalize(state) {
  return { ...state, seenEventKeys: { ...state.seenEventKeys } }
}

function assertIdentical(states, label) {
  for (const [index, entry] of states.entries()) {
    assert.deepStrictEqual(normalize(entry.optimizedState), normalize(entry.frozenState), label + ' segment ' + index)
    assert.deepStrictEqual(
      Object.keys(entry.optimizedState.seenEventKeys).sort(),
      Object.keys(entry.frozenState.seenEventKeys).sort(),
      label + ' segment ' + index + ': seen key sets must match',
    )
  }
}

test('a duplicate that arrives arbitrarily late leaves the state untouched', () => {
  const states = reduceBoth([
    [
      frame('rt-a', 1, 'runtime.connecting'),
      frame('rt-a', 2, 'runtime.ready'),
      frame('rt-a', 3, 'session.checking', { sessionId: 7, requestId: 'r1' }),
      frame('rt-a', 4, 'turn.started', { sessionId: 7, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
      frame('rt-a', 5, 'text.delta', { sessionId: 7, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
      frame('rt-a', 6, 'turn.completed', { sessionId: 7, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
    ],
    [
      // A very late duplicate of the first frame and of a mid-stream frame.
      frame('rt-a', 1, 'runtime.connecting'),
      frame('rt-a', 5, 'text.delta', { sessionId: 7, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
    ],
  ])
  assertIdentical(states, 'late duplicates')
  const before = states[0].optimizedState
  const after = states[1].optimizedState
  // Absolute property: the late duplicates changed nothing at all.
  assert.deepStrictEqual(normalize(after), normalize(before), 'late duplicates must be inert')
  assert.equal(after.sessionTurns[7].status, 'completed')
  assert.equal(after.sessionTurns[7].deltaCount, 1)
})

test('a frame from another runtime is inert, a same-runtime frame still applies', () => {
  const states = reduceBoth([
    [
      frame('rt-a', 1, 'runtime.connecting'),
      frame('rt-a', 2, 'runtime.ready'),
    ],
    [
      // A frame from a different runtime: the channel cursor rejects it.
      frame('rt-b', 1, 'runtime.connecting'),
    ],
    [
      // The next frame of the bound runtime is a normal next event.
      frame('rt-a', 3, 'runtime.ready'),
    ],
  ])
  assertIdentical(states, 'cross runtime')
  const first = states[0].optimizedState
  const foreign = states[1].optimizedState
  const next = states[2].optimizedState
  // Absolute property: the foreign runtime frame changed nothing.
  assert.deepStrictEqual(normalize(foreign), normalize(first), 'a foreign runtime frame must be inert')
  assert.equal(foreign.runtimeId, 'rt-a')
  assert.equal(Object.keys(foreign.seenEventKeys).length, 2)
  // Absolute property: the next frame of the bound runtime is applied.
  assert.equal(Object.keys(next.seenEventKeys).length, 3)
  assert.equal(next.events.length, first.events.length + 1)
})

test('a gap is recorded and never filled', () => {
  const states = reduceBoth([[
    frame('rt-a', 1, 'runtime.connecting'),
    frame('rt-a', 5, 'runtime.ready'),
  ]])
  assertIdentical(states, 'gap')
  const state = states[0].optimizedState
  assert.equal(state.hasGap, true)
  assert.equal(state.events.filter(event => event.gap).length, 1)
  assert.equal(state.events.length, 2, 'a gap must not synthesize a fill')
})

test('terminal protection and first settlement survive the optimization', () => {
  const states = reduceBoth([
    [
      frame('rt-a', 1, 'runtime.connecting'),
      frame('rt-a', 2, 'runtime.ready'),
      frame('rt-a', 3, 'session.checking', { sessionId: 3, requestId: 'r1' }),
      frame('rt-a', 4, 'turn.started', { sessionId: 3, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
      frame('rt-a', 5, 'text.delta', { sessionId: 3, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
      frame('rt-a', 6, 'turn.completed', { sessionId: 3, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
    ],
    [
      // A second completion for the same turn and a delta after the terminal.
      frame('rt-a', 7, 'turn.completed', { sessionId: 3, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
      frame('rt-a', 8, 'text.delta', { sessionId: 3, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
    ],
  ])
  assertIdentical(states, 'terminal protection')
  const settled = states[0].optimizedState
  const after = states[1].optimizedState
  // Absolute property: the turn settled once and stayed settled.
  assert.equal(settled.sessionTurns[3].status, 'completed')
  assert.equal(after.sessionTurns[3].status, 'completed')
  assert.equal(after.sessionTurns[3].deltaCount, 1)
  assert.equal(after.sessionTurns[3].finishedAt, settled.sessionTurns[3].finishedAt)
  assert.equal(after.stopState.stopConfirmed, null)
})

test('an unknown kind stays diagnostic only', () => {
  const states = reduceBoth([
    [
      frame('rt-a', 1, 'runtime.connecting'),
      frame('rt-a', 2, 'runtime.ready'),
    ],
    [frame('rt-a', 3, 'runtime.unknown_kind')],
  ])
  assertIdentical(states, 'unknown kind')
  const before = states[0].optimizedState
  const after = states[1].optimizedState
  assert.equal(after.events.filter(event => event.isUnknownKind).length, 1)
  // Absolute property: only the diagnostic timeline changed.
  assert.equal(after.phase, before.phase)
  assert.deepStrictEqual(after.sessionTurns, before.sessionTurns)
  assert.equal(after.stopState.stopConfirmed, null)
})

// A seeded fuzz run: every stream mixes duplicates, gaps, cross-runtime frames,
// unknown kinds and terminal events, and both reducers must stay identical.
test('randomized streams keep both reducers identical', () => {
  let seed = 0x5eed1234
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0x100000000
  }
  const kinds = [
    'runtime.connecting', 'runtime.ready', 'session.checking', 'turn.started',
    'text.delta', 'turn.completed', 'turn.failed', 'approval.requested',
    'approval.resolved', 'runtime.unknown_kind',
  ]
  for (let round = 0; round < 200; round += 1) {
    const frames = []
    const runtimes = ['rt-a', 'rt-b']
    const counters = { 'rt-a': 0, 'rt-b': 0 }
    const count = 1 + Math.floor(random() * 60)
    for (let i = 0; i < count; i += 1) {
      const runtimeId = runtimes[Math.floor(random() * runtimes.length)]
      const kind = kinds[Math.floor(random() * kinds.length)]
      const roll = random()
      let seq
      if (roll < 0.12 && frames.length > 0) {
        seq = frames[Math.floor(random() * frames.length)].seq
      } else if (roll < 0.22) {
        seq = counters[runtimeId] + 2 + Math.floor(random() * 3)
      } else {
        seq = counters[runtimeId] + 1
      }
      counters[runtimeId] = Math.max(counters[runtimeId], seq)
      frames.push(frame(runtimeId, seq, kind, {
        sessionId: 1 + (i % 3),
        requestId: 'req-' + (i % 3),
        threadId: 'thr-' + (i % 3),
        turnId: 'turn-' + (i % 3),
      }))
    }
    assertIdentical(reduceBoth([frames]), 'fuzz round ' + round)
  }
})
