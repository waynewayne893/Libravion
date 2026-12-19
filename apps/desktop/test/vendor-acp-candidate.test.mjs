import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPendingAcpManifests, findComposerManifest, previewHostFor } from '../src/agentCapability.ts'
import { VENDOR_ACP_CANDIDATES } from '../src/vendorAcpCandidate.ts'

test('MiniMax and Cursor are distinct, visible, fail-closed ACP candidates', () => {
  const manifests = buildPendingAcpManifests()
  assert.deepEqual(manifests.map(m => m.agentId), ['minimax-code', 'cursor-agent'])
  for (const m of manifests) {
    assert.equal(m.availability, 'blocked_by_gate')
    assert.equal(m.capabilities.plainTextChat, false)
    assert.equal(m.capabilities.autoDispatchAdmitted, false)
    assert.equal(m.capabilities.quotaReporting, 'disabled_by_gate')
    assert.deepEqual(m.models, [])
    assert.equal(previewHostFor(m.agentId), null)
  }
  assert.equal(findComposerManifest(manifests, 'codex'), undefined)
  assert.equal(previewHostFor('unrecognized'), null)
  assert.equal(previewHostFor('deepseek-harness'), 'dsh')
  assert.equal(previewHostFor('antigravity'), 'antigravity')
  assert.equal(previewHostFor('codex'), null)
})

test('pinned launch descriptors have no shell fallback or live turn capability', () => {
  assert.equal(VENDOR_ACP_CANDIDATES['minimax-code'].launcher, 'mcode')
  assert.equal(VENDOR_ACP_CANDIDATES['cursor-agent'].launcher, 'dist-package/cursor-agent.cmd')
  for (const candidate of Object.values(VENDOR_ACP_CANDIDATES)) {
    assert.deepEqual(candidate.args, ['acp'])
    assert.equal(candidate.admitted, false)
  }
})
