import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

after(closeComponentServer)
let poll, dispatch
globalThis.window = {
  setInterval(fn, ms) { assert.equal(ms, 3000); poll = fn; return 1 },
  clearInterval() { poll = null },
  __TAURI_INTERNALS__: {
    transformCallback: () => 1, unregisterCallback() {},
    invoke(_, { request }) { return Promise.resolve(dispatch(request.action)) },
  },
}
const { usePreviewHost } = await loadDesktopModule('/src/previewHost.ts')
const { useHistoryPages } = await loadDesktopModule('/src/useHistoryPages.ts')
const tag = 'b'.repeat(64)
const meta = { agent: 'dsh', id: 'a', nativeSessionId: 'n', locked: false,
  projectId: 3, lifecycleRevision: 1, historyTag: tag }
const editor = JSON.stringify([meta.agent, meta.id, meta.nativeSessionId])
const turn = (i, text = 'answer') => ({
  request: 'r' + i, prompt: 'prompt', state: 'completed', outcome: {
    runtimeId: 'offline', businessResult: 'text', sessionId: 'n', requestId: 'r' + i, text,
  },
})
const tail = { ...meta, history: [turn(1)], historyOffset: 1 }
const snapshot = row => ({ agents: {}, sessions: [row], storeError: null })
const unchanged = snapshot({ ...meta, historyUnchanged: true })
const fresh = { historyTag: tag, id: meta.id, historyOffset: 0, history: [turn(0, 'fresh')] }
const stale = { ...fresh, history: [turn(0, 'old response')] }

async function setup(t, second = fresh) {
  const page = Promise.withResolvers()
  const status = Promise.withResolvers()
  let host, pages, root
  const calls = []
  dispatch = action => {
    if (action.op === 'autoStart' || (action.op === 'status' && action.recent)) return snapshot(tail)
    if (action.op === 'status') return status.promise
    assert.equal(action.op, 'historyPage')
    calls.push(action)
    assert.ok(calls.length < 3, 'unbounded retry')
    return calls.length === 1 ? page.promise : second
  }
  function Probe({ busy }) {
    host = usePreviewHost(undefined, true)
    const session = host.snapshot?.sessions[0]
    pages = useHistoryPages(editor, [], false, {
      historyOffset: session?.historyOffset, historyBusy: busy || host.loading,
      loadEarlier: () => host.loadEarlier(session),
    }, { earlier: false, move() {}, edge() {} })
    return null
  }
  const el = busy => React.createElement(Probe, { busy })
  await act(async () => { root = TestRenderer.create(el(false)) })
  const unmount = async () => { if (root) await act(async () => { root.unmount(); root = null }) }
  t.after(unmount)
  await act(async () => pages.previous(true))
  assert.equal(calls.length, 1)
  return { calls, page, status, unmount, pause: () => act(async () => root.update(el(true))),
    state: () => pages, session: () => host.snapshot.sessions[0] }
}

for (const order of ['status first', 'page first']) {
  test('overlapping unchanged poll, ' + order + ' discards stale bytes and reads the same offset once', async t => {
    const s = await setup(t)
    await act(async () => poll())
    if (order === 'status first') await act(async () => s.status.resolve(unchanged))
    await act(async () => s.page.resolve(stale))
    if (order === 'page first') await act(async () => s.status.resolve(unchanged))
    assert.equal(s.calls.length, 2)
    assert.deepEqual(s.calls[0], s.calls[1])
    assert.deepEqual(s.session().history, [...fresh.history, ...tail.history])
    assert.ok(!s.state().failed && !s.state().more)
  })
}

test('no poll or an invalid response still requires an explicit retry', async t => {
  const s = await setup(t)
  await act(async () => s.page.resolve({ ...stale, id: 'other' }))
  assert.ok(s.state().failed)
  assert.equal(s.calls.length, 1)
  await act(async () => s.state().retry())
  assert.equal(s.calls.length, 2)
  assert.ok(!s.state().failed && !s.state().more)
})

test('a rejected second read is bounded and leaves the retry button available', async t => {
  const s = await setup(t, { ...fresh, historyTag: 'x' })
  await act(async () => { poll(); s.status.resolve(unchanged) })
  await act(async () => s.page.resolve(stale))
  assert.equal(s.calls.length, 2)
  assert.ok(s.state().failed)
  assert.deepEqual(s.session().history, tail.history)
})

for (const change of ['locked', 'changed', 'busy', 'unmount', 'multiple']) {
  test('an overlapping poll cannot retry after ' + change, async t => {
    const s = await setup(t)
    const result = change === 'locked' ? snapshot({ ...meta, locked: true, history: [] })
      : change === 'changed' ? { ...unchanged, closed: true } : unchanged
    await act(async () => { poll(); s.status.resolve(result) })
    if (change === 'multiple') await act(async () => poll())
    if (change === 'busy') await s.pause()
    if (change === 'unmount') await s.unmount()
    await act(async () => s.page.resolve(stale))
    assert.equal(s.calls.length, 1)
    assert.ok(!s.session().history.some(t => t.outcome.text === 'old response'))
  })
}

test('a missing poll response never leaves history waiting or triggers a late retry', async t => {
  const s = await setup(t)
  await act(async () => poll())
  await act(async () => s.page.resolve(stale))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)) })
  assert.ok(s.state().failed && !s.state().loading)
  await act(async () => s.status.resolve(unchanged))
  assert.equal(s.calls.length, 1)
  assert.deepEqual(s.session().history, tail.history)
})
