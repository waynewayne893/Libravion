import { transportFixture } from './providerFixture.mjs'
// Synthetic Tauri replies only. No provider process, account or network.
import { after, afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const bus = new EventTarget()
globalThis.window = globalThis
globalThis.addEventListener = bus.addEventListener.bind(bus)
globalThis.removeEventListener = bus.removeEventListener.bind(bus)
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus)
globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const calls = []
let reply
globalThis.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    ;[command, args] = transportFixture(command, args)
    calls.push([command, args])
    if (command !== 'agent_account_request') throw Error('unapproved method')
    return reply()
  },
}

const { QuotaCenter, QuotaButton } = await loadDesktopModule('/src/QuotaCenter.tsx')
const { AgentPicker } = await loadDesktopModule('/src/AgentPicker.tsx')
const { commitCodexSnapshot, commitAgentAuth, peekCodexSnapshot, invalidateCodexQuota, peekAgentAuth } = await loadDesktopModule('/src/agentAccountStore.ts')
const { parseCodexSnapshot } = await loadDesktopModule('/src/agentAccountModel.ts')
const { focusAgent } = await loadDesktopModule('/src/agentFocusStore.ts')
const { AUTO_REFRESH_MS } = await loadDesktopModule('/src/quotaModel.ts')
const h = React.createElement
const realNow = Date.now
const realInterval = globalThis.setInterval
const clearRealInterval = globalThis.clearInterval
const intervals = new Map()
let now
let renderer
let opened
let closed
let props
const root = () => renderer.root
const dialog = () => root().findByType('dialog')
const copy = () => textOf(dialog())
const buttons = () => root().findAllByType('button')
const button = label => buttons().find(item => item.props['aria-label'] === label)
const shortcut = () => buttons().find(item => item.props.className?.includes('quota-shortcut'))
const select = id => buttons().find(item => item.props['data-agent'] === id)
const refresh = () => button('刷新 Codex 额度')
const click = async node => act(async () => { node.props.onClick() })
const open = async () => act(async () => { window.dispatchEvent(new Event('libravion:open-quota')) })
const render = () => h(QuotaCenter, props, h(QuotaButton, { agentId: 'codex', modelId: 'fixture-model' }))
const update = async changes => act(async () => {
  props = { ...props, ...changes }
  renderer.update(render())
})
const commit = async value => act(async () => { commitCodexSnapshot(value && parseCodexSnapshot(value)) })
const auto = async checked => act(async () => {
  root().findByType('input').props.onChange({ target: { checked } })
})
const sample = (fields = {}, quota = {}) => ({
  schema: 1, readAt: Math.floor(now / 1000), catalogEpoch: 7, accountRevision: 11, connection: 'connected',
  account: { status: 'signedIn', type: 'chatgpt', emailMasked: 'f***@example.invalid', planType: 'pro' },
  quota: {
    status: 'ok', accountMatched: true, ordinaryUsageAllowed: true, resetCreditsAvailable: 2,
    buckets: [{
      limitId: 'codex', normalModelSlug: 'fixture-model',
      primary: { usedPercent: 22, remainingPercent: 78, windowMinutes: 300, resetsAt: now / 1000 + 7200 },
      secondary: { usedPercent: 40, remainingPercent: 60, windowMinutes: 10080, resetsAt: now / 1000 + 36000 },
      credits: { balance: '12.513700001', hasCredits: true, unlimited: false },
    }], ...quota,
  },
  usage: { status: 'ok', lifetimeTokens: 1234567, peakDailyTokens: 0 },
  ...fields,
})
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(async () => {
  commitCodexSnapshot(null)
  commitAgentAuth(null)
  props = {
    manifests: [{ agentId: 'codex', models: [{ id: 'fixture-model', label: 'Example model' }], availability: 'ready' }],
    noProviderMode: false, previewSnapshot: null, codexBusy: false, codexDiscovered: true,
    codexRuntime: { connected: true, blocked: false, epoch: 7, hasModels: true },
  }
  opened = closed = calls.length = 0
  reply = () => sample()
  document.visibilityState = 'visible'
  now = 1_850_000_000_000
  Date.now = () => now
  globalThis.setInterval = (callback, ms, ...args) => {
    if (ms !== AUTO_REFRESH_MS) return realInterval(callback, ms, ...args)
    const id = Symbol()
    intervals.set(id, callback)
    return id
  }
  globalThis.clearInterval = id => {
    if (!intervals.delete(id)) clearRealInterval(id)
  }
  await act(async () => {
    renderer = TestRenderer.create(render(), {
      createNodeMock(element) {
        if (element.type !== 'dialog') return null
        return {
          open: false, showModal() { this.open = true; opened++ }, close() { this.open = false; closed++ },
        }
      },
    })
  })
})
afterEach(async () => {
  await act(async () => { renderer.unmount() })
  Date.now = realNow
  globalThis.setInterval = realInterval
  globalThis.clearInterval = clearRealInterval
  assert.equal(intervals.size, 0)
  assert.equal(closed, opened)
  for (const call of calls) assert.deepEqual(call, ['agent_account_request', { request: { op: 'read' } }])
})
after(closeComponentServer)

