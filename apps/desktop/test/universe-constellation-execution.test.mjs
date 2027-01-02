// A plan of instances and relations, edited by a human, and handed over.
//
// The ghost on the canvas is a picture of the plan: it follows every edit
// the human makes. The plan itself is never written into the space, and
// nothing is stored before the host is there.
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

async function render(Component, props) {
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(Component, props))
  })
  return root.root
}

function props(extra = {}) {
  return {
    space: space(),
    templates: [],
    onSaveTemplate: () => {},
    onDeleteTemplate: () => {},
    onCreateFromTemplate: () => {},
    onReplaceWithTemplate: () => {},
    onImport: () => {},
    onExport: () => '',
    onSaveProposal: () => {},
    onCopyTemplate: () => {},
    ...extra,
  }
}

// Reads the sample plan the panel offers.
async function readSample(root) {
  const sample = root.findAll(
    (node) => node.type === 'button' && node.props.children === '填入示例',
  )[0]
  await act(async () => {
    sample.props.onClick()
  })
  const area = root.findAll(
    (node) => node.type === 'textarea' && node.props['aria-label'] === 'Agent 方案',
  )[0]
  await act(async () => {
    area.props.onChange({ target: { value: area.props.value } })
  })
  const read = root.findAll(
    (node) => node.type === 'button' && node.props.children === '读取方案',
  )[0]
  await act(async () => {
    read.props.onClick()
  })
}

test('the plan is edited and the space is never written', async () => {
  const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
  const { ghostDrawing } = await loadDesktopModule('/src/universe/spatial.ts')
  const before = JSON.stringify(space())
  let reported = null
  let saved = 0
  const root = await render(Constellation, props({
    onProposalChange: (proposal) => { reported = proposal },
    onSaveProposal: () => { saved += 1 },
  }))
  await readSample(root)
  assert.ok(reported, 'the plan is reported to the canvas')

  // The human moves one instance to another agent.
  const agent = root.findAll(
    (node) => node.type === 'select' && node.props['aria-label'] === 'Agent',
  )[0]
  await act(async () => {
    agent.props.onChange({ target: { value: 'grok-build' } })
  })
  assert.equal(reported.planets[0].agent, 'grok-build', 'the plan carries the agent the human chose')
  const drawing = ghostDrawing(reported)
  assert.equal(drawing.pods[0].agent, 'grok-build', 'the ghost on the canvas shows the same agent')

  // The human adds a dependency edge between two instances.
  const from = root.findAll(
    (node) => node.type === 'select' && node.props['aria-label'] === '依赖起点',
  )[0]
  const to = root.findAll(
    (node) => node.type === 'select' && node.props['aria-label'] === '依赖终点',
  )[0]
  await act(async () => {
    from.props.onChange({ target: { value: reported.planets[0].key } })
    to.props.onChange({ target: { value: reported.planets[1].key } })
  })
  const add = root.findAll(
    (node) => node.type === 'button' && node.props.children === '添加依赖边',
  )[0]
  await act(async () => {
    add.props.onClick()
  })
  const edges = reported.routes.filter(
    (route) => route.kind === 'dependency' &&
      route.sourceKey === reported.planets[0].key && route.targetKey === reported.planets[1].key,
  )
  assert.equal(edges.length, 2, 'the sample edge and the one the human added are both there')
  assert.equal(
    reported.routes.filter((route) => route.key.startsWith('edge-')).length,
    1,
    'the edge the human added is in the plan',
  )
  assert.equal(ghostDrawing(reported).links.length, reported.routes.length, 'the ghost draws the same edges')
  assert.equal(saved, 0, 'nothing was saved while the plan was being edited')
  assert.equal(JSON.stringify(space()), before, 'the space was not written')
})

test('without the host the method entry is disabled and nothing is stored', async () => {
  const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
  let saved = 0
  const root = await render(Constellation, props({ onSaveProposal: () => { saved += 1 } }))
  const method = root.findAll(
    (node) => node.type === 'button' && node.props.children === '保存为可复用方法',
  )[0]
  assert.ok(method, 'the panel offers to save the shape as a method')
  assert.equal(method.props.disabled, true, 'the entry is disabled without the host')
  assert.equal(
    method.props.title,
    '当前模式仅预览结构，连接工作流宿主后可执行/保存',
    'the reason says the host is missing',
  )
  await act(async () => {
    method.props.onClick()
  })
  assert.equal(saved, 0, 'nothing was written to the local store')
})

