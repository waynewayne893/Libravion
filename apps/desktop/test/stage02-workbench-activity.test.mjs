import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { conversationText } from '../src/conversationText.ts'
import { createActivityState, reduceRuntimeEvent } from '../src/runtime.ts'
import { publicReplyDelta } from '../src/executionVisibilityModel.ts'
import { codexSessionsToUnified, previewSessionsToUnified } from '../src/unifiedSession.ts'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const { useWorkbenchActivity, conversationExecution } = await loadDesktopModule('/src/workbenchActivity.ts')
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
after(closeComponentServer)

const scope = { runtimeId: 'local', sessionId: 5, requestId: 'one', threadId: 't', turnId: 'first' }
const runtimeEvent = (seq, kind, data = null, extra = {}) => ({ version: 1, ...scope, seq, kind, data, ...extra })
const runtime = (...events) => events.reduce((state, event) =>
  reduceRuntimeEvent(state, event, 'next', 1000 + event.seq), createActivityState())
const codex = (activityState, turns = []) => codexSessionsToUnified({
  activityState, turns, selectedSessionId: 5, submittingSessionId: null,
  sessions: [{ id: 5, name: 'same', projectId: 2 }, { id: 6, name: 'same', projectId: 3 }],
  projectId: 2, busy: false,
})
const preview = (stage = 'replying') => previewSessionsToUnified({
  sessions: [{ id: '5', agent: 'dsh', projectId: 3, title: 'same', history: [], locked: false }],
}, { agent: 'dsh', id: '5', request: 'one', observedStage: stage })[0]
const facts = { kind: 'preview', stream: { agent: 'dsh', id: '5', request: 'one',
  observedStage: 'replying', cancelRegistered: false }, cancelAvailable: true }

async function observe(t, initial, initialRuntime, hasSavedResult) {
  let value
  function Probe({ sessions, state, evidence }) {
    value = useWorkbenchActivity(sessions, state, 1000, () => evidence, hasSavedResult)
    return null
  }
  const view = (sessions, state = createActivityState(), evidence = facts) =>
    React.createElement(Probe, { sessions, state, evidence })
  let renderer
  await act(async () => { renderer = TestRenderer.create(view(initial, initialRuntime)) })
  t.after(async () => { await act(async () => renderer.unmount()) })
  return {
    current: () => value,
    update: async (...args) => act(async () => { renderer.update(view(...args)) }),
  }
}

test('an absent task survives navigation, while a stale stop callback loses its authority', async t => {
  const state = runtime(runtimeEvent(1, 'turn.started'))
  const cx = codex(state)[0]
  const ds = preview()
  const hook = await observe(t, [cx, ds], state)
  const before = hook.current()
  assert.equal(before.bySession.size, 2)
  assert.notEqual(before.bySession.get(cx.key).id, before.bySession.get(ds.key).id)
  assert.equal(before.stillOwnsStop(ds), true)
  assert.equal(before.stillOwnsStop(cx), false)
  await hook.update([cx], state)
  assert.equal(before.stillOwnsStop(ds), false)
  assert.equal(hook.current().bySession.get(ds.key).status, 'RUNNING')
  assert.equal(hook.current().canStop(ds), false, 'unobserved owner is not actionable')
  await hook.update([ds, cx], state, { ...facts, cancelAvailable: false })
  assert.equal(hook.current().canStop(ds), false)
  await hook.update([preview('cancelling')])
  assert.equal(hook.current().bySession.get(ds.key).status, 'STOPPING')
  await hook.update([preview('unknown')])
  await hook.update([ds])
  assert.equal(hook.current().bySession.get(ds.key).status, 'UNKNOWN')
  assert.equal(hook.current().canStop(ds), false)
  assert.equal(conversationExecution(ds, hook.current().bySession.get(ds.key), state).stage, 'unknown')
})

