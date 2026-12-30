import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, buttonByText, React, TestRenderer, act } from './componentHarness.mjs'
import { parseContinuityInspect } from '../src/continuityModel.ts'

const { ContinuityPanel } = await loadDesktopModule('/src/ContinuityPanel.tsx')
after(closeComponentServer)

const noop = () => {}
const BASELINE = { repository: 'waynewayne893/Libravion', branch: 'main', worktree: 'wt-test', sha: 'a'.repeat(40) }
const outcomeOk = { ok: true, stale: false }
const outcomeFailed = error => ({ ok: false, stale: false, error })

function goal(id, objective, tasks = []) {
  return { id, project: 1, state: 'active', version: 1, revision: 1, created: 1700000000, updated: 1700000000,
    history: [{ revision: 1, at: 1700000000, goal: { objective, scope: 'scope ' + id, constraints: 'constraints', criteria: ['criterion'] } }], tasks }
}
function task(id, logical) { return { id, logical, revision: 1, epoch: 0, baseline: BASELINE } }
const taskInspect = parseContinuityInspect({
  schema: 1, task: 10,
  fixed: { schema: 1, project: 1, logical: 'task-a', goal: 1, revision: 1,
    contract: { objective: 'Goal 1 objective', scope: 'scope', constraints: 'constraints', criteria: ['criterion'] },
    spec: { scope: 'scope', criteria: ['criterion'], baseline: BASELINE, sources: [], decisions: [], risks: [], tests: ['unit'], deliverables: ['binary'], risk_review: false, human: false, capability: 'ui', complexity: 1 }, dependencies: [] },
  current_goal: { revision: 1, state: 'active', contract: { objective: 'Goal 1 objective', scope: 'scope', constraints: 'constraints', criteria: ['criterion'] } },
  epoch: 0, head: null, issues: [], history: [], checkpoint: null, blocks: [], requires_new_permit: true, complete: false,
})
const goals = [goal(1, 'Goal 1 objective', [task(10, 'task-a'), task(11, 'task-b')]), goal(2, 'Goal 2 objective')]
const dialogNode = { showModal() {}, close() {} }

function makeProps(overrides = {}) {
  return {
    contextKey: 'P1:1', projectId: 1, projectName: 'Project P', goals, listError: '', selectedGoalId: 1, selectedTaskId: null, taskInspect: null, inspectError: '',
    busy: false, ambiguousReceipt: '', lookupResult: null, lookupError: '', onSelectGoal: noop, onSelectTask: noop, onRefresh: noop,
    onCreateGoal: async () => outcomeOk, onReviseGoal: async () => outcomeOk, onLifecycleGoal: async () => outcomeOk, onCreateTask: async () => outcomeOk,
    onAddDependency: async () => outcomeOk, onInspectTask: noop, onLookupDispatch: noop, onOpenControlCenter: noop, ...overrides,
  }
}
async function mount(overrides = {}) {
  let r; await act(async () => { r = TestRenderer.create(React.createElement(ContinuityPanel, makeProps(overrides)), { createNodeMock: () => dialogNode }) }); return r
}
async function update(r, overrides = {}) { await act(async () => { r.update(React.createElement(ContinuityPanel, makeProps(overrides))) }) }
function formOf(r) { return r.root.findAllByType('form')[0] }
function inputByLabel(root, needle) { const l = root.findAll(n => n.type === 'label').find(l => textOf(l).includes(needle)); assert.ok(l, 'label: ' + needle); return l.findAllByType('input')[0] }
async function fillTask(r, logical) {
  await act(async () => {
    inputByLabel(r.root, '逻辑键 (logical').props.onChange({ target: { value: logical } })
    inputByLabel(r.root, '任务范围 (scope)').props.onChange({ target: { value: 'scope ' + logical } })
    inputByLabel(r.root, '基线 Commit SHA').props.onChange({ target: { value: 'b'.repeat(40) } })
  })
}
async function submit(r) { await act(async () => { formOf(r).props.onSubmit({ preventDefault() {} }); await Promise.resolve() }) }
async function closeDialog(r) { const b = r.root.findAll(n => n.props && n.props['aria-label'] === '关闭窗口')[0]; await act(async () => { b.props.onClick() }) }

test('R04 submitGoalForm: close and reopen the same-context Goal form; late old success cannot close the new instance', async () => {
  let resolveOld; let calls = 0
  const r = await mount({ onCreateGoal: () => { calls += 1; return new Promise(res => { resolveOld = res }) } })
  await act(async () => { buttonByText(r.root, '新建 Goal').props.onClick() })
  await act(async () => {
    inputByLabel(r.root, '目标 (objective)').props.onChange({ target: { value: 'Old Goal form' } })
    inputByLabel(r.root, '范围 (scope)').props.onChange({ target: { value: 'scope' } })
    inputByLabel(r.root, '约束 (constraints)').props.onChange({ target: { value: 'constraints' } })
    r.root.findAllByType('textarea')[0].props.onChange({ target: { value: 'criterion' } })
  })
  await submit(r)
  await closeDialog(r)
  await act(async () => { buttonByText(r.root, '新建 Goal').props.onClick() })
  await act(async () => {
    inputByLabel(r.root, '目标 (objective)').props.onChange({ target: { value: 'New same-context Goal form' } })
    inputByLabel(r.root, '范围 (scope)').props.onChange({ target: { value: 'scope' } })
    inputByLabel(r.root, '约束 (constraints)').props.onChange({ target: { value: 'constraints' } })
    r.root.findAllByType('textarea')[0].props.onChange({ target: { value: 'criterion' } })
  })
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(r), 'late old success must not close the reopened Goal form')
  assert.equal(inputByLabel(r.root, '目标 (objective)').props.value, 'New same-context Goal form')
  assert.equal(calls, 1)
  await submit(r)
  assert.equal(calls, 2, 'new current form can still submit')
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.equal(formOf(r), undefined, 'new current form closes normally after the stale operation')
  await act(async () => { r.unmount() })
})

