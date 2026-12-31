// The Universe view degrades to read-only when the host offers no way to act.
//
// The core's contract gives Track C this duty — "缺回调时降级只读" — and
// nothing in the browser gates exercises it: the sample pages always wire
// the host callbacks, so the degraded path has neither a screenshot nor a
// test. This renders the cockpit without them and checks that every action
// is disabled and says why.
//
// The node actions live in the panel of a selected instance; the run
// controls live in the panel of the space itself, so the two are read
// from two renders.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, buttonByText } from './componentHarness.mjs'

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

function props(overrides = {}) {
  const space = {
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
  return {
    runtime: {
      document: {
        version: 1,
        spaces: [space],
        activeSpaceId: 'space-1',
        counters: { space: 1, planet: 1, route: 0 },
      },
      selectedPlanetId: 'planet-1',
      selectedRouteId: null,
      past: [],
      future: [],
    },
    space,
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
    ...overrides,
  }
}

async function render(overrides = {}) {
  const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(Inspector, props(overrides)))
  })
  return root.root
}

const nothingSelected = { runtime: { selectedPlanetId: null } }

test('without a host callback the node actions are disabled and say why', async () => {
  const root = await render()
  for (const label of ['接受结果', '驳回']) {
    const button = buttonByText(root, label)
    assert.equal(button.props.disabled, true, label + ' is disabled without the host')
    assert.equal(button.props.title, NO_HOST, label + ' says why it is disabled')
  }
})

test('without a host callback the run controls are disabled and say why', async () => {
  const root = await render({ ...nothingSelected, runtime: { selectedPlanetId: null } })
  for (const label of ['暂停', '停止']) {
    const button = buttonByText(root, label)
    assert.equal(button.props.disabled, true, label + ' is disabled without the host')
    assert.equal(button.props.title, NO_HOST, label + ' says why it is disabled')
  }
})

test('with a host callback every action is offered again', async () => {
  const host = { onRequestAction: () => {}, onRequestControl: () => {} }
  const withInstance = await render(host)
  for (const label of ['接受结果', '驳回']) {
    assert.notEqual(
      buttonByText(withInstance, label).props.disabled,
      true,
      label + ' is offered when the host is there',
    )
  }
  const withoutInstance = await render({ ...host, runtime: { selectedPlanetId: null } })
  for (const label of ['暂停', '停止']) {
    assert.notEqual(
      buttonByText(withoutInstance, label).props.disabled,
      true,
      label + ' is offered when the host is there',
    )
  }
})