import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer } from './componentHarness.mjs'

// The conversation surface (LIBRAVION-VISUAL-001 §10.12).
//
// The shell keeps a one-second clock, so the whole tree re-renders every
// second. The message rows are memoized, but a memo only pays off when the
// props keep their identity. These tests hold that contract: the rows are
// not rendered again while their content did not change, and they are
// rendered again as soon as something they show did change.

const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const { reconcileMessages, sameMessage, codexConversationMessages, useStableMessages } =
  await loadDesktopModule('/src/messageDerivation.ts')
after(closeComponentServer)

const manifest = {
  agentId: 'codex', displayName: 'Codex', badgeCode: 'CX', availability: 'ready',
  capabilities: { plainTextChat: true },
  models: [{ id: 'plain', label: 'Plain', supportsThinkingEffort: false, effortOptions: [] }],
}

const message = { id: 'codex-assistant-1', role: 'assistant', text: '一段回答', state: 'normal' }

function viewProps(overrides = {}) {
  return {
    manifest,
    title: '会话',
    messages: [message],
    modelId: 'plain',
    thinking: '',
    onModelChange() {},
    onThinkingChange() {},
    agentId: 'codex',
    draft: '',
    onDraftChange() {},
    onSend() {},
    canSend: false,
    sendHint: '',
    ...overrides,
  }
}

function articleOf(renderer) {
  return renderer.root.findAll(node =>
    node.type === 'article' && typeof node.props.className === 'string' &&
    node.props.className.includes('alpha2-message'),
  )[0]
}

function badgeOf(renderer) {
  return renderer.root.findAll(node =>
    node.type === 'span' && typeof node.props.className === 'string' &&
    node.props.className.includes('agent-badge'),
  )[0]
}

test('a message row keeps its rendered output while the shell re-renders around it', async t => {
  const props = viewProps()
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, props))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  const first = articleOf(renderer).props

  // The capability manifest is rebuilt on every clock tick. The row must not
  // be rendered again, or the memo never pays off.
  await act(async () => {
    renderer.update(React.createElement(UnifiedSessionView, { ...props, manifest: { ...manifest } }))
  })
  // assert.ok, not assert.equal: a diff of React props is slow and unreadable.
  assert.ok(articleOf(renderer).props === first, 'the memoized row kept its rendered output')
})

test('a message row is rendered again when its own text changed', async t => {
  const props = viewProps()
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, props))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  const first = articleOf(renderer).props

  await act(async () => {
    renderer.update(React.createElement(UnifiedSessionView, {
      ...props,
      messages: [{ ...message, text: '另一段回答' }],
    }))
  })
  assert.ok(articleOf(renderer).props !== first, 'the changed row was rendered again')
})

test('a blocked agent is shown as blocked and the row is rendered again', async t => {
  const props = viewProps()
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, props))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  const first = articleOf(renderer).props
  assert.ok(!String(badgeOf(renderer).props.className).includes('is-blocked'), 'the agent is not blocked yet')

  await act(async () => {
    renderer.update(React.createElement(UnifiedSessionView, {
      ...props,
      manifest: { ...manifest, availability: 'blocked_by_gate' },
    }))
  })
  assert.ok(articleOf(renderer).props !== first, 'the blocked row was rendered again')
  assert.ok(String(badgeOf(renderer).props.className).includes('is-blocked'), 'the badge shows the block')
})

test('the reconciled list keeps its identity and reuses the unchanged messages', () => {
  const first = [
    { id: 'a', role: 'user', text: '问题', state: 'normal' },
    { id: 'b', role: 'assistant', text: '回答', state: 'normal' },
  ]
  const again = [
    { id: 'a', role: 'user', text: '问题', state: 'normal' },
    { id: 'b', role: 'assistant', text: '回答', state: 'normal' },
  ]
  const reconciled = reconcileMessages(again, first)
  assert.ok(reconciled === first, 'an unchanged list keeps its identity')
  assert.ok(reconciled[0] === first[0] && reconciled[1] === first[1], 'the message objects are reused')

  const changed = reconcileMessages([
    { id: 'a', role: 'user', text: '问题', state: 'normal' },
    { id: 'b', role: 'assistant', text: '另一个回答', state: 'normal' },
  ], first)
  assert.ok(changed !== first, 'a changed list gets a new identity')
  assert.ok(changed[0] === first[0], 'the unchanged neighbour keeps its identity')
  assert.ok(changed[1] !== first[1], 'the changed message is a new object')
})

test('the context usage of a message is compared by value', () => {
  const used = { used: 10, size: 100 }
  const same = [
    { id: 'a', role: 'assistant', text: '回答', state: 'normal', contextUsage: { ...used } },
    { id: 'a', role: 'assistant', text: '回答', state: 'normal', contextUsage: { ...used } },
  ]
  assert.ok(sameMessage(same[0], same[1]), 'an equal context usage is the same message')
  const other = [
    { id: 'a', role: 'assistant', text: '回答', state: 'normal', contextUsage: { used: 11, size: 100 } },
  ]
  assert.ok(!sameMessage(same[0], other[0]), 'a different context usage is another message')
})

test('the conversation list keeps its identity while the turn ledger does not change', async t => {
  const turns = [{ id: 1, prompt: '问题', reply: '回答', state: 'completed' }]
  const seen = []
  function Probe(props) {
    seen.push(useStableMessages(() => codexConversationMessages(props.turns, null)))
    return null
  }
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Probe, { turns }))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  assert.ok(seen.length === 1)

  await act(async () => {
    renderer.update(React.createElement(Probe, { turns }))
  })
  assert.ok(seen[1] === seen[0], 'the unchanged conversation keeps its identity')

  await act(async () => {
    renderer.update(React.createElement(Probe, {
      turns: [{ id: 1, prompt: '问题', reply: '另一个回答', state: 'completed' }],
    }))
  })
  assert.ok(seen[2] !== seen[1], 'a changed conversation gets a new identity')
})

test('the shell derives the conversation list instead of rebuilding it inline', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/Desktop.tsx', import.meta.url)), 'utf8',
  )
  assert.match(source, /useStableMessages\(/)
  assert.doesNotMatch(source, /codexTurnsToMessages/)
  assert.doesNotMatch(source, /dshSessionMessages(activePreviewSession)/)
})