test('plain event opens one native dialog and exposes five separate sources without a single implicit read', async () => {
  assert.equal(root().findAllByType('dialog').length, 0)
  await open()
  assert.equal(opened, 1)
  assert.equal(dialog().props['aria-modal'], true)
  assert.equal(buttons().filter(item => item.props['aria-controls'] === 'quota-details').length, 5)
  assert.match(copy(), /未读取/)
  assert.match(copy(), /未查询按量付费账户/)
  assert.equal(root().findAllByType('meter').length, 0)
  assert.equal(root().findAllByType('input').length, 0)
  for (const [id, name] of [
    ['antigravity', 'Antigravity'], ['minimax-code', 'MiniMax Code'], ['deepseek-harness', 'DeepSeek Harness'],
    ['grok-build', 'Grok Build'],
  ]) {
    await click(select(id))
    assert.equal(select(id).props['aria-pressed'], true)
    const text = textOf(root().findByProps({ id: 'quota-details' }))
    assert.ok(text.includes(name))
    assert.doesNotMatch(text, /0%|已连接|已登录/)
    assert.match(text, /读取受限|不支持查询/)
    assert.equal(refresh(), undefined)
  }
  let destination
  window.addEventListener('libravion:open-agent-settings', event => { destination = event.detail; focusAgent(event.detail) }, { once: true })
  await click(button('管理 Agent'))
  assert.equal(destination, 'grok-build')
  assert.equal(root().findAllByType('dialog').length, 0, 'account focus must never re-open quota')
  assert.equal(closed, 1)
  await open()
  await act(async () => { dialog().props.onCancel({ preventDefault() {} }) })
  assert.equal(closed, 2)
  assert.deepEqual(calls, [])
})

test('manual refresh exposes real windows, independent units, usage and model label with timestamp and no inference', async () => {
  await click(shortcut())
  const read = refresh().props.onClick
  await act(async () => { read(); read() })
  assert.equal(calls.length, 1)
  for (const needle of ['实时读取', '最近成功读取', 'ChatGPT · pro', 'f***@example.invalid', 'Example model',
    '5 小时', '7 天', '78%', '60%', '额外 Credits', '12.513700001', '2 次', '1,234,567 Tokens', '0 Tokens',
    '未查询按量付费账户']) assert.ok(copy().includes(needle), needle + ' in ' + copy())
  assert.deepEqual(root().findAllByType('meter').map(item => item.props.value), [78, 60])
  assert.equal(textOf(shortcut()), '模型 5h 78%')
  assert.equal(root().findByType('input').props.checked, false)
  assert.equal(intervals.size, 0)
  await click(button('关闭额度中心'))
  now += 61_000
  await open()
  assert.match(copy(), /缓存/)
  assert.doesNotMatch(copy(), /实时读取/)
  now += 15 * 60_000
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  assert.match(copy(), /缓存已过期/)
  assert.equal(textOf(shortcut()), '额度过期')
  assert.equal(root().findAllByType('input').length, 0)
  assert.equal(calls.length, 1)
})

