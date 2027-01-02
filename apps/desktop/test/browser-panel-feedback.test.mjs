import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, buttonByText, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const { Browser } = await loadDesktopModule('/src/studio/Browser.tsx')
after(closeComponentServer)

async function tick(ms = 8) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

function mountWith(binding, calls) {
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args])
      assert.equal(command, 'browser_control')
      if (args.action === 'status') return JSON.stringify(binding)
      if (args.action === 'focus') return ''
      if (args.action === 'link') return 'https://example.com/'
      return ''
    },
  }
  return TestRenderer.create(React.createElement(Browser, {
    panel: { id: 3, title: '浏览器', kind: 'web', project: null, url: 'https://example.com/' },
    reference() {},
  }))
}

test('every browser action says what happened', async () => {
  const calls = []
  const binding = {
    sessionId: 'panel-3', panelId: 3, pageId: 'page-1', generation: 1, epoch: 1, control: 'agent',
  }
  const tree = mountWith(binding, calls)
  await tick()
  const root = tree.root
  await act(async () => { root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await tick()
  assert.match(textOf(root), /已打开网页/, 'opening a page says so')
  await act(async () => { await tree.unmount() })
})

test('the page is only offered once a page is really open', async () => {
  const calls = []
  const binding = {
    sessionId: 'panel-3', panelId: 3, pageId: 'page-1', generation: 1, epoch: 1, control: 'agent',
  }
  const tree = mountWith(binding, calls)
  await tick()
  const root = tree.root
  // The host hands out a page id as soon as a panel is bound. That is not a
  // page, so reading it has to stay out of reach.
  assert.equal(buttonByText(root, '读取网页').props.disabled, true, 'there is no page yet')
  await act(async () => { root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await tick()
  assert.equal(buttonByText(root, '读取网页').props.disabled, false, 'a page is open now')
  await act(async () => { await tree.unmount() })
})

test('a host failure is shown in words, not as the host code', async () => {
  const calls = []
  const binding = {
    sessionId: 'panel-3', panelId: 3, pageId: 'page-1', generation: 1, epoch: 1, control: 'agent',
  }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args])
      if (args.action === 'status') return JSON.stringify(binding)
      if (args.action === 'pause') throw 'not_paused'
      return ''
    },
  }
  const tree = TestRenderer.create(React.createElement(Browser, {
    panel: { id: 3, title: '浏览器', kind: 'web', project: null, url: 'https://example.com/' },
    reference() {},
  }))
  await tick()
  await act(async () => { buttonByText(tree.root, '立即暂停').props.onClick() })
  await tick()
  assert.match(textOf(tree.root), /当前没有需要恢复的暂停/, 'the reason is in words')
  assert.doesNotMatch(textOf(tree.root), /not_paused/, 'the host code does not reach the person')
  await act(async () => { tree.unmount() })
})

test('the panel only offers what the current control allows', async () => {
  const calls = []
  const binding = {
    sessionId: 'panel-3', panelId: 3, pageId: 'page-1', generation: 1, epoch: 1, control: 'agent',
  }
  const tree = mountWith(binding, calls)
  await tick()
  const root = tree.root
  assert.equal(buttonByText(root, '立即暂停').props.disabled, false, 'the agent drives, so it can be paused')
  assert.equal(buttonByText(root, '显式恢复').props.disabled, true, 'there is nothing to resume')
  assert.match(buttonByText(root, '显式恢复').props.title, /无需恢复/)
  await act(async () => { tree.unmount() })
})

test('a pause the host did not confirm is not reported as paused', async () => {
  const calls = []
  const binding = {
    sessionId: 'panel-3', panelId: 3, pageId: 'page-1', generation: 1, epoch: 1, control: 'agent',
  }
  // The host answers the pause but keeps the page under the agent's control.
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args])
      if (args.action === 'status' || args.action === 'pause') return JSON.stringify(binding)
      return ''
    },
  }
  const tree = TestRenderer.create(React.createElement(Browser, {
    panel: { id: 3, title: '浏览器', kind: 'web', project: null, url: 'https://example.com/' },
    reference() {},
  }))
  await tick()
  await act(async () => { buttonByText(tree.root, '立即暂停').props.onClick() })
  await tick()
  assert.match(textOf(tree.root), /暂停没有生效/, 'the panel does not claim a pause that did not happen')
  await act(async () => { tree.unmount() })
})
