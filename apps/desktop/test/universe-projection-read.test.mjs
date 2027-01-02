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

test('a budget in the core s own shape still shows only what the view reads', async () => {
  // The core s ProjectBudget carries projectId, revision, updatedAt and
  // stamp. The view reads a subset, so the extra fields are ignored: the
  // capsule says the rounds and the parallelism and nothing more.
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
        budget: {
          projectId: 1,
          revision: 6,
          updatedAt: 1767000000000,
          stamp: 'stamp-1',
          limits: { maxAgentTurns: 2, parallel: 1 },
          usedAgentTurns: 2,
          outstanding: 1,
          unknown: 0,
          blocked: null,
        },
      },
    },
    routeStatuses: {},
    context: null,
  })
  const text = textOf(root)
  assert.match(text, /轮次 2\/2 · 并发 1/, 'the capsule reads the rounds out of the core s shape')
  assert.doesNotMatch(text, /stamp-1/, 'the capsule does not show the bookkeeping the view does not read')
})

test('a node that says it has no energy is not overruled by the details', async () => {
  // The host said the node carries no evidence. The details may still hold
  // some, but the view must not show it: the host was explicit.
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
        energy: null,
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
  assert.doesNotMatch(textOf(root), /轮次预算/, 'the details do not overrule the node')
})

test('the energy frame the core sends shows the slots and says the rest is unreported', async () => {
  // The core s EnergyFrame is project scoped: projectId and slots. The
  // card shows the five products; the rows the frame does not carry have
  // nothing to show, so they say the host did not report them. That is the
  // honest result, not a defect to repair.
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
        energy: {
          projectId: 1,
          slots: [
            {
              agent: 'codex',
              ready: true,
              models: ['gpt-5'],
              stoppable: 1,
              resume: 'thread',
              runtimeId: 'runtime-1',
              catalogEpoch: 3,
              samples: [],
            },
            {
              agent: 'antigravity',
              ready: false,
              models: [],
              stoppable: null,
              resume: null,
              runtimeId: null,
              catalogEpoch: null,
              samples: [],
            },
          ],
        },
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
  const text = textOf(root)
  assert.match(text, /已连接/, 'a product the host says is ready says so')
  assert.match(text, /未就绪/, 'a product the host says is not ready says so')
  assert.match(text, /额度来源宿主未报告/, 'the rows the frame does not carry say the host did not report them')
  assert.match(text, /额度状态未知/, 'the quota the frame does not carry is unknown, not invented')
})
// The command centre shows the compute in its own tab: the tasks come
// first. The tests that read the evidence open that tab first.
async function openEnergyTab(root) {
  const tab = root.findAll(
    (node) => node.type === 'button' && node.props.children === '算力',
  )[0]
  assert.ok(tab, 'the command centre has a tab for the compute')
  await act(async () => {
    tab.props.onClick()
  })
}

test('the command center reads the evidence the host put on the node', async () => {
  // The command center can only read the node: that is where the core
  // projects the frame of the compute. When the node carries it, the
  // card fills itself with the products it reported.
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
        energy: {
          projectId: 1,
          slots: [
            {
              agent: 'codex',
              ready: true,
              models: ['gpt-6.3-astra'],
              stoppable: 1,
              resume: 'thread',
            },
          ],
        },
      },
    },
    routeStatuses: {},
    context: null,
  })
  await openEnergyTab(root)
  const text = textOf(root)
  assert.match(text, /算力证据/, 'the card is there')
  assert.match(text, /已连接/, 'the product the host says is ready says so')
})

test('the cockpit prefers the evidence on the node over the details', async () => {
  // Both places carry evidence. The node is the one the core projects
  // onto, so it wins; the details stay the fallback for a host that
  // reports the compute per instance.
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
        energy: { model: 'node-model' },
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
        energy: { model: 'detail-model' },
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
  const text = textOf(root)
  assert.match(text, /node-model/, 'the evidence of the node is the one that is shown')
  assert.doesNotMatch(text, /detail-model/, 'the details do not overrule the node')
})

test('the quota windows of the core own shape are read out of windows', async () => {
  // The core s Sample carries its quota windows inside windows[]. The view
  // reads them there: a flat sample would hide every window and every
  // reading would say "unknown".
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
        energy: {
          projectId: 1,
          slots: [
            {
              agent: 'codex',
              ready: true,
              models: ['gpt-6.3-astra'],
              stoppable: 1,
              resume: 'thread',
              runtimeId: 'runtime-1',
              catalogEpoch: 3,
              samples: [
                {
                  group: 'Codex 订阅',
                  sampledAt: 1767000000000,
                  expires: 1767600000000,
                  allowed: true,
                  windows: [{ name: '5 小时窗口', remaining: 62, reset: 1767600000000 }],
                },
              ],
            },
          ],
        },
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
  const text = textOf(root)
  assert.match(text, /5 小时窗口/, 'the window keeps the name the host gave it')
  assert.match(text, /剩余 62%/, 'the window shows what is left')
  assert.match(text, /有可用额度证据/, 'the group says what the host measured')
})

test('a quota group that carries no window says the host did not report one', async () => {
  // The host reported the group but no window in it. The view must not
  // invent a reading, and must not count a missing one as zero.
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
        energy: {
          projectId: 1,
          slots: [
            {
              agent: 'codex',
              ready: true,
              models: ['gpt-6.3-astra'],
              stoppable: 1,
              resume: 'thread',
              samples: [
                {
                  group: 'Codex 订阅',
                  sampledAt: 1767000000000,
                  expires: 1767600000000,
                  allowed: true,
                },
              ],
            },
          ],
        },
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
  const text = textOf(root)
  assert.match(text, /窗口宿主未报告/, 'a group without windows says so')
  assert.doesNotMatch(text, /剩余 0%/, 'a missing window is not a zero reading')
})

test('the candidates keep the order the host ranked them', async () => {
  // The core ranks the handover candidates itself: usable quota evidence
  // first, then the model a human marked, then the primary and backup
  // order. The view reads the order it was given and never re-ranks it.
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
        energy: {
          candidates: [
            { agent: 'codex', model: 'gpt-6.3-astra', checked: true, matches: true },
            { agent: 'antigravity', model: 'gemini-4-neon', checked: false, matches: false },
          ],
        },
      },
    },
    routeStatuses: {},
    context: null,
  })
  await openEnergyTab(root)
  const text = textOf(root)
  assert.match(text, /主选 · Codex/, 'the first candidate is the primary one')
  assert.match(text, /备用 · Antigravity/, 'the rest are backups')
  assert.ok(
    text.indexOf('主选 · Codex') < text.indexOf('备用 · Antigravity'),
    'the order the host gave is the order on screen',
  )
})
