import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import { parsePolicyResponse, parseEvaluateResponse } from '../src/schedulerModel.ts'

const { ControlCenterNative } = await loadDesktopModule('/src/ControlCenterNative.tsx')
const { createActivityState } = await loadDesktopModule('/src/runtime.ts')
after(closeComponentServer)

const activityState = createActivityState()
const noop = () => {}
const policySnapshot = parsePolicyResponse({
  schema: 1,
  data: {
    version: 2,
    policy: {
      agent: null,
      preferred: ['rt-b'],
      forbidden: ['rt-paused'],
      reserve: { shared: 1 },
      min_complexity: { 'rt-a': 4 },
      max_micros: 100000,
      prefer_by_capability: { ui: ['agy'] },
    },
  },
})
assert.ok(policySnapshot)

const decision = parseEvaluateResponse({
  schema: 1,
  data: {
    schema: 1,
    policy_version: 2,
    blocked: true,
    blockers: [],
    recommended: null,
    alternatives: [],
    rejected: [],
    intent: null,
    review: null,
    handover: null,
    automatic_dispatch: false,
  },
})
assert.ok(decision)

function obs(data, status = 'known', extra = {}) {
  return {
    scope: { projectId: 1, taskId: 5, poolId: null },
    selectionEpoch: 3,
    requestId: 7,
    status,
    data,
    error: null,
    missing: [],
    ...extra,
  }
}

const policyByState = {
  absent: obs(null),
  installed: obs(policySnapshot),
  loading: obs(null, 'loading'),
  not_loaded: obs(null, 'not_loaded'),
  error: obs(null, 'error', { error: 'policy query failed' }),
  unknown: obs(null, 'unknown', { error: 'policy unknown' }),
  partial: obs(null, 'partial', { missing: ['policy'], error: 'partial policy response' }),
  known_missing: obs(null, 'known', { missing: ['policy'] }),
}

function book(policyObservation, overrides = {}) {
  return {
    pools: obs([]),
    policy: policyObservation,
    quota: obs([]),
    agents: obs([]),
    decision: obs(decision),
    reservations: obs([]),
    usage: obs([]),
    inspect: obs({ head: null }),
    ...overrides,
  }
}

function propsFor(observations, overrides = {}) {
  return {
    observations,
    projectName: 'Project P',
    goals: [],
    selectedTaskId: 5,
    taskInspect: null,
    onSelectTaskId: noop,
    pools: [],
    selectedPoolId: null,
    onSelectPoolId: noop,
    quotaHistory: [],
    agents: [],
    policy: observations.policy.data,
    decision: observations.decision.data,
    reservations: [],
    usage: [],
    loading: false,
    errors: [],
    onRefresh: noop,
    onBackToWorkspace: noop,
    capabilityState: { status: 'blocked', capabilities: null, reason: 'test gate' },
    selectedProfile: 'chatOnly',
    adapter: { executable: null, warning: null, blocked: true },
    activityState,
    currentModelName: '',
    ...overrides,
  }
}

async function renderCC(observations, overrides = {}) {
  let renderer
  await act(async () => { renderer = TestRenderer.create(React.createElement(ControlCenterNative, propsFor(observations, overrides))) })
  return renderer
}
function byState(renderer) {
  const nodes = renderer.root.findAll(node => node.props && node.props['data-policy-state'] && typeof node.type === 'string')
  const top = nodes.find(node => String(node.props.className || '').includes('metric-card'))
  const section = nodes.find(node => String(node.props.className || '').includes('compact'))
  return { top, section, topText: textOf(top), sectionText: textOf(section) }
}

const stateExpect = {
  absent: { topB: '未安装', topHas: '已完成观测 (Known)', sectionHas: '未安装调度策略 (policy=null)', badge: 'Known' },
  installed: { topB: 'v2', topHas: 'scheduling_policy 已安装（Known）', sectionHas: '策略版本', badge: 'Known' },
  loading: { topB: 'Loading', topHas: '尚未完成观测', sectionHas: '尚未完成观测（Loading）', badge: 'Loading' },
  not_loaded: { topB: 'Not Loaded', topHas: '尚未完成观测', sectionHas: '尚未完成观测（Not Loaded）', badge: 'Not Loaded' },
  error: { topB: '查询失败或观测不完整', topHas: '不能推断策略缺失', sectionHas: '查询失败或观测不完整（Error）', badge: 'Error' },
  unknown: { topB: '查询失败或观测不完整', topHas: '不能推断策略缺失', sectionHas: '查询失败或观测不完整（Unknown）', badge: 'Unknown' },
  partial: { topB: '查询失败或观测不完整', topHas: '不能推断策略缺失', sectionHas: '查询失败或观测不完整（Partial', badge: 'Partial' },
  known_missing: { topB: '查询失败或观测不完整', topHas: 'missing: policy', sectionHas: '查询失败或观测不完整（Known', badge: 'Known' },
}

