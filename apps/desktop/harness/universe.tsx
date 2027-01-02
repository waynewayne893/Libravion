// Dev-only entry for the Universe surface. It mounts the real component on
// synthetic data, so the space can be exercised without a host, a project or
// an account. Not referenced by index.html.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { productAgentIds, productForDisplay } from '../src/productAgents'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import { createFixtureAdapter } from '../src/universe/adapters/fixture'
import { routeStatusFromPlanetStatus } from '../src/universe/adapters/workflow'
import type { PlanetStatus } from '../src/universe/model'
import type { UniverseAdapter } from '../src/universe/adapters/workflow'
import { UniverseView } from '../src/universe/Universe'
import {
  browserStorage,
  clearUniverse,
  saveUniverse,
  UNIVERSE_STORAGE_KEY,
} from '../src/universe/persistence'
import { CONSTELLATION_KEY } from '../src/universe/templates'
import type { Space, UniverseDocument } from '../src/universe/model'
import type { Agent } from '../src/workflow/contract'
import type { NodeChoice } from '../src/universe/adapters/workflowProjection'

const baseAdapter = createFixtureAdapter()

// The workflow nodes an instance may be bound to. The host offers them in
// the real adapter; the sample offers the same shape, so the binding
// dropdown reads the way it reads in the product: one agent node per
// instance, plus a human node and an approval that every instance may be
// bound to, because they name no agent.
function demoChoices(space: Space): NodeChoice[] {
  const choices: NodeChoice[] = space.planets
    .filter((planet) => planet.nodeId)
    .map((planet) => ({
      id: planet.nodeId!,
      title: planet.name,
      agent: productForDisplay(planet.agent) as Agent,
      kind: 'agent' as const,
    }))
  choices.push({ id: 'node-human-1', title: '人工复核', agent: null, kind: 'human' })
  choices.push({ id: 'node-approval-1', title: '成果验收', agent: null, kind: 'approval' })
  return choices
}

// The sample pages report a synthetic observation, so the host callbacks are
// wired exactly as they are in the product: an action opens the task panel,
// it never fabricates a run. The page itself says that it is synthetic.
function withObservation(adapter: UniverseAdapter): UniverseAdapter {
  return {
    ...adapter,
    async project(space, projectId, refresh) {
      const projection = await adapter.project(space, projectId, refresh)
      const observed = space.workflow
        ? {
            id: space.workflow.flowId,
            projectId: space.workflow.projectId,
            revision: 6,
            state: 'active' as const,
            watch: true,
          }
        : undefined
      return { ...projection, mode: 'live' as const, note: null, observed, choices: demoChoices(space) }
    },
  }
}

// The page can be opened in a state of attention: one instance waits for a
// human and one failed. The flag is in the address, so the sample and the
// state of attention are two views of the same space.
const attention = new URLSearchParams(window.location.search).get('attention') === '1'
const ATTENTION_STATES: Record<string, PlanetStatus> = {
  'planet-3': 'awaiting',
  'planet-4': 'failed',
}
const ATTENTION_EVENTS: Record<string, { label: string; state: string }> = {
  'planet-3': { label: '演示事件：复核结论等待人工确认', state: 'submitted' },
  'planet-4': { label: '演示事件：整合交付失败，等待重试', state: 'failed' },
}
// The sample can break an instance on demand, so the run that follows
// the space on its own can be seen doing its work. The flag sits outside
// the component, so every projection of the adapter reads it.
const fault = { broken: false }

