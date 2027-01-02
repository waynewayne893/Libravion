import { test } from 'node:test'
import assert from 'node:assert/strict'
import { destinations, resolveDispatch } from '../src/workflow/destination.ts'

const destination = { runtimeId: 'offline', catalogEpoch: 7, model: 'sample', effort: 'medium' }
const flash = '["deepseek-account","deepseek-flash"]'
function fixture() {
  const current = { projectId: 1, status: 'idle', title: '合成会话' }
  return {
    projectId: 1, blocked: () => '', host: () => 'dsh', codex: () => destination,
    manifests: ['codex', 'deepseek-harness'].map(agentId => ({
      agentId, executionScope: 'local', availability: 'ready', capabilities: { plainTextChat: true },
    })),
    sessions: [
      { ...current, sourceId: '1', agentId: 'codex' },
      { ...current, sourceId: 'acp', agentId: 'deepseek-harness' },
      { ...current, projectId: null, sourceId: '2', agentId: 'codex' },
      { ...current, projectId: 2, sourceId: '3', agentId: 'codex' },
      { ...current, lifecycle: { archived: true }, sourceId: '4', agentId: 'codex' },
      { ...current, sourceId: 'legacy', agentId: 'cursor-agent' },
    ],
    snapshot: {
      agents: { dsh: { runtime: 'peer', connected: true, safeToStart: true, blocked: false, next: 'peer-2',
        jobActive: 1, transport: 'peer-pipe', hello: {protocolVersion: 1} } },
      sessions: [{ ...current, id: 'acp', agent: 'dsh', nativeSessionId: 'local', open: true, locked: false,
        model: flash, flashSelected: true, effort: 'medium', config: { modelConfigId: 'model', currentModel: flash, currentEffort: 'medium',
          models: [{ group: 'deepseek-account', value: flash, name: 'DeepSeek-V4.1-Flash' }] } }],
    },
  }
}

test('MiniMax destinations require exactly one native subscription entry for the reviewed model', () => {
  const model = 'minimax/local-test', agent = 'minimax-code'
  function destinationFor(value,options) {
    const scope = fixture()
    scope.host=()=>agent
    scope.manifests[1].agentId=agent
    scope.sessions[1].agentId=agent
    scope.snapshot.agents[agent]=scope.snapshot.agents.dsh
    const row=scope.snapshot.sessions[0]
    Object.assign(row,{agent,model:value})
    Object.assign(row.config,{currentModel:value,models:options})
    return destinations(scope)[1]
  }
  const entry = { value:model, group:'minimax' }
  assert.equal(destinationFor(model,[entry]).available,true)
  assert.equal(destinationFor(model,[{...entry,group:''}]).available,true)
  for (const list of [[],[entry,entry],[{...entry,group:'custom_provider:other'}],
    [{...entry,value:'minimax/different'}]]) {
    const rejected = destinationFor(model,list)
    assert.equal(rejected.available,false)
    assert.equal(rejected.target,undefined)
  }
  assert.equal(destinationFor('custom_provider:local',[{...entry,value:'custom_provider:local'}]).available,false)
})

test('unknown history stays distinct from a used session and only a clean lifecycle is suggested as empty', () => {
  const f=fixture()
  assert.equal(destinations(f)[0].empty,undefined)
  for (const [turns,revision,expected] of [[2,0,false],[1,2,false],[0,1,undefined],[0,0,true]]) {
    f.sessions[0].lifecycle={archived:false,blocked:false,turns,revision}
    assert.equal(destinations(f)[0].empty,expected)
  }
})