test('FIX-002 Policy states render consistently in top card and section 9; error states never assert uninstalled', async () => {
  for (const [key, expected] of Object.entries(stateExpect)) {
    const renderer = await renderCC(book(policyByState[key]))
    const v = byState(renderer)
    const full = textOf(renderer.root)
    assert.ok(v.top && v.section, `states nodes present for ${key}`)
    assert.ok(v.topText.includes(expected.topB), `${key}: top card should include ${expected.topB}: ${v.topText}`)
    assert.ok(v.topText.includes(expected.topHas), `${key}: top card detail: ${v.topText}`)
    assert.ok(v.sectionText.includes(expected.sectionHas), `${key}: section 9: ${v.sectionText}`)
    assert.ok(full.includes('Policy: ' + expected.badge), `${key}: observation status badge shows ${expected.badge}`)
    if (key === 'error' || key === 'unknown' || key === 'partial' || key === 'known_missing' || key === 'loading' || key === 'not_loaded') {
      assert.equal(v.topText.includes('未安装'), false, `${key}: top card must not assert uninstalled`)
      assert.equal(v.sectionText.includes('未安装'), false, `${key}: section 9 must not assert uninstalled`)
    }
    if (key === 'loading' || key === 'not_loaded' || key === 'error' || key === 'unknown' || key === 'partial' || key === 'known_missing') {
      assert.equal(full.includes('完整观测 (Known)'), false, `${key}: incomplete must not claim complete observation`)
    }
    await act(async () => { renderer.unmount() })
  }
})

test('FIX-002 Known policy=null is complete and installed policy shows version/content', async () => {
  const absent = await renderCC(book(policyByState.absent))
  assert.ok(textOf(absent.root).includes('完整观测 (Known)'), 'complete observation badge for Known policy=null')
  assert.ok(byState(absent).topText.includes('未安装'))
  assert.ok(byState(absent).sectionText.includes('未安装调度策略 (policy=null)'))
  await act(async () => { absent.unmount() })
  const installed = await renderCC(book(policyByState.installed))
  const v = byState(installed)
  assert.ok(v.topText.includes('v2'))
  assert.ok(v.sectionText.includes('策略版本'))
  assert.ok(textOf(installed.root).includes('rt-b'))
  await act(async () => { installed.unmount() })
})

test('FIX-002 policy observation wording is identical with and without a selected Task', async () => {
  for (const key of Object.keys(stateExpect)) {
    const withTask = await renderCC(book(policyByState[key]))
    const withoutTask = await renderCC(book(policyByState[key]), { selectedTaskId: null })
    assert.equal(byState(withTask).topText, byState(withoutTask).topText, `${key}: top policy card independent of Task selection`)
    assert.equal(byState(withTask).sectionText, byState(withoutTask).sectionText, `${key}: policy section independent of Task selection`)
    await act(async () => { withTask.unmount(); withoutTask.unmount() })
  }
})

test('FIX-002 default Planner prompt is derived from known-complete inputs only and shows incomplete boundaries', async () => {
  const complete = await renderCC(book(policyByState.absent))
  let full = textOf(complete.root)
  assert.ok(full.includes('默认 Planner 空状态 / 待配置原因：'))
  assert.ok(full.includes('尚未安装调度策略（policy=null）'), 'Known null policy may contribute the uninstalled reason')
  await act(async () => { complete.unmount() })

  const agentsLoading = await renderCC(book(policyByState.absent, { agents: obs(null, 'loading') }))
  full = textOf(agentsLoading.root)
  assert.ok(full.includes('默认 Planner 空状态'), 'prompt remains explicit when an input is incomplete')
  assert.ok(full.includes('观测未完成'), 'incomplete inputs are called out')
  assert.ok(full.includes('Agents（Loading）'), 'names the incomplete input')
  assert.equal(full.includes('AgentRegistry 未登记运行节点'), false, 'must not infer empty registry while loading')
  await act(async () => { agentsLoading.unmount() })

  const poolsLoading = await renderCC(book(policyByState.absent, { pools: obs(null, 'loading') }))
  full = textOf(poolsLoading.root)
  assert.ok(full.includes('Resource Pools（Loading）'))
  assert.equal(full.includes('尚未配置任何 Resource Pool'), false, 'must not infer empty pools while loading')
  await act(async () => { poolsLoading.unmount() })

  const policyError = await renderCC(book(policyByState.error))
  full = textOf(policyError.root)
  assert.ok(full.includes('Policy（Error）'), 'incomplete Policy named in prompt')
  assert.equal(full.includes('尚未安装调度策略（policy=null）'), false, 'policy error cannot create uninstalled-reason text')
  await act(async () => { policyError.unmount() })
})

