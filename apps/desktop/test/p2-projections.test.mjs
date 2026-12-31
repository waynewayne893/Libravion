import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import MiniSearch from 'minisearch'
import { createSessionSearch } from '../src/sessionSearch.ts'
import { resolvePoll } from '../src/previewPolling.ts'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

after(closeComponentServer)
const { useDerivedSessions } = await loadDesktopModule('/src/sessionDerivation.ts')
const { reconcileMessages } = await loadDesktopModule('/src/messageDerivation.ts')
const { createActivityState } = await loadDesktopModule('/src/runtime.ts')
const turn = i => ({
  request: 'r' + i, prompt: 'question', state: 'completed',
  outcome: { businessResult: 'text', sessionId: 'n', runtimeId: 'runtime', requestId: 'r' + i,
    stopReason: 'end_turn', text: 'answer ' + i, usageUpdates: [] },
})
const meta = {
  agent: 'dsh', id: 's', locked: false, historyTag: 'a'.repeat(64), lifecycleRevision: 1,
  nativeSessionId: 'n', title: 'session', projectId: 4, archived: false, lifecycleBlocked: false,
}
const session = { ...meta, historyOffset: 32, history: [turn(32)], model: null, present: true }
const ref = { ...meta, historyUnchanged: true, model: null, present: true }
const snapshot = s => ({ agents: { dsh: { connected: true, models: ['a','b'] } }, sessions: [s], storeError: null })

test('first compact poll preserves an unchanged paged snapshot even when the wire order differs', () => {
  const base = snapshot(session)
  assert.equal(resolvePoll(base, snapshot(ref)), base)
  const differentOrder = { sessions: [ref], storeError: null, agents: { dsh: { models: ['a','b'], connected: true } } }
  assert.equal(resolvePoll(base, differentOrder), base)
  for (const fresh of [
    snapshot({ ...ref, present: false }), snapshot({ ...ref, alert: false }),
    { ...snapshot(ref), agents: { dsh: { connected: false, models: ['a','b'] } } },
    { ...snapshot(ref), agents: { dsh: { connected: true, models: ['b','a'] } } },
    { ...snapshot(ref), agents: { dsh: { connected: true, models: { 0:'a',1:'b' } } } },
    { ...snapshot(ref), closed: true }, { ...snapshot(ref), reconnectPending: true },
  ]) {
    const value = resolvePoll(base, fresh)
    assert.ok(value && value !== base)
    assert.equal(value.sessions[0].history, base.sessions[0].history)
  }
  assert.equal(resolvePoll(base, snapshot({ ...ref, locked: true })), null)
  assert.equal(resolvePoll(base, snapshot({ ...ref, historyTag: 'f'.repeat(64) })), null)
  assert.notEqual(resolvePoll(base, snapshot({ ...session, history: [turn(31)] })), base)
})

test('sidebar labels and literal matches do not build the fallback search index', t => {
  const additions = t.mock.method(MiniSearch.prototype,'addAll')
  const search = createSessionSearch([{key:'s',title:'项目回顾',agentId:'codex',projectId:null}], [])
  assert.equal(search('')[0].title, '项目回顾')
  assert.equal(search('回顾')[0].key, 's')
  assert.equal(additions.mock.callCount(), 0)
  assert.deepEqual(search('unmatched'), [])
  assert.deepEqual(search('unmatched again'), [])
  assert.equal(additions.mock.callCount(), 1)
})

test('prepending history reuses unchanged message rows but never stale text or usage', () => {
  const message = (id,text) => ({id,text,role:'assistant',state:'normal'})
  const old = [message('b','B'),message('c','C'),message('d','D')]
  const next = [message('a','A'),{...old[0]},message('c','edited'),{...old[2],contextUsage:{used:3,size:5}}]
  const result = reconcileMessages(next,old)
  assert.equal(result[1],old[0])
  assert.equal(result[2],next[2])
  assert.equal(result[3],next[3])
  assert.deepEqual(result,next)
})

test('paging does not rebuild the sidebar, changes to a session, activity or lifecycle still propagate', async t => {
  const evidence = { codexSessions: [], codexTurns: [], selectedSessionId: null, activityState: createActivityState(),
    codexBusy:false, submittingSessionId:null, projectId:4,previewStream:null,previewTimings:[],
    activityOrigin:null,codexIssues:{} }
  let view, root
  function Observer({ data }) {
    view = useDerivedSessions({ ...evidence, previewSnapshot:snapshot(data) })
    return null
  }
  const render = data => act(async () => {
    const element = React.createElement(Observer,{data})
    if (root) root.update(element)
    else root = TestRenderer.create(element)
  })
  await render(session)
  t.after(() => act(async () => root.unmount()))
  const original = view.unifiedSessions
  const {historyOffset, ...full} = session
  full.history = Array.from({length:historyOffset+1},(_,i)=>turn(i))
  await render(full)
  assert.equal(view.unifiedSessions, original)
  assert.equal(view.unifiedSessions[0].lifecycle.turns, 33)
  await render({...full, lifecycleRevision:2})
  assert.equal(view.unifiedSessions[0].lifecycle.revision, 2)
  await render({...full, locked:true})
  assert.equal(view.unifiedSessions[0].status,'needs_human')
  await render({...full, history:[...full.history,turn(33)]})
  assert.equal(view.unifiedSessions[0].activity.requestId,'r33')
  await render({...full, archived:true})
  assert.equal(view.archivedSessions.length,1)
  assert.equal(view.unifiedSessions.length,0)
})
