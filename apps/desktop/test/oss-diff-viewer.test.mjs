import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

after(closeComponentServer)

const { DiffViewer, parseStructuredDiff, pairSideBySide } = await loadDesktopModule('/src/components/DiffViewer.tsx')

const sampleDiff = [
  'diff --git a/src/example.ts b/src/example.ts',
  'index 1111111..2222222 100644',
  '--- a/src/example.ts',
  '+++ b/src/example.ts',
  '@@ -1,3 +1,3 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  ' export { a, b }',
].join('\n')

test('parseStructuredDiff extracts files, hunks, and line numbers via diff2html', () => {
  const files = parseStructuredDiff(sampleDiff)
  assert.equal(files.length, 1)
  assert.equal(files[0].fileName, 'src/example.ts')
  assert.equal(files[0].blocks.length, 1)
  const rows = files[0].blocks[0].rows
  assert.equal(rows.length, 4)
  assert.equal(rows[1].kind, 'remove')
  assert.equal(rows[1].oldNumber, 2)
  assert.equal(rows[2].kind, 'add')
  assert.equal(rows[2].newNumber, 2)
})

test('pairSideBySide aligns removals and additions alongside context rows', () => {
  const files = parseStructuredDiff(sampleDiff)
  const paired = pairSideBySide(files[0].blocks[0].rows)
  assert.equal(paired.length, 3)
  assert.equal(paired[0].left.kind, 'context')
  assert.equal(paired[0].right.kind, 'context')
  assert.equal(paired[1].left.kind, 'remove')
  assert.equal(paired[1].right.kind, 'add')
})

test('DiffViewer renders unified/split modes safely with zero raw HTML and falls back on headerless snippets', () => {
  let view
  act(() => {
    view = TestRenderer.create(React.createElement(DiffViewer, { text: sampleDiff }))
  })
  assert.match(textOf(view.root), /src\/example\.ts/)
  assert.match(textOf(view.root), /统一视图/)
  assert.match(textOf(view.root), /并排视图/)
  const splitBtn = view.root.findAllByType('button').find(b => textOf(b).includes('并排视图'))
  assert.equal(splitBtn.props.tabIndex, 0)
  act(() => splitBtn.props.onClick())
  assert.equal(splitBtn.props['aria-pressed'], true)

  const xssDiff = sampleDiff.replace('const b = 3', '<script>alert(1)</script>')
  let xssView
  act(() => {
    xssView = TestRenderer.create(React.createElement(DiffViewer, { text: xssDiff }))
  })
  assert.equal(xssView.root.findAllByType('script').length, 0)
  assert.match(textOf(xssView.root), /<script>alert\(1\)<\/script>/)

  let fallback
  act(() => {
    fallback = TestRenderer.create(React.createElement(DiffViewer, { text: '+added\n-removed\n' }))
  })
  assert.equal(fallback.root.findAllByType('pre').length, 1)
  assert.match(textOf(fallback.root), /\+added/)
})