test('only project-bound visible sessions with a fresh catalog may take the reviewed prompt', () => {
  const scope = fixture()
  const choices = destinations(scope)
  assert.deepEqual(choices.map(c => [c.agent, c.id, c.available]), [['codex', '1', true], ['deepseek-harness', 'acp', true]])
  const selection = { flow: { id: 7, revision: 5 }, nodeId: 'work',
    preview: { digest: '1'.repeat(64), agent: 'codex', sessionId: '1', target: destination } }
  const { binding } = resolveDispatch(1, selection, choices)
  assert.deepEqual(binding, { projectId: 1, nodeId: 'work', flow: selection.flow, digest: selection.preview.digest })
  for (const change of [{ runtimeId: 'other' }, { model: 'different' }, { effort: null }, { catalogEpoch: 8 }]) {
    assert.throws(() => resolveDispatch(1, selection, destinations({ ...scope, codex: () => ({ ...destination, ...change }) })))
  }
  assert.throws(() => resolveDispatch(1, selection, [...choices, choices[0]]))
  assert.throws(() => resolveDispatch(1, selection, destinations({ ...scope, blocked: () => 'offline' })))
})

test('a cloud or unidentified execution scope cannot supply a local Codex or ACP target', () => {
  for (const executionScope of ['cloud',undefined]) {
    const scope=fixture()
    for (const manifest of scope.manifests) manifest.executionScope=executionScope
    const choices=destinations(scope)
    assert.equal(choices.length,2)
    assert.ok(choices.every(c => !c.available && !c.target))
  }
})

test('incomplete destinations are unusable even if the current and reviewed snapshots agree', () => {
  for (const change of [{ runtimeId: '' }, { model: ' ' }, { runtimeId: 'a'.repeat(257) },
    { model: 'x'.repeat(513) }, { model: 'x<think>fixture</think>' }, { effort: ' high' },
    { effort: undefined }, { effort: 'x'.repeat(129) }, { catalogEpoch: null }, { catalogEpoch: -1 },
    { catalogEpoch: Number.MAX_SAFE_INTEGER + 1 }]) {
    const target = { ...destination, ...change }
    const [choice] = destinations({ ...fixture(), codex: () => target })
    assert.equal(choice.available, false)
    assert.equal(choice.target, undefined)
    const selection = { flow: { id: 7, revision: 1 }, nodeId: 'work',
      preview: { digest: 'b'.repeat(64), agent: 'codex', sessionId: choice.id, target } }
    assert.throws(() => resolveDispatch(1, selection, [{ ...choice, available: true, target }]))
  }
})

test('DeepSeek cannot switch the reviewed account group, price tier or ambiguous catalog', () => {
  for (const mutate of [
    row => { row.model = row.config.currentModel = '["deepseek-account","deepseek-v4-pro"]' },
    row => { row.model = row.config.currentModel = '["deepseek-official","deepseek-flash"]' },
    row => { row.flashSelected = false },
    row => { delete row.flashSelected },
    row => { row.config.modelConfigId = 'other' },
    row => { row.config.models[0].name = 'DeepSeek-V4-Pro' },
    row => { row.config.models[0].group = 'deepseek-official' },
    row => { row.config.models.push(row.config.models[0]) },
    row => { delete row.config.models },
  ]) {
    const s = fixture()
    mutate(s.snapshot.sessions[0])
    const peer = destinations(s)[1]
    assert.equal(peer.available, false)
    assert.match(peer.reason, /V4.1 Flash/)
  }
})

