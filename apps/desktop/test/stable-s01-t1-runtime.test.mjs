import { transportFixture } from './providerFixture.mjs'
// S01-T1 — ACP / Native Preview turn settlement and recovery.
//
// These tests drive the real `usePreviewHost` hook through its Tauri boundary.
// The host is replaced by an explicit scripted snapshot/channel: no provider,
// no file write and no timer-based completion is involved.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule, React, TestRenderer, act, closeComponentServer } from './componentHarness.mjs'
import {
  activityStageIsActive,
  previewSessionsToUnified,
  previewStreamIsActive,
} from '../src/unifiedSession.ts'

after(closeComponentServer)
globalThis.window = globalThis

const TURN_REQUEST = 'req-1'
const NEXT_REQUEST = 'req-2'
const THIRD_REQUEST = 'req-3'

function turn(request, prompt, state = 'pending', outcome = null) {
  return { request, prompt, state, outcome, cancelRegistered: false, reconciled: false }
}

function outcome(request, text = 'OK', businessResult = 'text', stopReason = 'end_turn') {
  return {
    runtimeId: 'rt', sessionId: 'native', requestId: request, jsonRpcId: 4,
    text, messageId: 'm1', stopReason, businessResult,
    usageUpdates: [{ used: 7, size: 2048 }], textChunks: text ? 1 : 0,
    permissionRequested: false, stopConfirmed: false,
  }
}

function session(id, history = [], locked = false) {
  return {
    agent: 'dsh', id, title: id, nativeSessionId: id === 's-local' ? 'native' : `native-${id}`,
    cwd: 'C:/fixture', createdAt: 1, model: 'model', effort: 'high', config: {},
    open: true, present: true, locked, history,
  }
}

function snapshot({ history = [], next = TURN_REQUEST, locked = false, other = [] } = {}) {
  return {
    schema: 1, mode: 'persistent-preview', storeError: null,
    agents: { dsh: {
      label: 'DeepSeek Harness', connected: true, blocked: false, reason: null,
      runtime: 'rt', transport: 't', hello: null, catalog: null, authState: 'verified',
      jobActive: 1, connecting: false, lastError: null, safeToStart: true,
      autoReconnectUsed: false, manualDisconnect: false, next,
      install: {}, quota: { status: 'unknown', buckets: [] },
    } },
    sessions: [session('s-local', history, locked), ...other],
  }
}

function frame(sequence, kind, payload = null, overrides = {}) {
  return {
    agent: 'dsh', runtime: 'rt', transport: 't', session: 's-local', nativeSession: 'native',
    request: TURN_REQUEST, sequence, kind, payload, message: null, ...overrides,
  }
}

async function mountHook() {
  const previewHostModule = await loadDesktopModule('/src/previewHost.ts')
  const usePreviewHost = previewHostModule.usePreviewHost
  let host
  function Fixture() { host = usePreviewHost(); return null }
  let renderer
  await act(async () => { renderer = TestRenderer.create(React.createElement(Fixture)) })
  return { host: () => host, renderer }
}