test('a field the host did not declare says so', async () => {
  const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
  const { textOf } = await import('./componentHarness.mjs')
  const root = await render(Constellation, props())
  await readSample(root)
  const text = textOf(root)
  assert.match(text, /验收：宿主未声明/, 'the acceptance the host did not declare says so')
  assert.match(text, /回退：宿主未声明/, 'the backup the host did not name says so')
  assert.match(text, /能量：宿主未声明/, 'the energy the host did not declare says so')
})

// Reads a plan the test writes itself.
async function readPlan(root, json) {
  const area = root.findAll(
    (node) => node.type === 'textarea' && node.props['aria-label'] === 'Agent 方案',
  )[0]
  await act(async () => {
    area.props.onChange({ target: { value: json } })
  })
  const read = root.findAll(
    (node) => node.type === 'button' && node.props.children === '读取方案',
  )[0]
  await act(async () => {
    read.props.onClick()
  })
}

test('a malformed requirement is read as no requirement', async () => {
  const { parseConstellationProposal } = await loadDesktopModule('/src/universe/templates.ts')
  const parsed = parseConstellationProposal({
    name: '方案',
    planets: [
      { key: 'p1', agent: 'codex', name: '一', energy: { complexity: 'enormous', preference: 'balanced' } },
      { key: 'p2', agent: 'codex', name: '二', energy: { complexity: 'complex', preference: 'planning', candidate: { agent: 'codex', model: 'gpt' } } },
      { key: 'p3', agent: 'codex', name: '三', energy: { complexity: 'complex', preference: 'balanced', candidate: { agent: 'nobody', model: 'gpt' } } },
    ],
    routes: [],
  })
  assert.ok(parsed.proposal, 'the plan was read')
  assert.equal(parsed.proposal.planets[0].energy, undefined, 'a malformed requirement is no requirement')
  assert.deepEqual(
    parsed.proposal.planets[1].energy,
    { complexity: 'complex', preference: 'planning', candidate: { agent: 'codex', model: 'gpt' } },
    'a well formed requirement is kept as the host declared it',
  )
  assert.deepEqual(
    parsed.proposal.planets[2].energy,
    { complexity: 'complex', preference: 'balanced' },
    'a candidate of an unknown agent is dropped, the rest of the requirement stays',
  )
})

test('an explicit no backup is not the same as no answer', async () => {
  const { parseConstellationProposal } = await loadDesktopModule('/src/universe/templates.ts')
  const parsed = parseConstellationProposal({
    name: '方案',
    planets: [
      { key: 'p1', agent: 'codex', name: '一', fallback: null },
      { key: 'p2', agent: 'codex', name: '二' },
    ],
    routes: [],
  })
  assert.ok(parsed.proposal, 'the plan was read')
  assert.ok('fallback' in parsed.proposal.planets[0], 'the host said there is no backup')
  assert.equal(parsed.proposal.planets[0].fallback, null, 'the no backup is kept as a no backup')
  assert.equal(
    'fallback' in parsed.proposal.planets[1],
    false,
    'the instance the host said nothing about stays undeclared',
  )
})

test('the panel tells an undeclared backup from a declared none', async () => {
  const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
  const { textOf } = await import('./componentHarness.mjs')
  const root = await render(Constellation, props())
  await readPlan(root, JSON.stringify({
    name: '方案',
    planets: [
      { key: 'p1', agent: 'codex', name: '一', fallback: null },
      { key: 'p2', agent: 'codex', name: '二' },
    ],
    routes: [],
  }))
  const text = textOf(root)
  assert.match(text, /回退：宿主声明无回退/, 'the host said there is no backup')
  assert.match(text, /回退：宿主未声明/, 'the host said nothing about the other one')
})

test('the constraints of the plan are shown before it is used', async () => {
  const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
  const { textOf } = await import('./componentHarness.mjs')
  const root = await render(Constellation, props())
  await readSample(root)
  const text = textOf(root)
  assert.match(text, /约束与前提 · 3 实例 · 0 人工门禁/, 'the plan says how many instances and gates it has')
  assert.match(text, /验收标准：0 \/ 3/, 'the fields the host did not declare are counted as such')
  assert.match(text, /能量要求：0 \/ 3/, 'the energy the host did not declare is counted as such')
  assert.match(text, /回退策略：0 \/ 3/, 'the backup the host did not name is counted as such')
})
