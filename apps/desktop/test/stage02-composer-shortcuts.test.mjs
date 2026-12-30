import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { composerShortcuts, resolveComposerShortcut } from '../src/composerShortcutModel.ts'
import { React, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

after(closeComponentServer)

const ready = Object.freeze({ draft: '检查输入', platform: 'macos', canSubmit: true })
const press = (event = {}, state = ready) => resolveComposerShortcut(state, { key: 'Enter', ...event })

test('Enter and native Shift+Enter work without guessing a platform', () => {
  for (const platform of ['macos', 'windows', 'unknown']) {
    const state = { ...ready, platform }
    assert.equal(press({}, state), 'send')
    assert.equal(press({ shiftKey: true }, state), 'newline')
    assert.equal(press({ metaKey: true }, state), platform === 'macos' ? 'send' : 'ignore')
    assert.equal(press({ ctrlKey: true }, state), platform === 'windows' ? 'send' : 'ignore')
  }
})

test('modifier-only sending leaves plain Enter for multiline drafts and keeps IME and stale-event guards', () => {
  for (const [platform, key] of [['macos','metaKey'], ['windows','ctrlKey']]) {
    const state = { ...ready, platform, sendKey: 'modifier' }
    const binding = composerShortcuts(state)
    assert.deepEqual(binding.send.map(item => item.modifier), [key])
    assert.equal(binding.newline.label, 'Enter')
    assert.equal(press({}, state), 'newline')
    assert.equal(press({ shiftKey: true }, state), 'newline')
    assert.equal(press({ [key]: true }, state), 'send')
    assert.equal(press({ [key]: true, repeat: true }, state), 'suppress')
    assert.equal(press({ [key]: true, keyCode: 229 }, state), 'ignore')
    assert.equal(press({ [key]: true, currentTarget: { value: '新输入' } }, state), 'suppress')
    assert.equal(press({ [key]: true }, { ...state, draft: '  ' }), 'suppress')
    assert.equal(press({}, { ...state, composing: true }), 'ignore')
    assert.equal(press({ [key]: true }, { ...state, disabled: true }), 'ignore')
  }
  assert.equal(press({}, { ...ready, platform: 'unknown', sendKey: 'modifier' }), 'send')
})

test('composition latch, DOM and React IME signals always leave candidate selection untouched', () => {
  for (const keys of [{}, { shiftKey: true }, { metaKey: true }, { ctrlKey: true }]) {
    const state = { ...ready, platform: keys.ctrlKey ? 'windows' : 'macos' }
    assert.equal(press(keys, { ...state, composing: true }), 'ignore')
    for (const signal of [{ isComposing: true }, { keyCode: 229, isComposing: false }]) {
      assert.equal(press({ ...keys, ...signal }, state), 'ignore')
      assert.equal(press({ ...keys, nativeEvent: signal }, state), 'ignore')
    }
  }
  assert.equal(press({ nativeEvent: { keyCode: 13, isComposing: false } }), 'send')
})

test('non-Enter, handled events, Alt and mixed modifiers are never intercepted', () => {
  for (const event of [
    { key: 'Process' }, { key: 'a', keyCode: 13 }, { defaultPrevented: true },
    { metaKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true },
    { metaKey: true, ctrlKey: true }, { altKey: true }, { altKey: true, metaKey: true },
  ]) assert.equal(press(event), 'ignore')
})

test('unavailable submissions cannot send or fall through to a newline', () => {
  for (const reason of [{ draft: '' }, { draft: ' \t\n　' }, { canSubmit: false }, { draft: '字'.repeat(10_001) }]) {
    const state = { ...ready, ...reason }
    assert.equal(press({}, state), 'suppress')
    assert.equal(press({ metaKey: true }, state), 'suppress')
    assert.equal(press({ ctrlKey: true }, state), 'ignore')
    assert.equal(press({ shiftKey: true }, state), 'newline')
  }
  for (const keys of [{}, { shiftKey: true }, { ctrlKey: true }]) {
    assert.equal(press(keys, { ...ready, disabled: true, platform: 'windows' }), 'ignore')
  }
  assert.equal(press({}, { ...ready, draft: '📝'.repeat(5000) }), 'send')
  assert.equal(press({}, { ...ready, draft: '📝'.repeat(5000) + 'a' }), 'suppress')
})

test('held keys and a newer editor value cannot submit the previous render', () => {
  for (const event of [{ repeat: true }, { currentTarget: { value: '新内容' } }]) {
    assert.equal(press(event), 'suppress')
    assert.equal(press({ ...event, metaKey: true }), 'suppress')
  }
  assert.equal(press({ currentTarget: { value: ready.draft } }), 'send')
})

test('the rendered description advertises exactly the effective bindings and never emits draft text', async () => {
  const { ComposerShortcutHint } = await loadDesktopModule('/src/ComposerShortcutHint.tsx')
  const bindings = [
    ['Enter', {}], ['Command+Enter', { metaKey: true }], ['Ctrl+Enter', { ctrlKey: true }],
    ['Shift+Enter', { shiftKey: true }],
  ]
  for (const platform of ['macos', 'windows', 'unknown']) {
    for (const override of [{}, { disabled: true }, { canSubmit: false }, { draft: '' }, { composing: true }]) {
      const state = { ...ready, platform, ...override }
      const html = renderToStaticMarkup(React.createElement(ComposerShortcutHint, { ...state, id: 'editor-help' }))
      assert.match(html, /<p id="editor-help"/)
      assert.doesNotMatch(html, /检查输入|tabindex|<button|<input/i)
      const expected = bindings.filter(([, event]) => ['send', 'newline'].includes(press(event, state)))
      assert.deepEqual(Array.from(html.matchAll(/<kbd>([^<]+)<\/kbd>/g), match => match[1]), expected.map(([label]) => label))
      assert.equal(html.includes('</kbd> 发送'), press({}, state) === 'send')
      assert.equal(html.includes('</kbd> 换行'), press({ shiftKey: true }, state) === 'newline')
    }
  }
})
