// Stage 1 of the Universe frontend companion.
//
// The views of Astra's Phase 4a and 4b read four optional shapes: the
// publication of an excerpt, the options of a human branch, the lock of an
// attempt nobody can read and the follow-up a human may still add. Every
// rule here is pure and pinned by a test: a field the host did not report
// says so, and nothing is invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  branchOptions,
  budgetPreviewHint,
  budgetSummary,
  budgetWarning,
  isStructuralRoute,
  importVerification,
  parallelState,
  sensitiveFieldNames,
  excerptSources,
  followUpLabel,
  lockLabel,
  lockedBranch,
  slotQuotaGroups,
  slotSummary,
  slotWindows,
  UNKNOWN,
} from '../src/universe/podView.ts'

test('an excerpt traces its entry, its version and its source', () => {
  const sources = excerptSources({
    entryId: 'note-7',
    version: 3,
    source: '资料取证',
  })
  const byKey = new Map(sources.map((source) => [source.key, source.value]))
  assert.equal(byKey.get('entry'), 'note-7')
  assert.equal(byKey.get('version'), 'v3')
  assert.equal(byKey.get('source'), '资料取证')
})

test('an excerpt without a source is never presented as traceable', () => {
  const sources = excerptSources(null)
  assert.equal(sources.length, 3)
  assert.ok(sources.every((source) => source.value === UNKNOWN))
  const partial = excerptSources({ entryId: 'note-7' })
  const byKey = new Map(partial.map((source) => [source.key, source.value]))
  assert.equal(byKey.get('entry'), 'note-7')
  assert.equal(byKey.get('version'), UNKNOWN)
  assert.equal(byKey.get('source'), UNKNOWN)
})

test('a branch without options is not a branch', () => {
  assert.deepEqual(branchOptions(null), [])
  assert.deepEqual(branchOptions({}), [])
  assert.deepEqual(branchOptions({ options: [] }), [])
  const options = branchOptions({
    options: [
      { id: 'fast', label: '快线复核' },
      { id: 'slow', label: '慢线复核', locked: true },
    ],
  })
  assert.equal(options.length, 2)
  assert.equal(options[0].label, '快线复核')
})

test('the locked branch is the one the host locked', () => {
  const branch = {
    options: [
      { id: 'fast', label: '快线复核' },
      { id: 'slow', label: '慢线复核', locked: true },
    ],
    lockedId: 'slow',
  }
  const locked = lockedBranch(branch)
  assert.ok(locked)
  assert.equal(locked.label, '慢线复核')
  assert.equal(lockedBranch({ options: branch.options }), null, 'a branch without a lock is not locked')
  assert.equal(lockedBranch(null), null)
})

test('a lock names the request and the attempt it holds', () => {
  const label = lockLabel({ requestId: 'req-0b44', attempt: 2, reason: '回包未到达' })
  assert.match(label, /req-0b44/)
  assert.match(label, /第 2 次尝试/)
  assert.match(label, /回包未到达/)
  const unknown = lockLabel({})
  assert.match(unknown, /请求未知/)
  assert.match(unknown, /尝试次数未知/)
  assert.equal(lockLabel(null), '')
})

test('a fork says where it stands', () => {
  assert.deepEqual(
    parallelState({ sourceStatus: 'done', targetStatus: 'done' }),
    { text: '分叉已汇合', held: false, joined: true },
  )
  assert.deepEqual(
    parallelState({ sourceStatus: 'running', targetStatus: 'running' }),
    { text: '分叉进行中', held: false, joined: false },
  )
  assert.deepEqual(
    parallelState({ sourceStatus: 'unknown', targetStatus: 'running' }),
    { text: '分叉未汇合，其中一端仍持锁', held: true, joined: false },
  )
  assert.equal(isStructuralRoute('parallel'), true)
  assert.equal(isStructuralRoute('branch'), true)
  assert.equal(isStructuralRoute('dependency'), false, 'a dependency is not a shape of the plan')
  assert.equal(isStructuralRoute('handoff'), false)
})

test('the budget of the project is written down', () => {
  assert.equal(budgetSummary(null), '', 'a project without a budget has no capsule')
  const summary = budgetSummary({
    limits: { maxAgentTurns: 2, parallel: 1 },
    usedAgentTurns: 1,
    outstanding: 1,
  })
  assert.match(summary, /轮次 1\/2/)
  assert.match(summary, /并发 1/)
  const unknown = budgetSummary({ usedAgentTurns: 1 })
  assert.match(unknown, /轮次未报告/)
  assert.match(unknown, /并发未报告/)
})

test('a reached limit stops a dispatch, not an acceptance', () => {
  const reached = budgetWarning({
    limits: { maxAgentTurns: 2, parallel: 1 },
    usedAgentTurns: 2,
  })
  assert.match(reached, /新派发暂停/)
  assert.match(reached, /仍可验收成果、保存摘录与停止/)
  assert.equal(budgetWarning(null), '')
  assert.equal(
    budgetWarning({ limits: { maxAgentTurns: 4, parallel: 2 }, usedAgentTurns: 1 }),
    '',
    'a project under its limit says nothing',
  )
})

