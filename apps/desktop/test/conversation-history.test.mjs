import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { codexTurnsToMessages, dshSessionMessages, previewSessionsToUnified } from '../src/unifiedSession.ts'

const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
after(closeComponentServer)
const base = {
  manifest: { agentId: 'deepseek-harness', displayName: 'DeepSeek Harness', badgeCode: 'DS',
    availability: 'ready', capabilities: { plainTextChat: true }, models: [] },
  agentId: 'deepseek-harness', modelId: '', thinking: '', draft: '草稿', messages: [],
  title: '研究项目', canSend: false, sendHint: '', onSend: () => assert.fail('unexpected send'),
}
const view = props => React.createElement(UnifiedSessionView, { ...base, ...props })
async function mount(t, props, options) {
  let renderer
  await act(async () => { renderer = TestRenderer.create(view(props), options) })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  return renderer
}
const agentReply = { id: 'a', role: 'assistant', text: '上一轮', state: 'normal' }
const result = { runtimeId: 'r', text: 'ok', businessResult: 'text', stopReason: 'end_turn', sessionId: 'n', requestId: '1' }
const history = turn => ({ agent: 'dsh', id: 's', nativeSessionId: 'n', title: 'test', history: [{ request: '1', prompt: '问题', ...turn }] })

test('saved prompts retain outcomes after switching away and after a restart', async t => {
  const saved = (state, extra = {}) => dshSessionMessages(history({ state, outcome: null, ...extra }))
  for (const [state, label] of [['note', '未发送'], ['failed', '执行失败'], ['interrupted', '已中断'], ['unknown', '结果未知']]) {
    const messages = codexTurnsToMessages([{ id: 1, state, prompt: '内容', reply: null }])
    const { root } = await mount(t, { messages })
    assert.ok(textOf(root.findByType('article')).includes(label))
  }
  for (const [messages, label] of [
    [saved('notSent'), '未发送'], [saved('unknown'), '结果未知'],
    [saved('unknown', { reconciled: true }), '已核对'],
    [saved('completed', { outcome: { ...result, businessResult: 'cancelled', stopReason: 'cancelled', text: '' } }), '已取消'],
    [saved('completed', { outcome: { ...result, businessResult: 'empty', text: '' } }), '空回复'],
    [saved('completed', { outcome: { ...result, businessResult: 'refused' } }), '拒绝'],
    [saved('completed', { outcome: { ...result, businessResult: 'truncated' } }), '截断'],
  ]) {
    const { root } = await mount(t, { messages })
    assert.ok(textOf(root.findAllByType('article')[0]).includes(label), label)
  }
})

test('a completed frame with unrelated reply identity cannot claim a completed activity', () => {
  for (const change of [{ sessionId: 'other' }, { requestId: 'other' }, { runtimeId: '' }, { text: ' ' }, { stopReason: 'cancelled' }, { stopReason: undefined }]) {
    const session = history({ state: 'completed', outcome: { ...result, ...change } })
    const [row] = previewSessionsToUnified({ sessions: [session] }, null)
    assert.equal(row.activity.stage, 'unknown')
    assert.equal(row.status, 'needs_human')
  }
  const valid = history({ state: 'completed', outcome: result })
  assert.equal(previewSessionsToUnified({ sessions: [valid] }, null)[0].activity.stage, 'completed')
})

test('a stopped stream, an old answer and a partial chunk do not announce a new reply', async t => {
  const props = { messages: [agentReply], streaming: true, streamingText: '仅收到一部分' }
  const r = await mount(t, props)
  const status = () => textOf(r.root.find(n => n.type === 'p' && n.props['aria-live'] === 'polite'))
  for (const [end, expected] of [
    [{}, /待核对/], [{ unknownOutcome: { detail: 'test' } }, /待核对/],
    [{ processExit: { exitCode: 1 } }, /已退出/],
    [{ messages: [{ ...agentReply, id: 'q', role: 'user', state: 'failed' }] }, /失败/],
    [{ messages: [{ ...agentReply, id: 'q', role: 'user', state: 'cancelled' }] }, /取消/],
    [{ messages: [agentReply, { ...agentReply, id: 'b' }] }, /^已收到回复$/],
  ]) {
    await act(async () => { r.update(view(props)) })
    assert.equal(status(), '正在回复…')
    await act(async () => { r.update(view({ messages: [agentReply], ...end })) })
    assert.match(status(), expected)
    assert.doesNotMatch(status(), /上一轮|仅收到一部分/)
  }
})
