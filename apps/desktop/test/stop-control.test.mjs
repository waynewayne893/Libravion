import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { React, closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
after(closeComponentServer)

const props = {
  manifest: { agentId: 'deepseek-harness', displayName: 'DeepSeek Harness', badgeCode: 'DS',
    availability: 'ready', capabilities: { plainTextChat: true }, models: [] },
  agentId: 'deepseek-harness', modelId: '', thinking: '', draft: '', messages: [],
  title: 'Project', canSend: false, sendHint: '',
  onModelChange() {}, onThinkingChange() {}, onDraftChange() {}, onSend() {},
}
const html = extra => renderToStaticMarkup(React.createElement(UnifiedSessionView, { ...props, ...extra }))

test('a running turn offers a stop, and a registered cancellation waits for the native end', () => {
  // The harness cannot hold a turn open — no fixture streams — so the
  // control is checked where it is decided: in the component.
  const running = html({ streaming: true, onStop() {} })
  assert.match(running, /停止/)
  assert.doesNotMatch(running, /已停止/)

  const cancelling = html({ streaming: true, onStop() {}, cancelPending: true })
  assert.match(cancelling, /取消已登记，等待原生终态/)
  assert.doesNotMatch(cancelling, /已停止/)

  // Without a running turn there is nothing to stop.
  assert.doesNotMatch(html({ streaming: false, onStop() {} }), /取消已登记/)
  assert.doesNotMatch(html({ streaming: false, onStop() {} }), /alpha2-stop/)
})
