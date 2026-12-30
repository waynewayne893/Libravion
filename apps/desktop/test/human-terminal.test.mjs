import assert from 'node:assert/strict'
import { test, after, afterEach } from 'node:test'
import { React, TestRenderer, act, loadDesktopModule, closeComponentServer, textOf, buttonByText } from './componentHarness.mjs'

const { HumanTerminal } = await loadDesktopModule('/src/HumanTerminal.tsx')
const { parseStatus, safeInput, initialSize } = await loadDesktopModule('/src/humanTerminalProtocol.ts')
after(closeComponentServer)
let renderer
afterEach(async () => {
  await act(async () => { renderer?.unmount() })
  renderer = undefined
})
const id = 'b'.repeat(32)
const observed = { exitCode: null, signal: null, groupEmpty: null }
const active = () => ({
  project: 1, phase: 'running', request: id, revision: 1, serial: 1, observed,
  cols: 90, rows: 24, text: '<script>inert text</script>', canRecover: false,
})
const actions = calls => calls.filter(c => c.op !== 'status')
const click = label => act(async () => { buttonByText(renderer.root, label).props.onClick({ isTrusted: true }) })
const toggle = () => click('本地终端')
async function render(port, projectId = 1) {
  await act(async () => {
    const value = React.createElement(HumanTerminal, { projectId, port })
    if (renderer) renderer.update(value)
    else renderer = TestRenderer.create(value)
  })
}
const input = () => renderer.root.findByType('input').props
const type = value => act(async () => { input().onChange({ currentTarget: { value } }) })
const submit = (trusted = true) => act(async () => {
  renderer.root.findByType('form').props.onSubmit({ preventDefault() {}, nativeEvent: { isTrusted: trusted } })
})

test('mount, inspect and expand never start a shell or reinterpret a closed capability', async () => {
  const calls = []
  let phase = 'restricted'
  const port = async (project, action) => { calls.push(action); return { project, phase } }
  await render(port)
  await toggle()
  assert.match(textOf(renderer.root), /尚未获准/)
  for (phase of ['offline', 'unbound', 'elsewhere']) {
    await click('刷新终端')
    assert.doesNotMatch(textOf(renderer.root), /打开本地终端/)
    assert.equal(renderer.root.findAllByType('input').length, 0)
  }
  assert.deepEqual(actions(calls), [])
})

test('open binds only a host version and human input has one owner and one serial', async () => {
  const calls = []
  let state = { project: 1, phase: 'ready', bound: 150, cwd: '/synthetic/folder' }
  const port = async (project, action) => {
    assert.equal(project, 1)
    calls.push(action)
    if (action.op === 'status') return state
    if (action.op === 'open') state = active()
    if (action.op === 'input') state = { ...state, serial: state.serial + 1 }
    if (action.op === 'stop') state = { ...state, phase: 'stopping' }
  }
  await render(port)
  await toggle()
  assert.deepEqual(actions(calls), [])
  await click('打开本地终端')
  assert.deepEqual(actions(calls), [{ op: 'open', bound: 150 }])
  assert.equal(renderer.root.findAllByType('script').length, 0)
  assert.equal(renderer.root.findByProps({ role: 'log' }).children[0], active().text)
  await type('人工输入')
  await submit(false)
  assert.equal(actions(calls).length, 1)
  await submit()
  for (const key of ['Ctrl+C', 'Ctrl+D', '退格', 'Ctrl+U']) await click(key)
  assert.deepEqual(actions(calls).slice(1), [
    { kind: 'line', text: '人工输入' }, { kind: 'interrupt' },
    { kind: 'key', key: 'eof' }, { kind: 'key', key: 'backspace' }, { kind: 'key', key: 'clearLine' },
  ].map((input, index) => ({ op: 'input', request: id, serial: index + 1, input })))
  await click('停止终端')
  assert.deepEqual(actions(calls).at(-1), { op: 'stop', request: id })
  assert.equal(renderer.root.findAllByType('input').length, 0)
  assert.match(textOf(renderer.root), /正在停止/)
})

