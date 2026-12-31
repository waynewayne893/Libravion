// Where the view reads the host's projection.
//
// The wiring list tells the core line which fields to bring over, but a
// field name alone is not an interface: the budget is a flow-level value
// and the energy evidence is a project-level frame, while the view reads
// them from a node and from an instance's details.
//
// These tests pin the read paths the view commits to, so the core line
// knows where to put the data and the view cannot quietly drift away from
// what it asked for.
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

function runtime(overrides = {}) {
  const current = space()
  return {
    document: {
      version: 1,
      spaces: [current],
      activeSpaceId: 'space-1',
      counters: { space: 1, planet: 1, route: 0 },
    },
    selectedPlanetId: 'planet-1',
    selectedRouteId: null,
    past: [],
    future: [],
    ...overrides,
  }
}

const BUDGET = {
  limits: { maxAgentTurns: 2, parallel: 1 },
  usedAgentTurns: 2,
  outstanding: 1,
  unknown: 0,
  blocked: '已达并发上限',
}

async function render(Component, props) {
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(Component, props))
  })
  return root.root
}

test('the budget capsule reads the budget the host put on a node', async () => {
  const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
  const root = await render(CommandCenter, {
    space: space(),
    statuses: { 'planet-1': 'running' },
    nodes: {
      'planet-1': {
        agent: 'codex',
        id: 'node-1',
        title: '资料取证',
        kind: 'agent',
        state: 'running',
        detail: '',
        sessionId: null,
        budget: BUDGET,
      },
    },
    routeStatuses: {},
    context: null,
  })
  const text = textOf(root)
  assert.match(text, /轮次 2\/2 · 并发 1/, 'the capsule says the rounds and the parallelism')
  assert.match(text, /已达项目预算或并发上限/, 'the capsule says the limit was reached')
})

test('the energy card reads the evidence the host put on the instance', async () => {
  const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
  const root = await render(Inspector, {
    runtime: runtime(),
    space: space(),
    projectId: 1,
    statuses: { 'planet-1': 'running' },
    routeStatuses: {},
    nodes: {
      'planet-1': {
        agent: 'codex',
        id: 'node-1',
        title: '资料取证',
        kind: 'agent',
        state: 'running',
        detail: '',
        sessionId: null,
      },
    },
    flows: [],
    choices: [],
    onBindNode: () => {},
    details: {
      'planet-1': {
        inputs: [],
        outputs: [],
        events: [],
        allowed: [],
        energy: { budget: BUDGET },
      },
    },
    controls: [],
    onBindWorkflow: () => {},
    onRenamePlanet: () => {},
    onSetRole: () => {},
    onSetGoal: () => {},
    onSetWorkingDirectory: () => {},
    onRemovePlanet: () => {},
    onRemoveRoute: () => {},
  })
  assert.match(textOf(root), /轮次预算/, 'the card shows the budget of the rounds')
  assert.match(textOf(root), /轮次 2\/2 · 并发 1/, 'the card says the rounds and the parallelism')
})