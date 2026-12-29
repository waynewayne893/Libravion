import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { projectExecutionVisibility as project } from '../src/executionVisibilityModel.ts'
import { createActivityState, reduceRuntimeEvent } from '../src/runtime.ts'
import { React, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

after(closeComponentServer)
const contract = JSON.parse(readFileSync(new URL('../src/contracts/s01-ws02-contract.json', import.meta.url)))
const runtime = { runtimeId: 'rt1', sessionId: 7, requestId: 'req1', threadId: 'th1', turnId: 'turn1' }
const preview = {
  agent: 'dsh', runtime: 'rt2', transport: 'acp', session: 's1', nativeSession: 'ns1', request: 'req2',
}
const event = (seq, kind, data = null, extra = {}) =>
  Object.freeze({ version: contract.runtime_event_version, ...runtime, seq, kind, data, ...extra })
const frame = (sequence, kind, payload = null, extra = {}) =>
  Object.freeze({ ...preview, sequence, kind, payload, message: 'PRIVATE', ...extra })
const rt = (...events) => ({ kind: 'runtime', scope: runtime, events: Object.freeze(events) })
const acp = (...frames) => ({ kind: 'preview', scope: preview, frames: Object.freeze(frames) })

async function render(input) {
  const { ExecutionVisibilityPanel } = await loadDesktopModule('/src/ExecutionVisibilityPanel.tsx')
  return renderToStaticMarkup(React.createElement(ExecutionVisibilityPanel, { input }))
}

test('empty, unbound and unfamiliar inputs do not imply a running task or a successful result', async () => {
  const blank = project(null)
  assert.deepEqual(blank, { stage: 'unknown', reply: null, partial: false, changes: [], records: [] })
  for (const input of [
    rt(), acp(), { kind: 'session', session: { status: 'idle' } },
    { kind: 'session', session: { activity: { stage: 'future' } } },
    { ...rt(event(1, 'turn.completed')), scope: { ...runtime, requestId: '' } },
    { ...acp(frame(1, 'delta', 'PRIVATE')), scope: { ...preview, agent: null } },
    rt(event(1, 'future.completed', { text: 'PRIVATE' })),
  ]) assert.deepEqual(project(input), blank)
  const html = await render(null)
  for (const label of ['状态未知', '流式回复', '公开思考摘要', '执行计划', '工具调用', 'Diff', '审批']) {
    assert.ok(html.includes(label))
  }
  assert.equal(html.match(/未报告/g).length, 6)
  assert.doesNotMatch(html, /已完成|执行中|已连接|额度|百分比|<button|<progress/)
  for (const stage of contract.runtime_states.activity_stages) {
    assert.equal(project({ kind: 'session', session: { activity: { stage } } }).stage, stage)
  }
})

test('only exact runtime identities and accepted deltas contribute, in channel order', () => {
  const foreign = ['sessionId', 'requestId', 'threadId', 'turnId'].map((key, i) =>
    event(i + 1, 'text.delta', { text: 'PRIVATE' }, { [key]: key === 'sessionId' ? 8 : 'foreign' }))
  const view = project(rt(
    ...foreign, event(5, 'text.delta', { text: 'PRIVATE' }, { version: 99 }),
    event(100, 'text.delta', { text: 'PRIVATE' }, { runtimeId: 'other' }),
    event(5, 'turn.started'), event(6, 'text.delta', { text: '第一' }),
    event(6, 'text.delta', { text: 'duplicate' }), event(5, 'text.delta', { text: 'old' }),
    event(7, 'text.delta', { text: ' 行\n' }), event(8, 'turn.completed'),
    event(9, 'text.delta', { text: 'late' }), event(10, 'turn.failed'), event(11, 'turn.unknown'),
  ))
  assert.equal(view.reply, '第一 行\n')
  assert.equal(view.stage, 'completed')
  assert.deepEqual(view.records, [])
  assert.equal(view.partial, false)
})

test('retired requests consume channel sequence numbers but cannot contribute text or leave a false gap', () => {
  const start = event(1, 'turn.started')
  const retired = event(2, 'text.delta', { text: 'PRIVATE' }, { requestId: 'prior', turnId: 'prior-turn' })
  const active = event(3, 'text.delta', { text: '当前' })
  const live = project(rt(start, retired, event(2, 'turn.completed'), active))
  assert.equal(live.stage, 'replying')
  assert.equal(live.reply, '当前')
  const finished = project(rt(start, retired, active, event(4, 'turn.completed')))
  assert.equal(finished.stage, 'completed')
  assert.equal(finished.reply, '当前')
  assert.equal(finished.partial, false)
  assert.equal(project(rt(active)).partial, true)
  assert.equal(project(rt(start, { ...retired, seq: 3 }, event(4, 'turn.completed'))).partial, true)
})

test('gaps and compact timelines disclose missing output and diagnostic events stay inert', () => {
  const stream = [event(1, 'turn.started'), event(2, 'text.delta', { text: '一' }), event(3, 'text.delta', { text: '二' })]
  const state = stream.reduce((s, e) => reduceRuntimeEvent(s, e, 'next', e.seq), createActivityState())
  const compact = project(rt(...state.events))
  assert.equal(compact.reply, '一')
  assert.ok(compact.partial)
  const view = project(rt(...stream, event(5, 'text.delta', { text: '三' }),
    event(6, 'turn.completed', null, { turnDisposition: 'stale-request' })))
  assert.equal(view.reply, '一二三')
  assert.equal(view.stage, 'replying')
  assert.ok(view.partial)
})

test('long replies preserve every accepted chunk without reopening a settled turn', () => {
  const pieces = Array.from({ length: 3000 }, (_, i) => i + '字')
  const stream = pieces.map((text, i) => event(i + 1, 'text.delta', { text }))
  const view = project(rt(...stream, event(3001, 'turn.completed'), event(3002, 'text.delta', { text: 'late' })))
  assert.equal(view.reply, pieces.join(''))
  assert.equal(view.stage, 'completed')
  assert.equal(view.partial, false)
})

test('native termination and stop evidence never settle a turn or disclose private errors', () => {
  const start = [event(1, 'turn.started'), event(2, 'cancel.requested'), event(3, 'cancel.acknowledged')]
  assert.equal(project(rt(...start)).stage, 'replying')
  assert.equal(project(rt(...start, event(4, 'stop.unknown'))).stage, 'unknown')
  const end = [...start, event(4, 'turn.terminated', { status: 'interrupted' }), event(5, 'stop.confirmed')]
  const result = project(rt(...end, event(6, 'text.delta', { text: 'late' })))
  assert.equal(result.stage, 'unknown')
  assert.equal(result.reply, null)
  assert.deepEqual(result.records.map(r => r.detail), ['已请求中断', '已收到中断请求，等待终态', '原生轮次已中断', '已确认停止'])
  assert.equal(project(rt(...end, event(6, 'turn.completed'))).stage, 'completed')
  const failed = [...start, event(4, 'turn.failed', { status: 'interrupted', reason: 'PRIVATE' })]
  assert.equal(project(rt(...failed)).stage, 'failed')
  const unknown = [...failed, event(5, 'turn.unknown'), event(6, 'stop.unknown')]
  assert.equal(project(rt(...unknown)).stage, 'unknown')
  assert.doesNotMatch(JSON.stringify(project(rt(...unknown))), /PRIVATE/)
  const reconciling = [...unknown, event(7, 'reconciliation.started'), event(8, 'text.delta', { text: 'late' })]
  assert.equal(project(rt(...reconciling)).stage, 'reconciling')
  assert.equal(project(rt(...reconciling, event(9, 'reconciliation.completed'))).stage, 'reconciled')
  assert.equal(project(rt(...reconciling, event(9, 'reconciliation.blocked'))).stage, 'unknown')
  assert.equal(project(rt(event(1, 'request.rejected'))).stage, 'notSent')
})

test('tools and local approval evidence retain explicit zero counts without inferring patch contents or totals', async () => {
  const tool = { kind: 'fileChange', status: 'completed', changeCount: 2, authorized: false, diff: 'PRIVATE' }
  const input = rt(
    event(1, 'approval.requested', { action: 'write', available: false }),
    event(2, 'approval.resolved', { requestSeq: 1, decision: 'denied' }),
    event(3, 'tool.started', { ...tool, status: 'inProgress' }),
    event(4, 'tool.ended', tool), event(5, 'tool.ended', { ...tool, changeCount: 0 }),
    event(6, 'tool.ended', { ...tool, changeCount: -1 }),
    event(7, 'tool.ended', { kind: 'command', status: 'PRIVATE', changeCount: 12 }),
    event(8, 'approval.resolved', { requestSeq: 99, decision: 'PRIVATE', source: 'fixture' }),
  )
  const view = project(input)
  assert.equal(view.stage, 'unknown')
  assert.deepEqual(view.changes, [{ seq: 3, count: 2 }, { seq: 4, count: 2 }, { seq: 5, count: 0 }])
  assert.equal(view.records[1].title, '审批结果 · #1')
  const html = await render(input)
  for (const label of ['审批不可用', '拒绝', '文件变更 · 结束', '未授权', '命令', '明细不可用', '合成数据', '请求未关联', '决定未报告']) {
    assert.ok(html.includes(label), label)
  }
  assert.doesNotMatch(html, /PRIVATE|共 4 项|<button|已批准/)
})

test('unsupported reasoning, plans, connection and quota metadata are never shown as public results', async () => {
  const raw = { text: 'PRIVATE', summary: 'PRIVATE', plan: 'PRIVATE', quota: 12345, diff: 'PRIVATE', reasoning: 'PRIVATE' }
  const input = rt(
    event(1, 'runtime.ready', raw), event(2, 'resource.checked', raw),
    event(3, 'provider.activity', { ...raw, itemType: 'reasoning' }),
    event(4, 'provider.activity', { ...raw, itemType: 'plan' }),
    event(5, 'text.delta', { ...raw, itemType: 'reasoning' }), event(6, 'text.delta', null),
    event(7, 'reasoning.summary', raw), event(8, 'plan.updated', raw), event(9, 'diff.updated', raw),
    event(10, 'text.delta', { text: '<img src=x>\n公开回复' }),
  )
  const html = await render(input)
  assert.doesNotMatch(html + JSON.stringify(project(input)), /PRIVATE|12345|已连接|额度已核验|<progress/)
  assert.doesNotMatch(html, /<img/)
  assert.match(html, /&lt;img src=x&gt;\n公开回复/)
  assert.match(html, /role="status"[^>]*>执行中/)
  assert.match(html, /事件记录不完整/)
})

test('preview channel binds all six identities and enforces WS02 ordering and settlement', () => {
  const foreign = Object.keys(preview).map(key => frame(1, 'delta', 'PRIVATE', { [key]: 'foreign' }))
  const frames = [
    ...foreign, frame(1, 'registered'), frame(2, 'delta', '你'), frame(2, 'delta', 'duplicate'),
    frame(5, 'delta', 'future'), frame(3, 'usage', { text: 'PRIVATE' }), frame(4, 'delta', '好'),
    frame(5, 'terminal'), frame(6, 'delta', 'late'),
  ]
  assert.equal(project(acp(...frames)).stage, 'saving')
  const saved = project(acp(...frames, frame(6, 'committed', 'text'), frame(7, 'unknown')))
  assert.equal(saved.stage, 'completed')
  assert.equal(saved.reply, '你好')
  assert.ok(saved.partial)
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE/)
  for (const [kind, stage] of Object.entries(contract.preview_states.stream_stages)) {
    assert.equal(project(acp(frame(1, kind))).stage, stage)
  }
  assert.equal(project(acp(frame(1, 'committed', 'cancelled'))).stage, 'cancelled')
  assert.equal(project(acp(frame(1, 'committed', 'truncated'))).stage, 'incomplete')
  assert.equal(project(acp(frame(1, 'delta', { text: 'PRIVATE' }))).reply, null)
  assert.equal(project(acp(frame(1, 'newKind', 'PRIVATE'))).stage, 'unknown')
})

