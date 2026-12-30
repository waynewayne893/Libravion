import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
globalThis.window = globalThis
const { WorkflowSafety } = await loadDesktopModule('/src/workflow/Safety.tsx')
after(closeComponentServer)

async function setup(t, handle) {
  let renderer
  const calls = []
  globalThis.__TAURI_INTERNALS__ = { invoke(cmd, {request}) {
    assert.equal(cmd, 'workflow_safety')
    calls.push(request)
    return handle(request)
  } }
  await act(async () => { renderer = TestRenderer.create(React.createElement(WorkflowSafety)) })
  t.after(async () => {
    await act(async () => renderer.unmount())
    delete globalThis.__TAURI_INTERNALS__
  })
  const button = label => renderer.root.findAllByType('button').find(b => textOf(b) === label)
  const click = async label => {
    assert.ok(!button(label).props.disabled)
    await act(async () => { await button(label).props.onClick() })
  }
  return { calls, click, button, text: () => textOf(renderer.root) }
}
const open = { revision: 1, closed: false, active: 2, outstanding: 1, unknown: 0, cancelRequested: 0 }
const closed = { ...open, revision: 2, closed: true, active: 0, cancelRequested: 1 }

test('the global interlock is explicit, does not equate a request with exit and needs a clean read to release', async t => {
  const results = [closed, {...closed, unknown: 1, cancelRequested: 0}, {...closed, outstanding: 0, cancelRequested: 0}, {...open, revision: 3, active: 0, outstanding: 0}]
  const ui = await setup(t, () => results.shift())
  assert.equal(ui.calls.length,0)
  await ui.click('紧急暂停全部工作流')
  assert.match(ui.text(), /本次登记 1 个取消请求/)
  assert.doesNotMatch(ui.text(), /已终止|已停止/)
  assert.ok(ui.button('解除全局暂停').props.disabled)
  await ui.click('核对状态')
  assert.match(ui.text(), /含未知 1/)
  assert.ok(ui.button('解除全局暂停').props.disabled)
  await ui.click('核对状态')
  await ui.click('解除全局暂停')
  assert.match(ui.text(), /仍需逐个手动继续/)
  assert.deepEqual(ui.calls, [{action:'halt',revision:0},{action:'status'},{action:'status'},{action:'release',revision:2}])
})

test('a stale status cannot undo a stop and a malformed receipt cannot enable release', async t => {
  let finish
  const delay = new Promise(resolve => { finish = resolve })
  const results = [delay, closed, {...closed,outstanding:0}, Promise.resolve('untrusted')]
  const ui = await setup(t, () => results.shift())
  await act(async () => { void ui.button('核对状态').props.onClick() })
  await ui.click('紧急暂停全部工作流')
  await act(async () => { finish(open); await delay })
  assert.match(ui.text(),/已禁止工作流派发/)
  await ui.click('核对状态')
  assert.match(ui.text(),/无法核对/)
  assert.equal(ui.button('解除全局暂停'),undefined)
  assert.ok(!ui.button('紧急暂停全部工作流').props.disabled)
})
