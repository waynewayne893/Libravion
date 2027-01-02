// Wave B / INT-03: PublicationSummary 3-state + localFileCount + citations, Energy 4-state alerts, and Constellation MethodLibrary wrapper.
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

const { Inspector } = await loadDesktopModule('/src/universe/Inspector.tsx')
const { SharedContext } = await loadDesktopModule('/src/universe/SharedContext.tsx')
const { EnergyCard, evaluateSlotSignal } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
const { Constellation } = await loadDesktopModule('/src/universe/Constellation.tsx')
after(closeComponentServer)

const SAMPLE_PUB_SUMMARY = {
  projectId: 12,
  visibility: 'project',
  sourceState: 'accepted',
  count: 1,
  supersededCount: 1,
  withdrawnCount: 1,
  truncated: false,
  canWithdraw: true,
  items: [
    { entryId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', version: 3, state: 'current' },
    { entryId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', version: 2, state: 'superseded' },
    { entryId: 'cccccccccccccccccccccccccccccccc', version: 1, state: 'withdrawn' },
  ],
}

function makeSpace() {
  return {
    id: 'space-int03',
    projectId: 12,
    name: 'INT-03 空间',
    planets: [
      { id: 'p1', agent: 'codex', name: '分析节点', role: 'executor', goal: '输出报告', sessionId: null, nodeId: 'n1', x: 0, y: 0 },
    ],
    routes: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    workflow: { projectId: 12, flowId: 31 },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    archived: false,
  }
}

test('INT-03: Inspector renders 3-state PublicationSummary, localFileCount, delivery digest, and multi-Agent citationSources', () => {
  const space = makeSpace()
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Inspector, {
      runtime: {
        document: { version: 1, spaces: [space], activeSpaceId: space.id, counters: { space: 1, planet: 1, route: 0 } },
        selectedPlanetId: 'p1',
        selectedRouteId: null,
        past: [],
        future: [],
      },
      space,
      projectId: 12,
      statuses: { p1: 'done' },
      routeStatuses: {},
      nodes: {
        p1: {
          id: 'n1',
          agent: 'codex',
          title: '分析节点',
          kind: 'agent',
          state: 'done',
          detail: '已完成',
          sessionId: 's1',
          attempt: 2,
          publicationSummary: SAMPLE_PUB_SUMMARY,
          localFileCount: 2,
          citationSources: [
            { sourceId: 'n0', sourceAttempt: 1 },
            { sourceId: 'n2', sourceAttempt: 1 },
          ],
          delivery: {
            sourceId: 'n0',
            sourceAttempt: 1,
            files: [{ name: 'evidence.csv', bytes: 2048, sha256: 'deadbeef1234567890' }],
          },
        },
      },
      flows: [],
      choices: [],
      details: {
        p1: {
          inputs: [],
          outputs: [{ id: 'result', label: '核验结论正文', kind: 'result' }],
          events: [],
          allowed: [],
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
    }))
  })
  try {
    const excerpt = renderer.root.findByProps({ 'aria-label': '成果摘录与核验' })
    const content = textOf(excerpt)
    assert.ok(content.includes('来源已验收'))
    assert.ok(content.includes('当前 1'))
    assert.ok(content.includes('已修订 1'))
    assert.ok(content.includes('已撤回 1'))
    assert.ok(content.includes('可撤回'))
    assert.ok(content.includes('本地文件核验 · 2 份'))
    assert.ok(content.includes('evidence.csv'))
    assert.ok(content.includes('deadbeef12'))
    assert.ok(content.includes('n0（第 1 次）'))
    assert.ok(content.includes('n2（第 1 次）'))
    assert.equal(content.includes('权限/撤回状态：宿主未报告'), false)
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-03: SharedContext renders 3-state publication records with localFileCount and citations', () => {
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(SharedContext, {
      context: { entries: [], note: null },
      publications: [
        {
          nodeTitle: '分析节点',
          summary: SAMPLE_PUB_SUMMARY,
          localFileCount: 3,
          citationSources: [{ sourceId: 'n0', sourceAttempt: 2 }],
        },
      ],
    }))
  })
  try {
    const panel = renderer.root.findByProps({ 'aria-label': '摘录状态与核验' })
    const content = textOf(panel)
    assert.ok(content.includes('分析节点'))
    assert.ok(content.includes('当前 1'))
    assert.ok(content.includes('已修订 1'))
    assert.ok(content.includes('已撤回 1'))
    assert.ok(content.includes('可撤回'))
    assert.ok(content.includes('本地文件核验 3 份'))
    assert.ok(content.includes('n0（第 2 次）'))
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-03: evaluateSlotSignal and EnergyCard expose 4-state signal and explicit stale/unbound warnings', () => {
  const now = 1700000000000
  const baseSlot = { agent: 'codex', ready: true, models: ['gpt-6'], stoppable: 0, resume: 'thread', runtimeId: 'rt-1', catalogEpoch: 1 }

  const avail = evaluateSlotSignal({
    ...baseSlot,
    samples: [{ group: 'Codex 订阅', sampledAt: now - 1000, expires: now + 60000, allowed: true, windows: [{ name: '5h', remaining: 80, reset: null }] }],
  }, now)
  assert.equal(avail.code, 'available')
  assert.equal(avail.warning, null)

  const stale = evaluateSlotSignal({
    ...baseSlot,
    samples: [{ group: 'Codex 订阅', sampledAt: now - 60000, expires: now - 1000, allowed: true, windows: [{ name: '5h', remaining: 80, reset: null }] }],
  }, now)
  assert.equal(stale.code, 'stale')
  assert.ok(stale.warning?.includes('过期'))

  const restricted = evaluateSlotSignal({
    ...baseSlot,
    samples: [{ group: 'Codex 订阅', sampledAt: now - 1000, expires: now + 60000, allowed: false, windows: [{ name: '5h', remaining: 0, reset: null }] }],
  }, now)
  assert.equal(restricted.code, 'restricted')
  assert.ok(restricted.warning?.includes('受限'))

  const unbound = evaluateSlotSignal({ ...baseSlot, ready: false, runtimeId: null, samples: [] }, now)
  assert.equal(unbound.code, 'unknown')
  assert.ok(unbound.warning?.includes('未绑定作用域'))

  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(EnergyCard, {
      agent: null,
      quota: { label: 'Codex 订阅', state: '读数过期或时钟异常' },
      slots: [{ ...baseSlot, ready: false, runtimeId: null, samples: [] }],
    }))
  })
  try {
    const content = textOf(renderer.root)
    assert.ok(content.includes('额度读数已过期或时钟异常'))
    assert.ok(content.includes('未绑定作用域或运行时未就绪'))
  } finally {
    act(() => renderer.unmount())
  }
})

test('INT-03: Constellation wraps MethodLibrary as 协作模板（Constellation） with privacy declaration', () => {
  const space = makeSpace()
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Constellation, {
      space,
      templates: [],
      projectId: 12,
      onApplyMethodProposal() {},
      onOpenWorkflowId() {},
      onSaveTemplate() {},
      onDeleteTemplate() {},
      onCreateFromTemplate() {},
      onReplaceWithTemplate() {},
      onImport() {},
      onExport: () => '',
      onSaveProposal() {},
      onCopyTemplate() {},
    }))
  })
  try {
    const lib = renderer.root.findByProps({ 'aria-label': '协作模板库' })
    const content = textOf(lib)
    assert.ok(content.includes('协作模板（Constellation）'))
    assert.ok(content.includes('不继承原项目私人文件与凭证'))
    assert.ok(content.includes('独立重选 Agent、原生模型与推理强度'))
    assert.ok(content.includes('星座方法库'))
  } finally {
    act(() => renderer.unmount())
  }
})