test('ACP plans replace only the scoped public counts and never imply settlement', async () => {
  const first = { pending: 1, inProgress: 1, completed: 0 }
  const latest = { pending: 0, inProgress: 0, completed: 1 }
  const plan = (n, counts, extra = {}) => frame(n, 'delta', '', { message: null, planCounts: counts, ...extra })
  const a = acp(frame(1, 'registered'), plan(2, latest, { nativeSession: 'other' }),
    plan(2, { ...first, entries: ['PRIVATE'] }), plan(2, latest))
  assert.deepEqual(project(a).plan, first)
  const b = acp(...a.frames, plan(3, latest))
  const view = project(b)
  assert.deepEqual(view.plan, latest)
  assert.equal(view.stage, 'registered')
  assert.equal(view.reply, null)
  assert.deepEqual(view.records, [])
  const html = await render(b)
  assert.match(html, /待办 0 · 进行中 0 · 已完成 1/)
  assert.doesNotMatch(html + JSON.stringify(view), /PRIVATE/)
  for (const invalid of [null, {}, [], { ...first, completed: -1 }, { ...first, pending: 256 },
    { ...first, pending: 0.5 }, { ...first, pending: '2' }, { pending: 0, inProgress: 0, completed: 0 }]) {
    assert.equal(project(acp(...b.frames, plan(4, invalid))).plan, null)
  }
  assert.deepEqual(project(acp(...b.frames, frame(4, 'terminal'), plan(5, first))).plan, latest)
  assert.equal(project(acp(frame(1, 'delta', 'OK', { message: null, planCounts: latest }))).plan, undefined)
})

