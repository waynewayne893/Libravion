// The Universe view degrades to read-only when the host offers no way to act.
//
// The core's contract gives Track C this duty — "缺回调时降级只读" — and
// nothing in the browser gates exercises it: the sample pages always wire
// the host callbacks, so the degraded path had neither a screenshot nor a
// test. This renders the cockpit and the command centre without them and
// checks that every action is disabled and says why.
//
// The node actions live in the panel of a selected instance, the run
// controls in the panel of the space itself, and the goal submission in
// the command centre, so the three are read from three renders.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, buttonByText, textOf } from './componentHarness.mjs'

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

const NO_HOST = '宿主没有提供这个操作的接口。'
const NO_TARGET = '宿主没有提供提交目标的接口，这句话不会被发送，也不会派发任何任务。'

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

function inspectorProps(overrides = {}) {
  const { runtime: runtimeOverrides = {}, ...rest } = overrides
  return {
    runtime: runtime(runtimeOverrides),
    space: space(),
    projectId: 1,
    statuses: { 'planet-1': 'submitted' },
    routeStatuses: {},
    nodes: {
      'planet-1': {
        agent: 'codex',
        id: 'node-1',
        title: '资料取证',
        kind: 'agent',
        state: 'submitted',
        detail: '',
        sessionId: null,
      },
    },
    flows: [],
    choices: [],
    onBindNode: () => {},
    details: {
      'planet-1': { inputs: [], outputs: [], events: [], allowed: ['accept', 'reject'] },
    },
    controls: ['pause', 'stop'],
    onBindWorkflow: () => {},
    onRenamePlanet: () => {},
    onSetRole: () => {},
    onSetGoal: () => {},
    onSetWorkingDirectory: () => {},
    onRemovePlanet: () => {},
    onRemoveRoute: () => {},
    ...rest,
  }
}

async function render(Component, props) {
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(Component, props))
  })
  return root.root
}

async function renderInspector(overrides = {}) {
  const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
  return render(Inspector, inspectorProps(overrides))
}

test('without a host callback the node actions are disabled and say why', async () => {
  const root = await renderInspector()
  for (const label of ['接受结果', '驳回']) {
    const button = buttonByText(root, label)
    assert.equal(button.props.disabled, true, label + ' is disabled without the host')
    assert.equal(button.props.title, NO_HOST, label + ' says why it is disabled')
  }
})

test('without a host callback the reconciliation is not offered', async () => {
  const root = await renderInspector({
    statuses: { 'planet-1': 'unknown' },
    details: {
      'planet-1': { inputs: [], outputs: [], events: [], allowed: ['reconcile'] },
    },
  })
  const button = buttonByText(root, '核实对账')
  assert.equal(button.props.disabled, true, 'the reconciliation is disabled without the host')
  assert.equal(button.props.title, NO_HOST, 'the reconciliation says why it is disabled')
})

test('without a host callback the run controls are disabled and say why', async () => {
  const root = await renderInspector({ runtime: { selectedPlanetId: null } })
  for (const label of ['暂停', '停止']) {
    const button = buttonByText(root, label)
    assert.equal(button.props.disabled, true, label + ' is disabled without the host')
    assert.equal(button.props.title, NO_HOST, label + ' says why it is disabled')
  }
})

test('with a host callback every action is offered again', async () => {
  const host = { onRequestAction: () => {}, onRequestControl: () => {} }
  const withInstance = await renderInspector(host)
  for (const label of ['接受结果', '驳回']) {
    assert.notEqual(
      buttonByText(withInstance, label).props.disabled,
      true,
      label + ' is offered when the host is there',
    )
  }
  const withoutInstance = await renderInspector({ ...host, runtime: { selectedPlanetId: null } })
  for (const label of ['暂停', '停止']) {
    assert.notEqual(
      buttonByText(withoutInstance, label).props.disabled,
      true,
      label + ' is offered when the host is there',
    )
  }
})

const withSession = {
  'planet-1': {
    agent: 'codex',
    id: 'node-1',
    title: '资料取证',
    kind: 'agent',
    state: 'submitted',
    detail: '',
    sessionId: 'demo-session-1',
  },
}

test('a node the host never reported does not say the host closed it', async () => {
  const root = await renderInspector({ statuses: { 'planet-1': 'running' }, details: {} })
  assert.match(
    textOf(root),
    /宿主没有报告这个节点/,
    'the panel says the node was not reported, not that it was closed',
  )
})

test('a node the host reported without actions says the host allowed none', async () => {
  const root = await renderInspector({
    statuses: { 'planet-1': 'running' },
    details: {
      'planet-1': { inputs: [], outputs: [], events: [], allowed: [] },
    },
  })
  assert.match(textOf(root), /宿主没有开放这个节点的操作/)
})

test('a session with no entry point says there is no entry point', async () => {
  const root = await renderInspector({ nodes: withSession })
  const button = buttonByText(root, '打开会话')
  assert.equal(button.props.disabled, true, 'the session cannot be opened')
  assert.equal(
    button.props.title,
    '宿主还没有提供打开这个会话的入口。',
    'the reason does not blame the session for a missing entry point',
  )
})

test('a session the host cannot match says so', async () => {
  const root = await renderInspector({ nodes: withSession, sessionAction: () => undefined })
  const button = buttonByText(root, '打开会话')
  assert.equal(button.props.disabled, true, 'the session cannot be opened')
  assert.equal(button.props.title, '当前项目中没有可唯一匹配的会话。')
})

test('a session the host can open is offered', async () => {
  const root = await renderInspector({ nodes: withSession, sessionAction: () => () => {} })
  const button = buttonByText(root, '打开会话')
  assert.notEqual(button.props.disabled, true, 'the session can be opened')
  assert.equal(button.props.title, undefined)
})

test('without a host callback the goal is not sent, and it says so', async () => {
  const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
  const root = await render(CommandCenter, {
    space: space(),
    statuses: { 'planet-1': 'submitted' },
    nodes: {},
    routeStatuses: {},
    context: null,
  })
  const button = buttonByText(root, '提交给宿主')
  assert.equal(button.props.disabled, true, 'the goal cannot be sent without the host')
  assert.equal(button.props.title, '宿主没有提供提交目标的接口，这句话不会被发送。')
  assert.match(textOf(root), /宿主没有提供提交目标的接口/, 'the panel says the goal stays here')
})

test('with a host callback the goal may be sent', async () => {
  const { CommandCenter } = await loadDesktopModule('/src/universe/CommandCenter.tsx')
  const root = await render(CommandCenter, {
    space: space(),
    statuses: { 'planet-1': 'submitted' },
    nodes: {},
    routeStatuses: {},
    context: null,
    onProposeGoal: () => {},
  })
  const field = root.findAll(node => node.type === 'textarea')[0]
  await act(async () => {
    field.props.onChange({ target: { value: '把一份材料做成可复核的结论' } })
  })
  const button = buttonByText(root, '审阅本地方案')
  assert.notEqual(button.props.disabled, true, 'the goal may be handed over when the host is there')
  assert.doesNotMatch(textOf(root), /宿主没有提供提交目标的接口/, 'nothing says the goal is stuck')
})