test('R04 submitTaskForm: close and reopen the same-context Task form; late old success cannot close it', async () => {
  let resolveOld; let calls = 0
  const r = await mount({ onCreateTask: () => { calls += 1; return new Promise(res => { resolveOld = res }) } })
  await act(async () => { buttonByText(r.root, '登记 Task').props.onClick() })
  await fillTask(r, 'task-old')
  await submit(r)
  assert.equal(calls, 1)
  await closeDialog(r)
  await act(async () => { buttonByText(r.root, '登记 Task').props.onClick() })
  await fillTask(r, 'task-new')
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(r), 'late old Task success must not close the reopened Task form')
  assert.equal(inputByLabel(r.root, '逻辑键 (logical').props.value, 'task-new')
  assert.equal(calls, 1)
  await submit(r)
  assert.equal(calls, 2, 'new current form can still submit')
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.equal(formOf(r), undefined, 'new current form closes normally after the stale operation')
  await act(async () => { r.unmount() })
})

test('R04 submitDependForm: close and reopen the same-context dependency form; late old success cannot close it', async () => {
  let resolveOld; let calls = 0
  const r = await mount({ selectedTaskId: 10, taskInspect, onAddDependency: () => { calls += 1; return new Promise(res => { resolveOld = res }) } })
  await act(async () => { buttonByText(r.root, '添加依赖').props.onClick() })
  await act(async () => { inputByLabel(r.root, '前置依赖 Task ID').props.onChange({ target: { value: '11' } }) })
  await submit(r)
  assert.equal(calls, 1)
  await closeDialog(r)
  await act(async () => { buttonByText(r.root, '添加依赖').props.onClick() })
  await act(async () => { inputByLabel(r.root, '前置依赖 Task ID').props.onChange({ target: { value: '12' } }) })
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(r), 'late old dependency success must not close the reopened dependency form')
  assert.equal(inputByLabel(r.root, '前置依赖 Task ID').props.value, '12')
  assert.equal(calls, 1)
  await submit(r)
  assert.equal(calls, 2, 'new current form can still submit')
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.equal(formOf(r), undefined, 'new current form closes normally after the stale operation')
  await act(async () => { r.unmount() })
})

test('R10 Goal switch: changing Goal/context while a Goal form is pending invalidates it and late completion cannot close the new Goal form', async () => {
  let resolveOld
  const r = await mount({ onCreateGoal: () => new Promise(res => { resolveOld = res }) })
  await act(async () => { buttonByText(r.root, '新建 Goal').props.onClick() })
  await act(async () => {
    inputByLabel(r.root, '目标 (objective)').props.onChange({ target: { value: 'Before Goal switch' } })
    inputByLabel(r.root, '范围 (scope)').props.onChange({ target: { value: 'scope' } })
    inputByLabel(r.root, '约束 (constraints)').props.onChange({ target: { value: 'constraints' } })
    r.root.findAllByType('textarea')[0].props.onChange({ target: { value: 'criterion' } })
  })
  await submit(r)
  await update(r, { selectedGoalId: 2, contextKey: 'P1:2' })
  assert.equal(formOf(r), undefined, 'Goal selection change invalidates the old form')
  await act(async () => { buttonByText(r.root, '修订 Goal').props.onClick() })
  assert.equal(inputByLabel(r.root, '目标 (objective)').props.value, 'Goal 2 objective', 'edit state comes from the newly selected Goal')
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(r), 'late old success must not close the new Goal form')
  assert.equal(inputByLabel(r.root, '目标 (objective)').props.value, 'Goal 2 objective', 'new selection/edit state is not overwritten')
  await act(async () => { r.unmount() })
})

test('R10 Task switch: changing Task/context while a Goal form is pending invalidates it; late completion cannot pollute the new Task context', async () => {
  let resolveOld
  const r = await mount({ onCreateGoal: () => new Promise(res => { resolveOld = res }) })
  await act(async () => { buttonByText(r.root, '新建 Goal').props.onClick() })
  await act(async () => {
    inputByLabel(r.root, '目标 (objective)').props.onChange({ target: { value: 'Before Task switch' } })
    inputByLabel(r.root, '范围 (scope)').props.onChange({ target: { value: 'scope' } })
    inputByLabel(r.root, '约束 (constraints)').props.onChange({ target: { value: 'constraints' } })
    r.root.findAllByType('textarea')[0].props.onChange({ target: { value: 'criterion' } })
  })
  await submit(r)
  await update(r, { selectedTaskId: 10, taskInspect, contextKey: 'P1:2' })
  assert.equal(formOf(r), undefined, 'Task selection change invalidates the old form')
  assert.equal(r.root.findAll(n => n.type === 'button' && n.props['aria-pressed'] === true && textOf(n).includes('task-a')).length, 1, 'new Task selection remains selected')
  await act(async () => { buttonByText(r.root, '新建 Goal').props.onClick() })
  await act(async () => { inputByLabel(r.root, '目标 (objective)').props.onChange({ target: { value: 'New edit after Task switch' } }) })
  await act(async () => { resolveOld(outcomeOk); await Promise.resolve() })
  assert.ok(formOf(r), 'late old success must not close the new form after Task switch')
  assert.equal(inputByLabel(r.root, '目标 (objective)').props.value, 'New edit after Task switch')
  assert.equal(r.root.findAll(n => n.type === 'button' && n.props['aria-pressed'] === true && textOf(n).includes('task-a')).length, 1, 'Task selection is not overwritten')
  await act(async () => { r.unmount() })
})
