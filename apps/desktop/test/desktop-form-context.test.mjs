import { transportFixture } from './providerFixture.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, buttonByText, React, TestRenderer, act } from './componentHarness.mjs'

// Full-desktop F03-R1 regression: render the real Desktop component, replace
// only the Tauri bridge and its continuity API, and control the two boundaries
// independently. This is still a component test (no real WebView), but it
// covers Desktop's real refs, contextKey prop, form caller and post-mutation
// refresh ordering rather than a reimplementation of the guard.
globalThis.window = globalThis
globalThis.innerWidth = 1280
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
const storage = new Map()
globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) }
globalThis.document = { documentElement: { dataset: {} }, title: '' }

function snapshot(project) {
  return {
    projects: [{ id: 1, name: 'Project A' }, { id: 2, name: 'Project B' }],
    sessions: [], resources: [], project, session: null, turns: [],
  }
}
let currentSnapshot = snapshot(1)
let hub = null
let currentWorkspaceEdits = []
globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    ;[cmd, args] = transportFixture(cmd, args)
    if (cmd === 'workspace') {
      if (args?.edit?.kind === 'select') currentSnapshot = snapshot(args.edit.project)
      if (args?.edit) currentWorkspaceEdits.push(args.edit)
      return currentSnapshot
    }
    if (cmd === 'adapter') return { executable: null, warning: null, blocked: true }
    throw new Error('unhandled Tauri command in Desktop test: ' + cmd)
  },
  transformCallback: () => 0,
  unregisterCallback: () => {},
}

globalThis.__M5I_FIX_002_DESKTOP_STUB = {
  list: project => hub.list(project),
  mutate: (request, refresh) => hub.mutate(request, refresh),
  inspect: () => Promise.resolve(null),
  lookup: () => Promise.resolve(null),
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setupHub() {
  currentSnapshot = snapshot(1)
  currentWorkspaceEdits = []
  hub = {
    listCalls: [], mutateCalls: 0, requests: [], blockedList: null, nextMutate: deferred(),
    async list(project) {
      hub.listCalls.push(project)
      const blocked = hub.blockedList
      if (blocked && blocked.project === project) {
        hub.blockedList = null
        blocked.started.resolve()
        return blocked.gate.promise
      }
      return []
    },
    async mutate(request, refresh) {
      hub.mutateCalls += 1
      hub.requests.push(request)
      return hub.nextMutate.promise
    },
  }
  return hub
}

const { Desktop } = await loadDesktopModule('/src/Desktop.tsx')
after(closeComponentServer)

async function tick(ms = 10) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}
async function waitFor(predicate, label) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return
    await tick(10)
  }
  assert.fail('timed out waiting for ' + label)
}
async function mountDesktop() {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Desktop), {
      createNodeMock: () => ({ showModal() {}, close() {}, scrollIntoView() {} }),
    })
  })
  // Alpha.2 opens the home composer. The project view carries the Goals and
  // Tasks panel, so the test enters the project first.
  await waitFor(() => buttonsWith(renderer.root, 'Project A').length === 1, 'project row')
  await act(async () => { buttonByText(renderer.root, 'Project A').props.onClick(); await Promise.resolve() })
  await waitFor(() => buttonsWith(renderer.root, '项目设置').length === 1, 'project settings toggle')
  await act(async () => { buttonByText(renderer.root, '项目设置').props.onClick(); await Promise.resolve() })
  await waitFor(() => textOf(renderer.root).includes('Persistent Goal · Project A'), 'Desktop initial project')
  await waitFor(() => hub.listCalls.length >= 1, 'initial continuity list')
  await tick(20)
  return renderer
}
function buttonsWith(root, needle) {
  return root.findAll(node => node.type === 'button').filter(node => textOf(node).includes(needle))
}
async function openCreateGoal(renderer) {
  await waitFor(() => buttonsWith(renderer.root, '新建 Goal').length === 1 && !buttonsWith(renderer.root, '新建 Goal')[0].props.disabled, 'enabled New Goal')
  await act(async () => { buttonsWith(renderer.root, '新建 Goal')[0].props.onClick() })
  await waitFor(() => renderer.root.findAllByType('form').length === 1, 'Goal form')
}
function inputByLabel(root, needle) {
  const label = root.findAll(node => node.type === 'label').find(node => textOf(node).includes(needle))
  assert.ok(label, 'label exists: ' + needle)
  return label.findAllByType('input')[0]
}
async function fillGoalDraft(renderer, draft) {
  await act(async () => {
    inputByLabel(renderer.root, '目标 (objective)').props.onChange({ target: { value: draft } })
    inputByLabel(renderer.root, '范围 (scope)').props.onChange({ target: { value: 'scope' } })
    inputByLabel(renderer.root, '约束 (constraints)').props.onChange({ target: { value: 'constraints' } })
    renderer.root.findByType('form').findByType('textarea').props.onChange({ target: { value: 'criterion' } })
  })
  await waitFor(() => inputByLabel(renderer.root, '目标 (objective)').props.value === draft, 'draft value')
}
async function submitForm(renderer) {
  const form = renderer.root.findAllByType('form')[0]
  assert.ok(form, 'form exists for submit')
  await act(async () => { form.props.onSubmit({ preventDefault() {} }); await Promise.resolve() })
}
async function closeDialog(renderer) {
  const close = renderer.root.findAll(node => node.props && node.props['aria-label'] === '关闭窗口')[0]
  assert.ok(close, 'dialog close exists')
  await act(async () => { close.props.onClick() })
}
async function switchProject(renderer, name) {
  await act(async () => { buttonByText(renderer.root, name).props.onClick(); await Promise.resolve() })
  await waitFor(() => textOf(renderer.root).includes('Persistent Goal · ' + name), 'project switch to ' + name)
  await waitFor(() => buttonsWith(renderer.root, '新建 Goal').length === 1 && !buttonsWith(renderer.root, '新建 Goal')[0].props.disabled, 'New Goal enabled after switch')
  await tick(20)
}