const demoAdapter: UniverseAdapter = withObservation({
  ...baseAdapter,
  async project(space, projectId, refresh) {
    const projection = await baseAdapter.project(space, projectId, refresh)
    const planets = { ...projection.planets }
    const details = { ...projection.details }
    if (fault.broken) {
      const target = space.planets.find((item) => planets[item.id] !== 'failed')
      if (target) {
        planets[target.id] = 'failed'
        details[target.id] = {
          ...(details[target.id] ?? { inputs: [], outputs: [], events: [], allowed: [], tools: null, quota: null }),
          events: [
            {
              id: 'event-fault',
              at: 1767225600000,
              label: '演示事件：这一步失败了',
              state: 'failed',
              agent: target.agent,
            },
          ],
        }
      }
    }
    if (!attention) return { ...projection, planets, details }
    for (const [planetId, status] of Object.entries(ATTENTION_STATES)) {
      if (!(planetId in planets)) continue
      planets[planetId] = status
      const detail = details[planetId]
      const event = ATTENTION_EVENTS[planetId]
      const planet = space.planets.find((item) => item.id === planetId)
      if (!detail || !event || !planet) continue
      details[planetId] = {
        ...detail,
        events: [
          {
            id: 'event-attention',
            at: 0,
            label: event.label,
            state: event.state,
            agent: planet.agent,
          },
        ],
      }
    }
    const routes = { ...projection.routes }
    for (const route of space.routes) {
      routes[route.id] = routeStatusFromPlanetStatus(planets[route.targetPlanetId])
    }
    return { ...projection, planets, routes, details }
  },
})
// ---- the multi agent scenario -----------------------------------------
//
// The contract of the native multi agent core, in one small space: a result
// that waits for an acceptance, a run the host only registered, a result
// nobody can read yet and a finished delivery. Every field here is
// synthetic; it says what the view shows when the host reports the states
// and the identities of the contract.

const multiagent = new URLSearchParams(window.location.search).get('multiagent') === '1'

// A host that reported no node at all: the instance stays unknown and the
// view says so, instead of calling a run in flight.
const unreported = new URLSearchParams(window.location.search).get('unreported') === '1'

const MULTIAGENT_STATES: Record<string, string> = {
  'planet-1': 'submitted',
  'planet-2': 'running',
  'planet-3': 'unknown',
  'planet-4': 'done',
}

const MULTIAGENT_DETAILS: Record<string, Record<string, unknown>> = {
  'planet-1': {
    inputs: [
      { id: 'note-1', label: '笔记摘录 季度材料', kind: 'note' },
      { id: 'link-1', label: 'https://example.invalid/issue/7', kind: 'link' },
    ],
    outputs: [
      { id: 'result-1', label: '取证明细已整理：3 份来源、1 处口径冲突待裁决。', kind: 'result' },
      { id: 'evidence-1', label: 'worktree:sample', kind: 'evidence' },
    ],
    events: [
      {
        id: 'event-3',
        seq: 12,
        at: 1767000000000,
        label: '成果已提交，等待人工验收',
        state: 'submitted',
        agent: 'codex',
        evidence: ['worktree:sample'],
      },
    ],
    allowed: ['accept', 'reject', 'rework'],
  },
  'planet-2': {
    events: [
      {
        id: 'event-4',
        seq: 13,
        at: 1767000006000,
        label: '宿主已登记派发，等待原生确认',
        state: 'running',
        agent: 'antigravity',
      },
    ],
    allowed: ['stop'],
  },
  'planet-3': {
    events: [
      {
        id: 'event-5',
        seq: 14,
        at: 1767000012000,
        label: '回包未知，等待对账',
        state: 'unknown',
        agent: 'deepseek-harness',
      },
    ],
    allowed: ['reconcile', 'correct', 'complete'],
  },
  'planet-4': {
    // Another host reports the compute per instance instead of on the
    // node: the cockpit falls back to the details for this one.
    energy: { model: 'cursor-agent 兼容入口' },
    allowed: ['publish', 'revoke'],
    events: [
      {
        id: 'event-6',
        seq: 15,
        at: 1767000018000,
        label: '交付说明已生成',
        state: 'done',
        agent: 'grok-build',
      },
    ],
  },
}

