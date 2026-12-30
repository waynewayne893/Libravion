import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, buttonByText, React, TestRenderer, act } from './componentHarness.mjs'
import { runContextBoundContinuityWrite } from '../src/continuityWrite.ts'

const { ContinuityPanel } = await loadDesktopModule('/src/ContinuityPanel.tsx')
after(closeComponentServer)

const noop = () => {}
const outcomeOk = { ok: true, stale: false }
const outcomeStale = { ok: false, stale: true }
const outcomeFailed = error => ({ ok: false, stale: false, error })

function makeProps(overrides = {}) {
  return {
    contextKey: 'A:1',
    projectId: 1,
    projectName: 'A',
    goals: [],
    listError: '',
    selectedGoalId: null,
    selectedTaskId: null,
    taskInspect: null,
    inspectError: '',
    busy: false,
    ambiguousReceipt: '',
    lookupResult: null,
    lookupError: '',
    onSelectGoal: noop,
    onSelectTask: noop,
    onRefresh: noop,
    onCreateGoal: async () => outcomeOk,
    onReviseGoal: async () => outcomeOk,
    onLifecycleGoal: async () => outcomeOk,
    onCreateTask: async () => outcomeOk,
    onAddDependency: async () => outcomeOk,
    onInspectTask: noop,
    onLookupDispatch: noop,
    onOpenControlCenter: noop,
    ...overrides,
  }
}

const dialogNode = { showModal() {}, close() {} }
async function mount(overrides = {}) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(ContinuityPanel, makeProps(overrides)), {
      createNodeMock: () => dialogNode,
    })
  })
  return renderer
}
async function update(renderer, overrides = {}) {
  await act(async () => {
    renderer.update(React.createElement(ContinuityPanel, makeProps(overrides)))
  })
}

function labelsOf(root) { return root.findAll(node => node.type === 'label') }
function labelByText(root, needle) {
  const hit = labelsOf(root).find(label => textOf(label).includes(needle))
  assert.ok(hit, `label ${needle} exists`)
  return hit
}
function inputByLabel(root, needle) {
  const inputs = labelByText(root, needle).findAllByType('input')
  assert.equal(inputs.length, 1, `one input under ${needle}`)
  return inputs[0]
}
function criteriaInput(root) {
  const ts = root.findAllByType('textarea')
  assert.equal(ts.length, 1, 'one criteria textarea')
  return ts[0]
}
function formOf(renderer) { return renderer.root.findAllByType('form')[0] }
async function openCreateGoal(renderer) {
  await act(async () => { buttonByText(renderer.root, '新建 Goal').props.onClick() })
  assert.ok(formOf(renderer), 'create Goal form is open')
}
async function fillGoalDraft(renderer, draft) {
  const root = renderer.root
  await act(async () => {
    inputByLabel(root, '目标 (objective)').props.onChange({ target: { value: draft } })
    inputByLabel(root, '范围 (scope)').props.onChange({ target: { value: 'scope' } })
    inputByLabel(root, '约束 (constraints)').props.onChange({ target: { value: 'constraints' } })
    criteriaInput(root).props.onChange({ target: { value: 'criterion' } })
  })
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, draft)
}
async function submit(renderer) {
  const form = formOf(renderer)
  assert.ok(form, 'form exists for submit')
  await act(async () => {
    form.props.onSubmit({ preventDefault() {} })
    await Promise.resolve()
  })
}
async function closeDialog(renderer) {
  const close = renderer.root.findAll(node => node.props && node.props['aria-label'] === '关闭窗口')[0]
  assert.ok(close, 'close button exists')
  await act(async () => { close.props.onClick() })
}

