import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer } from './componentHarness.mjs'

// The scroll panes of the shell (LIBRAVION-VISUAL-001 §10.13).
//
// A long conversation, a long session list and a long activity list are
// scroll containers of their own. Whether such a container can take the
// focus is an engine decision: Chromium makes a scroll container focusable
// while it holds no focusable child, WebKit does not. The panes therefore
// carry the focus themselves, with a name, in every engine. Without it a
// long conversation cannot be read with the keyboard at all.

const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const { Alpha2Sidebar } = await loadDesktopModule('/src/Alpha2Sidebar.tsx')
const { GlobalActivityDrawer } = await loadDesktopModule('/src/GlobalActivityDrawer.tsx')
after(closeComponentServer)

const manifest = {
  agentId: 'codex', displayName: 'Codex', badgeCode: 'CX', availability: 'ready',
  capabilities: { plainTextChat: true },
  models: [{ id: 'plain', label: 'Plain', supportsThinkingEffort: false, effortOptions: [] }],
}

function paneOf(renderer, className) {
  return renderer.root.findAll(node =>
    node.type === 'div' && typeof node.props.className === 'string' &&
    node.props.className.split(' ').includes(className),
  )[0]
}

function assertKeyboardPane(pane, name) {
  assert.ok(pane, name + ' exists')
  assert.equal(pane.props.tabIndex, 0, name + ' takes the focus')
  assert.ok(pane.props.role, name + ' carries a role')
  assert.ok(
    typeof pane.props['aria-label'] === 'string' && pane.props['aria-label'].trim().length > 0,
    name + ' carries a name',
  )
}

test('the conversation pane takes the focus and has a name', async t => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, {
      manifest, title: '会话', messages: [], modelId: 'plain', thinking: '',
      onModelChange: () => {}, onThinkingChange: () => {}, agentId: 'codex',
      draft: '', onDraftChange: () => {}, onSend: () => {}, canSend: false, sendHint: '',
    }))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  assertKeyboardPane(paneOf(renderer, 'alpha2-stream'), 'the conversation pane')
})

test('the conversation pane is not a live region: an answer is never read out', async t => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, {
      manifest, title: '会话', messages: [], modelId: 'plain', thinking: '',
      onModelChange: () => {}, onThinkingChange: () => {}, agentId: 'codex',
      draft: '', onDraftChange: () => {}, onSend: () => {}, canSend: false, sendHint: '',
    }))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  const pane = paneOf(renderer, 'alpha2-stream')
  assert.equal(pane.props['aria-live'], undefined, 'the pane does not announce itself')
  assert.notEqual(pane.props.role, 'log', 'the pane is not a log')
  // The turn changes are announced by their own status region instead.
  const status = renderer.root.findAll(node =>
    node.type === 'p' && node.props.role === 'status' && node.props['aria-live'] === 'polite',
  )
  assert.equal(status.length, 1, 'the turn status is announced once')
})

test('the session list pane takes the focus and has a name', async t => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Alpha2Sidebar, {
      collapsed: false, light: false, onToggleCollapsed: () => {},
      groups: [{ label: '今天', items: [] }], activeKey: null,
      onSelectSession: () => {}, onNewSession: () => {}, onOpenSearch: () => {},
      onOpenInbox: () => {}, inboxCount: 0, projects: [], activeProjectId: null,
      onSelectProject: () => {}, onCreateProject: () => {},
    }))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  assertKeyboardPane(paneOf(renderer, 'alpha2-side-scroll'), 'the session list pane')
})

test('the activity pane takes the focus and has a name', async t => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(GlobalActivityDrawer, {
      open: true, onClose: () => {}, running: [], pending: [], recent: [],
      onOpenSession: () => {}, onStopSession: () => {}, onOpenInbox: () => {},
    }))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  assertKeyboardPane(paneOf(renderer, 'alpha2-drawer-body'), 'the activity pane')
})

test('the conversation pane scrolls itself with the arrow keys', async t => {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UnifiedSessionView, {
      manifest, title: '会话', messages: [], modelId: 'plain', thinking: '',
      onModelChange: () => {}, onThinkingChange: () => {}, agentId: 'codex',
      draft: '', onDraftChange: () => {}, onSend: () => {}, canSend: false, sendHint: '',
    }))
  })
  t.after(async () => { await act(async () => { renderer.unmount() }) })
  const pane = paneOf(renderer, 'alpha2-stream')
  assert.equal(typeof pane.props.onKeyDown, 'function', 'the pane handles the keys itself')
  // WebKit leaves the focused pane where it is when the arrow keys are
  // pressed, so the pane has to move itself.
  const element = { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 }
  let prevented = 0
  const event = {
    key: 'ArrowDown', shiftKey: false, target: element, currentTarget: element,
    preventDefault: () => { prevented += 1 },
  }
  pane.props.onKeyDown(event)
  assert.equal(element.scrollTop, 120, 'the pane scrolled down by one step')
  assert.equal(prevented, 1, 'the engine default was replaced')
  element.scrollTop = 500
  pane.props.onKeyDown({ ...event, key: 'ArrowUp' })
  assert.equal(element.scrollTop, 380, 'the pane scrolled up')
  pane.props.onKeyDown({ ...event, key: 'PageDown' })
  assert.equal(element.scrollTop, 580, 'the pane scrolled a page down')
  pane.props.onKeyDown({ ...event, key: 'End' })
  assert.equal(element.scrollTop, 800, 'the pane jumped to the end')
  pane.props.onKeyDown({ ...event, key: 'Home' })
  assert.equal(element.scrollTop, 0, 'the pane jumped to the top')
  // A key event from a control inside the pane belongs to that control.
  const child = { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 }
  pane.props.onKeyDown({ ...event, target: child })
  assert.equal(element.scrollTop, 0, 'the pane did not scroll for a control inside it')
})

test('the focus of a scroll pane is drawn where the pane cannot clip it', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../src/alpha2-narrow-window.css', import.meta.url)), 'utf8',
  )
  for (const selector of ['.alpha2-stream', '.alpha2-side-scroll', '.alpha2-drawer-body']) {
    assert.match(css, new RegExp(selector.replace('.', '\\.') + ':focus-visible'))
  }
  assert.match(css, /:focus-visible[\s\S]*?outline-offset:\s*-2px/)
})
