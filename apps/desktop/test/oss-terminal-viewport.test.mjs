import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer } from './componentHarness.mjs'

after(closeComponentServer)

const { TerminalViewport } = await loadDesktopModule('/src/components/TerminalViewport.tsx')

test('TerminalViewport falls back to an inert accessible log element in headless renderers', () => {
  let view
  act(() => {
    view = TestRenderer.create(
      React.createElement(TerminalViewport, {
        text: '<script>inert</script>\nhello world',
        cols: 80,
        rows: 24,
        ariaLabel: '本地终端输出',
      }),
    )
  })
  const log = view.root.findByProps({ role: 'log' })
  assert.equal(log.type, 'pre')
  assert.equal(log.props.tabIndex, 0)
  assert.equal(log.props.dir, 'ltr')
  assert.equal(log.props['aria-label'], '本地终端输出')
  assert.equal(view.root.findAllByType('script').length, 0)
  assert.equal(log.children[0], '<script>inert</script>\nhello world')
})
