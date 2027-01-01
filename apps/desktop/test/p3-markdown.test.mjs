import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, React, TestRenderer, closeComponentServer, loadDesktopModule, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.addEventListener = globalThis.removeEventListener = () => {}
globalThis.document = { documentElement: { dataset: {} } }
after(closeComponentServer)
const { Markdown, StreamingMarkdown } = await loadDesktopModule('/src/Markdown.tsx')

for (const Surface of [Markdown, StreamingMarkdown]) {
  const name = Surface === Markdown ? 'history' : 'stream'
  test(name + ' retains the first span as a single run gains siblings', async t => {
    const el = value => React.createElement(Surface, { value })
    let root
    await act(async () => { root = TestRenderer.create(el('first')) })
    t.after(() => act(async () => root.unmount()))
    const paragraph = () => root.root.findByType('p')
    const first = paragraph().findByType('span')
    assert.equal(Array.isArray(paragraph().props.children), false, 'one array per text-only run')
    await act(async () => root.update(el('first **second** and `third`')))
    assert.equal(paragraph().findAllByType('span')[0] === first, true)
    assert.equal(textOf(paragraph()), 'first second and third')
    await act(async () => root.update(el('replacement <b>')))
    assert.equal(paragraph().findByType('span') === first, true)
    assert.equal(textOf(paragraph()), 'replacement <b>')
    assert.equal(root.root.findAllByType('b').length, 0)
  })
}

test('siblings keep their own text and list markers after edits and grouping changes', async t => {
  const render = (count, list) => React.createElement(StreamingMarkdown, {
    value: Array.from({ length: count }, (_, i) => '## ' + i + '\n\n').join('') + list,
  })
  let root
  await act(async () => { root = TestRenderer.create(render(15, '- [x] **one**\n- [ ] two')) })
  t.after(() => act(async () => root.unmount()))
  assert.deepEqual(root.root.findAllByType('li').map(item => textOf(item)), ['☑one', '☐two'])
  await act(async () => root.update(render(17, '1. new\n2. **other**')))
  assert.equal(root.root.findAllByType('ul').length, 0)
  assert.deepEqual(root.root.findByType('ol').findAllByType('li').map(item => textOf(item)), ['new', 'other'])
  assert.equal(root.root.findAllByType('h4').length, 17)
})
