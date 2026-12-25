#!/usr/bin/env node
// Post-GC retained heap for the official 9,100 unique-frame workload.
import * as optimized from '../wt/combo/apps/desktop/src/runtime.ts'
import * as frozen from '../wt/combo/apps/desktop/test/fixtures/runtime-frozen.ts'

function makeEvent(runtimeId, seq, kind, extra = {}) {
  return {
    version: 1, runtimeId, seq, kind,
    sessionId: extra.sessionId ?? null,
    requestId: extra.requestId ?? null,
    threadId: extra.threadId ?? null,
    turnId: extra.turnId ?? null,
    data: extra.data ?? null,
  }
}
function build(runtimes, deltas) {
  const perRuntime = []
  for (let r = 0; r < runtimes; r += 1) {
    const runtimeId = 'rt-' + String(r).padStart(4, '0')
    const sessionId = r + 1
    const requestId = 'req-' + r
    const threadId = 'thr-' + r
    const turnId = 'turn-' + r
    const frames = []
    let seq = 0
    const push = (kind, extra) => { seq += 1; frames.push(makeEvent(runtimeId, seq, kind, extra)) }
    push('runtime.connecting', {})
    push('process.started', { data: { pid: 4000 + r, contained: true } })
    push('connection.initialized', {})
    push('runtime.ready', {})
    push('session.checking', { sessionId, requestId })
    push('turn.started', { sessionId, requestId, threadId, turnId })
    for (let d = 0; d < deltas; d += 1) push('text.delta', { sessionId, requestId, threadId, turnId, data: { text: 'x' } })
    push('runtime.unknown_kind', { sessionId, requestId })
    push('turn.completed', { sessionId, requestId, threadId, turnId })
    for (let d = 0; d < 9; d += 1) frames.push(frames[frames.length - 9 + d])
    perRuntime.push(frames)
  }
  return perRuntime
}
function collect() { if (typeof global.gc === 'function') global.gc() }
function heap() { return process.memoryUsage().heapUsed }
function reduce(mod, perRuntime) {
  let state = mod.createActivityState()
  for (const frames of perRuntime) {
    const cursor = mod.eventCursor()
    for (const event of frames) {
      state = mod.reduceRuntimeEvent(state, event, cursor(event), 1_700_000_000_000 + event.seq)
    }
  }
  return state
}

const perRuntime = build(100, 83)
collect()
const beforeFrozen = heap()
const frozenState = reduce(frozen, perRuntime)
const frozenNoGc = heap()
collect()
const frozenRetained = heap()
collect()
const beforeOpt = heap()
const optState = reduce(optimized, perRuntime)
const optNoGc = heap()
collect()
const optRetained = heap()

const report = {
  gc_exposed: typeof global.gc === 'function',
  uniqueKeysFrozen: Object.keys(frozenState.seenEventKeys).length,
  uniqueKeysOptimized: Object.keys(optState.seenEventKeys).length,
  frozenHeapDeltaMbNoGc: Number(((frozenNoGc - beforeFrozen) / 1048576).toFixed(3)),
  frozenRetainedHeapDeltaMb: Number(((frozenRetained - beforeFrozen) / 1048576).toFixed(3)),
  optimizedHeapDeltaMbNoGc: Number(((optNoGc - beforeOpt) / 1048576).toFixed(3)),
  optimizedRetainedHeapDeltaMb: Number(((optRetained - beforeOpt) / 1048576).toFixed(3)),
}
console.log(JSON.stringify(report, null, 2))
if (report.uniqueKeysFrozen !== 9100 || report.uniqueKeysOptimized !== 9100) process.exit(1)