// The identity of the run of every instance.
// The five products of the project, as the host read them: the frame of
// the project and the node of one instance carry the same slots.
const MULTIAGENT_SLOTS = [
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
        windows: [{ name: '5 小时窗口', remaining: 62, reset: 1767600000000 }],
      },
    ],
  },
  {
    agent: 'antigravity',
    ready: true,
    models: ['gemini-4-neon'],
    stoppable: 0,
    resume: 'acp',
    samples: [
      {
        group: 'Gemini Models',
        sampledAt: 1767000000000,
        expires: 1767600000000,
        allowed: null,
        windows: [{ name: '月度窗口', remaining: null, reset: null }],
      },
    ],
  },
  { agent: 'deepseek-harness', ready: false, models: [], stoppable: null, resume: null, samples: [] },
  { agent: 'grok-build', ready: true, models: ['cursor-agent'], stoppable: 2, resume: 'acp', samples: [] },
  { agent: 'minimax-code', ready: false, models: [], stoppable: null, resume: null, samples: [] },
]

// The budget of the project, as the host reports it: the rounds and the
// concurrency it allows, and the limit that is already reached.
const MULTIAGENT_BUDGET = {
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

const MULTIAGENT_NODES: Record<string, Record<string, unknown>> = {
  'planet-1': {
    attempt: 1,
    requestId: 'req-7f2a',
    branch: {
      routeId: 'route-1',
      options: [
        { id: 'fast', label: '快线复核' },
        { id: 'slow', label: '慢线复核', locked: true },
      ],
      lockedId: 'slow',
    },
  },
  'planet-2': {
    attempt: 1,
    requestId: 'req-9c11',
    budget: {
      limits: { maxAgentTurns: 2, parallel: 1 },
      usedAgentTurns: 2,
      outstanding: 1,
      unknown: 0,
      blocked: '已达并发上限',
      stalePreview: true,
    },
    execution: {
      instanceId: 'inst-2',
      runtimeId: 'fixture-acp',
      model: 'fixture-model',
      effort: null,
      catalogEpoch: null,
      protocol: 'acp',
      phase: 'dispatched',
      registeredAt: 1767000005000,
      settledAt: null,
    },
  },
  'planet-3': {
    attempt: 2,
    requestId: 'req-0b44',
    // The host registered the request but never confirmed the run.
    state: 'running',
    // The evidence of the compute, on the node. That is where the wiring
    // list says the core line will hang it: the command center can only
    // read the node. The details of another instance keep the fallback
    // path alive.
    energy: {
      model: 'deepseek-v4.1-flash',
      quota: {
        label: '周额度 62%',
        state: '紧张',
        source: 'native/quota 观测',
        observedAt: 1767000000000,
        resetAt: 1767600000000,
      },
      budget: {
        limits: { maxAgentTurns: 2, parallel: 1 },
        usedAgentTurns: 2,
        outstanding: 1,
        unknown: 0,
        stalePreview: true,
      },
      stats: { elapsedMs: 84200, accepted: 3, submitted: 1 },
      suggestion: { agent: 'codex', model: 'gpt-6.3-astra', checked: true, matches: true },
      // The candidates, in the order the host ranked them: the first one is
      // the primary, the rest are the backups. The view never re-ranks them.
      candidates: [
        { agent: 'codex', model: 'gpt-6.3-astra', checked: true, matches: true },
        { agent: 'antigravity', model: 'gemini-4-neon', checked: false, matches: false },
        { agent: 'grok-build', model: 'cursor-agent', checked: true, matches: false },
      ],
      slots: MULTIAGENT_SLOTS,
    },
    lock: { requestId: 'req-0b44', attempt: 2, since: 1767000012000, reason: '回包未到达' },
  },
  'planet-4': {
    attempt: 1,
    requestId: 'req-33ce',
    publication: {
      count: 2,
      entryId: 'note-7',
      version: 3,
      source: '资料取证',
      excerpt: '3 份来源已核对，口径冲突待裁决。',
    },
    publicationCount: 2,
  },
}

const multiagentAdapter: UniverseAdapter = withObservation({
  ...baseAdapter,
  async project(space, projectId, refresh) {
    const projection = await baseAdapter.project(space, projectId, refresh)
    const planets = { ...projection.planets }
    const details = { ...projection.details }
    const nodes = { ...projection.nodes }
    for (const planet of space.planets) {
      const state = MULTIAGENT_STATES[planet.id]
      if (!state) continue
      planets[planet.id] = state as unknown as PlanetStatus
      const detail = details[planet.id]
      if (detail) {
        details[planet.id] = {
          ...detail,
          ...(MULTIAGENT_DETAILS[planet.id] ?? {}),
        } as typeof detail
      }
      const node = nodes[planet.id]
      if (node) {
        nodes[planet.id] = {
          ...node,
          ...(MULTIAGENT_NODES[planet.id] ?? {}),
        } as typeof node
      }
    }
    // The host reported no node for this instance: the projection leaves it
    // unknown and the view must not call it a run in flight.
    if (unreported) delete nodes['planet-3']
    const routes = { ...projection.routes }
    for (const route of space.routes) {
      // The core projects a line that is not a real dependency of the
      // workflow as planned: it carries no run.
      routes[route.id] =
        route.kind === 'dependency'
          ? routeStatusFromPlanetStatus(planets[route.targetPlanetId])
          : 'planned'
    }
    // The shared excerpt of the project, with the version it was
    // published in and where it came from.
    const context = projection.context
      ? ({
          ...projection.context,
          entries: [
            ...projection.context.entries,
            {
              id: 'excerpt-1',
              category: 'excerpt',
              label: '共享摘录',
              body: '3 份来源已核对，口径冲突待裁决。',
              updatedAt: 1767000010000,
              version: 3,
              source: '资料取证',
              excerpt: '3 份来源已核对，口径冲突待裁决。',
            },
          ],
        } as typeof projection.context)
      : projection.context
    return {
      ...projection,
      planets,
      routes,
      details,
      nodes,
      context,
      // The budget of the project, as the host reports it.
      projectBudget: MULTIAGENT_BUDGET,
    }
  },
})

const counters = { space: 0, planet: 0, route: 0 }
const planets = [
  { id: 'planet-1', agent: 'codex', name: '架构规划', role: 'planner', sessionId: null, goal: '产出接口与数据结构方案', x: 60, y: 120 },
  { id: 'planet-2', agent: 'codex', name: '实现执行', role: 'executor', sessionId: 'demo-session-2', goal: '按方案实现并通过测试', x: 420, y: 40 },
  { id: 'planet-3', agent: 'antigravity', name: '设计复核', role: 'auditor', sessionId: 'demo-session-3', goal: '复核一致性并给出修订意见', x: 420, y: 300 },
  { id: 'planet-4', agent: 'minimax-code', name: '交付统筹', role: 'coordinator', sessionId: null, goal: '汇总为交付说明', x: 780, y: 160 },
]

const seed: UniverseDocument = {
  version: 1,
  spaces: [
    {
      id: 'space-1',
      projectId: 1,
      name: '软件开发',
      planets: planets.map(planet => ({ ...planet, nodeId: planet.id })),
      routes: [
        { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency', label: '任务依赖' },
        { id: 'route-2', sourcePlanetId: 'planet-2', targetPlanetId: 'planet-3', kind: 'handoff', label: '上下文交接' },
        { id: 'route-3', sourcePlanetId: 'planet-3', targetPlanetId: 'planet-4', kind: 'delivery', label: '成果引用' },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
      // The sample space is bound to the sample workflow, so the host
      // callbacks are wired exactly as they are in the product.
      workflow: { projectId: 1, flowId: 101 },
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      archived: false,
    },
  ],
  activeSpaceId: 'space-1',
  counters,
}

// The space of the multi agent scenario: a result that waits, a run that
// only the host knows, a result nobody can read and a finished delivery.
const multiagentPlanets = [
  { id: 'planet-1', agent: 'codex', name: '资料取证', role: 'coordinator', sessionId: 'demo-session-1', goal: '整理公开来源并标注口径冲突', x: 60, y: 140, nodeId: 'node-1' },
  { id: 'planet-2', agent: 'antigravity', name: '独立复核', role: 'auditor', sessionId: 'demo-session-2', goal: '用新会话独立复核结论', x: 420, y: 40, nodeId: 'node-2' },
  { id: 'planet-3', agent: 'deepseek-harness', name: '结果对账', role: 'auditor', sessionId: null, goal: '核对未知回包并决定是否重发', x: 420, y: 340, nodeId: 'node-3' },
  { id: 'planet-4', agent: 'grok-build', name: '交付说明', role: 'integrator', sessionId: null, goal: '汇总为交付说明', x: 780, y: 220, nodeId: 'node-4' },
]

const multiagentDocument: UniverseDocument = {
  version: 1,
  spaces: [
    {
      id: 'space-1',
      projectId: 1,
      name: '多 Agent 协作',
      planets: multiagentPlanets.map((planet) => ({ ...planet })),
      routes: [
        { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency', label: '任务依赖' },
        { id: 'route-2', sourcePlanetId: 'planet-4', targetPlanetId: 'planet-2', kind: 'handoff', label: '上下文交接' },
        { id: 'route-3', sourcePlanetId: 'planet-3', targetPlanetId: 'planet-4', kind: 'delivery', label: '成果引用' },
        { id: 'route-4', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-3', kind: 'parallel', label: '并行分叉' },
        { id: 'route-5', sourcePlanetId: 'planet-2', targetPlanetId: 'planet-3', kind: 'branch', label: '人工分支' },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
      workflow: { projectId: 1, flowId: 101 },
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      archived: false,
    },
  ],
  activeSpaceId: 'space-1',
  counters: { space: 0, planet: 4, route: 5 },
}

// A larger space, so the canvas can be read at 5, 20 and 50 instances.
function scaledDocument(count: number): UniverseDocument {
  const planets = []
  const routes = []
  const columns = Math.ceil(Math.sqrt(count) * 1.6)
  for (let index = 0; index < count; index += 1) {
    const column = index % columns
    const row = Math.floor(index / columns)
    planets.push({
      id: 'planet-' + (index + 1),
      agent: productAgentIds[index % productAgentIds.length],
      name: '实例 ' + (index + 1),
      nodeId: 'demo-node-' + (index + 1),
      role: null,
      sessionId: index % 3 === 0 ? 'demo-session-' + (index + 1) : null,
      goal: '验证第 ' + (index + 1) + ' 个实例的排布与投影',
      x: 40 + column * 240,
      y: 40 + row * 240,
    })
  }
  for (let index = 1; index < count; index += 1) {
    routes.push({
      id: 'route-' + index,
      sourcePlanetId: 'planet-' + index,
      targetPlanetId: 'planet-' + (index + 1),
      kind: index % 3 === 1 ? 'handoff' : index % 3 === 2 ? 'delivery' : 'dependency',
      label: '连线 ' + index,
    })
  }
  return {
    version: 1,
    spaces: [
      {
        id: 'space-1',
        projectId: 1,
        name: '规模验证 ' + count,
        planets,
        routes,
        viewport: { x: 0, y: 0, zoom: 1 },
        workflow: null,
        version: 1,
        createdAt: 0,
        updatedAt: 0,
        archived: false,
      },
    ],
    activeSpaceId: 'space-1',
    counters: { space: 1, planet: count, route: routes.length },
  }
}

// The local layout store of the harness: the first visit seeds it, every
// later visit restores it, exactly like the desktop surface does.
//
// A reset has to survive the flush the surface writes when the page unloads,
// so the request is carried over and the record is cleared again after the
// new page has taken over.
const storage = browserStorage()
// The size of the space comes from the address, so the page can be opened at
// 5, 20 or 50 instances. The seed is written before the surface mounts,
// after the previous page has finished its own write on unload.
const scale = Number(new URLSearchParams(window.location.search).get('scale') || 0)
if (scale > 0) saveUniverse(storage, scaledDocument(scale))
if (multiagent) saveUniverse(storage, multiagentDocument)
if (sessionStorage.getItem('harness:reset') === '1') {
  sessionStorage.removeItem('harness:reset')
  clearUniverse(storage)
  storage?.removeItem(CONSTELLATION_KEY)
}
if (storage && !storage.getItem(UNIVERSE_STORAGE_KEY)) saveUniverse(storage, seed)

function Harness() {
  const [reduced, setReduced] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [scale, setScale] = useState(5)
  // The sample breaks an instance on demand.
  const [broken, setBroken] = useState(false)
  // The theme is written the same way the desktop shell writes it.
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  // The page announces that it is ready after the first render, so a probe
  // never measures a page that has not mounted. The theme is written the
  // same way the desktop shell writes it, so a probe reads the theme it
  // asked for.
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    // The page announces that it is ready once the space itself is there:
    // the line of the run and the projection arrive a tick after the first
    // paint, and a probe that measures earlier would find a shell.
    const announce = () => { document.documentElement.dataset.harnessReady = '1' }
    const fallback = window.setTimeout(announce, 1500)
    const poll = window.setInterval(() => {
      if (!document.querySelector('.uni-replay-range')) return
      announce()
      window.clearInterval(poll)
      window.clearTimeout(fallback)
    }, 50)
    return () => {
      window.clearInterval(poll)
      window.clearTimeout(fallback)
    }
  }, [theme])
  return (
    <div className="harness">
      <div className="harness-tools">
        <label>
          主题
          <select
            value={theme}
            onChange={(event) => {
              const next = event.target.value as 'dark' | 'light'
              setTheme(next)
              document.documentElement.dataset.theme = next
            }}
          >
            <option value="dark">深色</option>
            <option value="light">浅色</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={reduced}
            onChange={(event) => setReduced(event.target.checked)}
          />
          减少动态效果
        </label>
        <label>
          <input
            type="checkbox"
            checked={narrow}
            onChange={(event) => setNarrow(event.target.checked)}
          />
          窄窗
        </label>
        <label>
          <input
            type="checkbox"
            checked={broken}
            onChange={(event) => {
              fault.broken = event.target.checked
              setBroken(event.target.checked)
            }}
          />
          让一个实例失败
        </label>
        <label>
          规模
          <select
            value={scale}
            onChange={(event) => {
              setScale(Number(event.target.value))
              window.location.href = window.location.pathname + '?scale=' + event.target.value
            }}
          >
            <option value={5}>5 实例</option>
            <option value={20}>20 实例</option>
            <option value={50}>50 实例</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            sessionStorage.setItem('harness:reset', '1')
            clearUniverse(storage)
            storage?.removeItem(CONSTELLATION_KEY)
            window.location.href = window.location.pathname
          }}
        >
          重置演示数据
        </button>
      </div>
      <div className="harness-surface">
        <span className="harness-synthetic">合成演示数据 · 非真实宿主</span>
        <UniverseView adapter={multiagent ? multiagentAdapter : demoAdapter}
          energy={multiagent ? { projectId: 1, slots: MULTIAGENT_SLOTS } : undefined}
          projectId={1}
          projectName="临时项目"
          storage={storage}
          reducedMotion={reduced}
          narrow={narrow}
          onNotice={(message) => {
            const node = document.getElementById('notice')
            if (node) node.textContent = message
          }}
          sessionAction={({ sessionId }) => () => {
            const node = document.getElementById('notice')
            if (node) node.textContent = '打开会话：' + sessionId
          }}
          onRequestAction={(planetId, action) => {
            const node = document.getElementById('notice')
            if (node) node.textContent = '人工干预 ' + action + ' · ' + planetId
          }}
          onRequestControl={(control) => {
            const node = document.getElementById('notice')
            if (node) node.textContent = '运行控制 ' + control
          }}
          onProposeGoal={(agent, goal) => {
            const node = document.getElementById('notice')
            if (node) node.textContent = '提交目标给 ' + agent + '：' + goal
          }}
        />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Harness />)
