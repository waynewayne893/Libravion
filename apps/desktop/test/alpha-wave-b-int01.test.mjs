// Wave B / INT-01: projectProductivity observation layer, independent Human Gate, anomalies, and takeover recovery.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { view } from '../src/universe/adapters/hostWorkflow.ts'

globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
globalThis.requestAnimationFrame = cb => setTimeout(cb, 0)
globalThis.cancelAnimationFrame = id => clearTimeout(id)
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
  getElementById() { return null },
  querySelector() { return null },
  querySelectorAll() { return [] },
}

const { UniverseView } = await loadDesktopModule('/src/universe/Universe.tsx')
const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
after(closeComponentServer)

function makeSpace() {
  return {
    id: 'space-int01',
    projectId: 7,
    name: 'INT-01 空间',
    planets: [
      {
        id: 'planet-1',
        agent: 'codex',
        name: 'Codex 主任务',
        role: 'coordinator',
        sessionId: null,
        nodeId: 'n1',
        position: { x: 100, y: 100 },
      },
    ],
    routes: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    workflow: { projectId: 7, flowId: 11 },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    archived: false,
  }
}

function makeFlow(overrides = {}) {
  return {
    id: 11,
    projectId: 7,
    revision: 3,
    updatedAt: 1700000001000,
    name: '核对流程',
    state: 'paused',
    suspended: false,
    executionUnavailable: false,
    publicationsUnavailable: false,
    budgetUnavailable: false,
    requirementsUnavailable: false,
    controls: ['resume', 'stop'],
    definition: {
      name: '核对流程',
      goal: '核对结果',
      policy: { maxAgentTurns: 4, parallel: 1, requireHumanBeforeDispatch: true },
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '草拟分析',
          role: 'coordinator',
          agent: 'codex',
          goal: '产出分析',
          acceptance: '给出依据',
          dependsOn: [],
          links: [],
          projectNotes: [],
        },
        {
          id: 'g1',
          kind: 'human',
          title: '人工交接核对',
          role: null,
          agent: null,
          goal: '核对后交接',
          acceptance: '确认无误',
          dependsOn: ['n1'],
          links: [],
          projectNotes: [],
        },
      ],
    },
    nodes: [
      {
        id: 'n1',
        state: 'failed',
        attempt: 1,
        detail: '需要人工核对',
        sessionId: 'sess-1',
        requestId: 'req-1',
        result: '',
        evidence: [],
        allowed: ['retry', 'assign'],
        execution: {
          protocol: 'codex-app-server',
          runtimeId: 'rt-1',
          instanceId: 'inst-1',
          phase: 'failed',
          attemptOutcome: 'done',
          model: 'gpt-6',
        },
      },
      {
        id: 'g1',
        state: 'waiting',
        attempt: 0,
        detail: '等待人工核对',
        sessionId: null,
        requestId: null,
        result: '',
        evidence: [],
        allowed: ['complete'],
      },
    ],
    events: [
      { seq: 1, time: 1700000000000, nodeId: 'n1', label: '执行失败', state: 'failed', agent: 'codex', attempt: 1 },
    ],
    ...overrides,
  }
}

test('INT-01: hostWorkflow.view projects through projectProductivity with independent gates and anomalies', () => {
  const space = makeSpace()
  const flow = makeFlow({
    executionUnavailable: true,
    publicationsUnavailable: true,
  })
  const projection = view(space, { flow, note: null, context: null })

  assert.equal(projection.gates?.length, 1)
  assert.equal(projection.gates?.[0]?.id, 'g1')
  assert.equal(projection.gates?.[0]?.kind, 'human')
  assert.ok(projection.issues?.includes('执行身份暂时无法核对。'))
  assert.ok(projection.issues?.includes('摘录记录暂时无法核对。'))
  assert.ok(projection.timeline)
})

test('INT-01: continuedFrom strips old planet binding while preserving Human Gate evidence', () => {
  const space = makeSpace()
  space.planets[0].nodeId = 'g1'
  const flow = makeFlow({
    nodes: [
      makeFlow().nodes[0],
      {
        ...makeFlow().nodes[1],
        continuedFrom: { agent: 'codex', attempt: 1, sessionId: 'sess-1' },
      },
    ],
  })
  const projection = view(space, { flow, note: null, context: null })
  assert.equal(projection.nodes?.['planet-1'], undefined)
  assert.equal(projection.planets['planet-1'], 'unlinked')
  assert.equal(projection.gates?.length, 1)
  assert.ok(projection.gates?.[0]?.continuedFrom)
})