test('FIX-002 occupancy zero requires complete reservations/evaluate/inspect even in the rendered ControlCenter', async () => {
  const cases = [
    ['error', { reservations: obs(null, 'error', { error: 'reservations failed' }) }],
    ['missing', { reservations: obs([], 'known', { missing: ['reservations'] }) }],
    ['partial', { reservations: obs([], 'partial', { missing: ['some rows'] }) }],
  ]
  for (const [name, override] of cases) {
    const renderer = await renderCC(book(policyByState.installed, override))
    const full = textOf(renderer.root)
    assert.equal(full.includes('0 个执行实例'), false, `${name}: incomplete occupancy must not render deterministic zero`)
    assert.ok(full.includes('观测未完成') || full.includes('UNKNOWN'), `${name}: remains explicitly unknown`)
    await act(async () => { renderer.unmount() })
  }
})

const notLoaded = () => obs(null, 'not_loaded')

test('P01 Fresh workspace: Known policy=null with task-scoped observations Not Loaded explicitly says uninstalled and keeps the Planner reason', async () => {
  const fresh = book(policyByState.absent, { quota: notLoaded(), agents: notLoaded(), decision: notLoaded(), reservations: notLoaded(), usage: notLoaded(), inspect: notLoaded() })
  const r = await renderCC(fresh, { projectName: '', selectedTaskId: null })
  const text = textOf(r.root)
  assert.ok(text.includes('未选择项目（独立会话）'), 'fresh no-project workspace')
  assert.ok(byState(r).topText.includes('未安装'), 'top card explicitly says uninstalled')
  assert.ok(byState(r).topText.includes('已完成观测 (Known)'), 'top card marks the policy result complete')
  assert.ok(byState(r).sectionText.includes('未安装调度策略 (policy=null)'), 'section 9 says uninstalled')
  assert.ok(text.includes('Policy: Known'), 'observation status list shows policy Known')
  assert.ok(text.includes('观测未完整'), 'overall completeness still incomplete because task observations are Not Loaded')
  assert.ok(text.includes('默认 Planner 空状态'), 'default Planner prompt remains visible from known facts')
  assert.ok(text.includes('尚未安装调度策略（policy=null）'), 'Planner prompt includes the known-null policy reason')
  await act(async () => { r.unmount() })
})

test('P02 selected Task with Known policy=null: policy observation is complete and the evaluation stays blocked', async () => {
  const r = await renderCC(book(policyByState.absent))
  const text = textOf(r.root)
  assert.ok(text.includes('完整观测 (Known)'), 'selected Task view reports complete observations')
  assert.ok(byState(r).topText.includes('未安装'))
  assert.ok(text.includes('评估受阻 (blocked)'), 'the evaluation remains blocked with a known-uninstalled policy')
  assert.ok(text.includes('仅 Task #5'), 'a selected Task is present in the evaluation context')
  await act(async () => { r.unmount() })
})

test('P09 Policy query Error then success: the policy area recovers to the installed content and completes again', async () => {
  const r = await renderCC(book(policyByState.error))
  assert.ok(byState(r).topText.includes('查询失败或观测不完整'))
  assert.equal(byState(r).topText.includes('v2'), false)
  await act(async () => { r.update(React.createElement(ControlCenterNative, propsFor(book(policyByState.installed)))) })
  const v = byState(r)
  assert.ok(v.topText.includes('v2'), 'successful re-query shows policy version')
  assert.ok(v.topText.includes('scheduling_policy 已安装（Known）'))
  assert.equal(v.topText.includes('查询失败'), false, 'old error wording is removed after recovery')
  assert.ok(v.sectionText.includes('策略版本'), 'section 9 recovers to policy content')
  assert.ok(textOf(r.root).includes('完整观测 (Known)'), 'overall completeness recovers')
  await act(async () => { r.unmount() })
})

test('P10 Known policy=null plus missing occupancy observation: section 10 never shows deterministic zero', async () => {
  const r = await renderCC(book(policyByState.absent, { reservations: obs([], 'known', { missing: ['reservations'] }) }))
  const full = textOf(r.root)
  assert.ok(byState(r).topText.includes('未安装'), 'policy itself remains a complete known-null observation')
  assert.ok(full.includes('10. UNKNOWN 占用与移交门禁'), 'section 10 is present')
  assert.equal(full.includes('0 个执行实例'), false, 'missing occupancy rows cannot imply zero occupancy')
  assert.equal(full.includes('完整观测 (Known)'), false, 'overall observation is not complete when occupancy is missing')
  assert.ok(full.includes('观测未完成') || full.includes('观测未完整'))
  await act(async () => { r.unmount() })
})
