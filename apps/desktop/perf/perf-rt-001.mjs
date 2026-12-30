#!/usr/bin/env node
// PERF-RT-001 - reproducible runtime/stream performance harness.
//
// It measures the frozen reducer and the optimized reducer on identical
// workloads, asserts that both produce the same state, and reports the
// scaling curve, the heap growth and the measured complexity of both.
//
// The frozen reducer is the verbatim candidate a872bb71 copy checked in as
// apps/desktop/test/fixtures/runtime-frozen.ts. It is the reference for every
// correctness claim in this harness.
//
// Usage:
//   node --expose-gc apps/desktop/perf/perf-rt-001.mjs [--out report.json]
//
// Exit code 0 means every invariant and every differential comparison held.

import { writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

import * as optimized from '../src/runtime.ts'
import * as frozen from '../test/fixtures/runtime-frozen.ts'
import { acceptPreviewStreamFrame, previewStreamProgress } from '../src/stateContract.ts'
import { groupUnifiedSessions, previewSessionsToUnified } from '../src/unifiedSession.ts'

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const outPath = outIndex >= 0 ? args[outIndex + 1] : null
const repeatIndex = args.indexOf('--repeat')
const repeats = repeatIndex >= 0 ? Math.max(1, Number(args[repeatIndex + 1]) || 1) : 3

const UNKNOWN_KIND = 'runtime.unknown_kind'
const DUPLICATES_PER_RUNTIME = 9
const DELTAS_PER_RUNTIME = 83
const RUNTIMES = 100

function makeEvent(runtimeId, seq, kind, extra = {}) {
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

function buildRuntimeFrames(runtimeIndex, deltas) {
  const runtimeId = 'rt-' + String(runtimeIndex).padStart(4, '0')
  const sessionId = runtimeIndex + 1
  const requestId = 'req-' + runtimeIndex
  const threadId = 'thr-' + runtimeIndex
  const turnId = 'turn-' + runtimeIndex
  const frames = []
  let seq = 0
  const push = (kind, extra) => {
    seq += 1
    frames.push(makeEvent(runtimeId, seq, kind, extra))
  }
  push('runtime.connecting', {})
  push('process.started', { data: { pid: 4000 + runtimeIndex, contained: true } })
  push('connection.initialized', {})
  push('runtime.ready', {})
  push('session.checking', { sessionId, requestId })
  push('turn.started', { sessionId, requestId, threadId, turnId })
  for (let d = 0; d < deltas; d += 1) {
    push('text.delta', { sessionId, requestId, threadId, turnId, data: { text: 'x' } })
  }
  push(UNKNOWN_KIND, { sessionId, requestId })
  push('turn.completed', { sessionId, requestId, threadId, turnId })
  for (let d = 0; d < DUPLICATES_PER_RUNTIME; d += 1) {
    frames.push(frames[frames.length - DUPLICATES_PER_RUNTIME + d])
  }
  return frames
}

function buildStream(runtimes, deltas) {
  const perRuntime = []
  for (let r = 0; r < runtimes; r += 1) perRuntime.push(buildRuntimeFrames(r, deltas))
  const flat = []
  for (const frames of perRuntime) for (const frame of frames) flat.push(frame)
  return { perRuntime, flat }
}

function collect() {
  if (typeof globalThis.gc === 'function') globalThis.gc()
}

function heapUsed() {
  return process.memoryUsage().heapUsed
}

// Canonical form for the comparison: the seen-key set is compared by sorted
// membership, because the persistent set enumerates in sorted order while the
// frozen plain object enumerates in insertion order. Membership is identical.
function normalize(state) {
  const seen = {}
  for (const key of Object.keys(state.seenEventKeys).sort()) seen[key] = true
  return { ...state, seenEventKeys: seen }
}

// Both reducers must see the same clock, otherwise the recorded timestamps
// would differ and the state comparison would be meaningless.
const FIXED_CLOCK_MS = 1_700_000_000_000

function runReducer(module, perRuntime, flat) {
  let state = module.createActivityState()
  let accepted = 0
  let ignored = 0
  let unknownKindRecorded = 0
  const startedAt = FIXED_CLOCK_MS
  const reduceStart = performance.now()
  for (const frames of perRuntime) {
    const cursor = module.eventCursor()
    for (const frame of frames) {
      const result = cursor(frame)
      const previous = state
      state = module.reduceRuntimeEvent(state, frame, result, startedAt + frame.seq)
      if (result === 'ignored') { ignored += 1; continue }
      if (state === previous) continue
      accepted += 1
      const newest = state.events[state.events.length - 1]
      if (newest && newest.kind === UNKNOWN_KIND) unknownKindRecorded += 1
    }
  }
  const reduceMs = performance.now() - reduceStart
  return { state, accepted, ignored, unknownKindRecorded, reduceMs }
}

function runRuntimeEventBenchmark(runtimes, deltas) {
  const { perRuntime, flat } = buildStream(runtimes, deltas)
  const uniqueFrames = runtimes * (deltas + 8)

  const sortStart = performance.now()
  const sorted = frozen.sortAndDedupeEvents(flat)
  const sortMs = performance.now() - sortStart

  // Heap is reported twice. The transient delta is what the workload
  // allocated before a collection happened, the retained delta is the live
  // set that survives a forced collection. Only the retained number is the
  // memory the reducer keeps; the transient number is allocation churn.
  const measureReducer = (module) => {
    collect()
    const baseline = heapUsed()
    const run = runReducer(module, perRuntime, flat)
    const transient = heapUsed()
    collect()
    const retained = heapUsed()
    return {
      run,
      transientMb: (transient - baseline) / 1048576,
      retainedMb: (retained - baseline) / 1048576,
    }
  }
  const frozenMeasure = measureReducer(frozen)
  const optimizedMeasure = measureReducer(optimized)
  const frozenRun = frozenMeasure.run
  const optimizedRun = optimizedMeasure.run

  const identical =
    JSON.stringify(normalize(frozenRun.state)) === JSON.stringify(normalize(optimizedRun.state))

  const state = optimizedRun.state
  const turns = Object.values(state.sessionTurns)
  const completed = turns.filter(turn => turn.status === 'completed').length
  const falseStopConfirmed = state.stopState.stopConfirmed !== null ? 1 : 0
  const seenKeys = Object.keys(state.seenEventKeys).length
  const timelineKeys = new Set(state.events.map(event => event.runtimeId + ':' + event.seq))
  const turnDeltaMismatch = turns.filter(
    turn => turn.status === 'completed' && turn.deltaCount !== deltas,
  ).length

  const violations = []
  if (state.events.length > optimized.MAX_RETAINED_EVENTS) violations.push('timeline exceeds MAX_RETAINED_EVENTS')
  if (timelineKeys.size !== state.events.length) violations.push('duplicate keys in the retained timeline')
  if (seenKeys !== uniqueFrames) violations.push('seenEventKeys does not cover every unique frame')
  if (completed !== runtimes) violations.push('completed turn count does not match the runtime count')
  if (falseStopConfirmed !== 0) violations.push('stop confirmed without a stop request')
  if (turnDeltaMismatch !== 0) violations.push('delta count mismatch on a completed turn')
  if (!identical) violations.push('optimized reducer state differs from the frozen reducer')

  const measure = (run, heap) => ({
    reduceMs: Number(run.reduceMs.toFixed(3)),
    fpsOverTotalFrames: Number(((flat.length / run.reduceMs) * 1000).toFixed(1)),
    fpsOverAcceptedFrames: Number(((run.accepted / run.reduceMs) * 1000).toFixed(1)),
    msPerUniqueFrame: Number((run.reduceMs / uniqueFrames).toFixed(5)),
    heapTransientMb: Number(heap.transientMb.toFixed(3)),
    heapRetainedMb: Number(heap.retainedMb.toFixed(3)),
  })

  return {
    runtimes,
    deltas,
    totalFrames: flat.length,
    uniqueFrames,
    sortedFrames: sorted.length,
    ignored: optimizedRun.ignored,
    accepted: optimizedRun.accepted,
    unknownKindRecorded: optimizedRun.unknownKindRecorded,
    completed,
    falseStopConfirmed,
    seenEventKeys: seenKeys,
    retainedTimeline: state.events.length,
    droppedEventCount: state.droppedEventCount,
    sortMs: Number(sortMs.toFixed(3)),
    statesIdentical: identical,
    frozen: measure(frozenRun, frozenMeasure),
    optimized: measure(optimizedRun, optimizedMeasure),
    speedup: Number((frozenRun.reduceMs / optimizedRun.reduceMs).toFixed(1)),
    invariantViolations: violations.length,
    violations,
  }
}

function runPreviewStreamBenchmark(sessions, framesPerSession) {
  collect()
  const heapBefore = heapUsed()
  const progressBySession = []
  for (let s = 0; s < sessions; s += 1) progressBySession.push(previewStreamProgress())
  const kinds = ['registered', 'delta', 'usage']
  let accepted = 0
  let rejected = 0
  const start = performance.now()
  for (let s = 0; s < sessions; s += 1) {
    let progress = progressBySession[s]
    for (let f = 0; f < framesPerSession; f += 1) {
      const kind = f === framesPerSession - 1
        ? 'committed'
        : f === framesPerSession - 2
          ? 'terminal'
          : kinds[f % kinds.length]
      const verdict = acceptPreviewStreamFrame(progress, { kind, sequence: f + 1 })
      progress = verdict.progress
      if (verdict.accepted) accepted += 1
      else rejected += 1
    }
    progressBySession[s] = progress
  }
  const elapsed = performance.now() - start
  const heapAfter = heapUsed()
  return {
    sessions,
    framesPerSession,
    totalFrames: sessions * framesPerSession,
    accepted,
    rejected,
    elapsedMs: Number(elapsed.toFixed(3)),
    fps: Number(((sessions * framesPerSession / elapsed) * 1000).toFixed(1)),
    heapDeltaBytes: heapAfter - heapBefore,
  }
}

function runUnifiedSessionBenchmark(sessions) {
  const agents = ['deepseek-harness', 'antigravity', 'minimax-code', 'cursor-agent']
  const now = Date.now()
  const day = 24 * 3600 * 1000
  const previewSessions = []
  for (let s = 0; s < sessions; s += 1) {
    const bucket = s % 4
    const createdAt = bucket === 3 ? null : Math.floor((now - bucket * day) / 1000)
    previewSessions.push({
      id: 'ps-' + s,
      agent: agents[s % agents.length],
      title: '合成会话 ' + s,
      nativeSessionId: null,
      projectId: (s % 7) + 1,
      cwd: '/tmp/synthetic/' + s,
      createdAt,
      locked: s % 10 === 0,
      history: [{
        prompt: '合成请求',
        state: 'completed',
        outcome: null,
        cancelRegistered: false,
        reconciled: false,
        startedAt: createdAt ?? 0,
        finishedAt: createdAt ?? 0,
      }],
    })
  }
  const snapshot = { schema: 1, sessions: previewSessions }
  collect()
  const heapBefore = heapUsed()
  const start = performance.now()
  const unified = previewSessionsToUnified(snapshot, null, [])
  const groups = groupUnifiedSessions(unified, now)
  const elapsed = performance.now() - start
  const heapAfter = heapUsed()
  const uniqueKeys = new Set(unified.map(item => item.key)).size
  const idle = unified.filter(item => item.status === 'idle').length
  const needsHuman = unified.filter(item => item.status === 'needs_human').length
  const violations = []
  if (uniqueKeys !== sessions) violations.push('unified session keys are not unique')
  if (idle + needsHuman !== sessions) violations.push('unified session status does not cover every session')
  return {
    sessions,
    elapsedMs: Number(elapsed.toFixed(3)),
    uniqueKeys,
    groups: groups.length,
    idle,
    needsHuman,
    heapDeltaBytes: heapAfter - heapBefore,
    invariantViolations: violations.length,
    violations,
  }
}

const scalingSizes = [
  { runtimes: 10, deltas: DELTAS_PER_RUNTIME },
  { runtimes: 20, deltas: DELTAS_PER_RUNTIME },
  { runtimes: 50, deltas: DELTAS_PER_RUNTIME },
  { runtimes: 100, deltas: DELTAS_PER_RUNTIME },
  { runtimes: 200, deltas: DELTAS_PER_RUNTIME },
  { runtimes: 1, deltas: 9090 },
]

const report = {
  schema_version: 2,
  task: 'PERF-RT-001',
  generated_at: new Date().toISOString(),
  node: process.version,
  platform: process.platform + ' ' + process.arch,
  gc_exposed: typeof globalThis.gc === 'function',
  frozen_reducer: 'apps/desktop/test/fixtures/runtime-frozen.ts (candidate a872bb71)',
  headline: null,
  scaling: [],
  previewStream: null,
  unifiedSession: null,
}

for (const size of scalingSizes) {
  report.scaling.push(runRuntimeEventBenchmark(size.runtimes, size.deltas))
}
report.headline = report.scaling.find(
  item => item.runtimes === RUNTIMES && item.deltas === DELTAS_PER_RUNTIME,
)
// The headline workload is repeated so the receipt can quote one canonical
// median instead of a single noisy sample.
report.repeats = []
for (let iteration = 0; iteration < repeats; iteration += 1) {
  const item = runRuntimeEventBenchmark(RUNTIMES, DELTAS_PER_RUNTIME)
  report.repeats.push({
    iteration: iteration + 1,
    frozenReduceMs: item.frozen.reduceMs,
    optimizedReduceMs: item.optimized.reduceMs,
    speedup: item.speedup,
    frozenHeapTransientMb: item.frozen.heapTransientMb,
    frozenHeapRetainedMb: item.frozen.heapRetainedMb,
    optimizedHeapTransientMb: item.optimized.heapTransientMb,
    optimizedHeapRetainedMb: item.optimized.heapRetainedMb,
    statesIdentical: item.statesIdentical,
  })
}
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
report.canonical = {
  note: 'Medians over the repeated headline workload. Quote these numbers, not a single sample.',
  repeats: report.repeats.length,
  frozenReduceMsMedian: Number(median(report.repeats.map(r => r.frozenReduceMs)).toFixed(3)),
  optimizedReduceMsMedian: Number(median(report.repeats.map(r => r.optimizedReduceMs)).toFixed(3)),
  speedupMedian: Number(median(report.repeats.map(r => r.speedup)).toFixed(1)),
  frozenHeapTransientMbMedian: Number(median(report.repeats.map(r => r.frozenHeapTransientMb)).toFixed(3)),
  frozenHeapRetainedMbMedian: Number(median(report.repeats.map(r => r.frozenHeapRetainedMb)).toFixed(3)),
  optimizedHeapTransientMbMedian: Number(median(report.repeats.map(r => r.optimizedHeapTransientMb)).toFixed(3)),
  optimizedHeapRetainedMbMedian: Number(median(report.repeats.map(r => r.optimizedHeapRetainedMb)).toFixed(3)),
  allStatesIdentical: report.repeats.every(r => r.statesIdentical),
}
report.previewStream = runPreviewStreamBenchmark(50, 200)
report.unifiedSession = runUnifiedSessionBenchmark(250)

const failures = []
for (const item of report.scaling) {
  if (item.invariantViolations !== 0) {
    failures.push('runtime invariant violation: ' + JSON.stringify(item.violations))
  }
  if (item.sortedFrames !== item.uniqueFrames) {
    failures.push('sortAndDedupeEvents did not keep every unique frame')
  }
  if (!item.statesIdentical) {
    failures.push('optimized state differs from the frozen state at runtimes=' + item.runtimes)
  }
}
if (report.previewStream.accepted !== report.previewStream.totalFrames) {
  failures.push('preview stream rejected a frame it should have accepted')
}
if (report.unifiedSession.invariantViolations !== 0) {
  failures.push('unified session invariant violation: ' + JSON.stringify(report.unifiedSession.violations))
}
report.failures = failures

const json = JSON.stringify(report, null, 2)
if (outPath) writeFileSync(outPath, json + '\n')
console.log(json)
process.exit(failures.length === 0 ? 0 : 1)
