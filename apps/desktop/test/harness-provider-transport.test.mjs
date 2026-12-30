import { test } from 'node:test'
import assert from 'node:assert/strict'

// The stub is dev-only. Loading it twice with different page query strings
// gives two independent instances, so the page switches can be exercised.
let instances = 0

async function loadStub(search) {
  globalThis.window = globalThis.window ?? { location: { search } }
  globalThis.window.location.search = search
  instances += 1
  // A fresh module instance per call, so the page query string is read again.
  await import('../harness/stub.js?instance=' + instances)
  const internals = globalThis.window.__TAURI_INTERNALS__
  return internals.invoke.bind(internals)
}

test('the provider transport is the default: the app speaks no other transport', async () => {
  const invoke = await loadStub('')
  const adapter = await invoke('provider_request', { request: { provider: 'codex', action: { op: 'discover' } } })
  assert.equal(typeof adapter.executable, 'string')
  const access = await invoke('provider_request', { request: { provider: null, action: { op: 'access' } } })
  assert.equal(access.noProvider, false)
})

test('the legacy command path stays reachable for a comparison', async () => {
  const invoke = await loadStub('?transport=legacy')
  await assert.rejects(
    () => invoke('provider_request', { request: { provider: 'codex', action: { op: 'discover' } } }),
    /未实现的命令/,
    'the legacy harness does not answer the provider transport',
  )
  // The older command names still work.
  const adapter = await invoke('adapter', {})
  assert.equal(typeof adapter.executable, 'string')
})

test('the provider transport delivers the frames the driver expects', async () => {
  const invoke = await loadStub('')
  const frames = []
  const events = { onmessage: frame => frames.push(frame) }
  const catalog = await invoke('provider_stream', {
    request: { provider: 'codex', action: { op: 'connect' } },
    events,
  })
  assert.ok(Array.isArray(catalog.models))
  assert.ok(frames.length > 0)
  for (const frame of frames) {
    assert.equal(frame.provider, 'codex')
    assert.equal(typeof frame.event, 'object')
    assert.ok(frame.event.kind, 'the runtime event keeps its kind')
  }
})

test('the amplification knob is inert unless the page asks for it', async () => {
  const plain = await loadStub('')
  const before = await plain('workspace', {})
  assert.equal(before.sessions.length, 2)

  const amplified = await loadStub('?perf=5')
  const after = await amplified('workspace', {})
  assert.equal(after.sessions.length, 7)
})

test('the entry state admits no Agent at all', async () => {
  const invoke = await loadStub('?agents=blocked')
  const capabilities = await invoke('harness_capabilities', {})
  const chat = capabilities.profiles.find(profile => profile.profile === 'chatOnly')
  assert.equal(chat.available, false, 'the chat profile has to be unavailable in the entry state')
  // The other profiles stay unavailable, so the entry state cannot be read
  // as an engineering environment.
  for (const profile of capabilities.profiles) {
    if (profile.profile !== 'chatOnly') assert.equal(profile.available, false)
  }
})

test('the macOS host reports the macOS path, not the Windows one', async () => {
  const invoke = await loadStub('?host=mac')
  const adapter = await invoke('adapter', {})
  assert.equal(adapter.executable, '/usr/local/bin/codex')
  assert.equal(adapter.macHost, true)

  const windows = await loadStub('')
  const other = await windows('adapter', {})
  assert.notEqual(other.executable, '/usr/local/bin/codex')
  assert.equal(other.macHost, undefined)
})
