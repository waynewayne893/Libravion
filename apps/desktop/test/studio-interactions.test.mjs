// Workspace interaction regression. Pure helpers, the attachment reference
// path and the session identity of a terminal tab. No native client, no real
// project and no account: the IPC layer is synthetic.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  act,
  buttonByText,
  closeComponentServer,
  loadDesktopModule,
  React,
  TestRenderer,
  textOf,
} from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  querySelector: () => null,
  // split.js probes one element for the calc prefix at import time.
  createElement: () => ({ style: { cssText: '', length: 0 } }),
  addEventListener() {},
  removeEventListener() {},
}
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
globalThis.dispatchEvent = () => true
globalThis.localStorage = { getItem: () => null, setItem: () => {} }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const { Attachments, REFERENCE_LIMIT } = await loadDesktopModule('/src/studio/Attachments.tsx')
const { clampWidth, clampReference, DRAFT_BUDGET, sessionKey } = await loadDesktopModule(
  '/src/studio/interactions.ts',
)
after(closeComponentServer)

const panel = (files) => ({ id: 7, title: '附件', kind: 'attachment', project: null, files })

test('the workspace never grows wider than the window it lives in', () => {
  assert.equal(clampWidth(900, 1280), 900)
  // A narrow window keeps the minimum usable width.
  assert.equal(clampWidth(900, 420), 320)
  assert.equal(clampWidth(2000, 2000), 1400)
  assert.equal(clampWidth(500, 1280), 500)
})

test('a reference is clamped to the draft budget instead of failing it', () => {
  const short = clampReference('demo', 'hello')
  assert.equal(short.dropped, 0)
  assert.match(short.text, /^引用 · demo/)
  const long = clampReference('demo', 'x'.repeat(20000))
  assert.ok(long.text.length <= DRAFT_BUDGET)
  assert.ok(long.dropped > 0)
  assert.match(long.text, /^引用 · demo/)
})

test('the terminal session is identified by the panel, not by its position', () => {
  const first = { id: 3, title: 'Shell', kind: 'terminal', project: null, launch: { tool: 'shell', project: null } }
  const moved = { ...first }
  // The tab list rebuilds the panel object when the order changes.
  assert.equal(sessionKey(first), sessionKey(moved))
  assert.notEqual(sessionKey(first), sessionKey({ ...first, id: 4 }))
})

test('an attachment excerpt reaches the draft within the reference limit', async () => {
  const file = new File(['name,size\nalpha,1\nbeta,2\n'], 'rows.csv', { type: 'text/csv' })
  const refs = []
  let screen
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(Attachments, {
        panel: panel([file]),
        reference: (title, value) => refs.push([title, value]),
      }),
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  const root = screen.root
  assert.match(textOf(root), /CSV/)
  await act(async () => {
    buttonByText(root, '引用正文').props.onClick()
  })
  assert.equal(refs.length, 1)
  assert.equal(refs[0][0], 'rows.csv')
  assert.match(refs[0][1], /alpha\t1/)
  await act(async () => screen.unmount())
})

test('a long attachment is referenced with a visible truncation', async () => {
  const file = new File(['y'.repeat(REFERENCE_LIMIT + 5000)], 'long.txt', { type: 'text/plain' })
  const refs = []
  let screen
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(Attachments, {
        panel: panel([file]),
        reference: (title, value) => refs.push([title, value]),
      }),
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  await act(async () => {
    buttonByText(screen.root, '引用前').props.onClick()
  })
  assert.equal(refs[0][1].length, REFERENCE_LIMIT)
  await act(async () => screen.unmount())
})

test('an unsupported attachment reports the reason and can be retried', async () => {
  const file = new File([new Uint8Array([1, 0, 2, 3])], 'blob.bin')
  let screen
  await act(async () => {
    screen = TestRenderer.create(
      React.createElement(Attachments, {
        panel: panel([file]),
        reference: () => {},
      }),
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  assert.match(textOf(screen.root), /二进制|暂不支持/)
  assert.ok(screen.root.findAll((node) => node.type === 'button' && textOf(node).includes('重试预览')).length === 1)
  await act(async () => screen.unmount())
})

test('the editor and the terminal keep their sessions across view changes', () => {
  const source = readFileSync(new URL('../src/studio/ConsoleView.tsx', import.meta.url), 'utf8')
  // The effect depends on the session key, so a rebuilt tab list cannot
  // restart a confirmed terminal.
  assert.match(source, /\}, \[sessionKey\(panel\), onLive\]\)/)
  // The panel is only reported as running after the native confirmation.
  const launch = source.indexOf('onLive(panel.id, true)')
  const resolve = source.indexOf('invoke<string>(\'launch_console\'')
  assert.ok(resolve >= 0 && launch > resolve)
  const documents = readFileSync(new URL('../src/studio/Documents.tsx', import.meta.url), 'utf8')
  // Unsaved work is never dropped by a native prompt.
  assert.ok(!/\bconfirm\(/.test(documents))
  assert.match(documents, /result\.conflict/)
})