test('both model pickers expose the same shortcut and arrow navigation skips composition', async () => {
  await commit(sample())
  const picker = (idPrefix, lockAgent) => h(AgentPicker, {
    idPrefix, lockAgent, agentId: 'codex', modelId: 'fixture-model', thinking: '', manifests: props.manifests,
  })
  await act(async () => {
    renderer.update(h(QuotaCenter, props, picker('home', false), picker('session', true)))
  })
  const entries = buttons().filter(item => item.props.className?.includes('quota-shortcut'))
  assert.equal(entries.length, 2)
  for (const entry of entries) {
    assert.match(entry.props['aria-label'], /缓存/)
    assert.match(textOf(entry), /78%/)
  }
  await click(entries[1])
  const move = async (key, isComposing = false) => act(async () => {
    const active = buttons().find(item => item.props['aria-pressed'])
    active.props.onKeyDown({ key, nativeEvent: { isComposing }, currentTarget: {}, preventDefault() {} })
  })
  await move('ArrowUp', true)
  assert.equal(select('codex').props['aria-pressed'], true)
  await move('ArrowUp')
  assert.equal(select('grok-build').props['aria-pressed'], true)
  await move('Home')
  assert.equal(select('codex').props['aria-pressed'], true)
  await move('ArrowRight')
  assert.equal(select('antigravity').props['aria-pressed'], true)
  await act(async () => { window.dispatchEvent(new Event('libravion:new-session')) })
  assert.equal(root().findAllByType('dialog').length, 0)
  assert.equal(calls.length, 0)
})

test('a native disconnection or no-provider veto wins immediately over the old catalog and balance', async () => {
  await open()
  for (const connection of ['notConnected', 'noProvider']) {
    const epoch = props.codexRuntime.epoch
    await commit(sample({ catalogEpoch: epoch }))
    assert.match(copy(), /78%/)
    reply = () => sample({ connection, account: { status: 'unconfirmed', failure: { kind: connection } } })
    await click(refresh())
    assert.match(copy(), connection === 'notConnected' ? /未连接/ : /离线/)
    assert.doesNotMatch(copy(), /78%|Example model|f\*\*\*|Tokens/)
    assert.equal(peekCodexSnapshot(), null)
    assert.equal(refresh(), undefined)
    await update({ codexRuntime: { ...props.codexRuntime, epoch: epoch + 1 } })
    assert.match(copy(), /未读取/)
  }
})

test('only user opt-in on a verified live account runs the 10-minute timer, with hidden and stale callbacks suppressed', async () => {
  await commit(sample())
  assert.equal(intervals.size, 0)
  await open()
  await auto(true)
  assert.equal(intervals.size, 1)
  const first = [...intervals.values()][0]
  now += AUTO_REFRESH_MS
  document.visibilityState = 'hidden'
  await act(async () => { first() })
  assert.equal(calls.length, 0)
  document.visibilityState = 'visible'
  await act(async () => { first() })
  assert.equal(calls.length, 1)
  assert.equal(intervals.size, 1)
  await act(async () => { first() })
  assert.equal(calls.length, 1)
  const second = [...intervals.values()][0]
  await click(select('antigravity'))
  assert.equal(intervals.size, 0)
  await act(async () => { second() })
  await click(select('codex'))
  assert.equal(root().findByType('input').props.checked, false)
  await auto(true)
  const retired = [...intervals.values()][0]
  await update({ codexBusy: true })
  assert.equal(intervals.size, 0)
  await act(async () => { retired() })
  assert.equal(calls.length, 1)
  await update({ codexBusy: false })
  await auto(true)
  await click(button('关闭额度中心'))
  assert.equal(intervals.size, 0)
})

