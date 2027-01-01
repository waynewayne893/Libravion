import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
import { buildCodexManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.document = { documentElement: { dataset: {} } }
after(closeComponentServer)
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const noop = () => {}
const base = {
  agentId: 'codex', manifest: buildCodexManifest({ models: [], connected: false, adapterBlocked: true,
    adapterWarning: null, capabilityState: { status: 'loading' } }), title: 'test', messages: [],
  draft: '', modelId: '', thinking: '', canSend: false, sendHint: '', streaming: true,
  onDraftChange: noop, onSend: noop, onModelChange: noop, onThinkingChange: noop, onStop: noop,
}

function clock(t) {
  let sequence = 0
  const frames = new Map()
  globalThis.requestAnimationFrame = callback => { frames.set(++sequence, callback); return sequence }
  globalThis.cancelAnimationFrame = key => { frames.delete(key) }
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame })
  return () => {
    const batch = [...frames.values()]
    frames.clear()
    for (const run of batch) run()
  }
}

async function lane(t, id, height, extra = {}) {
  let root, top = 0
  const pane = {
    clientHeight: 184, scrollHeight: height,
    get scrollTop() { return top },
    set scrollTop(x) { top = Math.max(0, Math.min(x, this.scrollHeight - this.clientHeight)) },
  }
  const element = text => React.createElement(UnifiedSessionView, {
    ...base, ...extra, sessionKey: id, streamingText: text,
  })
  await act(async () => {
    root = TestRenderer.create(element('first'), {
      createNodeMock: e => e.props['aria-label'] === '会话记录' ? pane : null,
    })
  })
  t.after(() => act(async () => root.unmount()))
  return {
    pane,
    grow: async amount => {
      pane.scrollHeight += amount
      await act(async () => root.update(element('first ' + pane.scrollHeight)))
    },
    scroll: () => act(async () => {
      root.root.findByProps({ 'aria-label': '会话记录' }).props.onScroll({ currentTarget: pane })
    }),
  }
}

test('an old scroll notification cannot unpin a growing reply or request an earlier page', async t => {
  const next = clock(t)
  let pages = 0
  const box = await lane(t, 'live', 254, {
    historyOffset: 32, loadEarlier: async () => { pages++; return false },
  })
  next()
  assert.equal(box.pane.scrollTop, 70)
  for (const amount of [90, 3600, 180]) {
    await box.grow(amount)
    // The callback for the previous write arrives after layout changed.
    await box.scroll()
    next()
    assert.equal(pages, 0)
    assert.equal(box.pane.scrollTop, box.pane.scrollHeight - box.pane.clientHeight)
  }
})

test('each root owns its scroll target and an intervening manual scroll wins', async t => {
  const next = clock(t)
  const a = await lane(t, 'a', 974)
  const b = await lane(t, 'b', 884)
  next()
  await a.grow(90)
  await b.grow(90)
  a.pane.scrollTop = b.pane.scrollTop
  await a.scroll()
  await b.scroll()
  next()
  assert.equal(a.pane.scrollTop, 700)
  assert.equal(b.pane.scrollTop, 790)
  await a.grow(900)
  next()
  assert.equal(a.pane.scrollTop, 700, 'forced back to newest')
  a.pane.scrollTop = a.pane.scrollHeight
  await a.scroll()
  await a.grow(180)
  next()
  assert.equal(a.pane.scrollTop, a.pane.scrollHeight - a.pane.clientHeight)
})
