import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runContextBoundContinuityWrite } from '../src/continuityWrite.ts'

// This is the exact runner exported for Desktop.runContinuityWrite (Desktop
// passes contextKeyRef.current, selectionRef.current.projectId, the real
// continuityMutate, and refreshContinuity into it). These tests exercise the
// same two observable boundaries as Desktop: mutation result and later refresh.

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeRuntime(overrides = {}) {
  const s = {
    ctx: 'A:1', projectId: 1, busyFor: null, ambiguous: '', writeCalls: 0, refreshCalls: 0,
    ...overrides,
  }
  const runtime = {
    contextKey: () => s.ctx,
    projectId: () => s.projectId,
    write: async () => ({ ok: true, id: 71, eventReceived: true, ambiguousReceipt: false }),
    refreshContinuity: async () => { s.refreshCalls += 1 },
    setContinuityBusyFor: value => { s.busyFor = typeof value === 'function' ? value(s.busyFor) : value },
    setAmbiguousReceipt: value => { s.ambiguous = value },
    ...overrides,
  }
  if (!('write' in overrides)) runtime.write = async () => { s.writeCalls += 1; return { ok: true, id: 71, eventReceived: true, ambiguousReceipt: false } }
  if (!('refreshContinuity' in overrides)) runtime.refreshContinuity = async () => { s.refreshCalls += 1 }
  return { s, runtime }
}

const request = { kind: 'create', project: 1, goal: { objective: 'o', scope: 's', constraints: 'c', criteria: ['x'] } }
const okResult = { ok: true, id: 71, eventReceived: true, ambiguousReceipt: false }
const failResult = { ok: false, id: null, eventReceived: true, ambiguousReceipt: true, error: 'lost continuity.changed receipt; refreshed; not retried' }

test('F03-R1 sequence A (Desktop runner): old success after leaving context never returns success', async () => {
  const gate = deferred()
  let successCalls = 0
  const { s, runtime } = makeRuntime({})
  runtime.write = () => { s.writeCalls += 1; return gate.promise }
  const p = runContextBoundContinuityWrite(runtime, request, () => { successCalls += 1 })
  assert.equal(s.busyFor, 'A:1')
  s.ctx = 'B:2'
  gate.resolve(okResult)
  const out = await p
  assert.deepEqual(out, { ok: false, stale: true })
  assert.equal(successCalls, 0)
  assert.equal(s.ambiguous, '')
  assert.equal(s.writeCalls, 1, 'a mutation is never automatically retried')
  assert.equal(s.busyFor, null)
})

test('F03-R1 sequence B (Desktop runner): switch during the post-mutation refresh is stale', async () => {
  const started = deferred()
  const refreshGate = deferred()
  let successCalls = 0
  const { s, runtime } = makeRuntime({})
  runtime.write = async () => { s.writeCalls += 1; return okResult }
  runtime.refreshContinuity = () => { s.refreshCalls += 1; started.resolve(); return refreshGate.promise }
  const p = runContextBoundContinuityWrite(runtime, request, () => { successCalls += 1 })
  await started.promise
  assert.equal(successCalls, 1, 'success was current at the mutation-result boundary')
  assert.equal(s.busyFor, 'A:1')
  s.ctx = 'B:2'
  refreshGate.resolve()
  const out = await p
  assert.deepEqual(out, { ok: false, stale: true })
  assert.equal(s.writeCalls, 1)
  assert.equal(s.refreshCalls, 1)
  assert.equal(s.ambiguous, '')
  assert.equal(s.busyFor, null)
})

test('F03-R1: A→B→A has a new selection epoch; the first A result is still stale', async () => {
  const gate = deferred()
  let successCalls = 0
  const { s, runtime } = makeRuntime({})
  runtime.write = () => { s.writeCalls += 1; return gate.promise }
  const p = runContextBoundContinuityWrite(runtime, request, () => { successCalls += 1 })
  s.ctx = 'B:2'
  s.ctx = 'A:3'
  gate.resolve(okResult)
  const out = await p
  assert.deepEqual(out, { ok: false, stale: true })
  assert.equal(successCalls, 0)
  assert.equal(s.writeCalls, 1)
})

test('F03-R1: old failure after context switch does not overwrite current error state', async () => {
  const gate = deferred()
  const { s, runtime } = makeRuntime({})
  runtime.write = () => { s.writeCalls += 1; return gate.promise }
  const p = runContextBoundContinuityWrite(runtime, request)
  s.ctx = 'B:2'
  gate.resolve(failResult)
  const out = await p
  assert.deepEqual(out, { ok: false, stale: true })
  assert.equal(s.ambiguous, '')
  assert.equal(s.writeCalls, 1, 'no automatic retry after ambiguous loss of receipt')
})

test('F03-R1: a new operation in progress keeps its busy state when the old operation resolves', async () => {
  const gateA = deferred()
  const gateB = deferred()
  let writes = 0
  const { s, runtime } = makeRuntime({})
  runtime.write = () => (++writes === 1 ? gateA.promise : gateB.promise)
  const a = runContextBoundContinuityWrite(runtime, request)
  s.ctx = 'B:2'
  const b = runContextBoundContinuityWrite(runtime, request)
  assert.equal(s.busyFor, 'B:2')
  gateA.resolve(okResult)
  assert.deepEqual(await a, { ok: false, stale: true })
  assert.equal(s.busyFor, 'B:2', 'old finally must not clear the new context busy state')
  let bDone = false
  const bOutcome = b.then(out => { bDone = true; return out })
  await Promise.resolve()
  assert.equal(bDone, false)
  gateB.resolve(okResult)
  assert.deepEqual(await bOutcome, { ok: true, stale: false })
  assert.equal(s.busyFor, null)
  assert.equal(writes, 2)
})

test('F03-R1: current-context normal success still succeeds; normal failure reports an error and keeps no retry', async () => {
  const ok = makeRuntime({})
  ok.runtime.write = async () => { ok.s.writeCalls += 1; return okResult }
  let ids = []
  const okOut = await runContextBoundContinuityWrite(ok.runtime, request, id => ids.push(id))
  assert.deepEqual(okOut, { ok: true, stale: false })
  assert.deepEqual(ids, [71])
  assert.equal(ok.s.ambiguous, '')
  assert.equal(ok.s.refreshCalls, 1)
  assert.equal(ok.s.busyFor, null)

  const bad = makeRuntime({})
  bad.runtime.write = async () => { bad.s.writeCalls += 1; return failResult }
  const badOut = await runContextBoundContinuityWrite(bad.runtime, request)
  assert.deepEqual(badOut, { ok: false, stale: false, error: failResult.error })
  assert.equal(bad.s.ambiguous, failResult.error)
  assert.equal(bad.s.writeCalls, 1, 'ambiguous receipt is never retried automatically')
  assert.equal(bad.s.busyFor, null)
})