function tauriMock(initial) {
  let latest = initial
  const operations = []
  const sends = []
  globalThis.__TAURI_INTERNALS__ = {
    invoke(raw, args) {
      const [command, { request, events }] = transportFixture(raw, args)
      assert.equal(command, 'native_preview_request')
      operations.push(request)
      if (request.op === 'send') {
        return new Promise((resolve, reject) => {
          sends.push({ request, events, resolve, reject })
        })
      }
      return Promise.resolve(latest)
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  }
  return {
    operations,
    sends,
    setLatest(value) { latest = value },
    get latest() { return latest },
  }
}

async function push(events, frames) {
  await act(async () => { for (const item of frames) events.onmessage(item) })
}

function unifiedFor(host) {
  return previewSessionsToUnified(host.snapshot, host.stream)[0]
}

test('a committed native terminal ends the UI turn and the next message can be sent', async () => {
  const mock = tauriMock(snapshot())
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    assert.equal(host().busy, true)
    assert.equal(host().stream.observedStage, 'submitting')
    assert.equal(mock.sends.length, 1)
    const events = mock.sends[0].events

    await push(events, [
      frame(1, 'registered'), frame(2, 'delta', 'O'), frame(3, 'delta', 'K'),
      frame(4, 'usage', { used: 7, size: 2048 }),
    ])
    assert.equal(host().stream.text, 'OK')
    assert.equal(unifiedFor(host()).status, 'running', 'text before terminal is not completion')
    await push(events, [frame(5, 'terminal', 'end_turn')])
    assert.equal(host().stream.observedStage, 'saving')
    assert.equal(unifiedFor(host()).status, 'running', 'native end without durable settlement is still saving')
    await push(events, [frame(6, 'committed', 'text')])
    assert.equal(host().stream.observedStage, 'completed')
    assert.equal(unifiedFor(host()).status, 'idle')
    assert.equal(unifiedFor(host()).activity.stage, 'completed')
    assert.equal(host().busy, true, 'the host gate stays owned until its durable snapshot resolves')

    mock.setLatest(snapshot({
      history: [turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST))],
      next: NEXT_REQUEST,
    }))
    await act(async () => { mock.sends[0].resolve(mock.latest); assert.ok(await sending) })
    assert.equal(host().busy, false)
    assert.equal(host().stream, null)
    assert.equal(unifiedFor(host()).status, 'idle')
    assert.equal(unifiedFor(host()).activity.stage, 'completed')
    assert.equal(host().snapshot.agents.dsh.next, NEXT_REQUEST)

    // The just-completed session accepts a real follow-up turn.
    let second
    await act(async () => {
      second = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: NEXT_REQUEST, text: 'again' })
    })
    assert.equal(host().busy, true)
    assert.equal(mock.sends.length, 2)
    const secondEvents = mock.sends[1].events
    await push(secondEvents, [
      frame(1, 'registered', null, { request: NEXT_REQUEST }),
      frame(2, 'delta', 'OK', { request: NEXT_REQUEST }),
      frame(3, 'terminal', 'end_turn', { request: NEXT_REQUEST }),
      frame(4, 'committed', 'text', { request: NEXT_REQUEST }),
    ])
    mock.setLatest(snapshot({
      history: [
        turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST)),
        turn(NEXT_REQUEST, 'again', 'completed', outcome(NEXT_REQUEST)),
      ],
      next: THIRD_REQUEST,
    }))
    await act(async () => { mock.sends[1].resolve(mock.latest); assert.ok(await second) })
    assert.equal(host().busy, false)
    assert.equal(host().stream, null)
    assert.equal(host().snapshot.sessions[0].history.length, 2)
    assert.equal(host().snapshot.sessions[0].locked, false)
    assert.equal(unifiedFor(host()).status, 'idle')
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
  }
})

test('plan snapshots stay local to the current session, keep cancellation and clear without a reply', async () => {
  const mock = tauriMock(snapshot())
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    const events = mock.sends[0].events
    const initial = { pending: 1, inProgress: 1, completed: 0 }
    const allDone = { pending: 0, inProgress: 0, completed: 1 }
    await push(events, [frame(1, 'registered'), frame(2, 'delta', '', { planCounts: initial, session: 'other' })])
    assert.equal(host().stream.plan, null)
    await push(events, [frame(2, 'delta', '', { planCounts: { ...initial, text: 'PRIVATE' } })])
    assert.deepEqual(host().stream.plan, initial)
    assert.doesNotMatch(JSON.stringify(host().stream), /PRIVATE/)
    await push(events, [frame(3, 'delta', '', { planCounts: allDone })])
    assert.deepEqual(host().stream.plan, allDone)
    assert.equal(host().stream.text, '')
    assert.equal(host().stream.observedStage, 'registered')
    assert.equal(host().canCancel(), true)
    await push(events, [frame(4, 'delta', '', { planCounts: null })])
    assert.equal(host().stream.plan, null)
    await push(events, [frame(5, 'delta', 'OK'), frame(6, 'terminal', 'end_turn'), frame(7, 'committed', 'text')])
    assert.equal(host().stream.text, 'OK')
    mock.setLatest(snapshot({ next: NEXT_REQUEST, history: [turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST))] }))
    await act(async () => { mock.sends[0].resolve(mock.latest); assert.ok(await sending) })
    assert.equal(host().stream, null)
  } finally {
    await act(async () => renderer.unmount())
  }
})

