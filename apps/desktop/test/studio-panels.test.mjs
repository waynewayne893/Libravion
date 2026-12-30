import { test } from 'node:test'
import assert from 'node:assert/strict'

// The panel model reads the browser's storage, which a plain Node test does
// not have. A small stand-in keeps the test on the real code path.
const store = new Map()
globalThis.localStorage = {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)) },
  removeItem: key => { store.delete(key) },
  clear: () => store.clear(),
}

const { storePanels, restorePanels } = await import('../src/studio/model.ts')

function file(name) {
  return { name, webkitRelativePath: name }
}

test('the tab list survives a restart', () => {
  store.clear()
  storePanels([
    { id: 1, kind: 'terminal', title: 'Codex', project: 2, launch: { tool: 'codex', project: 2 } },
    { id: 2, kind: 'attachment', title: '2 个附件', project: null, files: [file('a.csv'), file('b.csv')] },
    { id: 3, kind: 'web', title: '浏览器', project: null, url: 'https://example.com/' },
  ])
  const restored = restorePanels()
  assert.equal(restored.length, 3)
  assert.deepEqual(restored.map(panel => panel.kind), ['terminal', 'attachment', 'web'])
  assert.ok(restored.every(panel => panel.restored === true), 'a restored tab still has to be reopened')
  assert.equal(restored[0].launch.tool, 'codex')
  assert.equal(restored[0].project, 2)
  assert.equal(restored[2].url, 'https://example.com/')
})

test('the files themselves do not survive; only their names do', () => {
  const restored = restorePanels()
  const attachment = restored.find(panel => panel.kind === 'attachment')
  assert.equal(attachment.files, undefined, 'a picked file is never kept by the app')
  assert.deepEqual(attachment.fileNames, ['a.csv', 'b.csv'])
})

test('a restored tab keeps its id so a new tab cannot take it', () => {
  assert.deepEqual(restorePanels().map(panel => panel.id), [1, 2, 3])
})

test('anything the app did not write is ignored', () => {
  store.set('libravion.studio.panels', JSON.stringify([
    { id: 'x' }, { kind: 'terminal' }, { id: 4, kind: 'nope', title: 'x' }, { id: 5, kind: 'terminal', title: '   ' },
  ]))
  assert.deepEqual(restorePanels(), [])
})

test('broken storage does not take the studio down', () => {
  store.set('libravion.studio.panels', 'not json')
  assert.deepEqual(restorePanels(), [])
})
