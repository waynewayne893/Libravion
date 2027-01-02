import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

const calls = []
let poll, host, status, recover
globalThis.window = {
  setInterval(callback, ms) { assert.equal(ms, 3000); poll = callback; return 1 },
  clearInterval() { poll = undefined },
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    unregisterCallback() {},
    async invoke(command, { request }) {
      calls.push({ command, request })
      return request.action.op === 'reconnectLost' ? recover() : status
    },
  },
}
const { usePreviewHost } = await loadDesktopModule('/src/previewHost.ts')
after(closeComponentServer)

function Fixture() {
  host = usePreviewHost()
  return null
}
const idle = { agents: {}, sessions: [], reconnectPending: false }
const lost = { ...idle, reconnectPending: true }
const tick = async () => act(async () => { poll() })
const operations = () => calls.map(c => c.request.action.op)

test('status stays observable through a denied retry and stale recovery cannot overwrite the next observation', async t => {
  status = idle
  let root
  await act(async () => { root = TestRenderer.create(React.createElement(Fixture)) })
  t.after(async () => { await act(async () => root.unmount()) })
  assert.deepEqual(operations(), ['status', 'autoStart'])
  for (status of [idle, { ...lost, closed: true }, { ...lost, noProviderMode: true },
      { ...lost, storeError: 'blocked' }, { ...lost, reconnectPending: 'true' }, { reconnectPending: true }]) {
    await tick()
  }
  assert.deepEqual(operations().slice(2), Array(6).fill('status'))

  status = lost
  recover = () => Promise.reject(new Error('update in progress'))
  await tick()
  assert.deepEqual(host.snapshot, lost)
  assert.deepEqual(calls.at(-1), {
    command: 'provider_request', request: { provider: null, action: { op: 'reconnectLost' } },
  })
  let resolve
  recover = () => new Promise(done => { resolve = done })
  await tick()
  const count = calls.length
  await tick()
  assert.equal(calls.length, count)
  status = { ...idle, closed: true }
  await act(async () => host.refresh())
  await act(async () => resolve(idle))
  assert.deepEqual(host.snapshot, status)
  status = lost
  recover = () => idle
  await tick()
  assert.deepEqual(host.snapshot, idle)
  assert.deepEqual(operations().slice(-7), ['status', 'reconnectLost', 'status', 'reconnectLost',
    'status', 'status', 'reconnectLost'])
})

test('a slow observation cannot queue more polls or starve the next idle window', async t => {
  status = idle
  let root
  await act(async () => { root = TestRenderer.create(React.createElement(Fixture)) })
  t.after(async () => { await act(async () => root.unmount()) })
  const start = calls.length
  let finish
  status = new Promise(resolve => { finish = resolve })
  for (let i = 0; i < 10; i++) await tick()
  assert.deepEqual(operations().slice(start), ['status'])
  await act(async () => finish(idle))
  status = idle
  await tick()
  assert.deepEqual(operations().slice(start), ['status', 'status'])
})
