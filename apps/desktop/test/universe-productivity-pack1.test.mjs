// Task Pack 1: the real projection reaches the view.
//
// The core line hands over what it knows: how many excerpts a node published,
// the follow-up a human may still take, the routes of a run, what the node
// asked for, the budget of the project and the frame of the compute. The
// view reads those fields as they come and says "the host did not report it"
// when they are missing — never a number of its own.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
  getElementById() { return null },
}

after(closeComponentServer)

function space() {
  return {
    id: 'space-1',
    projectId: 1,
    name: '测试空间',
    planets: [{
      id: 'planet-1',
      agent: 'codex',
      name: '资料取证',
      role: 'coordinator',
      sessionId: null,
      nodeId: 'node-1',
    }],
    routes: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    workflow: { projectId: 1, flowId: 1 },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    archived: false,
  }
}

const SPEC = {
  id: 'node-1',
  title: '资料取证',
  kind: 'agent',
  agent: 'codex',
  role: 'coordinator',
  fallback: null,
  dependsOn: [],
  goal: '整理公开来源',
  context: '',
  acceptance: '三份来源',
  priority: 0,
  links: [],
  energy: {
    complexity: 'standard',
    preference: 'balanced',
    candidate: { agent: 'codex', model: 'gpt-6.3-astra' },
  },
}

const RUN = {
  id: 'node-1',
  state: 'submitted',
  detail: '',
  attempt: 1,
  result: '三份来源已核对',
  evidence: ['note-1'],
  sessionId: null,
  requestId: 'req-1',
  allowed: ['accept', 'reject'],
  publicationCount: 3,
  followUp: { sourceId: 'node-0', auditors: ['codex'] },
  routes: [{
    agent: 'codex',
    protocol: 'acp',
    replies: 1,
    failures: 0,
    active: 0,
    unknown: 0,
    preferred: true,
    meanMs: 1200,
    blocked: null,
  }],
}

function flow(overrides = {}) {
  return {
    id: 1,
    projectId: 1,
    revision: 6,
    name: '测试流程',
    state: 'active',
    updatedAt: 0,
    unavailable: false,
    definition: {
      name: '测试流程',
      goal: '收口',
      nodes: [SPEC],
      policy: {
        parallel: 1,
        maxAgentTurns: 4,
        maxRetries: 1,
        ttlMinutes: 10,
        maxDepth: 2,
        delegation: false,
      },
    },
    nodes: [RUN],
    events: [],
    usedAgentTurns: 1,
    expiresAt: null,
    controls: [],
    ...overrides,
  }
}

test('the node projection carries the numbers the host reported', async () => {
  const { projectFlow } = await loadDesktopModule('/src/universe/adapters/workflowProjection.ts')
  const projection = projectFlow(flow(), space())
  const node = projection.nodes['planet-1']
  assert.ok(node, 'the instance the host reported has a node')
  assert.equal(node.publicationCount, 3, 'the excerpts the host published come through')
  assert.deepEqual(node.followUp, RUN.followUp, 'the follow-up a human may take comes through')
  assert.deepEqual(node.routes, RUN.routes, 'the routes of the run come through')
  assert.deepEqual(node.requirement, SPEC.energy, 'what the node asked for comes through')
  assert.equal(node.state, 'submitted', 'the node keeps the state the host reported')
})

test('a node the host reported nothing about carries no numbers', async () => {
  const { projectFlow } = await loadDesktopModule('/src/universe/adapters/workflowProjection.ts')
  const bare = { ...RUN }
  delete bare.publicationCount
  delete bare.followUp
  delete bare.routes
  const projection = projectFlow(flow({ nodes: [bare] }), space())
  const node = projection.nodes['planet-1']
  assert.equal(node.publicationCount, undefined, 'a field the host did not report stays absent')
  assert.equal(node.followUp, undefined, 'the follow-up stays absent')
  assert.equal(node.routes, undefined, 'the routes stay absent')
  assert.equal(node.requirement, SPEC.energy, 'the node spec is still read')
})

test('the projection carries the budget of the project', async () => {
  const { view } = await loadDesktopModule('/src/universe/adapters/hostWorkflow.ts')
  const budget = {
    projectId: 1,
    revision: 6,
    updatedAt: 1767000000000,
    stamp: 'stamp-1',
    limits: { maxAgentTurns: 2, parallel: 1 },
    usedAgentTurns: 2,
    outstanding: 1,
    unknown: 0,
    blocked: '已达并发上限',
  }
  const projection = view(space(), { flow: flow({ projectBudget: budget }), note: null, context: null })
  assert.deepEqual(projection.projectBudget, budget, 'the budget of the project comes through')
})

test('a host that cannot report the budget says so', async () => {
  const { view } = await loadDesktopModule('/src/universe/adapters/hostWorkflow.ts')
  const budget = view(space(), {
    flow: flow({ budgetUnavailable: true }),
    note: null,
    context: null,
  })
  assert.equal(budget.projectBudget, undefined, 'no budget is reported')
  assert.match(String(budget.note), /预算/, 'the panel says the budget could not be read')
  const requirements = view(space(), {
    flow: flow({ requirementsUnavailable: true }),
    note: null,
    context: null,
  })
  assert.match(String(requirements.note), /要求/, 'the panel says the requirements could not be read')
})