test('F03-R1 sequence A (ContinuityPanel): late A success cannot close or change the B draft', async () => {
  let resolveA
  let aCalls = 0
  const renderer = await mount({
    onCreateGoal: () => { aCalls += 1; return new Promise(resolve => { resolveA = resolve }) },
  })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submit(renderer)
  assert.equal(aCalls, 1)
  assert.ok(formOf(renderer), 'A form remains while its mutation is pending')

  await closeDialog(renderer)
  assert.equal(formOf(renderer), undefined, 'user closed A form')
  await update(renderer, { contextKey: 'B:2', projectId: 2, projectName: 'B' })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B')

  await act(async () => { resolveA(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(renderer), 'old A success must not close the B form')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B', 'B draft is unchanged')
  assert.equal(renderer.root.findAll(node => node.props && node.props.id === 'modal-title').length, 1)
  assert.equal(aCalls, 1, 'no auto retry')
})

test('F03-R1 sequence B (ContinuityPanel): late A callback after switch cannot close the B form or touch its draft', async () => {
  let resolveA
  const renderer = await mount({
    onCreateGoal: () => new Promise(resolve => { resolveA = resolve }),
  })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submit(renderer)
  await update(renderer, { contextKey: 'B:2', projectId: 2, projectName: 'B' })
  // The context change itself closes any old form; B then opens a fresh form.
  assert.equal(formOf(renderer), undefined)
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')
  await act(async () => { resolveA(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(renderer), 'B form stays open after the old callback resolves')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B')
  assert.equal(buttonByText(renderer.root, '新建 Goal').props.disabled, false)
})

test('F03-R1: A→B→A is a new selection epoch; the old A success cannot close the new A form', async () => {
  let resolveFirstA
  const renderer = await mount({ onCreateGoal: () => new Promise(resolve => { resolveFirstA = resolve }) })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Old A draft')
  await submit(renderer)
  await closeDialog(renderer)
  await update(renderer, { contextKey: 'B:2', projectId: 2, projectName: 'B' })
  await update(renderer, { contextKey: 'A:3', projectId: 1, projectName: 'A' })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'New A draft')
  await act(async () => { resolveFirstA(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(renderer), 'new A form remains open')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'New A draft')
})

test('F03-R1: old failure after A→B cannot set B form error; B draft survives', async () => {
  let resolveA
  const renderer = await mount({ onCreateGoal: () => new Promise(resolve => { resolveA = resolve }) })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submit(renderer)
  await closeDialog(renderer)
  await update(renderer, { contextKey: 'B:2', projectId: 2, projectName: 'B' })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')
  await act(async () => { resolveA(outcomeFailed('A failed late')); await Promise.resolve() })
  assert.ok(formOf(renderer))
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B')
  assert.equal(textOf(renderer.root).includes('A failed late'), false, 'old error must not reach B')
})

test('F03-R1: new operation still pending stays pending when old success resolves, then completes normally', async () => {
  let resolveA
  let resolveB
  let n = 0
  const createGoal = () => { n += 1; return new Promise(resolve => { if (n === 1) resolveA = resolve; else resolveB = resolve }) }
  const renderer = await mount({ onCreateGoal: createGoal })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submit(renderer)
  await closeDialog(renderer)
  await update(renderer, { contextKey: 'B:2', projectId: 2, projectName: 'B', onCreateGoal: createGoal })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')
  await submit(renderer)
  assert.equal(n, 2)
  await act(async () => { resolveA(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(renderer), 'pending B form survives old A success')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B')
  await act(async () => { resolveB(outcomeOk); await Promise.resolve() })
  assert.equal(formOf(renderer), undefined, 'normal B success closes the current form')
})

test('F03-R1: current-context success closes the current form and normal failure keeps it with the error', async () => {
  let resolve
  let calls = 0
  const renderer = await mount({
    onCreateGoal: () => { calls += 1; return new Promise(r => { resolve = r }) },
  })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Current success')
  await submit(renderer)
  await act(async () => { resolve(outcomeOk); await Promise.resolve() })
  assert.equal(formOf(renderer), undefined, 'current success closes its form')

  let resolveFail
  await update(renderer, {
    contextKey: 'C:9', projectId: 3, projectName: 'C',
    onCreateGoal: () => new Promise(r => { resolveFail = r }),
  })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Current failure')
  await submit(renderer)
  await act(async () => { resolveFail(outcomeFailed('persist failed cleanly')); await Promise.resolve() })
  assert.ok(formOf(renderer), 'current failure keeps the form')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Current failure')
  assert.ok(textOf(renderer.root).includes('persist failed cleanly'), 'form shows the specific error')
  assert.equal(calls, 1)
})

test('F03-R1 integration (Desktop runner → ContinuityPanel): a stale refresh outcome cannot close the B form', async () => {
  let resolveWrite, resolveRefresh, markRefreshStarted
  const refreshStarted = new Promise(resolve => { markRefreshStarted = resolve })
  const runtimeState = { ctx: 'A:1', projectId: 1, busyFor: null, ambiguous: '', writes: 0 }
  const runtime = {
    contextKey: () => runtimeState.ctx,
    projectId: () => runtimeState.projectId,
    write: () => { runtimeState.writes += 1; return new Promise(resolve => { resolveWrite = resolve }) },
    refreshContinuity: async () => { markRefreshStarted(); await new Promise(resolve => { resolveRefresh = resolve }) },
    setContinuityBusyFor: value => { runtimeState.busyFor = typeof value === 'function' ? value(runtimeState.busyFor) : value },
    setAmbiguousReceipt: value => { runtimeState.ambiguous = value },
  }
  const onCreateGoal = goal => runContextBoundContinuityWrite(runtime, { kind: 'create', project: runtimeState.projectId, goal })
  const renderer = await mount({ onCreateGoal })
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft A')
  await submit(renderer)
  await act(async () => { resolveWrite({ ok: true, id: 1, eventReceived: true, ambiguousReceipt: false }); await Promise.resolve() })
  await refreshStarted
  assert.equal(runtimeState.busyFor, 'A:1')

  runtimeState.ctx = 'B:2'
  runtimeState.projectId = 2
  await update(renderer, { contextKey: 'B:2', projectId: 2, projectName: 'B', onCreateGoal })
  assert.equal(formOf(renderer), undefined, 'context switch invalidates the A form')
  await openCreateGoal(renderer)
  await fillGoalDraft(renderer, 'Draft B')

  await act(async () => { resolveRefresh(); await Promise.resolve(); await Promise.resolve() })
  assert.ok(formOf(renderer), 'B form survives the old context refresh completion')
  assert.equal(inputByLabel(renderer.root, '目标 (objective)').props.value, 'Draft B')
  assert.equal(runtimeState.writes, 1, 'no retry is triggered by the stale completion')
})
