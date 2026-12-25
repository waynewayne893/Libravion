#!/usr/bin/env node
// Independent PERF-RT-001 checks. Does not modify production code.
// Covers: late duplicates that bypass the sequential cursor, reducer purity,
// Record enumeration compatibility, repeated same-workload timing, and
// post-GC retained heap.

import { performance } from 'node:perf_hooks'
import * as optimized from '../wt/combo/apps/desktop/src/runtime.ts'
import * as frozen from '../wt/combo/apps/desktop/test/fixtures/runtime-frozen.ts'
import {
  createSeenEventKeys,
  withSeenEventKey,
  hasSeenEventKey,
  seenEventKeyCount,
} from '../wt/combo/apps/desktop/src/seenEventKeys.ts'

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

function collect() {
  if (typeof global.gc === 'function') global.gc()
}

function heapUsed() {
  return process.memoryUsage().heapUsed
}

function reduceStream(mod, frames, forceResult) {
  let state = mod.createActivityState()
  const cursor = mod.eventCursor()
  for (const event of frames) {
    const result = forceResult ?? cursor(event)
    state = mod.reduceRuntimeEvent(state, event, result, 1_700_000_000_000 + event.seq)
  }
  return state
}

function normalize(state) {
  const seen = {}
  for (const key of Object.keys(state.seenEventKeys).sort()) seen[key] = true
  return { ...state, seenEventKeys: seen }
}

const findings = []
function check(name, ok, detail) {
  findings.push({ name, ok, detail: detail ?? null })
}

