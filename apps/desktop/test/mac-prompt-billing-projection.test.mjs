import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDshManifest, buildMinimaxManifest, buildGrokManifest } from '../src/agentCapability.ts'
import { previewSendGuard } from '../src/nativePreviewModel.ts'

test('a connected native runtime does not project chat readiness without verified billing', () => {
  const reason = '订阅计费尚未核验，消息未发送。'
  const state = { connected: true, blocked: false, safeToStart: true, next: null, authState: 'verified', install: { available: true, verifiedProduct: 'cursor-agent' }, sendBlockedReason: reason }
  for (const manifest of [buildDshManifest({state,catalog:null,installedVersion:'0.3.0'}), buildMinimaxManifest({state,catalog:null}), buildGrokManifest({state,catalog:null})]) {
    assert.equal(manifest.capabilities.plainTextChat,false)
    assert.equal(manifest.blockReasonUserCopy,reason)
  }
  assert.equal(previewSendGuard({agents:{dsh:state}},'dsh',null,'x'),reason)
})
