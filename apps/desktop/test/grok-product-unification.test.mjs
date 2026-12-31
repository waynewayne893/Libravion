import test from 'node:test'
import assert from 'node:assert/strict'
import { ACCOUNT_AGENT_FACTS, buildAccountRows, authAgentKeyFor } from '../src/agentAccountModel.ts'
import { buildGrokManifest, previewHostFor } from '../src/agentCapability.ts'
import { QUOTA_AGENTS, previewQuota } from '../src/quotaModel.ts'

test('five product rows reuse cursor-agent only, without deriving a Grok account', () => {
  const names = ['Codex', 'DeepSeek Harness', 'Antigravity', 'MiniMax Code', 'Grok Build']
  assert.deepEqual(ACCOUNT_AGENT_FACTS.map(f => f.displayName), names)
  assert.deepEqual(buildAccountRows({ snapshot:null, preview:null, nowMs:0 }).map(f=>f.displayName), names)
  assert.equal(authAgentKeyFor('grok-build'), 'cursor-agent')
  assert.equal(previewHostFor('grok-build'), 'cursor-agent')
  assert.equal(buildGrokManifest({ state:undefined, catalog:null }).displayName, 'Grok Build')
  assert.equal(QUOTA_AGENTS.length, 5)
  assert.deepEqual(QUOTA_AGENTS.filter(f=>f.name==='Grok Build').map(f=>f.id), ['grok-build'])
  const state = { connected:true, blocked:false, safeToStart:true, install:{available:true, cliKind:'cursor-agent', verifiedProduct:'cursor-agent'} }
  const host = { noProviderMode:false, previewSnapshot:{agents:{'cursor-agent':state},sessions:[]}, manifests:[] }
  const view = previewQuota('grok-build',host,null,0)
  assert.equal(view.connection,'仅已握手')
  assert.equal(view.allowed,null)
  assert.equal(view.receipt,null)
  assert.match(view.source,/旧版 cursor-agent 账户/)
  assert.doesNotMatch(view.source,/Grok 账户/)
})

test('production handler does not admit a second ACP runtime owner', async () => {
  const { readFile } = await import('node:fs/promises')
  const main = await readFile(new URL('../src-tauri/src/main.rs',import.meta.url),'utf8')
  assert.doesNotMatch(main,/mac_personal_acp::mac_personal_acp_request,/, 'main workspace must be the sole production dispatch entry')
  assert.match(main,/mac_personal_acp::enable_mac_agent_runtime,/)
  assert.match(main,/mac_personal_acp::disable_mac_agent_runtime,/)
})
