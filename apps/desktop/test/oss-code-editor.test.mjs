import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

after(closeComponentServer)

const { CodeEditorView, detectLanguageFromPath, resolveEditorLanguageExtension } = await loadDesktopModule('/src/components/CodeEditorView.tsx')

test('detectLanguageFromPath and resolveEditorLanguageExtension cover primary code and doc languages', () => {
  assert.equal(detectLanguageFromPath('src/app.tsx'), 'tsx')
  assert.equal(detectLanguageFromPath('src-tauri/src/main.rs'), 'rs')
  assert.equal(detectLanguageFromPath('README.md'), 'md')
  assert.equal(detectLanguageFromPath('Makefile'), '')

  for (const lang of ['ts', 'tsx', 'js', 'rs', 'py', 'json', 'md', 'css', 'html']) {
    assert.ok(resolveEditorLanguageExtension(lang) !== null, `expected extension for ${lang}`)
  }
  assert.equal(resolveEditorLanguageExtension('unknown-ext'), null)
})

test('CodeEditorView renders inert read-only and editable fallbacks without DOM Range APIs', () => {
  let readView
  act(() => {
    readView = TestRenderer.create(
      React.createElement(CodeEditorView, {
        value: 'fn main() {}\n<script>x</script>',
        language: 'rust',
        readOnly: true,
        ariaLabel: 'Rust 预览',
      }),
    )
  })
  assert.equal(readView.root.findAllByType('script').length, 0)
  assert.equal(readView.root.findByType('pre').props.tabIndex, 0)
  assert.match(textOf(readView.root), /fn main/)

  let updated = ''
  let editView
  act(() => {
    editView = TestRenderer.create(
      React.createElement(CodeEditorView, {
        value: '# Title',
        language: 'md',
        readOnly: false,
        onChange: next => { updated = next },
        ariaLabel: 'Markdown 编辑',
      }),
    )
  })
  const area = editView.root.findByType('textarea')
  act(() => area.props.onChange({ currentTarget: { value: '# Updated' } }))
  assert.equal(updated, '# Updated')
})