test('ACP denied permissions project only the local decision and leave WS02 settlement unchanged', async () => {
  const denied = { message: null, permissionDenied: true, rawInput: 'PRIVATE', rawOutput: 'PRIVATE' }
  const input = acp(frame(1, 'registered'), frame(2, 'delta', '', { ...denied, session: 'other' }),
    frame(2, 'delta', '', denied), frame(2, 'delta', '', denied))
  const view = project(input)
  assert.equal(view.stage, 'registered')
  assert.equal(view.reply, null)
  assert.equal(view.records.length, 1)
  assert.equal(view.records[0].category, 'approval')
  const html = await render(input)
  assert.match(html, /已拒绝工具权限请求/)
  assert.doesNotMatch(html, /PRIVATE|已执行|已完成/)
  const terminal = project(acp(...input.frames, frame(3, 'delta', 'OK'), frame(4, 'terminal'),
    frame(5, 'delta', '', denied), frame(5, 'committed', 'text')))
  assert.equal(terminal.reply, 'OK')
  assert.equal(terminal.records.length, 1)
  assert.equal(terminal.stage, 'completed')
})

test('B1 renders only scoped public summaries and message lifecycle alongside the reply', async () => {
  const item = { method: 'item/completed', itemType: 'reasoning', itemId: 'r',
    publicSummary: '公开摘要', content: ['PRIVATE'], text: 'PRIVATE' }
  const input = rt(event(1, 'turn.started'),
    event(2, 'provider.activity', { method: 'item/completed', itemType: 'userMessage', itemId: 'u' }),
    event(3, 'provider.activity', item),
    event(4, 'provider.activity', { ...item, publicSummary: 'PRIVATE' }, { turnId: 'other' }),
    event(5, 'provider.activity', { method: 'item/started', itemType: 'agentMessage', itemId: 'a' }),
    event(6, 'text.delta', { itemId: 'a', text: '中文回复' }), event(7, 'turn.completed'),
    event(8, 'provider.activity', { ...item, publicSummary: 'PRIVATE' }))
  const html = await render(input)
  for (const label of ['用户消息', '助手回复', '公开摘要', '中文回复']) assert.ok(html.includes(label), label)
  assert.equal(project(input).reply, '中文回复')
  assert.doesNotMatch(html + JSON.stringify(project(input)), /PRIVATE/)
})
