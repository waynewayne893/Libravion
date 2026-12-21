import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCursorManifest,
  buildGrokBuildManifest,
  buildMinimaxManifest,
  buildPendingAcpManifests,
  findComposerManifest,
  isPreviewHostAgent,
  normalizeThinkingLevel,
  previewHostFor,
} from '../src/agentCapability.ts'
import { VENDOR_ACP_CANDIDATES } from '../src/vendorAcpCandidate.ts'
import { previewNotSentUserCopy } from '../src/nativePreviewModel.ts'

test('MiniMax, Grok Build and Cursor map to distinct preview host keys and keep pending fallback fail-closed', () => {
  const manifests = buildPendingAcpManifests()
  assert.deepEqual(manifests.map(m => m.agentId), ['minimax-code', 'grok-build', 'cursor-agent'])
  for (const m of manifests) {
    assert.equal(m.availability, 'blocked_by_gate')
    assert.equal(m.capabilities.plainTextChat, false)
    assert.equal(m.capabilities.autoDispatchAdmitted, false)
    assert.equal(m.capabilities.quotaReporting, 'disabled_by_gate')
    assert.deepEqual(m.models, [])
    assert.equal(isPreviewHostAgent(m.agentId), true)
  }
  assert.equal(findComposerManifest(manifests, 'codex'), undefined)
  assert.equal(previewHostFor('unrecognized'), null)
  assert.equal(previewHostFor('deepseek-harness'), 'dsh')
  assert.equal(previewHostFor('antigravity'), 'antigravity')
  assert.equal(previewHostFor('minimax-code'), 'minimax-code')
  assert.equal(previewHostFor('grok-build'), 'grok-build')
  assert.equal(previewHostFor('cursor-agent'), 'cursor-agent')
  assert.equal(previewHostFor('codex'), null)
})

test('MiniMax, Grok Build and Cursor manifests reflect install, auth and connection state honestly', () => {
  const mmBlocked = buildMinimaxManifest({ state: undefined, catalog: null })
  assert.equal(mmBlocked.availability, 'blocked_by_gate')
  const mmSignedOut = buildMinimaxManifest({
    state: { connected: true, blocked: false, connecting: false, install: { available: true } },
    catalog: null,
    authStatus: 'signedOut',
  })
  assert.equal(mmSignedOut.availability, 'blocked_by_gate')
  assert.equal(mmSignedOut.capabilities.plainTextChat, false)

  const grokIdeOnly = buildGrokBuildManifest({
    state: { connected: false, blocked: false, connecting: false, install: { available: false, ideDetected: true } },
    catalog: null,
  })
  assert.equal(grokIdeOnly.availability, 'blocked_by_gate')
  assert.match(grokIdeOnly.blockReasonUserCopy, /Grok Build/)
  assert.match(grokIdeOnly.blockReasonUserCopy, /桌面编辑器/)

  const cursorIdeOnly = buildCursorManifest({
    state: { connected: false, blocked: false, connecting: false, install: { available: false, ideDetected: true } },
    catalog: null,
  })
  assert.equal(cursorIdeOnly.availability, 'blocked_by_gate')
  assert.match(cursorIdeOnly.blockReasonUserCopy, /桌面编辑器/)
  assert.match(cursorIdeOnly.blockReasonUserCopy, /并入 Grok Build/)
})

test('thinking level normalization separates xhigh, none and default without colliding with high', () => {
  assert.equal(normalizeThinkingLevel('none'), 'none')
  assert.equal(normalizeThinkingLevel('off'), 'none')
  assert.equal(normalizeThinkingLevel('low'), 'low')
  assert.equal(normalizeThinkingLevel('medium'), 'medium')
  assert.equal(normalizeThinkingLevel('high'), 'high')
  assert.equal(normalizeThinkingLevel('xhigh'), 'xhigh')
  assert.equal(normalizeThinkingLevel('Extra'), 'xhigh')
  assert.equal(normalizeThinkingLevel('max'), 'max')
  assert.equal(normalizeThinkingLevel('default'), null)
})

test('pinned launch descriptors separate grok-build and cursor-agent with no shell fallback', () => {
  assert.equal(VENDOR_ACP_CANDIDATES['minimax-code'].launcher, 'mcode')
  assert.deepEqual(VENDOR_ACP_CANDIDATES['minimax-code'].args, ['acp'])
  assert.equal(VENDOR_ACP_CANDIDATES['grok-build'].launcher, 'grok')
  assert.deepEqual(VENDOR_ACP_CANDIDATES['grok-build'].args, ['agent', 'stdio'])
  assert.equal(VENDOR_ACP_CANDIDATES['cursor-agent'].launcher, 'dist-package/cursor-agent.cmd')
  assert.deepEqual(VENDOR_ACP_CANDIDATES['cursor-agent'].args, ['acp'])
  for (const candidate of Object.values(VENDOR_ACP_CANDIDATES)) {
    assert.equal(candidate.admitted, false)
  }
})

test('safeToStart=false keeps MiniMax and Cursor live gates closed and user copy stays clean', () => {
  const mmGated = buildMinimaxManifest({
    state: { connected: false, blocked: false, connecting: false, safeToStart: false, install: { available: true } },
    catalog: { modelConfigId: 'model', effortConfigId: 'thinkingEffort', models: [{ group: 'minimax', groupName: 'MiniMax', value: 'minimax/MiniMax-M4', name: 'M4' }], efforts: [], currentModel: 'minimax/MiniMax-M4', currentEffort: null },
  })
  assert.equal(mmGated.availability, 'blocked_by_gate')
  assert.equal(mmGated.capabilities.plainTextChat, false)
  assert.deepEqual(mmGated.models, [])
  assert.match(mmGated.blockReasonUserCopy, /门禁/)

  const cursorGated = buildCursorManifest({
    state: { connected: false, blocked: false, connecting: false, safeToStart: false, install: { available: true } },
    catalog: null,
  })
  assert.equal(cursorGated.availability, 'blocked_by_gate')
  assert.equal(cursorGated.capabilities.plainTextChat, false)
  assert.match(cursorGated.blockReasonUserCopy, /门禁/)

  const reasons = [
    previewNotSentUserCopy('MiniMax Code 缺少 permissionMode 原生证据，已阻断会话'),
    previewNotSentUserCopy('MiniMax Code 计费来源不是已确认的订阅套餐'),
    previewNotSentUserCopy('MiniMax Code 计费来源证据已过期'),
    previewNotSentUserCopy('MiniMax Code 会话权限或模型配置发生漂移'),
    previewNotSentUserCopy(null),
  ]
  for (const copy of reasons) {
    assert.match(copy, /未发送，输入已保留/)
    for (const token of ['ACP', 'PID', 'Runtime ID', 'Medium IL', 'strictMediumVerified', 'policy=null', 'LIBRAVION_AGY_ISOLATION_PROVEN', 'fixture', 'SQLite', 'UNKNOWN', 'Pool']) {
      assert.ok(!copy.includes(token), `forbidden token ${token} in ${copy}`)
    }
  }
})
