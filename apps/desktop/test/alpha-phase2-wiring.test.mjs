import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewReasoningChunks, previewToolEvents } from '../src/nativePreviewModel.ts'
import { onboardingActionLabel, parseAgentOnboardingSnapshot } from '../src/agentOnboarding.ts'

const baseFrame = {
  agent: 'antigravity',
  runtime: 'rt-1',
  transport: 'tr-1',
  session: 's-1',
  nativeSession: 'ns-1',
  request: 'rt-1-1',
  sequence: 1,
  kind: 'delta',
  payload: '',
  message: null,
}

test('BLK-02: previewReasoningChunks validates bounded non-negative integers on zero-byte deltas', () => {
  assert.equal(previewReasoningChunks({ ...baseFrame, reasoningChunks: 3 }), 3)
  assert.equal(previewReasoningChunks({ ...baseFrame, reasoningChunks: 0 }), 0)
  assert.equal(previewReasoningChunks({ ...baseFrame, reasoningChunks: -1 }), undefined)
  assert.equal(previewReasoningChunks({ ...baseFrame, reasoningChunks: 1.5 }), undefined)
  assert.equal(previewReasoningChunks({ ...baseFrame, payload: 'text', reasoningChunks: 2 }), undefined)
  assert.equal(previewReasoningChunks({ ...baseFrame, permissionDenied: true, reasoningChunks: 2 }), undefined)
  assert.equal(previewReasoningChunks(baseFrame), undefined)
})

test('BLK-02: previewToolEvents validates sanitized summaries and rejects oversized payloads', () => {
  const valid = [{ id: 'tc-1', kind: 'command', title: 'Run tests', status: 'completed' }]
  assert.deepEqual(previewToolEvents({ ...baseFrame, toolEvents: valid }), valid)
  assert.equal(previewToolEvents({ ...baseFrame, toolEvents: Array.from({ length: 33 }, (_, i) => ({ id: `t${i}`, kind: 'tool', title: 'x', status: 'pending' })) }), undefined)
  assert.equal(previewToolEvents({ ...baseFrame, toolEvents: [{ id: 'tc-1', kind: 'tool', title: 'x'.repeat(65), status: 'pending' }] }), undefined)
  assert.equal(previewToolEvents({ ...baseFrame, toolEvents: [{ id: 'tc-1', kind: 'tool', title: '', status: 'pending' }] }), undefined)
  assert.equal(previewToolEvents({ ...baseFrame, toolEvents: 'not-array' }), undefined)
})

test('BLK-05: parseAgentOnboardingSnapshot accepts all seven next_action states and drops malformed rows', () => {
  const actions = ['install', 'rebind', 'authorize', 'login', 'connect', 'ready', 'recover_exit']
  const raw = {
    agents: [
      ...actions.map(nextAction => ({
        agent: 'antigravity',
        installed: true,
        authenticated: nextAction === 'login' ? false : true,
        protocolCompatible: nextAction !== 'rebind',
        connected: nextAction === 'ready',
        rebindRequired: nextAction === 'rebind',
        version: '1.6.7',
        nextAction,
        detail: 'ok',
      })),
      { agent: 'bad', installed: true, connected: false, nextAction: 'invented' },
      null,
    ],
  }
  const parsed = parseAgentOnboardingSnapshot(raw)
  assert.equal(parsed.length, 7)
  assert.deepEqual(parsed.map(i => onboardingActionLabel(i.nextAction)), [
    '需安装',
    '需重新绑定',
    '待运行授权',
    '需登录',
    '可连接',
    '已就绪',
    '待核对退出',
  ])
  assert.deepEqual(parseAgentOnboardingSnapshot(null), [])
})