test('paste, composition, invisible controls and scripted shortcuts do not submit', async () => {
  const calls = []
  await render(async (_, action) => { calls.push(action); return active() })
  await toggle()
  for (const text of ['one\r\ntwo', '\u202ehidden', 'echo\x1b', 'x\u2066', 'x\u200c', '测'.repeat(683)]) {
    assert.equal(safeInput(text), false)
    let blocked = false
    await act(async () => { input().onPaste({
      clipboardData: { getData: () => text }, preventDefault() { blocked = true },
    }) })
    assert.ok(blocked)
    await type(text)
    await submit()
  }
  assert.equal(safeInput('测'.repeat(682)), true)
  for (const nativeEvent of [{ isTrusted: true, isComposing: true }, { isTrusted: false }]) {
    await act(async () => { input().onKeyDown({ key: 'c', ctrlKey: true, nativeEvent }) })
  }
  assert.deepEqual(actions(calls), [])
})

test('ambiguous IPC results lock input and never replay the command', async () => {
  const calls = []
  await render(async (_, action) => {
    calls.push(action)
    if (action.op === 'input') throw new Error('private host detail')
    return active()
  })
  await toggle()
  await type('only once')
  await submit()
  assert.equal(input().disabled, true)
  assert.equal(input().value, '')
  assert.match(textOf(renderer.root), /未自动重试/)
  assert.doesNotMatch(textOf(renderer.root), /private host detail/)
  await submit()
  await click('刷新终端')
  assert.equal(actions(calls).length, 1)
  assert.equal(input().disabled, false)
})

test('stop remains reachable during pending confirmation and discards its late result', async () => {
  const calls = []
  let finish
  let state = active()
  await render(async (_, action) => {
    calls.push(action)
    if (action.op === 'input') return new Promise(resolve => { finish = resolve })
    if (action.op === 'stop') state = { ...state, phase: 'unknown', observed: { exitCode: 0, signal: null, groupEmpty: true },
      forkSeen: true, residualSeen: false }
    return state
  })
  await toggle()
  await type('tentative')
  await submit()
  await submit()
  await click('停止终端')
  await act(async () => { finish() })
  assert.deepEqual(actions(calls).map(a => a.op), ['input', 'stop'])
  assert.match(textOf(renderer.root), /退出码 0/)
  assert.match(textOf(renderer.root), /后台程序的状态还不确定/)
  assert.match(textOf(renderer.root), /还启动过额外的后台程序/)
  assert.doesNotMatch(textOf(renderer.root), /打开本地终端|核对系统重启/)
})

test('reopening a lost session only shows observed state and manual reboot recovery', async () => {
  const calls = []
  await render(async (project, action) => {
    calls.push(action)
    return { project, phase: 'unknown', request: id, observed, canRecover: true }
  })
  await toggle()
  assert.match(textOf(renderer.root), /还没确认终端是否已退出/)
  assert.deepEqual(actions(calls), [])
  assert.equal(renderer.root.findAllByType('input').length, 0)
  await click('核对系统重启')
  assert.deepEqual(actions(calls), [{ op: 'recover', request: id }])
})

test('late output and stale cursors cannot cross project changes or terminal generations', async () => {
  let resolve
  const port = async project => project === 1 ? new Promise(done => { resolve = done }) : { project, phase: 'elsewhere' }
  await render(port)
  await render(port, 2)
  await toggle()
  await act(async () => { resolve(active()) })
  assert.doesNotMatch(textOf(renderer.root), /inert text/)
  const prior = parseStatus(active(), 1, null)
  assert.equal(parseStatus({ ...active(), text: null }, 1, prior).text, active().text)
  for (const bad of [
    { project: 2 }, { serial: 0 }, { text: null, request: 'c'.repeat(32) }, { revision: 0 },
    { text: 'x'.repeat(131073) }, { observed: { exitCode: 0, signal: 9, groupEmpty: true } },
  ]) assert.throws(() => parseStatus({ ...active(), ...bad }, 1, prior))
  assert.deepEqual(initialSize(1, 1), { kind: 'resize', cols: 40, rows: 10 })
  assert.deepEqual(initialSize(8000, 8000), { kind: 'resize', cols: 240, rows: 90 })
})