test('ACP permission denial is scoped, public, cancellable and never an assistant reply or terminal', async () => {
  const mock = tauriMock(snapshot())
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    const events = mock.sends[0].events
    const denied = { permissionDenied: true, tool: 'PRIVATE' }
    await push(events, [frame(1, 'registered'), frame(2, 'delta', '', { ...denied, runtime: 'other' })])
    assert.notEqual(host().stream.permissionDenied, true)
    await push(events, [frame(2, 'delta', '', denied)])
    assert.equal(host().stream.permissionDenied, true)
    assert.equal(host().stream.observedStage, 'registered')
    assert.equal(host().stream.text, '')
    assert.equal(host().canCancel(), true)
    assert.doesNotMatch(JSON.stringify(host().stream), /PRIVATE/)
    await push(events, [frame(3, 'delta', 'OK'), frame(4, 'terminal', 'end_turn')])
    assert.equal(host().stream.text, 'OK')
    assert.equal(host().stream.permissionDenied, true)
    assert.equal(host().stream.observedStage, 'saving')
    assert.equal(host().canCancel(), false)
    mock.setLatest(snapshot({ next: NEXT_REQUEST, history: [
      turn(TURN_REQUEST, 'hello', 'completed', { ...outcome(TURN_REQUEST), permissionRequested: true }),
    ] }))
    await act(async () => { mock.sends[0].resolve(mock.latest); assert.ok(await sending) })
    const { lastPermissionDenied } = await loadDesktopModule('/src/nativePreviewModel.ts')
    const record = host().snapshot.sessions[0]
    assert.equal(lastPermissionDenied(record), true)
    assert.equal(lastPermissionDenied({ ...record, nativeSessionId: 'other' }), false)
    assert.equal(lastPermissionDenied({ ...record, history: [{ ...record.history[0], request: 'other' }] }), false)
  } finally {
    await act(async () => renderer.unmount())
  }
})

test('text received without a native terminal stays running and cannot be sent twice', async () => {
  const mock = tauriMock(snapshot())
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    const events = mock.sends[0].events
    await push(events, [frame(1, 'registered'), frame(2, 'delta', 'OK')])
    assert.equal(host().stream.text, 'OK')
    assert.equal(host().stream.observedStage, 'replying')
    assert.equal(host().busy, true)
    assert.equal(unifiedFor(host()).status, 'running')
    let duplicate
    await act(async () => {
      duplicate = await host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    assert.equal(duplicate, null)
    assert.equal(mock.sends.length, 1, 'the busy gate refuses a second in-flight prompt')

    await push(events, [frame(3, 'terminal', 'end_turn')])
    assert.equal(unifiedFor(host()).status, 'running')
    mock.setLatest(snapshot({
      history: [turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST))],
      next: NEXT_REQUEST,
    }))
    await act(async () => { mock.sends[0].resolve(mock.latest); assert.ok(await sending) })
    assert.equal(host().stream, null)
    assert.equal(unifiedFor(host()).status, 'idle')
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
  }
})

test('duplicate, foreign, out-of-order and post-terminal events are ignored', async () => {
  const mock = tauriMock(snapshot())
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    const events = mock.sends[0].events
    await push(events, [frame(1, 'registered'), frame(2, 'delta', 'O')])
    await push(events, [
      frame(2, 'delta', 'DUPLICATE'),
      frame(3, 'delta', 'FOREIGN', { request: 'other' }),
      frame(3, 'delta', 'FOREIGN', { session: 'other-session' }),
      frame(4, 'committed', 'text'),
    ])
    assert.equal(host().stream.text, 'O')
    assert.equal(host().stream.observedStage, 'replying')
    assert.equal(host().busy, true)
    await push(events, [frame(3, 'delta', 'K')])
    assert.equal(host().stream.text, 'OK')
    await push(events, [frame(4, 'terminal', 'end_turn'), frame(5, 'committed', 'text')])
    assert.equal(host().stream.observedStage, 'completed')
    await push(events, [
      frame(6, 'delta', 'LATE_TEXT'),
      frame(5, 'committed', 'text'),
      frame(7, 'terminal', 'end_turn'),
    ])
    assert.equal(host().stream.text, 'OK')

    mock.setLatest(snapshot({
      history: [turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST))],
      next: NEXT_REQUEST,
    }))
    await act(async () => { mock.sends[0].resolve(mock.latest); assert.ok(await sending) })
    const afterCompletion = host().stream
    await push(events, [frame(8, 'delta', 'AFTER_DONE')])
    assert.equal(host().stream, afterCompletion)
    assert.equal(host().stream, null)
    assert.equal(host().snapshot.sessions[0].history[0].outcome.text, 'OK')
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
  }
})

