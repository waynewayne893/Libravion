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

const { transcriptMatches } = await loadDesktopModule('/src/ConversationFind.tsx')

test('transcript lookup stays within the visible text and excludes foreign metadata and control blocks', () => {
  const rows = [
    { ...agentReply, id: 'hidden-key', text: '案例 <analysis>hidden scratch</analysis>AnalysIS' },
    { ...agentReply, role: 'system', text: 'hidden system' },
    { ...agentReply, role: 'user', text: 'Café [V2]', id: 'q' },
    { ...agentReply, id: 'json', text: '{"jsonrpc": "2.0", "data":"hidden"}' },
    { ...agentReply, id: 'e', text: '<internal>never displayed' },
  ]
  assert.deepEqual(transcriptMatches(rows, 'hidden'), [])
  assert.deepEqual(transcriptMatches(rows, 'never displayed'), [])
  assert.deepEqual(transcriptMatches(rows, '　案例 ANALYSIS '), [0])
  assert.deepEqual(transcriptMatches(rows, 'ＣＡＦＥ\u0301 [v2]'), [2])
  assert.deepEqual(transcriptMatches(rows, '.*'), [])
})

test('find in a long session wraps, pauses stream following, respects IME and clears on close', async t => {
  const rows = Array.from({ length: 120 }, (_, i) =>
    ({ ...agentReply, id: 'm' + i, text: (i === 2 || i === 112 ? '数据模型 ' : '文献 ') + i }))
  const jumps = []
  const input = { focus() {}, select() {} }
  const r = await mount(t, { messages: rows }, {
    createNodeMock: node => node.type === 'input' ? input : {
      focus() {}, scrollIntoView: opts => jumps.push(opts.block),
    },
  })
  const root = r.root
  const key = async (value, extra = {}) => {
    let prevented = false
    await act(async () => { root.findByProps({ className: 'alpha2-session' }).props.onKeyDown({
      nativeEvent: {}, target: input, key: value, preventDefault() { prevented = true }, ...extra,
    }) })
    return prevented
  }
  const find = () => root.findByProps({ 'aria-label': '查找已加载的消息' })
  const active = () => root.findByProps({ 'aria-current': 'true' })
  const command = name => act(async () => { root.find(n => n.type === 'button' && (n.props['aria-label'] === name || textOf(n) === name)).props.onClick() })
  assert.equal(await key('f', { ctrlKey: true, keyCode: 229 }), false)
  assert.equal(await key('f', { metaKey: true }), true)
  await act(async () => { find().props.onCompositionStart() })
  await act(async () => { find().props.onChange({ target: { value: '数据' } }) })
  assert.equal(await key('Enter'), false)
  assert.equal(root.findAllByProps({ 'aria-current': 'true' }).length, 0)
  await act(async () => { find().props.onCompositionEnd({ currentTarget: { value: '数据' } }) })
  assert.match(textOf(active()), /数据模型 2$/)
  await key('Enter', { shiftKey: true })
  assert.match(textOf(active()), /数据模型 112$/)
  await command('下一条匹配')
  assert.match(textOf(active()), /数据模型 2$/)
  const until = jumps.length
  await act(async () => { r.update(view({ messages: rows, streaming: true, streamingText: '数据模型 arriving' })) })
  assert.equal(jumps.length, until)
  assert.match(textOf(root.findByProps({ role: 'search' })), /1 \/ 2 条/)
  assert.equal(root.findByType('textarea').props.value, '草稿')
  await command('回到最新')
  assert.equal(jumps.at(-1), 'end')
  assert.equal(root.findAllByProps({ role: 'search' }).length, 0)
  assert.equal(await key('f', { ctrlKey: true }), true)
  assert.equal(find().props.value, '')
  assert.equal(await key('Escape'), true)
  assert.equal(root.findAllByProps({ role: 'search' }).length, 0)
})