test('a paused, stale, changed or unauthenticated ACP session cannot be a fallback', () => {
  for (const mutate of [
    s => { s.snapshot.noProviderMode = true }, s => { s.snapshot.storeError = 'error' },
    s => { s.snapshot.agents.dsh.authState = 'needsLogin' }, s => { s.snapshot.agents.dsh.connected = false },
    s => { s.snapshot.agents.dsh.sendBlockedReason = '连接需核对' },
    s => { s.snapshot.agents.dsh.reason = '无法确认 ACP 进程已退出，请核对原连接' },
    s => { s.snapshot.agents.dsh.macLifecycle = { phase: 'recovering' } },
    s => { s.snapshot.agents.dsh.macLifecycle = { phase:'connected', authorized:true, bindingRevision:'a'.repeat(16) }
      delete s.snapshot.agents.dsh.hello },
    s => { s.snapshot.agents.dsh.macLifecycle = { phase:'connected', authorized:true, bindingRevision:null } },
    ...[{ safeToStart: false }, { loginAtConnect: false }, { macLifecycle: { phase: 'connected', authorized: false } },
      { jobActive: 0 }, { jobActive: null }, { transport: null }, { hello: null }, { hello: { protocolVersion: 2 } }]
      .map(delta => s => Object.assign(s.snapshot.agents.dsh, delta)),
    s => { s.manifests.push(s.manifests[1]) },
    s => { s.snapshot.agents.dsh.blocked = true }, s => { s.snapshot.agents.dsh.next = null },
    s => { s.snapshot.sessions[0].projectId = 2 }, s => { s.snapshot.sessions[0].locked = true },
    s => { s.snapshot.sessions[0].config.currentEffort = 'low' }, s => { s.snapshot.sessions[0].agent = 'antigravity' },
    s => { s.snapshot.sessions[0].archived = true }, s => { s.snapshot.sessions.push(s.snapshot.sessions[0]) },
    s => { s.sessions[1].status = 'needs_human' }, s => { s.sessions[1].status = 'running' },
    s => { s.manifests[1].availability = 'blocked_by_gate' }, s => { s.manifests[1].capabilities.plainTextChat = false },
  ]) {
    const scope = fixture()
    mutate(scope)
    const [codex, acp] = destinations(scope)
    assert.ok(codex.available)
    assert.equal(acp.available, false)
    assert.equal(acp.target, undefined)
  }
})

test('source checks stay bound to the reviewed preview and cannot be replayed on other dispatches', () => {
  const choices = destinations(fixture())
  const preview = { digest:'f'.repeat(64), agent:'codex', sessionId:'1', target:destination, reviewInputs:true }
  const selection = { flow:{id:4,revision:3}, nodeId:'test', preview }
  assert.throws(() => resolveDispatch(1,selection,choices))
  assert.throws(() => resolveDispatch(1,{...selection,reviewedInputs:'e'.repeat(64)},choices))
  const confirmed = {...selection, reviewedInputs:preview.digest}
  assert.equal(resolveDispatch(1,confirmed,choices).binding.reviewedInputs,preview.digest)
  assert.throws(() => resolveDispatch(1,{...confirmed,preview:{...preview,reviewInputs:false}},choices))
})
test('the reviewed workflow target cannot consume a fresh exhausted AGY model group', () => {
  const data = fixture()
  data.host = () => 'antigravity'
  const agent = data.snapshot.agents.dsh
  data.snapshot.agents.antigravity = agent
  data.sessions[1].agentId = data.manifests[1].agentId = 'antigravity'
  const current = data.snapshot.sessions[0]
  current.agent = 'antigravity'
  current.model = current.config.currentModel = 'claude-sample'
  agent.install = { isolation: { quotaAllowed: true } }
  agent.safeToStart = true
  const first = destinations(data)[1]
  assert.equal(first.available, true)
  agent.quota = { runtimeId: agent.runtime, status: 'ok', sampledAt: Math.floor(Date.now() / 1000), buckets: [
    { group: 'Claude and GPT models', bucketId: '5h', window: '5h', remainingPercent: 0, usedPercent: 100, disabled: false },
    { group: 'Gemini Models', bucketId: '5h', window: '5h', remainingPercent: 80, usedPercent: 20, disabled: false },
  ] }
  const after = destinations(data)
  assert.equal(after[1].available, false)
  assert.equal(after[1].target, undefined)
  assert.match(after[1].reason, /额度已耗尽/)
  assert.throws(() => resolveDispatch(1, { flow: { id: 2, revision: 3 }, nodeId: 'review',
    preview: { agent: first.agent, sessionId: first.id, target: first.target, digest: '1'.repeat(64) } }, after))
  current.model = current.config.currentModel = 'gemini-sample'
  assert.equal(destinations(data)[1].available, true)
})
