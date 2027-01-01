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
  const element = (text, live = true) => React.createElement(UnifiedSessionView, {
    ...base, ...extra, sessionKey: id, streamingText: text, streaming: live,
  })
  await act(async () => {
    root = TestRenderer.create(element('first'), {
      createNodeMock: e => {
        if (e.props['aria-label'] === '会话记录') return pane
        if (e.type === 'div' && !e.props.className && !e.props.children) {
          return { scrollIntoView() { pane.scrollTop = pane.scrollHeight } }
        }
        return null
      },
    })
  })
  t.after(() => act(async () => root.unmount()))
  return {
    pane,
    finish: () => act(async () => root.update(element('final answer', false))),
    key: key => act(async () => {
      let handled = false
      root.root.findByProps({ 'aria-label': '会话记录' }).props.onKeyDown({
        target: pane, currentTarget: pane, key, preventDefault: () => { handled = true },
      })
      assert.ok(handled)
    }),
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

test('a manual offset change before the next scroll event cancels only its pending frame', async t => {
  const next = clock(t)
  const a = await lane(t, 'read-during-frame', 984)
  const b = await lane(t, 'follow-during-frame', 984)
  next()
  await a.scroll()
  await b.scroll()
  await a.grow(180)
  await b.grow(180)
  a.pane.scrollTop = 300
  // The DOM has moved but WebKit has not dispatched scroll yet.
  next()
  assert.equal(a.pane.scrollTop, 300)
  assert.equal(b.pane.scrollTop, 980)
  await a.scroll()
  await a.grow(180)
  next()
  assert.equal(a.pane.scrollTop, 300)
  await a.key('End')
  await a.scroll()
  await a.grow(90)
  next()
  assert.equal(a.pane.scrollTop, 1250)
})

test('PageUp in the same frame as the final commit preserves the reading position', async t => {
  const next = clock(t)
  const a = await lane(t, 'read-before-terminal', 984)
  const b = await lane(t, 'follow-through-terminal', 984)
  next()
  await a.grow(100)
  await b.grow(100)
  await a.key('PageUp')
  assert.equal(a.pane.scrollTop, 616)
  await a.finish()
  await b.finish()
  next()
  assert.equal(a.pane.scrollTop, 616)
  assert.equal(b.pane.scrollTop, 900)
})

test('a shorter correction clamps to its real bottom without disabling later following', async t => {
  const next = clock(t)
  const a = await lane(t, 'clamp-and-resume', 984)
  next()
  await a.grow(-500)
  a.pane.scrollTop = a.pane.scrollHeight
  next()
  assert.equal(a.pane.scrollTop, 300)
  await a.grow(1200)
  next()
  assert.equal(a.pane.scrollTop, 1500)
})

test('End resumes following even if another batch arrives before the scroll event', async t => {
  const next = clock(t)
  const a = await lane(t, 'end-before-ack', 984)
  next()
  await a.key('PageUp')
  await a.scroll()
  await a.grow(180)
  next()
  assert.equal(a.pane.scrollTop, 616)
  await a.key('End')
  assert.equal(a.pane.scrollTop, 980)
  await a.grow(180)
  await a.scroll()
  next()
  assert.equal(a.pane.scrollTop, 1160)
  await a.grow(360)
  next()
  assert.equal(a.pane.scrollTop, 1520)
})