test('the current run and the history are told apart', async () => {
  const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
  const root = await render(Inspector, {
    runtime: {
      document: { version: 1, spaces: [space()], activeSpaceId: 'space-1', counters: { space: 1, planet: 1, route: 0 } },
      selectedPlanetId: null,
      selectedRouteId: null,
      past: [],
      future: [],
    },
    space: space(),
    projectId: 1,
    statuses: {},
    routeStatuses: {},
    nodes: {},
    flows: [
      { id: 1, name: '当前运行', state: 'active', revision: 6, unavailable: false },
      { id: 2, name: '历史运行', state: 'done', revision: 3, unavailable: false },
    ],
    choices: [],
    onBindNode: () => {},
    details: {},
    controls: [],
    onBindWorkflow: () => {},
    onRenamePlanet: () => {},
    onSetRole: () => {},
    onSetGoal: () => {},
    onSetWorkingDirectory: () => {},
    onRemovePlanet: () => {},
    onRemoveRoute: () => {},
  })
  const text = textOf(root)
  assert.match(text, /当前运行/, 'the running one is in the current group')
  assert.match(text, /历史运行/, 'the finished one is in the history group')
  const groups = root.findAll((node) => node.type === 'optgroup')
  assert.equal(groups.length, 2, 'the two groups of the picker')
  assert.equal(groups[0].props.label, '当前运行', 'the current run comes first')
  assert.equal(groups[1].props.label, '历史运行', 'the history comes second')
})

test('the publish action speaks Chinese', async () => {
  const { nodeActionLabels } = await loadDesktopModule('/src/universe/adapters/workflow.ts')
  assert.equal(nodeActionLabels.publish, '发布摘录', 'the action is not left in English')
  for (const [action, label] of Object.entries(nodeActionLabels)) {
    assert.notEqual(label, action, 'no action keeps its English name: ' + action)
  }
})

test('the energy of the project is read from the frame the host read', async () => {
  const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
  const root = await render(CommandCenter, {
    space: space(),
    statuses: { 'planet-1': 'running' },
    nodes: {},
    routeStatuses: {},
    context: null,
    projectEnergy: {
      projectId: 1,
      slots: [{
        agent: 'codex',
        ready: true,
        models: ['gpt-6.3-astra'],
        stoppable: 1,
        resume: 'thread',
        samples: [{
          group: 'Codex 订阅',
          sampledAt: 1767000000000,
          expires: 1767600000000,
          allowed: true,
          windows: [{ name: '5 小时窗口', remaining: 62, reset: 1767600000000 }],
        }],
      }],
    },
  })
  const tab = root.findAll((node) => node.type === 'button' && node.props.children === '算力')[0]
  assert.ok(tab, 'the command centre has a tab for the compute')
  await act(async () => {
    tab.props.onClick()
  })
  const text = textOf(root)
  assert.match(text, /5 小时窗口/, 'the quota window of the host is shown')
  assert.match(text, /剩余 62%/, 'the window shows what is left')
})

test('a host that reported no frame says so', async () => {
  const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
  const root = await render(CommandCenter, {
    space: space(),
    statuses: { 'planet-1': 'running' },
    nodes: {},
    routeStatuses: {},
    context: null,
  })
  const tab = root.findAll((node) => node.type === 'button' && node.props.children === '算力')[0]
  await act(async () => {
    tab.props.onClick()
  })
  assert.match(textOf(root), /宿主没有报告算力证据/, 'the panel says the host reported nothing')
})

test('an instance without evidence says the host measured nothing', async () => {
  // The folded line is always there: with evidence it names what the host
  // measured, without it it says that nothing was measured. The first
  // screen never fills with rows the host did not report.
  const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
  const props = {
    runtime: {
      document: { version: 1, spaces: [space()], activeSpaceId: 'space-1', counters: { space: 1, planet: 1, route: 0 } },
      selectedPlanetId: 'planet-1',
      selectedRouteId: null,
      past: [],
      future: [],
    },
    space: space(),
    projectId: 1,
    statuses: { 'planet-1': 'running' },
    routeStatuses: {},
    nodes: {},
    flows: [],
    choices: [],
    onBindNode: () => {},
    details: { 'planet-1': { inputs: [], outputs: [], events: [], allowed: [] } },
    controls: [],
    onBindWorkflow: () => {},
    onRenamePlanet: () => {},
    onSetRole: () => {},
    onSetGoal: () => {},
    onSetWorkingDirectory: () => {},
    onRemovePlanet: () => {},
    onRemoveRoute: () => {},
  }
  const root = await render(Inspector, props)
  const text = textOf(root)
  assert.match(text, /算力 · 暂无观测/, 'the folded line says the host measured nothing')
  assert.match(text, /执行追溯/, 'the trace is folded into a line of its own')
})

async function render(Component, props) {
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(Component, props))
  })
  return root.root
}