test('INT-01: UniverseView renders independent Human Gate strip and anomaly alerts', async () => {
  const space = makeSpace()
  const flow = makeFlow({ executionUnavailable: true, publicationsUnavailable: true })
  const projected = view(space, { flow, note: null, context: null })
  let opened = 0
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(UniverseView, {
      projectId: 7,
      projectName: '测试项目',
      document: {
        version: 1,
        spaces: [space],
        activeSpaceId: space.id,
        counters: { space: 1, planet: 1, route: 0 },
      },
      adapter: {
        project: async () => projected,
      },
      onOpenWorkflow: () => { opened++ },
    }))
  })
  try {
    const issueStrip = renderer.root.findByProps({ 'aria-label': '工作流异常告警' })
    assert.ok(textOf(issueStrip).includes('执行身份暂时无法核对。'))
    assert.ok(textOf(issueStrip).includes('摘录记录暂时无法核对。'))

    const gateStrip = renderer.root.findByProps({ 'aria-label': '人工门控' })
    assert.ok(textOf(gateStrip).includes('人工交接核对'))
    const gateBtn = gateStrip.findByType('button')
    act(() => { gateBtn.props.onClick() })
    assert.equal(opened, 1)
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-01: CommandCenter shows independent Human Gates and anomalies separately from Agent planets', () => {
  const space = makeSpace()
  const projected = view(space, { flow: makeFlow({ executionUnavailable: true }), note: null, context: null })
  let opened = 0
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(CommandCenter, {
      space,
      statuses: projected.planets,
      nodes: projected.nodes,
      routeStatuses: projected.routes,
      gates: projected.gates,
      issues: projected.issues,
      context: null,
      onOpenWorkflow: () => { opened++ },
    }))
  })
  try {
    const issueSection = renderer.root.findByProps({ 'aria-label': '异常告警' })
    assert.ok(textOf(issueSection).includes('执行身份暂时无法核对。'))
    const gateSection = renderer.root.findByProps({ 'aria-label': '独立人工门控' })
    assert.ok(textOf(gateSection).includes('人工交接核对'))
    act(() => { buttonByText(gateSection, '打开门控核对').props.onClick() })
    assert.equal(opened, 1)
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-01: Inspector offers takeover and single-step recovery when node supports canTakeOver or assign/retry', () => {
  const space = makeSpace()
  const projected = view(space, { flow: makeFlow(), note: null, context: null })
  const nodeWithTakeOver = {
    ...projected.nodes['planet-1'],
    canTakeOver: true,
  }
  const calls = []
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Inspector, {
      runtime: {
        document: {
          version: 1,
          spaces: [space],
          activeSpaceId: space.id,
          counters: { space: 1, planet: 1, route: 0 },
        },
        selectedPlanetId: 'planet-1',
        selectedRouteId: null,
        past: [],
        future: [],
      },
      space,
      projectId: 7,
      statuses: { 'planet-1': 'failed' },
      routeStatuses: {},
      nodes: { 'planet-1': nodeWithTakeOver },
      flows: [],
      choices: projected.choices,
      details: projected.details,
      controls: [],
      onBindNode() {},
      onBindWorkflow() {},
      onRenamePlanet() {},
      onSetRole() {},
      onSetGoal() {},
      onSetWorkingDirectory() {},
      onRemovePlanet() {},
      onRemoveRoute() {},
      onTakeOverNode: planetId => calls.push(['takeOver', planetId]),
      onRequestAction: (planetId, action) => calls.push(['action', planetId, action]),
    }))
  })
  try {
    const recovery = renderer.root.findByProps({ 'aria-label': '异常接棒与单步恢复' })
    act(() => { buttonByText(recovery, '人工接管继续').props.onClick() })
    act(() => { buttonByText(recovery, '确认').props.onClick() })
    act(() => { buttonByText(recovery, '选择其他 Agent 接棒').props.onClick() })
    assert.deepEqual(calls, [
      ['takeOver', 'planet-1'],
      ['action', 'planet-1', 'assign'],
    ])
  } finally {
    act(() => renderer.unmount())
  }
})