test('a lost send response recovers only from matching durable evidence and unlocks the session', async () => {
  const mock = tauriMock(snapshot())
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    const events = mock.sends[0].events
    await push(events, [
      frame(1, 'registered'), frame(2, 'delta', 'OK'), frame(3, 'terminal', 'end_turn'),
      frame(4, 'committed', 'text'),
    ])
    await act(async () => { mock.sends[0].reject(new Error('IPC response lost')); assert.equal(await sending, null) })
    assert.equal(host().busy, false)
    assert.equal(host().stream, null)
    assert.equal(host().pendingRequest('s-local'), TURN_REQUEST)
    assert.equal(host().snapshot.sessions[0].locked, true)
    assert.equal(host().snapshot.sessions[0].history[0].state, 'unknown')
    assert.equal(unifiedFor(host()).status, 'needs_human')
    const beforeRetry = mock.operations.length - 1
    let retry
    await act(async () => {
      retry = await host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    assert.equal(retry, null)
    assert.equal(mock.sends.length, 1, 'an unresolved send is never replayed automatically')

    // A stale snapshot (turn still pending) is not evidence either.
    mock.setLatest(snapshot({
      history: [turn(TURN_REQUEST, 'hello', 'pending', null)],
      next: TURN_REQUEST,
      locked: true,
    }))
    await act(async () => { await host().refresh() })
    assert.equal(host().snapshot.sessions[0].locked, true)
    assert.equal(host().pendingRequest('s-local'), TURN_REQUEST)

    mock.setLatest(snapshot({
      history: [turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST))],
      next: NEXT_REQUEST,
    }))
    await act(async () => { await host().refresh() })
    assert.equal(host().pendingRequest('s-local'), undefined)
    assert.equal(host().snapshot.sessions[0].locked, false)
    assert.equal(host().snapshot.sessions[0].history[0].state, 'completed')
    assert.equal(unifiedFor(host()).status, 'idle')
    assert.equal(mock.sends.length, 1, 'recovery used read-only status, not a resend')
    assert.ok(mock.operations.length > beforeRetry)

    let next
    await act(async () => {
      next = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: NEXT_REQUEST, text: 'again' })
    })
    assert.equal(host().busy, true)
    assert.equal(mock.sends.length, 2, 'completed evidence makes the session sendable again')
    // Let the second send settle so no pending work is left behind.
    const secondEvents = mock.sends[1].events
    await push(secondEvents, [
      frame(1, 'registered', null, { request: NEXT_REQUEST }),
      frame(2, 'delta', 'OK', { request: NEXT_REQUEST }),
      frame(3, 'terminal', 'end_turn', { request: NEXT_REQUEST }),
      frame(4, 'committed', 'text', { request: NEXT_REQUEST }),
    ])
    mock.setLatest(snapshot({
      history: [
        turn(TURN_REQUEST, 'hello', 'completed', outcome(TURN_REQUEST)),
        turn(NEXT_REQUEST, 'again', 'completed', outcome(NEXT_REQUEST)),
      ],
      next: THIRD_REQUEST,
    }))
    await act(async () => { mock.sends[1].resolve(mock.latest); assert.ok(await next) })
    assert.equal(host().busy, false)
    assert.equal(host().stream, null)
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
  }
})

test('a timeout or unknown receipt locks only the affected session', async () => {
  const other = session('s-other', [])
  const mock = tauriMock(snapshot({ other: [other] }))
  const { host, renderer } = await mountHook()
  try {
    let sending
    await act(async () => {
      sending = host().run({ op: 'send', agent: 'dsh', id: 's-local', request: TURN_REQUEST, text: 'hello' })
    })
    const events = mock.sends[0].events
    await push(events, [frame(1, 'registered'), frame(2, 'delta', 'OK'), frame(3, 'unknown')])
    assert.equal(host().stream.observedStage, 'unknown')
    await act(async () => { mock.sends[0].reject(new Error('ACP 等待超时 · UNKNOWN')); assert.equal(await sending, null) })
    assert.equal(host().busy, false)
    assert.equal(host().stream, null)
    assert.equal(host().pendingRequest('s-local'), TURN_REQUEST)
    const sessions = previewSessionsToUnified(host().snapshot, host().stream)
    assert.equal(sessions.find(item => item.sourceId === 's-local').status, 'needs_human')
    assert.equal(sessions.find(item => item.sourceId === 's-local').activity.stage, 'unknown')
    assert.equal(sessions.find(item => item.sourceId === 's-other').status, 'idle')
    assert.equal(sessions.find(item => item.sourceId === 's-other').activity, undefined)
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
  }
})

test('activity stages distinguish active work from terminal evidence', () => {
  for (const stage of ['submitting', 'checking', 'registered', 'replying', 'saving', 'cancelling', 'reconciling']) {
    assert.equal(activityStageIsActive(stage), true, stage)
    assert.equal(previewStreamIsActive({ observedStage: stage }), true, stage)
  }
  for (const stage of ['completed', 'incomplete', 'cancelled', 'failed', 'notSent', 'unknown', 'reconciled']) {
    assert.equal(activityStageIsActive(stage), false, stage)
    assert.equal(previewStreamIsActive({ observedStage: stage }), false, stage)
  }
  assert.equal(previewStreamIsActive(null), false)
  assert.equal(previewStreamIsActive({}), true)
})
