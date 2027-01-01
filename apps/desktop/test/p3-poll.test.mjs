import test from 'node:test'
import assert from 'node:assert/strict'
import { resolvePoll } from '../src/previewPolling.ts'
import { validHistoryTail } from '../src/nativePreviewModel.ts'

const record = i => Object.freeze({
  id: 'local-' + i, agent: 'dsh', nativeSessionId: 'n' + i, projectId: null, lifecycleRevision: 1,
  locked: false, historyTag: String(i).padStart(64, '0'), config: { effort: 'low' },
  history: [{ request: 'req' + i, state: 'completed', prompt: 'prompt', outcome: {
    businessResult: 'text', runtimeId: 'offline', requestId: 'req' + i, sessionId: 'n' + i, text: 'reply',
  } }], historyOffset: 3,
})
const sessions = Object.freeze([record(1), record(2), record(3)])
const base = Object.freeze({ agents: { dsh: { connected: false } }, sessions })
const refs = sessions.map(({ history, historyOffset, ...rest }) =>
  Object.freeze({ historyUnchanged: true, ...structuredClone(rest) }))
const poll = (rows, extra = {}) => resolvePoll(base, { ...base, sessions: rows, ...extra })

test('tail validation reads each outcome once but checks every binding again on the next call', () => {
  const session = structuredClone(sessions[0])
  let reads = 0
  const original = session.history[0]
  const replies = Array.from({ length: 32 }, (_, i) => ({ ...original.outcome, requestId: 'r' + i }))
  session.history = replies.map((reply, i) => ({
    ...original, request: reply.requestId, get outcome() { reads++; return reply },
  }))
  assert.equal(validHistoryTail(session), true)
  assert.equal(reads, 32)
  replies[31].sessionId = 'other'
  assert.equal(validHistoryTail(session), false)
  assert.equal(reads, 64)
  replies[31].sessionId = session.nativeSessionId
  replies[0].runtimeId = '  '
  assert.equal(validHistoryTail(session), false)
  assert.equal(reads, 65)
})

test('agent and reconnect changes publish immediately without copying the same ordered rows', () => {
  assert.equal(poll(refs), base)
  const fresh = poll(refs, { agents: { dsh: { connected: true } }, reconnectPending: true })
  assert.notEqual(fresh, base)
  assert.equal(fresh.agents.dsh.connected, true)
  assert.equal(fresh.reconnectPending, true)
  assert.equal(fresh.sessions, sessions)
  assert.equal(poll(refs, { storeError: 'changed' }), null)
})

test('a changed row, order, append, replacement, deletion or duplicate cannot reuse a stale list', () => {
  for (const i of [0, 1, 2]) {
    const rows = refs.with(i, { ...refs[i], config: { effort: 'high' } })
    const output = poll(rows)
    assert.notEqual(output.sessions, sessions)
    for (let j = 0; j < rows.length; j++) {
      if (i === j) {
        assert.equal(output.sessions[j].config.effort, 'high')
        assert.equal(output.sessions[j].history, sessions[j].history)
        assert.ok(!('historyUnchanged' in output.sessions[j]))
      } else assert.equal(output.sessions[j], sessions[j])
    }
    assert.equal(sessions[i].config.effort, 'low')
    assert.equal(poll(refs.with(i, { ...refs[i], nativeSessionId: 'changed' })), null)
  }
  assert.deepEqual(poll(refs.toReversed()).sessions, sessions.toReversed())
  assert.deepEqual(poll(refs.slice(0, 1)).sessions, [sessions[0]])
  assert.deepEqual(poll([]).sessions, [])
  const item = record(4)
  assert.deepEqual(poll([...refs, item]).sessions, [...sessions, item])
  assert.deepEqual(poll([refs[0], item, refs[2]]).sessions, [sessions[0], item, sessions[2]])
  assert.equal(poll([...refs, item, item]), null)
  assert.equal(poll([...refs, sessions[2]]), null)
  assert.equal(poll([sessions[0], refs[0]]), null)
})

test('reference reuse still checks every paged tail', () => {
  const broken = { ...base, sessions: [sessions[0], { ...sessions[1], history: [] }, sessions[2]] }
  assert.equal(resolvePoll(broken, { ...base, sessions: refs }), null)
})
