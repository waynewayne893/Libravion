import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

globalThis.window = globalThis
const calls = []
globalThis.__TAURI_INTERNALS__ = {
  transformCallback: () => 1,
  unregisterCallback() {},
  async invoke(command, args) {
    calls.push({ command, ...args })
    return null
  },
}
const { provider } = await loadDesktopModule('/src/providers/driver.ts')
after(closeComponentServer)

test('the desktop has one provider request boundary and one owner-checked stream', async () => {
  const received = []
  const input = { session: 8, runtimeId: 'r', catalogEpoch: 42, requestId: 'i', prompt: 'local fixture', model: 'fixture' }
  await provider.codex.connect(event => received.push(event))
  await provider.codex.send(input)
  await provider.acp({ op: 'cancel', agent: 'dsh', id: 's', request: 'req' }, event => received.push(event))
  await provider.codex.account()
  assert.deepEqual(calls.map(({ command, request }) => [command, request]), [
    ['provider_stream', { provider: 'codex', action: { op: 'connect' } }],
    ['provider_request', { provider: 'codex', action: { op: 'send', turn: { kind: 'appServer', input } } }],
    ['provider_stream', { provider: 'deepseek-harness', action: { op: 'cancel', binding: { kind: 'acp', id: 's', request: 'req' } } }],
    ['provider_request', { provider: 'codex', action: { op: 'readAccount', request: { op: 'read' } } }],
  ])
  const event = { runtimeId: 'r', seq: 7, kind: 'turn.unknown' }
  for (const owner of [null, 'dsh', 'deepseek-harness', 'cursor-agent', 'grok-build']) {
    calls[0].events.onmessage({ provider: owner, event })
  }
  calls[2].events.onmessage({ provider: 'codex', event })
  assert.equal(received.length, 0)
  calls[0].events.onmessage({ provider: 'codex', event })
  assert.deepEqual(received, [event])
  await assert.rejects(provider.acp({ op:'connect', agent:'grok' }, () => {}), /未识别/)
  assert.equal(calls.length, 4)
})

test('one reviewed workflow binding travels beside its turn and never inside provider text or selection', async () => {
  const workflow = { projectId: 2, flow: { id: 10, revision: 1 }, nodeId: 'review', digest: 'e'.repeat(64) }
  const input = { session: 8, runtimeId: 'r', catalogEpoch: 42, requestId: 'i', prompt: 'local fixture', model: 'fixture' }
  const turn = { id: 'a', request: 'r-3', selection: { model: 'local', effort: null }, text: 'local fixture' }
  await provider.codex.send(input, workflow)
  await provider.acp({ op: 'send', agent: 'antigravity', ...turn, workflow }, () => {})
  await provider.acp({ op: 'send', agent: 'dsh', ...turn }, () => {})
  assert.deepEqual(calls.slice(-3).map(({ request }) => request), [
    { provider: 'codex', action: { op: 'send', workflow, turn: { kind: 'appServer', input } } },
    { provider: 'antigravity', action: { op: 'send', workflow, turn: { kind: 'acp', ...turn } } },
    { provider: 'deepseek-harness', action: { op: 'send', turn: { kind: 'acp', ...turn } } },
  ])
})

test('a legacy session stays on the canonical Grok driver and cannot issue a turn or borrow stream frames', async () => {
  const n = calls.length
  const seen = []
  const edit = { id: 'old', name: 'local', expectedTitle: 'original', expectedProjectId: 7, expectedRevision: 1, expectedTurns: 3 }
  await provider.acp({ op: 'connect', agent: 'cursor-agent' }, event => seen.push(event))
  await provider.acp({ op: 'renameLocalSession', agent: 'cursor-agent', edit }, assert.fail)
  await provider.acp({ op: 'sessionLifecycle', agent: 'cursor-agent', id: 'old', action: 'archive',
    expectedProjectId: 7, projectId: 7, expectedRevision: 2, expectedTurns: 3 }, () => {})
  assert.deepEqual(calls.slice(n).map(c => c.request), [
    { provider: 'grok-build', action: { op: 'connect' } },
    { provider: 'grok-build', action: { op: 'renameLocalSession', edit } },
    { provider: 'grok-build', action: { op: 'sessionLifecycle', id: 'old', action: 'archive',
      expectedProjectId: 7, projectId: 7, expectedRevision: 2, expectedTurns: 3 } },
  ])
  for (const id of ['cursor', 'cursor-agent', 'grok', 'grok-build']) {
    calls[n].events.onmessage({provider: id, event: {id}})
  }
  assert.deepEqual(seen, [{ id: 'grok-build' }])
  for (const op of ['new', 'list', 'quota', 'resume', 'send', 'newInProject']) {
    await assert.rejects(provider.acp({ op, agent: 'cursor-agent' }, assert.fail), /暂不支持/)
  }
  for (const agent of ['cursor', 'grok-build', 'constructor', '__proto__']) {
    await assert.rejects(provider.acp({ op:'connect', agent }, assert.fail), /未识别/)
  }
  assert.equal(calls.length, n + 3)
})
