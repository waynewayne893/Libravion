import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCursorManifest,
  buildMinimaxManifest,
  buildPendingAcpManifests,
  findComposerManifest,
  isPreviewHostAgent,
  previewHostFor,
} from '../src/agentCapability.ts'
import { VENDOR_ACP_CANDIDATES } from '../src/vendorAcpCandidate.ts'

test('MiniMax and Cursor map to distinct preview host keys and keep pending fallback fail-closed', () => {
  const manifests = buildPendingAcpManifests()
  assert.deepEqual(manifests.map(m => m.agentId), ['minimax-code', 'cursor-agent'])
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
  assert.equal(previewHostFor('cursor-agent'), 'cursor-agent')
  assert.equal(previewHostFor('codex'), null)
})

test('MiniMax and Cursor manifests reflect install, auth and connection state honestly', () => {
  const mmBlocked = buildMinimaxManifest({ state: undefined, catalog: null })
  assert.equal(mmBlocked.availability, 'blocked_by_gate')
  const mmSignedOut = buildMinimaxManifest({
    state: { connected: true, blocked: false, connecting: false, install: { available: true } },
    catalog: null,
    authStatus: 'signedOut',
  })
  assert.equal(mmSignedOut.availability, 'blocked_by_gate')
  assert.equal(mmSignedOut.capabilities.plainTextChat, false)

  const cursorIdeOnly = buildCursorManifest({
    state: { connected: false, blocked: false, connecting: false, install: { available: false, ideDetected: true } },
    catalog: null,
  })
  assert.equal(cursorIdeOnly.availability, 'blocked_by_gate')
  assert.match(cursorIdeOnly.blockReasonUserCopy, /桌面编辑器/)
})

test('pinned launch descriptors have no shell fallback or live turn capability', () => {
  assert.equal(VENDOR_ACP_CANDIDATES['minimax-code'].launcher, 'mcode')
  assert.equal(VENDOR_ACP_CANDIDATES['cursor-agent'].launcher, 'dist-package/cursor-agent.cmd')
  for (const candidate of Object.values(VENDOR_ACP_CANDIDATES)) {
    assert.deepEqual(candidate.args, ['acp'])
    assert.equal(candidate.admitted, false)
  }
})