test('a busy or failed read keeps only an explicitly historical cache for the identical account', async () => {
  await open()
  await click(refresh())
  for (const invalid of [() => { throw Error('PRIVATE ACCOUNT TEXT') }, () => ({}),
    () => sample({ connection: 'busy', account: { status: 'unconfirmed', failure: { kind: 'busy' } } }),
    () => sample({}, { status: 'error', failure: { kind: 'rpc', code: -32003 }, buckets: [] })]) {
    reply = invalid
    await click(refresh())
    assert.match(copy(), /读取失败/)
    assert.match(copy(), /上次成功读取 · 缓存/)
    assert.match(copy(), /上次剩余/)
    assert.doesNotMatch(copy(), /PRIVATE|实时读取/)
    assert.equal(textOf(shortcut()), '读取失败')
    assert.equal(intervals.size, 0)
  }
  reply = () => sample({ accountRevision: 12 }, { status: 'error', failure: { kind: 'rpc' }, buckets: [] })
  await click(refresh())
  assert.doesNotMatch(copy(), /上次成功读取|78%|额外 Credits/)
  reply = () => sample({ account: { status: 'signedOut' } })
  await click(refresh())
  assert.match(copy(), /未登录/)
  assert.doesNotMatch(copy(), /Example model|78%|Tokens/)
  assert.equal(root().findAllByType('input').length, 0)
})

test('fully spent subscriptions recover only after a new official result, with no automatic switch or credit use', async () => {
  await open()
  const depleted = sample({}, {
    ordinaryUsageAllowed: false, buckets: [{
      limitId: 'codex', primary: { usedPercent: 100, remainingPercent: 0, windowMinutes: 300, resetsAt: now / 1000 + 30 },
    }],
  })
  reply = () => depleted
  await click(refresh())
  assert.match(copy(), /普通额度已用尽/)
  assert.equal(textOf(shortcut()), '额度用尽')
  now += 30_000
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  assert.match(copy(), /已到重置时间/)
  assert.doesNotMatch(copy(), /已恢复|普通额度可用/)
  assert.equal(calls.length, 1)
  reply = () => sample()
  await click(refresh())
  assert.match(copy(), /普通额度已恢复/)
  assert.equal(calls.length, 2)
})

test('abandoned, offline, reconnect, auth and external-write races cannot commit late results or use detached handlers', async () => {
  await open()
  for (const transition of ['close', 'offline', 'busy', 'switch', 'epoch', 'auth', 'external']) {
    const pending = deferred()
    reply = () => pending.promise
    const count = calls.length
    const old = refresh().props.onClick
    await act(async () => { old() })
    assert.equal(calls.length, count + 1)
    assert.equal(refresh().props.disabled, true)
    if (transition === 'close') await click(button('关闭额度中心'))
    if (transition === 'offline') await update({ noProviderMode: true })
    if (transition === 'busy') await update({ codexBusy: true })
    if (transition === 'switch') await click(select('grok-build'))
    if (transition === 'epoch') await update({ codexRuntime: { ...props.codexRuntime, epoch: 8 } })
    if (transition === 'auth') await act(async () => {
      commitAgentAuth({ noProviderMode: false, agents: { codex: { flow: { state: 'waiting' } } } })
    })
    if (transition === 'external') await commit(sample({ accountRevision: 44 }))
    await act(async () => { pending.resolve(sample()) })
    await act(async () => { old() })
    assert.equal(calls.length, count + 1)
    assert.equal(peekCodexSnapshot()?.accountRevision ?? null, transition === 'external' ? 44 : null)
    await update({ codexBusy: false, noProviderMode: false, codexRuntime: { ...props.codexRuntime, epoch: 7 } })
    await act(async () => { commitAgentAuth(null) })
    await open()
  }
})