test('a product slot says what it can and what it cannot', () => {
  const line = slotSummary({
    ready: true,
    models: ['a', 'b'],
    stoppable: 1,
    resume: 'thread',
  })
  assert.match(line, /已连接/)
  assert.match(line, /模型 2 个/)
  assert.match(line, /可取消 1/)
  assert.match(line, /恢复 线程/)
  const unknown = slotSummary({})
  assert.match(unknown, /连接未报告/)
  assert.match(unknown, /模型 未报告/)
  assert.match(unknown, /可取消 未报告/)
  assert.equal(slotSummary(null), UNKNOWN)
})

test('the quota windows are listed one by one and never added up', () => {
  // The core carries its windows inside windows[]. A flat sample would
  // hide every window, and the card would write "unknown" for all of them.
  const windows = slotWindows({
    samples: [
      {
        group: 'Codex 订阅',
        sampledAt: 1767000000000,
        expires: 1767600000000,
        allowed: true,
        windows: [{ name: '5 小时窗口', remaining: 62, reset: 1767600000000 }],
      },
    ],
  })
  assert.equal(windows.length, 1)
  assert.match(windows[0], /Codex 订阅/)
  assert.match(windows[0], /5 小时窗口/)
  assert.match(windows[0], /剩余 62%/)
  assert.match(windows[0], /重置 \d{2}:\d{2}:\d{2}/)
  const unknown = slotWindows({
    samples: [{ group: '未知组', windows: [{ name: '月度窗口' }] }],
  })
  assert.match(unknown[0], /剩余未知/)
  assert.match(unknown[0], /重置未知/)
  const withoutWindows = slotWindows({ samples: [{ group: '未知组' }] })
  assert.match(withoutWindows[0], /窗口宿主未报告/)
  assert.deepEqual(slotWindows(null), [])
})

test('the quota group says what the host measured about it', () => {
  const groups = slotQuotaGroups({
    samples: [
      { group: 'Codex 订阅', sampledAt: 1767000000000, expires: 1767600000000, allowed: true },
      { group: 'Gemini Models', sampledAt: 1767000000000, expires: 1767600000000, allowed: null },
    ],
  })
  assert.equal(groups.length, 2)
  assert.match(groups[0], /Codex 订阅/)
  assert.match(groups[0], /有可用额度证据/)
  assert.match(groups[0], /采样于 \d{2}:\d{2}:\d{2}/)
  assert.match(groups[1], /额度未知/)
  assert.deepEqual(slotQuotaGroups(null), [])
})

test('a moved budget ends the old preview, gently', () => {
  assert.equal(budgetPreviewHint(null), '')
  assert.equal(budgetPreviewHint({ limits: { maxAgentTurns: 2, parallel: 1 } }), '')
  const hint = budgetPreviewHint({
    limits: { maxAgentTurns: 2, parallel: 1 },
    usedAgentTurns: 2,
    stalePreview: true,
  })
  assert.match(hint, /需要重新预览/)
  assert.match(hint, /旧的预览作废/)
})

test('a shape that carries a session or a credential is refused', () => {
  const fields = sensitiveFieldNames({
    collaboration: { steps: [{ task: { kind: 'agent', sessionId: 'private-1' } }] },
    budget: { rounds: 4 },
  })
  assert.ok(fields.includes('私人会话'))
  assert.ok(fields.includes('账户凭据') === false, 'a budget is not a credential')
  assert.ok(fields.includes('项目预算'))
  const refused = importVerification(
    JSON.stringify({ collaboration: { steps: [], sessionId: 'private-1' } }),
  )
  assert.equal(refused.ok, false)
  assert.match(refused.reasons[0], /私人会话/)
  assert.match(refused.reasons[0], /已拒绝导入/)
})

test('a clean shape is imported with the boundary written down', () => {
  const check = importVerification(
    JSON.stringify({ collaboration: { steps: [{ task: { kind: 'approval' } }] } }),
  )
  assert.equal(check.ok, true)
  assert.deepEqual(check.reasons, [])
  assert.equal(check.lines.length, 3)
  assert.match(check.lines[0], /预算归零/)
  assert.match(check.lines[1], /不含私人会话/)
  assert.match(check.lines[2], /不自动授予执行权限/)
  const broken = importVerification('not json')
  assert.equal(broken.ok, false)
  assert.match(broken.reasons[0], /不是有效的 JSON/)
})

test('a pending follow-up says what it waits for', () => {
  const label = followUpLabel({
    sourceId: 'produce',
    auditors: ['antigravity'],
    question: '原文是否只含已验收部分？',
  })
  assert.match(label, /原文是否只含已验收部分/)
  assert.match(label, /antigravity/)
  assert.match(followUpLabel({}), /宿主未报告补查问题/)
  assert.equal(followUpLabel(null), '')
})