test('F03-R1 actual Desktop sequence A: switch Project A→B, late A success cannot close the B form or change its draft', async () => {
  setupHub()
  const renderer = await mountDesktop()
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submitForm(renderer)
  assert.equal(hub.mutateCalls, 1)
  assert.equal(hub.requests[0].kind, 'create')
  assert.ok(renderer.root.findAllByType('form').length === 1, 'A form stays while write pending')
  await closeDialog(renderer)
  assert.equal(renderer.root.findAllByType('form').length, 0)

  await switchProject(renderer, 'Project B')
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')
  await act(async () => { hub.nextMutate.resolve({ ok: true, id: 88, eventReceived: true, ambiguousReceipt: false }); await Promise.resolve(); await Promise.resolve() })
  await tick(30)
  assert.ok(renderer.root.findAllByType('form').length === 1, 'late A success must not close B form')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B', 'B draft survives')
  assert.equal(hub.mutateCalls, 1, 'no auto retry')
  await act(async () => { renderer.unmount() })
})

test('F03-R1 actual Desktop sequence B: old refresh stays pending through A→B, then its late completion cannot close the B form', async () => {
  setupHub()
  const renderer = await mountDesktop()
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submitForm(renderer)
  const started = deferred()
  const gate = deferred()
  hub.blockedList = { project: 1, started, gate }
  await act(async () => { hub.nextMutate.resolve({ ok: true, id: 77, eventReceived: true, ambiguousReceipt: false }); await started.promise })
  assert.equal(hub.mutateCalls, 1)
  // The old post-mutation refresh is now waiting; switch context while it is still unresolved.
  await switchProject(renderer, 'Project B')
  assert.equal(hub.blockedList, null)
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')
  await act(async () => { gate.resolve([]); await Promise.resolve(); await Promise.resolve() })
  await tick(30)
  assert.ok(renderer.root.findAllByType('form').length === 1, 'late old refresh cannot close B form')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B')
  assert.equal(hub.mutateCalls, 1, 'no auto retry')
  await act(async () => { renderer.unmount() })
})

test('F03-R1 actual Desktop A→B→A: an older A operation cannot close a newer A form', async () => {
  setupHub()
  const renderer = await mountDesktop()
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Old A draft')
  await submitForm(renderer)
  await closeDialog(renderer)
  await switchProject(renderer, 'Project B')
  await switchProject(renderer, 'Project A')
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'New A draft')
  await act(async () => { hub.nextMutate.resolve({ ok: true, id: 99, eventReceived: true, ambiguousReceipt: false }); await Promise.resolve(); await Promise.resolve() })
  await tick(30)
  assert.ok(renderer.root.findAllByType('form').length === 1, 'new A form stays open after old A success')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'New A draft')
  await act(async () => { renderer.unmount() })
})