test('malformed, future and wrong-catalog responses never enter the shared account store', async () => {
  await open()
  for (const bad of [null, sample({ catalogEpoch: 6 }), sample({ catalogEpoch: undefined }),
    sample({ readAt: now / 1000 + 1 }), sample({ readAt: now / 1000 - 910 })]) {
    reply = () => bad
    await click(refresh())
    assert.match(copy(), /读取失败/)
    assert.equal(peekCodexSnapshot(), null)
    assert.doesNotMatch(copy(), /78%|Tokens|f\*\*\*/)
  }
  await update({ noProviderMode: true })
  assert.match(copy(), /离线/)
  assert.equal(refresh(), undefined)
  await update({ noProviderMode: false, codexRuntime: { ...props.codexRuntime, connected: false } })
  assert.match(copy(), /未连接/)
  assert.equal(refresh(), undefined)
})

test('a rolling restriction clears figures and pending reads, without retiring the account or restoring an old login receipt', async () => {
  const initial = parseCodexSnapshot(sample())
  const auth = { revision: 4, codexAttempt: 2, agents: { codex: { flow: { state: 'succeeded' } } }, codexReadback: initial }
  await act(async () => commitAgentAuth(auth))
  await open()
  assert.match(copy(), /78%/)
  const pending = deferred()
  reply = () => pending.promise
  await click(refresh())
  assert.equal(calls.length, 1)
  await act(async () => invalidateCodexQuota())
  assert.match(copy(), /额度已变化/)
  assert.doesNotMatch(copy(), /普通额度可用|78%|12\.5137|1,234,567/)
  assert.equal(peekCodexSnapshot().catalogEpoch, 7)
  assert.deepEqual(peekCodexSnapshot().account, initial.account)
  assert.deepEqual(peekAgentAuth().agents, auth.agents)
  await act(async () => {
    now += 1000
    pending.resolve(sample())
    commitAgentAuth({ ...auth, revision: 5, codexReadback: parseCodexSnapshot(sample()) })
  })
  assert.equal(peekAgentAuth().codexReadback, null)
  assert.equal(peekCodexSnapshot().quota.ordinaryUsageAllowed, null)
  assert.equal(textOf(shortcut()), '额度过期')
  assert.equal(calls.length, 1)
  reply = () => sample()
  await click(refresh())
  assert.equal(calls.length, 2)
  assert.match(copy(), /普通额度可用/)
  assert.equal(textOf(shortcut()), '模型 5h 78%')
})

test('Antigravity refresh belongs to one runtime and a late error cannot replace its successor', async () => {
  const pending = deferred()
  const reads = []
  const preview = runtime => ({ sessions: [], agents: { antigravity: {
    runtime, safeToStart: true, connected: true, blocked: false, connecting: false,
    install: { isolation: { quotaAllowed: true } },
    quota: { status: 'ok', sampledAt: now / 1000, runtimeId: runtime, detail: 'private',
      buckets: [{ bucketId: 'a', bucketName: '每周', group: 'Gemini Models', disabled: false,
        remainingPercent: 64, usedPercent: 36, resetTime: new Date(now + 3000).toISOString() }] },
  } } })
  await update({
    previewSnapshot: preview('first'),
    manifests: [...props.manifests, { agentId: 'antigravity', models: [], availability: 'ready' }],
    refreshAgy: runtime => { reads.push(runtime); return pending.promise },
  })
  await open()
  await click(select('antigravity'))
  const agyButton = () => button('刷新 Antigravity 额度')
  assert.match(copy(), /64%/)
  assert.doesNotMatch(copy(), /private/)
  const run = agyButton().props.onClick
  await act(async () => { run(); run() })
  assert.deepEqual(reads, ['first'])
  await update({ previewSnapshot: preview('second') })
  await act(async () => { pending.resolve(null); await pending.promise })
  assert.equal(agyButton().props.disabled, false)
  assert.doesNotMatch(copy(), /读取失败/)
  assert.match(copy(), /64%/)
  now += 3000
  await act(async () => window.dispatchEvent(new Event('focus')))
  assert.match(copy(), /需刷新|已过期/)
  assert.doesNotMatch(copy(), /64%/)
  assert.deepEqual(reads, ['first'])
})
