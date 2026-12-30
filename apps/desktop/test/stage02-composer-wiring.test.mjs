import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
after(closeComponentServer)

const manifest = {
  agentId: 'codex', displayName: 'Codex', badgeCode: 'CX', availability: 'ready',
  capabilities: { plainTextChat: true },
  models: [
    { id: 'plain', label: 'Plain', supportsThinkingEffort: false, effortOptions: [] },
    { id: 'with-effort', label: 'With effort', supportsThinkingEffort: true, effortOptions: [
      { value: 'high', level: 'high', label: '高' },
      { value: 'high-alt', level: 'high', label: '高' },
      { value: 'custom', level: null, label: '自定义' },
    ] },
  ],
}

async function editor(t, Component, platform, send) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  let renderer
  const dom = { value: '一段草稿', focus() {} }
  const props = {
    manifests: [manifest], manifest, agentId: manifest.agentId, projects: [], projectId: null,
    modelId: 'plain', thinking: '', text: dom.value, draft: dom.value, messages: [],
    canSubmit: true, canSend: true, submitHint: '', sendHint: '', onSubmit: send, onSend: send,
    onTextChange() {}, onDraftChange() {},
  }
  const render = () => React.createElement(Component, props)
  await act(() => {
    renderer = TestRenderer.create(render(), { createNodeMock: node => node.type === 'textarea' ? dom : null })
  })
  t.after(() => act(() => renderer.unmount()))
  const input = () => renderer.root.findByType('textarea').props
  return {
    dom, input,
    button: () => renderer.root.findByProps({ className: 'primary alpha2-send' }).props,
    hint: () => textOf(renderer.root.findByProps({ id: input()['aria-describedby'], className: 'alpha2-compose-hint' })),
    controls: label => renderer.root.findAllByProps({ 'aria-label': label }),
    press(extra = {}) {
      let prevented = false
      input().onKeyDown({ key: 'Enter', currentTarget: dom, nativeEvent: {}, preventDefault() { prevented = true }, ...extra })
      return prevented
    },
    update(next) {
      Object.assign(props, next)
      dom.value = Component === HomeComposer ? props.text : props.draft
      return act(() => renderer.update(render()))
    },
  }
}

for (const [name, Component, platform, key, wrong, expected] of [
  ['home', HomeComposer, 'MacIntel', 'metaKey', 'ctrlKey', 'Command+Enter'],
  ['session', UnifiedSessionView, 'Win32', 'ctrlKey', 'metaKey', 'Ctrl+Enter'],
]) {
  test(name + ' links its platform hint and shares one submission across Enter and click', async t => {
    const gate = Promise.withResolvers()
    let sends = 0
    const ui = await editor(t, Component, platform, () => { sends++; return gate.promise })
    assert.equal(ui.input().maxLength, 10000)
    assert.ok(ui.hint().includes(expected))
    assert.match(ui.hint(), /Shift\+Enter/)
    assert.doesNotMatch(ui.hint(), /一段草稿/)
    assert.equal(ui.press({ [wrong]: true }), false)
    assert.equal(ui.press({ shiftKey: true }), false)
    assert.equal(ui.press({ [key]: true, shiftKey: true }), false)
    assert.equal(ui.press({ repeat: true }), true)
    assert.equal(sends, 0)
    await act(() => {
      assert.equal(ui.press({ [key]: true }), true)
      ui.button().onClick()
      ui.press()
    })
    assert.equal(sends, 1)
    assert.equal(ui.button().disabled, true)
    assert.ok(!ui.hint().includes(expected))
    await act(() => { ui.button().onClick(); ui.press() })
    assert.equal(sends, 1)
    await act(async () => { gate.resolve(); await gate.promise })
    assert.equal(ui.button().disabled, false)
    assert.ok(ui.hint().includes(expected))
  })
}

test('IME, detached callbacks, uncommitted edits and disabled controls protect both entry points', async t => {
  let sends = 0
  const ui = await editor(t, HomeComposer, 'MacIntel', () => { sends++ })
  const stale = ui.button().onClick
  await act(() => {
    ui.input().onCompositionStart()
    assert.equal(ui.press({ metaKey: true }), false)
    ui.button().onClick()
  })
  assert.match(ui.hint(), /选字/)
  assert.equal(ui.button().disabled, true)
  await act(() => ui.input().onCompositionEnd())
  assert.equal(ui.press({ nativeEvent: { keyCode: 229 } }), false)
  assert.equal(ui.press({ nativeEvent: { isComposing: true } }), false)
  await act(() => {
    stale()
    ui.dom.value = '尚未提交'
    ui.button().onClick()
    assert.equal(ui.press(), true)
    ui.dom.value = '一段草稿'
    ui.input().onChange({ target: { value: '渲染前' } })
    ui.button().onClick()
  })
  for (const props of [{ text: '  \t' }, { text: '字'.repeat(10001) }, { text: '有效', disabled: true }]) {
    await ui.update(props)
    assert.equal(ui.button().disabled, true)
    await act(() => { ui.press(); ui.button().onClick() })
  }
  assert.equal(sends, 0)
  await ui.update({ disabled: false, canSubmit: false, submitHint: '请先连接' })
  assert.match(ui.hint(), /请先连接/)
  assert.doesNotMatch(ui.hint(), /暂时无法发送|Command/)
})

test('imported Windows line endings survive DOM normalization without accepting a changed draft', async t => {
  let sends = 0
  const ui = await editor(t, UnifiedSessionView, 'Win32', () => { sends++ })
  await ui.update({ draft: 'A\r\nB' })
  ui.dom.value = 'A\nB!'
  await act(() => { ui.press(); ui.button().onClick() })
  assert.equal(sends, 0)
  ui.dom.value = 'A\nB'
  await act(async () => { ui.press({ ctrlKey: true }) })
  assert.equal(sends, 1)
  await act(async () => { ui.button().onClick() })
  assert.equal(sends, 2)
})

test('the effort selector follows the actual catalog and rejects missing or disabled options', async t => {
  const ui = await editor(t, UnifiedSessionView, 'Linux', () => {})
  const changes = []
  assert.doesNotMatch(ui.hint(), /Command|Ctrl/)
  assert.deepEqual(ui.controls('思考强度'), [])
  await ui.update({ modelId: 'with-effort', thinking: 'high-alt',
    onThinkingChange: value => changes.push(value), onModelChange: value => changes.push(value) })
  const control = name => ui.controls(name)[0]
  assert.equal(control('思考强度').props.value, 'high-alt')
  assert.match(textOf(control('思考强度')), /高 \(high\).*高 \(high-alt\).*自定义/)
  const choose = (name, value) => control(name).props.onChange({ target: { value } })
  choose('思考强度', 'removed')
  choose('思考强度', 'custom')
  choose('模型', 'absent')
  choose('模型', 'plain')
  await ui.update({ disabled: true })
  choose('思考强度', 'high')
  choose('模型', 'plain')
  assert.deepEqual(changes, ['custom', 'plain'])
  await ui.update({ modelId: 'plain', disabled: false })
  assert.deepEqual(ui.controls('思考强度'), [])
})
