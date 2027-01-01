import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readingAnchor } from '../src/readingPosition.ts'
import { buildCodexManifest } from '../src/agentCapability.ts'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer } from './componentHarness.mjs'

test('a sixteen-message window reads at most five positions even at the bottom', () => {
  let reads = 0
  const rows = Array.from({ length: 16 }, (_, i) => ({
    id: 'r' + i, get top() { reads++; return 24 + 40 * i },
  }))
  assert.deepEqual(readingAnchor(rows, 693), { anchorId: 'r15', offset: 69 })
  assert.ok(reads <= 5, 'position reads: ' + reads)
})

test('the scroll handler measures current row positions without walking the full transcript', async t => {
  globalThis.window = globalThis
  globalThis.addEventListener = globalThis.removeEventListener = () => {}
  globalThis.document = { documentElement: { dataset: {} } }
  t.after(closeComponentServer)
  const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
  const { readingPosition } = await loadDesktopModule('/src/readingPosition.ts')
  const sessionKey = 'p3-offset'
  const noop = () => {}
  const props = {
    sessionKey, agentId: 'codex', title: 'history',
    manifest: buildCodexManifest({ models: [], connected: false, adapterBlocked: true,
      adapterWarning: null, capabilityState: { status: 'loading' } }),
    messages: Array.from({ length: 16 }, (_, i) => ({
      id: 'r' + i, role: i % 2 ? 'assistant' : 'user', text: 'row ' + i, state: 'normal',
    })),
    draft: '', thinking: '', modelId: '', canSend: false, sendHint: '',
    onDraftChange: noop, onSend: noop, onModelChange: noop, onThinkingChange: noop,
  }
  let root, height = 32, reads = 0
  const pane = {
    scrollTop: 500.5, clientHeight: 40, scrollHeight: 560,
    getBoundingClientRect: () => ({ top: 31.875 }),
    querySelectorAll: () => props.messages.map(({ id }, i) => ({
      getAttribute: name => name === 'data-message-id' ? id : null,
      getBoundingClientRect() { reads++; return { top: 31.875 + i * height - pane.scrollTop } },
    })),
  }
  await act(async () => { root = TestRenderer.create(React.createElement(UnifiedSessionView, props)) })
  try {
    const scroll = () => act(async () => {
      root.root.findByProps({ 'aria-label': '会话记录' }).props.onScroll({ currentTarget: pane })
    })
    await scroll()
    assert.deepEqual(readingPosition(sessionKey), { anchorId: 'r15', offset: 20.5, top: 500.5, atBottom: true })
    assert.ok(reads <= 5, 'DOM measurements: ' + reads)
    // Identical ids, new line wrapping and enough room below to stop following.
    reads = 0
    height = 40
    pane.scrollHeight = 710
    await scroll()
    assert.deepEqual(readingPosition(sessionKey), { anchorId: 'r12', offset: 20.5, top: 500.5, atBottom: false })
    assert.ok(reads <= 5)
  } finally {
    await act(async () => root.unmount())
  }
})

test('measured anchors agree with the original ordered scan at gaps, ties and fractional boundaries', () => {
  for (let n = 0; n <= 32; n++) {
    let next = -3.125
    const rows = Array.from({ length: n }, (_, i) => {
      next += (i % 5 === 1 ? 0 : (i * 117 % 31) + 12.25)
      return { id: 'r' + i, top: next }
    })
    for (const point of [-99, 0, 2000, ...rows.flatMap(r => [r.top - 0.125, r.top, r.top + 0.125])]) {
      const chosen = rows.filter(r => r.top <= point).at(-1) ?? rows[0]
      const expected = chosen ? { anchorId: chosen.id, offset: point - chosen.top } : null
      assert.deepEqual(readingAnchor(rows, point), expected)
    }
  }
})