test('a process incident locks the interrupted request without creating failures for unrelated history', async t => {
  const state = runtime(runtimeEvent(1, 'turn.started'), runtimeEvent(2, 'process.unknown', null, {
    sessionId: null, requestId: null, turnId: null, threadId: null,
  }))
  const [first, other] = codex(state)
  assert.equal(first.status, 'needs_human')
  assert.equal(other.status, 'idle')
  const probe = await observe(t, [first, other], state)
  assert.equal(probe.current().bySession.get(first.key).status, 'UNKNOWN')
  assert.equal(probe.current().bySession.has(other.key), false)
  assert.equal(probe.current().canStop(first), false)
})

test('the selected persistent ledger restores a real outcome without inventing events, timing or another task', () => {
  const state = createActivityState()
  for (const [status, expected] of [['pending', 'unknown'], ['unknown', 'unknown'], ['completed', 'completed']]) {
    const [first, second] = codex(state, [{ id: 8, requestId: 'prior', state: status }, { id: 9, state: 'note' }])
    assert.deepEqual(first.activity, { requestId: 'prior', stage: expected, startedAt: null, finishedAt: null })
    assert.equal(second.activity, undefined)
    assert.equal(conversationExecution(first, undefined, state).input.kind, 'session')
    assert.equal(conversationExecution(second, undefined, state), null)
  }
  assert.equal(codex(state, [{ id: 9, state: 'note' }])[0].activity, undefined)
})

test('only public assistant output is displayed for a live or restored answer', async t => {
  for (const fragment of ['<system-reminder>secret', '<THINK>secret', '<analysis>secret',
    '<tool_call>secret', '<internal>secret', '<system_reminder><think>secret</think>secret']) {
    for (let n = 0; n <= fragment.length; n++) {
      assert.equal(conversationText('ok' + fragment.slice(0, n), true), 'ok')
    }
  }
  assert.equal(conversationText('A<system-reminder>hidden</system-reminder>B'), 'AB')
  assert.equal(conversationText('a < b && c > d'), 'a < b && c > d')
  assert.equal(conversationText('{"jsonrpc":"2.0","params":"secret"}'), '')
  for (const data of [{ kind: 'analysis', text: 'secret' }, { itemType: 'reasoning', text: 'secret' },
    { text: { secret: true } }]) assert.equal(publicReplyDelta(runtimeEvent(1, 'text.delta', data)), null)
  const events = runtime(runtimeEvent(1, 'turn.started'), runtimeEvent(2, 'turn.failed', { status: 'interrupted' }))
  const session = codex(events)[0]
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, {
      title: 'fixture', manifest: { agentId: 'codex', displayName: 'Codex', models: [], capabilities: {} },
      messages: [{ id: 'a', role: 'assistant', text: 'A<system-reminder>secret</system-reminder>B' },
        { id: 's', role: 'system', text: 'secret' }],
      agentId: 'codex', modelId: '', thinking: '', draft: '', canSend: false, sendHint: '',
      execution: conversationExecution(session, undefined, events),
    }))
  })
  t.after(async () => { await act(async () => renderer.unmount()) })
  assert.match(textOf(renderer.root), /AB/)
  assert.match(textOf(renderer.root), /失败或中断/)
  assert.doesNotMatch(textOf(renderer.root), /secret|system-reminder/)
})

test('only a matching saved receipt can reconcile an unknown task with the same owner', async t => {
  const pending = preview('unknown')
  const completed = preview('completed')
  const state = createActivityState()
  const codexCompleted = codex(state, [{ requestId: 'one', state: 'completed' }])[0]
  const seen = []
  let owner = codexCompleted.key
  const hook = await observe(t, [pending], state, (item, request) => {
    seen.push([item.key, request])
    return item.key === owner && request === 'one'
  })
  await hook.update([codexCompleted, completed])
  assert.equal(hook.current().bySession.get(pending.key).status, 'UNKNOWN')
  assert.equal(hook.current().bySession.get(codexCompleted.key).status, 'COMPLETED')
  owner = pending.key
  await hook.update([completed])
  assert.equal(hook.current().bySession.get(pending.key).status, 'RECONCILED')
  assert.deepEqual(seen, [[pending.key, 'one'], [pending.key, 'one']])
  await hook.update([pending])
  assert.equal(hook.current().bySession.get(pending.key).status, 'RECONCILED')
  assert.equal(hook.current().canStop(pending), false)
})