// 1. Late duplicate delivered with cursor result 'accepted' so the reducer
//    itself must reject it via seenEventKeys. The sequential cursor would
//    otherwise drop it as ignored before the reducer runs.
{
  const first = [
    frame('rt-late', 1, 'runtime.connecting'),
    frame('rt-late', 2, 'runtime.ready'),
    frame('rt-late', 3, 'session.checking', { sessionId: 1, requestId: 'r1' }),
    frame('rt-late', 4, 'turn.started', { sessionId: 1, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
    frame('rt-late', 5, 'text.delta', { sessionId: 1, requestId: 'r1', threadId: 't1', turnId: 'u1', data: { text: 'a' } }),
    frame('rt-late', 6, 'turn.completed', { sessionId: 1, requestId: 'r1', threadId: 't1', turnId: 'u1' }),
  ]
  const late = frame('rt-late', 1, 'runtime.connecting')
  const opt = reduceStream(optimized, first)
  const frz = reduceStream(frozen, first)
  const optBefore = JSON.stringify(normalize(opt))
  const frzBefore = JSON.stringify(normalize(frz))
  const optAfterState = optimized.reduceRuntimeEvent(opt, late, 'accepted', 1_700_000_000_100)
  const frzAfterState = frozen.reduceRuntimeEvent(frz, late, 'accepted', 1_700_000_000_100)
  check('late duplicate with forced accepted leaves optimized state unchanged',
    JSON.stringify(normalize(optAfterState)) === optBefore)
  check('late duplicate with forced accepted leaves frozen state unchanged',
    JSON.stringify(normalize(frzAfterState)) === frzBefore)
  check('late duplicate optimized and frozen remain identical',
    JSON.stringify(normalize(optAfterState)) === JSON.stringify(normalize(frzAfterState)))
}

// 2. Reducer purity: previous state object and seen-key membership stay intact.
{
  const prev = optimized.createActivityState()
  const prevKeys = Object.keys(prev.seenEventKeys)
  const event = frame('rt-pure', 1, 'runtime.connecting')
  const next = optimized.reduceRuntimeEvent(prev, event, 'accepted', 1)
  check('reduceRuntimeEvent returns a new state object', next !== prev)
  check('previous seenEventKeys membership is unchanged',
    Object.keys(prev.seenEventKeys).length === prevKeys.length && !hasSeenEventKey(prev.seenEventKeys, 'rt-pure:1'))
  check('next state contains the new key', hasSeenEventKey(next.seenEventKeys, 'rt-pure:1'))
  const again = optimized.reduceRuntimeEvent(next, event, 'accepted', 2)
  check('duplicate reduce does not mutate the settled next state keys',
    seenEventKeyCount(next.seenEventKeys) === 1 && seenEventKeyCount(again.seenEventKeys) === 1)
}

// 3. Record enumeration compatibility.
{
  let view = createSeenEventKeys()
  view = withSeenEventKey(view, 'b:2')
  view = withSeenEventKey(view, 'a:1')
  view = withSeenEventKey(view, 'c:3')
  check('index access returns true for present keys', view['a:1'] === true && view['missing'] === undefined)
  check('in operator sees present keys', 'b:2' in view)
  const keys = Object.keys(view)
  check('Object.keys enumerates every inserted key', keys.sort().join(',') === 'a:1,b:2,c:3')
  const spread = { ...view }
  check('object spread copies enumerable true values', spread['a:1'] === true && spread['c:3'] === true)
  check('JSON.stringify of spread matches a plain Record',
    JSON.stringify(spread) === JSON.stringify({ 'a:1': true, 'b:2': true, 'c:3': true })
    || JSON.stringify(Object.fromEntries(Object.keys(spread).sort().map(k => [k, spread[k]])))
      === JSON.stringify({ 'a:1': true, 'b:2': true, 'c:3': true }))
}

// 4. Repeated same-workload timing for 100 runtimes / 83 deltas.
function buildStream(runtimes, deltas) {
  const perRuntime = []
  const flat = []
  for (let r = 0; r < runtimes; r += 1) {
    const runtimeId = 'rt-' + r
    const frames = [
      frame(runtimeId, 1, 'runtime.connecting'),
      frame(runtimeId, 2, 'runtime.ready'),
      frame(runtimeId, 3, 'session.checking', { sessionId: r + 1, requestId: 'req-' + r }),
      frame(runtimeId, 4, 'turn.started', { sessionId: r + 1, requestId: 'req-' + r, threadId: 'th-' + r, turnId: 'tu-' + r }),
    ]
    for (let d = 0; d < deltas; d += 1) {
      frames.push(frame(runtimeId, 5 + d, 'text.delta', {
        sessionId: r + 1, requestId: 'req-' + r, threadId: 'th-' + r, turnId: 'tu-' + r, data: { text: 'x' },
      }))
    }
    frames.push(frame(runtimeId, 5 + deltas, 'turn.completed', {
      sessionId: r + 1, requestId: 'req-' + r, threadId: 'th-' + r, turnId: 'tu-' + r,
    }))
    frames.push(frame(runtimeId, 6 + deltas, 'runtime.heartbeat'))
    frames.push(frame(runtimeId, 7 + deltas, 'unknown.kind'))
    // sequential duplicates, dropped by the cursor
    frames.push(frame(runtimeId, 1, 'runtime.connecting'))
    frames.push(frame(runtimeId, 5, 'text.delta', {
      sessionId: r + 1, requestId: 'req-' + r, threadId: 'th-' + r, turnId: 'tu-' + r, data: { text: 'x' },
    }))
    perRuntime.push(frames)
    flat.push(...frames)
  }
  return { perRuntime, flat }
}

function timeReducer(mod, perRuntime) {
  let state = mod.createActivityState()
  const start = performance.now()
  for (const frames of perRuntime) {
    const cursor = mod.eventCursor()
    for (const event of frames) {
      const result = cursor(event)
      state = mod.reduceRuntimeEvent(state, event, result, 1_700_000_000_000 + event.seq)
    }
  }
  return { ms: performance.now() - start, state }
}

const { perRuntime } = buildStream(100, 83)
const repeats = []
for (let i = 0; i < 3; i += 1) {
  collect()
  const frozenRun = timeReducer(frozen, perRuntime)
  collect()
  const heapBeforeOpt = heapUsed()
  const optRun = timeReducer(optimized, perRuntime)
  const heapAfterOptNoGc = heapUsed()
  collect()
  const heapAfterOptGc = heapUsed()
  collect()
  const heapBeforeFrz = heapUsed()
  const frozenAgain = timeReducer(frozen, perRuntime)
  const heapAfterFrzNoGc = heapUsed()
  collect()
  const heapAfterFrzGc = heapUsed()
  repeats.push({
    run: i + 1,
    frozenMs: Number(frozenRun.ms.toFixed(3)),
    optimizedMs: Number(optRun.ms.toFixed(3)),
    speedup: Number((frozenRun.ms / optRun.ms).toFixed(1)),
    statesIdentical: JSON.stringify(normalize(frozenRun.state)) === JSON.stringify(normalize(optRun.state)),
    optimizedHeapDeltaMbNoGc: Number(((heapAfterOptNoGc - heapBeforeOpt) / 1048576).toFixed(3)),
    optimizedRetainedHeapDeltaMb: Number(((heapAfterOptGc - heapBeforeOpt) / 1048576).toFixed(3)),
    frozenHeapDeltaMbNoGc: Number(((heapAfterFrzNoGc - heapBeforeFrz) / 1048576).toFixed(3)),
    frozenRetainedHeapDeltaMb: Number(((heapAfterFrzGc - heapBeforeFrz) / 1048576).toFixed(3)),
    seenKeys: Object.keys(optRun.state.seenEventKeys).length,
  })
}

const report = {
  gc_exposed: typeof global.gc === 'function',
  findings,
  failures: findings.filter(f => !f.ok).map(f => f.name),
  repeats,
}
console.log(JSON.stringify(report, null, 2))
process.exit(report.failures.length === 0 && repeats.every(r => r.statesIdentical) ? 0 : 1)
