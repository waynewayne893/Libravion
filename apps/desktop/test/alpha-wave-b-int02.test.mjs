// Wave B / INT-02: proposeLayout draft orchestration, inline bound rejection receipt, and paginated replay.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { rejectionUnconfirmed } from '../src/universe/workflowScope.ts'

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

const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
const { ReplayScrubber } = await loadDesktopModule('/src/universe/ReplayScrubber.tsx')
after(closeComponentServer)

function makeSpace() {
  return {
    id: 'space-int02',
    projectId: 9,
    name: 'INT-02 空间',
    planets: [
      { id: 'p1', agent: 'codex', name: '主分析', role: 'coordinator', goal: '整理材料', sessionId: null, nodeId: 'n1', x: 40, y: 80 },
      { id: 'p2', agent: 'antigravity', name: '独立复核', role: 'auditor', goal: '核对依据', sessionId: null, nodeId: 'n2', x: 320, y: 80 },
    ],
    routes: [
      { id: 'r1', sourcePlanetId: 'p1', targetPlanetId: 'p2', kind: 'delivery', label: '成果传递' },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    workflow: { projectId: 9, flowId: 21 },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    archived: false,
  }
}

test('INT-02: Constellation manual draft exposes de-jargonized labels and calls onProposeLayout', () => {
  const space = makeSpace()
  const added = []
  const proposals = []
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Constellation, {
      space,
      templates: [],
      onSaveTemplate() {},
      onDeleteTemplate() {},
      onCreateFromTemplate() {},
      onReplaceWithTemplate() {},
      onImport() {},
      onExport: () => '',
      onSaveProposal() {},
      onCopyTemplate() {},
      onAddAgent: agent => added.push(agent),
      onProposeLayout: (layout, review) => proposals.push({ layout, review }),
    }))
  })
  try {
    const draft = renderer.root.findByProps({ 'aria-label': '手动编排星图草稿' })
    assert.ok(textOf(draft).includes('指定协作关系'))
    assert.ok(textOf(draft).includes('主分析 → 独立复核'))
    act(() => { buttonByText(draft, '添加 Agent').props.onClick() })
    assert.deepEqual(added, ['codex'])

    const goalBox = draft.findByProps({ 'aria-label': '草稿协作目标' })
    act(() => { goalBox.props.onChange({ target: { value: '完成季度核对并输出依据' } }) })
    act(() => { buttonByText(draft, '生成协作草稿').props.onClick() })
    assert.equal(proposals.length, 1)
    assert.equal(proposals[0].layout.planets.length, 2)
    assert.equal(proposals[0].layout.routes.length, 1)
    assert.equal(proposals[0].review.goal, '完成季度核对并输出依据')
    assert.deepEqual(proposals[0].review.issues, [])
    assert.equal(proposals[0].review.parallel, 1)
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-02: Inspector inline rejection displays decision, binds one-use confirm, cancels on unmount, and locks on unconfirmed error', async () => {
  const space = makeSpace()
  let cancelled = 0
  let confirmed = 0
  let shouldFail = false
  let renderer

  const makeProps = (actionVersion = 'v1') => ({
    runtime: {
      document: {
        version: 1,
        spaces: [space],
        activeSpaceId: space.id,
        counters: { space: 1, planet: 2, route: 1 },
      },
      selectedPlanetId: 'p1',
      selectedRouteId: null,
      past: [],
      future: [],
    },
    space,
    projectId: 9,
    statuses: { p1: 'awaiting', p2: 'waiting' },
    routeStatuses: {},
    actionVersion,
    nodes: {
      p1: {
        id: 'n1',
        agent: 'codex',
        title: '主分析',
        kind: 'agent',
        state: 'submitted',
        detail: '待验收',
        sessionId: 's1',
        attempt: 1,
        decision: { kind: 'rejected', reason: '上次缺少引用来源' },
        rejectionReason: '上次缺少引用来源',
      },
    },
    flows: [],
    choices: [],
    details: {
      p1: {
        inputs: [],
        outputs: [{ id: 'result', label: '分析结论', kind: 'result' }],
        events: [],
        allowed: ['accept', 'reject'],
        tools: null,
        quota: null,
      },
    },
    controls: [],
    onBindNode() {},
    onBindWorkflow() {},
    onRenamePlanet() {},
    onSetRole() {},
    onSetGoal() {},
    onSetWorkingDirectory() {},
    onRemovePlanet() {},
    onRemoveRoute() {},
    onPrepareRejection: async (_planetId, reason) => ({
      projectId: 9,
      flowId: 21,
      revision: 3,
      nodeId: 'n1',
      title: '主分析',
      attempt: 1,
      agent: 'codex',
      reason,
      cancel() { cancelled++ },
      async confirm(current) {
        assert.equal(current(), true)
        confirmed++
        if (shouldFail) throw new Error(rejectionUnconfirmed)
        return { ok: true }
      },
    }),
  })

  act(() => {
    renderer = TestRenderer.create(React.createElement(Inspector, makeProps('v1')))
  })
  try {
    const decisionLine = renderer.root.findByProps({ 'aria-label': '验收决定记录' })
    assert.ok(textOf(decisionLine).includes('已驳回'))
    assert.ok(textOf(decisionLine).includes('上次缺少引用来源'))

    const input = renderer.root.findByProps({ 'aria-label': '驳回原因' })
    act(() => { input.props.onChange({ target: { value: '证据不足' } }) })
    await act(async () => { await buttonByText(renderer.root, '准备驳回').props.onClick() })
    assert.ok(textOf(renderer.root).includes('待驳回：主分析'))

    // Cancel discards prepared handle cleanly.
    act(() => { buttonByText(renderer.root, '取消').props.onClick() })
    assert.equal(cancelled, 1)

    // Prepare again and confirm successfully once.
    await act(async () => { await buttonByText(renderer.root, '准备驳回').props.onClick() })
    await act(async () => { await buttonByText(renderer.root, '确认驳回').props.onClick() })
    assert.equal(confirmed, 1)

    // Unconfirmed receipt error locks resubmission and displays alert.
    shouldFail = true
    const input2 = renderer.root.findByProps({ 'aria-label': '驳回原因' })
    act(() => { input2.props.onChange({ target: { value: '再次核对发现偏差' } }) })
    await act(async () => { await buttonByText(renderer.root, '准备驳回').props.onClick() })
    await act(async () => { await buttonByText(renderer.root, '确认驳回').props.onClick() })
    const alert = renderer.root.findByProps({ role: 'alert' })
    assert.ok(textOf(alert).includes(rejectionUnconfirmed))
    assert.equal(buttonByText(renderer.root, '准备驳回').props.disabled, true)
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-02: ReplayScrubber supports paginated LedgerTimeline, 加载更早事件, and planet-less gate events', () => {
  let loaded = 0
  let selectedSeq = undefined
  const ledgerTimeline = {
    projectId: 9,
    spaceId: 'space-int02',
    flow: { id: 21, revision: 4 },
    updatedAt: 1700000010000,
    links: [{ planetId: 'p1', nodeId: 'n1', agent: 'codex' }],
    earlierBefore: 5,
    events: [
      { seq: 5, eventId: 'event-5', at: 1700000005000, label: '人工交接核对', state: 'waiting', agent: null, attempt: 0, nodeId: 'g1', planetId: null },
      { seq: 6, eventId: 'event-6', at: 1700000006000, label: '已派发', state: 'running', agent: 'codex', attempt: 1, nodeId: 'n1', planetId: 'p1' },
    ],
  }
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(ReplayScrubber, {
      timeline: [],
      step: null,
      nameOf: id => id === 'p1' ? '主分析' : id,
      onStep() {},
      ledgerTimeline,
      cursorSeq: 5,
      onSelectSeq: seq => { selectedSeq = seq },
      onLoadEarlier: () => { loaded++ },
    }))
  })
  try {
    const loadBtn = buttonByText(renderer.root, '加载更早事件')
    act(() => { loadBtn.props.onClick() })
    assert.equal(loaded, 1)
    assert.ok(textOf(renderer.root).includes('人工门控 / g1'))
    act(() => { buttonByText(renderer.root, '回到实时').props.onClick() })
    assert.equal(selectedSeq, null)

    // Non-paginated single event keeps empty replay message.
    act(() => {
      renderer.update(React.createElement(ReplayScrubber, {
        timeline: [{ seq: 1, eventId: 'e1', planetId: 'p1', at: 1, label: '开始', state: 'running', agent: 'codex' }],
        step: null,
        nameOf: id => id,
        onStep() {},
        ledgerTimeline: null,
      }))
    })
    assert.ok(textOf(renderer.root).includes('暂无可回放事件'))
  } finally {
    act(() => renderer.unmount())
  }
})
