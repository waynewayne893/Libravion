import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { React, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
import { parseContextUsage, savedContextUsage, streamingContextUsage } from '../src/providers/contextUsage.ts'
import { dshSessionMessages } from '../src/unifiedSession.ts'

const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
after(closeComponentServer)

const usage = { used: 241, size: 4096 }
const outcome = {
  runtimeId: 'r', sessionId: 'native', requestId: 'q', text: 'ok',
  usageUpdates: [{ used: 25, size: 4096 }, { ...usage, untrusted: 'private-marker' }],
}
const turn = { state: 'completed', request: 'q', prompt: 'original', outcome }
const session = { agent: 'dsh', id: 'local', nativeSessionId: 'native', history: [turn] }
const stream = { agent: 'dsh', id: 'local', nativeSession: 'native', request: 'q',
  runtime: 'r', contextUsage: usage }

test('only the last matching ACP window survives history and live session projection', () => {
  assert.deepEqual(savedContextUsage(session, turn), usage)
  assert.deepEqual(streamingContextUsage(session, stream), usage)
  for (const change of [{ agent: 'antigravity' }, { id: 'other' }, { nativeSession: 'other' },
    { request: '' }, { runtime: '' }]) {
    assert.equal(streamingContextUsage(session, { ...stream, ...change }), null)
  }
  for (const change of [{ sessionId: 'other' }, { requestId: 'other' }, { runtimeId: '' },
    { usageUpdates: [] }, { usageUpdates: [usage, null] }]) {
    assert.equal(savedContextUsage(session, { ...turn, outcome: { ...outcome, ...change } }), null)
  }
  assert.equal(savedContextUsage(session, { ...turn, state: 'unknown' }), null)
  for (const invalid of [null, 1, {}, { used: 0, size: 0 }, { used: 1.5, size: 2 },
    { used: -1, size: 2 }, { used: 5, size: 4 }, { used: 1, size: 2 ** 53 }]) {
    assert.equal(parseContextUsage(invalid), null)
  }
  assert.deepEqual(parseContextUsage({ used: 0, size: 2 }), { used: 0, size: 2 })
})

test('only a completed result bound to this native session and request may reach the transcript', () => {
  for (const mismatch of [
    { state: 'unknown' }, { state: 'notSent' }, { state: 'pending' }, { state: 'future-state' },
    { outcome: null }, ...[{ sessionId: 'another' }, { requestId: 'foreign' }, { runtimeId: '  ' }]
      .map(change => ({ outcome: { ...outcome, ...change } })),
  ]) {
    const messages = dshSessionMessages({ ...session, history: [{ ...turn, ...mismatch }] })
    assert.deepEqual(messages.map(message => message.role), ['user'])
    assert.equal(messages[0].state, 'unknown')
    assert.doesNotMatch(JSON.stringify(messages), /private-marker|ok/)
  }
  assert.equal(dshSessionMessages({ ...session, history: [{ ...turn, state: 'notSent', outcome: null }] })[0].state, 'not_sent')
  assert.equal(dshSessionMessages(session)[1].text, 'ok')
})

test('context usage belongs to the assistant response only and never implies a paid balance', () => {
  const messages = dshSessionMessages(session)
  assert.equal(messages[0].contextUsage, undefined)
  assert.deepEqual(messages[1].contextUsage, usage)
  const props = {
    manifest: { agentId: 'deepseek-harness', displayName: 'DeepSeek Harness', badgeCode: 'DS',
      availability: 'ready', capabilities: { plainTextChat: true }, models: [] },
    agentId: 'deepseek-harness', modelId: '', thinking: '', draft: '', messages,
    title: 'Project', canSend: false, sendHint: '',
  }
  const html = extra => renderToStaticMarkup(React.createElement(UnifiedSessionView, { ...props, ...extra }))
  for (const result of [html({}), html({ messages: [], streaming: true, contextUsage: usage })]) {
    assert.match(result, /上下文/)
    assert.match(result, /241 \/ 4,096/)
    assert.equal(result.match(/message-context/g)?.length, 1)
    assert.doesNotMatch(result, /private-marker|剩余额度|余额|241%/)
  }
  assert.doesNotMatch(html({ messages: [], streaming: false, contextUsage: usage }), /message-context/)
})
