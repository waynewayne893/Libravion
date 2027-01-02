// The Universe surface.
//
// A space is a canvas of agent instances and the relations between them.
// This component is the composition root of the module: it owns the store,
// projects the observed state through an adapter and wires the canvas to the
// document. It never dispatches a task and never claims a state of its own.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { productAgentIds } from '../productAgents.ts'
import type { CollaborationTemplate } from '../workflow/collaboration.ts'
import type { EnergyFrame } from '../workflow/energy.ts'
import type { LayoutReview, ProposedLayout } from '../workflow/layout.ts'
import type { WorkflowScope } from './workflowScope.ts'
import type { Agent, EventPage, Proposal } from '../workflow/contract.ts'
import type { PreparedRejection } from './Inspector'
import { frameAt, replayCursor, withEarlierEvents, type LedgerTimeline, type ReplayCursor } from './adapters/replay.ts'
import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { AgentLogo } from '../AgentLogo'
import { SpaceCanvas } from './SpaceCanvas'
import { SpaceManager } from './SpaceManager'
import { Inspector } from './Inspector'
import { CommandCenter } from './CommandCenter'
import { Constellation } from './Constellation'
import { PodActionsProvider, type PodActions } from './podActions.tsx'
import { autoLayout } from './layout.ts'
import { ghostDrawing, handoffPlacement, type GhostDrawing } from './spatial.ts'
import {
  attentionSummary,
  attentionTargets,
  budgetSummary,
  isCompactCanvas,
  mergeTimeline,
  newAttention,
  readEnergyEvidence,
  timelineStatusAt,
} from './podView.ts'
import {
  evaluateSlotSignal,
  followAfterGesture,
  xrayCapability,
  xrayKeyIntent,
  xraySuggestion,
  xrayWindow,
  type EnergyEvidence,
  type XrayView,
} from './EnergyCard.tsx'
import { ReplayScrubber } from './ReplayScrubber'
import { activeSpace, createUniverseStore, type UniverseStore } from './store.ts'
import {
  planetStatusLabels,
  spaceStatusFromPlanets,
  spaceStatusLabels,
  type PlanetStatus,
  type RouteKind,
  type UniverseDocument,
} from './model.ts'
import { emptyProjection, type UniverseProjection } from './adapters/workflow.ts'
import type { PanelObservation } from './adapters/productivity.ts'
import type { UniverseAdapter, WorkflowSummary } from './adapters/workflow.ts'
import type { WorkflowNodeProjection } from './adapters/workflowProjection.ts'
import {
  loadUniverse,
  saveUniverse,
  type UniverseLoadResult,
  type UniverseStorage,
} from './persistence.ts'
import {
  constellationFromSpace,
  loadConstellations,
  localTemplateId,
  MAX_TEMPLATE_TEXT,
  parseConstellation,
  saveConstellations,
  serializeConstellation,
  type ConstellationProposal,
  type ConstellationTemplate,
} from './templates.ts'
import './universe.css'

export type UniverseViewProps = {
  projectId: number | null
  projectName?: string | null
  // A host may hand in its own store. Then the host owns the lifecycle and
  // this surface never writes to the local store.
  store?: UniverseStore
  // The initial layout, used when the local store holds nothing yet.
  document?: UniverseDocument
  adapter: UniverseAdapter
  // The local layout store. Without it nothing is written to disk.
  storage?: UniverseStorage | null
  reducedMotion?: boolean
  // A host may place the space in a narrow pane even when the window is wide.
  narrow?: boolean
  sessionAction?: (node: WorkflowNodeProjection, scope: WorkflowScope) => (() => void) | undefined
  onNotice?: (message: string) => void
  // The host decides which action a node accepts and which controls a run
  // offers. The space forwards the request and never performs the action.
  onRequestAction?: (planetId: string, action: string, scope: WorkflowScope, reason?: string) => void
  onRequestControl?: (control: string, scope: WorkflowScope) => void
  onTakeOverNode?: (planetId: string, scope: WorkflowScope) => void
  onProposeLayout?: (layout: ProposedLayout, review: LayoutReview, scope: WorkflowScope) => void
  onApplyMethodProposal?: (proposal: Proposal, scope: WorkflowScope) => void
  onOpenWorkflowId?: (flowId: number, scope: WorkflowScope) => void
  onPrepareRejection?: (planetId: string, reason: string, scope: WorkflowScope) => Promise<PreparedRejection>
  onLoadEarlierEvents?: (before: number, scope: WorkflowScope) => Promise<EventPage>
  onOpenWorkflow?: (scope: WorkflowScope, handoffFrom?: string) => void
  covered?: boolean
  // The energy of the project, as the host read it. It is read only: the
  // view shows what the host measured and never asks for a quota of its
  // own.
  energy?: EnergyFrame | undefined
  panelObservation?: PanelObservation | undefined
  // The host decides whether a goal becomes a task. Without it the goal
  // stays a sentence in the panel.
  onCaptureTemplate?: (scope: WorkflowScope) => Promise<CollaborationTemplate | undefined>
  onProposeTemplate?: (template: CollaborationTemplate, goal:string, scope: WorkflowScope) => void
  onProposeGoal?: (agent: Agent, goal: string, scope: WorkflowScope, review: boolean) => void
}

// Every kind of relation the space can draw. The toolbar shows a short
// label, the inspector and the templates use the full wording of the model.
const PANEL_TITLES = { inspector: '详情', command: '指挥中心', constellation: '星座' } as const

const CONNECT_KINDS: { kind: RouteKind; label: string; hint: string }[] = [
  { kind: 'dependency', label: '依赖', hint: '实心三角箭头 · 上游完成才轮到下游' },
  { kind: 'delegation', label: '委派', hint: '双折线箭头 · 工作交给另一个实例' },
  { kind: 'handoff', label: '交接', hint: '单折线箭头 · 把上下文交出去' },
  { kind: 'delivery', label: '传递', hint: '实心菱形 · 把成果传过去' },
  { kind: 'parallel', label: '并行', hint: '空心方框 · 两边同时进行' },
  { kind: 'branch', label: '分支', hint: '空心圆 · 按条件继续' },
  { kind: 'gate', label: '待确认', hint: '实心方块 · 等一个人来确认' },
]

// The selection of the reader, kept across a trip to a session. It is a
// view of this device, not a fact of the run.
const SELECTION_KEY = 'libravion.universe.selection'

export function UniverseView({
  projectId,
  projectName,
  store: providedStore,
  document,
  adapter,
  storage,
  reducedMotion = false,
  narrow = false,
  sessionAction,
  onNotice,
  onRequestAction,
  onRequestControl,
  onTakeOverNode,
  onProposeLayout,
  onApplyMethodProposal,
  onOpenWorkflowId,
  onPrepareRejection,
  onLoadEarlierEvents,
  onProposeGoal,
  onCaptureTemplate,
  onProposeTemplate,
  onOpenWorkflow,
  covered = false,
  energy,
  panelObservation,
}: UniverseViewProps) {
  // The local store is read once, before the first paint. A damaged record
  // is reported and repaired by the recovery of the module, never guessed.
  const [boot] = useState(() => {
    if (providedStore) return { store: providedStore, load: null as UniverseLoadResult | null }
    if (storage) {
      const load = loadUniverse(storage)
      const initial =
        load.document.spaces.length > 0 ? load.document : (document ?? load.document)
      return { store: createUniverseStore(initial), load }
    }
    return { store: createUniverseStore(document), load: null as UniverseLoadResult | null }
  })
  const store = boot.store
  const runtime = useSyncExternalStore(store.subscribe, store.getState, store.getState)
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'failed' | 'restored'>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)

  // A layout that came from the local store is named as such, so the surface
  // never claims a save that did not happen in this session.
  useEffect(() => {
    if (boot.load && boot.load.status === 'loaded') setSaveState('restored')
  }, [boot.load])
  const space = activeSpace(runtime)
  const [observation, setObservation] = useState<{ space: typeof space; refresh: number; value: UniverseProjection }>()
  const [flows, setFlows] = useState<WorkflowSummary[]>([])
  const [templates, setTemplates] = useState<ConstellationTemplate[]>([])
  const [panel, setPanel] = useState<'inspector' | 'command' | 'constellation'>('inspector')
  // The right side of the canvas is a drawer. It opens for what is selected
  // and for what the reader asked for, and it closes again when the
  // selection goes, so the canvas keeps its full width.
  const [drawerPinned, setDrawerPinned] = useState(false)
  // The list of spaces and the two menus of the floating island.
  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false)
  const [dockMenu, setDockMenu] = useState<'agents' | 'kinds' | null>(null)
  // The edit view arranges the space, the run view observes it. Both show
  // the same instances; only the editing handles differ.
  const [viewMode, setViewMode] = useState<'edit' | 'run'>('edit')
  // A space that is not on screen stops its animations.
  const [backgrounded, setBackgrounded] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const [connectKind, setConnectKind] = useState<RouteKind>('handoff')
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [notice, setNotice] = useState('')
  const [nonce, setNonce] = useState(0)
  // The shape of a proposal, drawn over the canvas as a ghost. It is never
  // written into the space and never reaches the disk.
  const [ghost, setGhost] = useState<GhostDrawing | null>(null)
  // The step of the replay on screen, or null while the space shows the
  // live run.
  const [replayStep, setReplayStep] = useState<number | null>(null)
  const [replayCursorState, setReplayCursorState] = useState<ReplayCursor | null>(null)
  const [mergedEarlier, setMergedEarlier] = useState<{ key: string; timeline: LedgerTimeline } | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [earlierError, setEarlierError] = useState<string | null>(null)
  // The run that follows the space on its own. It stays off until the
  // reader asks for it.
  const [follow, setFollow] = useState(false)
  // Whether the follow is on, so a gesture of the reader only says so when
  // it actually stops the follow.
  const followRef = useRef(false)
  followRef.current = follow
  // The room the floating controls take, and whether the drawing area is
  // short enough for the compact ones.
  const [bands, setBands] = useState({ top: 0, bottom: 0, ready: false })
  const [compact, setCompact] = useState(false)
  // The perspective of the compute: the switch keeps it on, the key holds
  // it for as long as the key is down.
  const [xray, setXray] = useState(false)
  const [xrayHeld, setXrayHeld] = useState(false)
  const xrayOn = xray || xrayHeld
  // The elements the framing measures: the strip at the top of the stage,
  // the dock at the bottom and the stage itself.
  const topRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  // The view of the canvas, so the follow keeps the zoom the reader chose.
  const viewRef = useRef({ zoom: 1 })

  const reader = adapter
  const projection = observation && observation.space === space && observation.refresh === nonce
    ? observation.value : emptyProjection
  const { planets: statuses, routes: routeStatuses, mode, note, nodes = {}, choices = [],
    details = {}, controls = [], context = null, projectBudget = null, gates = [], issues = [],
    timeline: baseLedgerTimeline = null } = projection
  const ledgerKey = JSON.stringify([space?.id ?? null, projection.observed?.id ?? null, projection.observed?.revision ?? null])
  const ledgerTimeline = mergedEarlier && mergedEarlier.key === ledgerKey
    ? mergedEarlier.timeline
    : baseLedgerTimeline

  useEffect(() => {
    setMergedEarlier(null)
    setReplayCursorState(null)
    setEarlierError(null)
    setLoadingEarlier(false)
  }, [ledgerKey])

  // The instances that wait for a human, or that failed. They are the ones
  // the canvas points at, in both views.
  const attention = useMemo(
    () => attentionTargets(space?.planets ?? [], statuses),
    [space?.planets, statuses],
  )
  const attentionLine = useMemo(() => attentionSummary(attention), [attention])

  // The events of the run, in one line. The host reports them per
  // instance; the timeline puts them in order.
  const timeline = useMemo(
    () => mergeTimeline({ planets: space?.planets ?? [], details }),
    [space?.planets, details],
  )
  const replaying = replayCursorState !== null || replayStep !== null
  // While a past step is on screen the space shows the run as it was, and
  // every write of the space is locked.
  const boardStatuses = useMemo(() => {
    if (ledgerTimeline && replayCursorState) {
      const frame = frameAt(ledgerTimeline, replayCursorState)
      if (frame) return frame.planets
    }
    if (replayStep !== null) {
      return timelineStatusAt({ timeline, step: replayStep, live: statuses })
    }
    return statuses
  }, [ledgerTimeline, replayCursorState, replayStep, statuses, timeline])
  const nameOfPlanet = useCallback(
    (planetId: string) => space?.planets.find((planet) => planet.id === planetId)?.name ?? planetId,
    [space?.planets],
  )
  // The perspective of the compute, per instance. It is what the host
  // reported: a field the host did not report says so.
  const xrayByPlanet = useMemo(() => {
    const out: Record<string, XrayView> = {}
    const budget = budgetSummary(projectBudget)
    for (const planet of space?.planets ?? []) {
      const node = nodes[planet.id]
      const nodeEnergy = (node as { energy?: EnergyEvidence | null } | undefined)?.energy
      const detail = details[planet.id] as { energy?: EnergyEvidence | null } | undefined
      const evidence = nodeEnergy !== undefined
        ? readEnergyEvidence(node)
        : detail?.energy ?? null
      const frameSlot = energy?.slots.find((slot) => slot.agent === planet.agent)
      const directWindow = xrayWindow(evidence)
      const windowText = directWindow !== '宿主未报告'
        ? directWindow
        : frameSlot
          ? evaluateSlotSignal(frameSlot).label
          : directWindow
      out[planet.id] = {
        capability: xrayCapability(evidence),
        window: windowText,
        suggestion: xraySuggestion(evidence),
        budget: budget || '算力/预算：宿主未报告',
      }
    }
    return out
  }, [details, energy, nodes, projectBudget, space?.planets])

  // The templates of the local store. They are shapes, never a run.
  useEffect(() => {
    if (!storage || providedStore) return
    const loaded = loadConstellations(storage)
    setTemplates(loaded.templates)
    if (loaded.issues.length > 0) report(loaded.issues[0]!)
  }, [storage, providedStore, nonce])

  // The workflows of the project a space may be bound to. The list is read
  // from the host; a list that cannot be read is an empty list.
  useEffect(() => {
    let stale = false
    if (!reader.flows || projectId === null) {
      setFlows([])
      return
    }
    void reader.flows(projectId).then((list) => {
      if (!stale) setFlows(list)
    })
    return () => {
      stale = true
    }
  }, [reader, projectId, nonce])

  // The layout is written back with a version number. Only the layout is
  // stored: a run state never reaches the disk, it is always projected.
  useEffect(() => {
    if (!storage || providedStore) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let written: UniverseDocument | null = null
    const write = () => {
      const current = store.getState().document
      if (current === written) return
      written = current
      const result = saveUniverse(storage, current)
      setSaveState(result.ok ? 'saved' : 'failed')
      setSaveError(result.error)
    }
    const schedule = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(write, 250)
    }
    const flush = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      write()
    }
    // A layout that was never touched is still worth keeping.
    if (!boot.load || boot.load.status === 'empty') write()
    const unsubscribe = store.subscribe(schedule)
    window.addEventListener('pagehide', flush)
    return () => {
      unsubscribe()
      // A quick session jump can unmount before the debounce expires.
      if (timer !== null) flush()
      window.removeEventListener('pagehide', flush)
    }
  }, [storage, providedStore, store, boot.load])

  // The observed state is projected, never stored in the space.
  useEffect(() => {
    let stale = false
    if (!space) return
    void reader.project(space, projectId, nonce, panelObservation).then(value => {
      if (!stale) setObservation({ space, refresh: nonce, value })
    }).catch(() => {
      if (!stale) setObservation({ space, refresh: nonce, value: { ...emptyProjection, note: '无法读取任务，请刷新。' } })
    })
    return () => {
      stale = true
    }
  }, [reader, space, projectId, nonce, panelObservation])

  // A single visible view watches one bound ledger. No overlapping polls,
  // context re-fetches or timer while the full Run panel owns observation.
  useEffect(() => {
    if (!space || covered || backgrounded || projectId === null || !reader.poll ||
      !projection.observed?.watch || projection.mode !== 'live') return
    let stale = false
    const poll = reader.poll
    const timer = setTimeout(() => {
      void poll(space, projectId, nonce, panelObservation).then(value => {
        if (!stale) setObservation({ space, refresh: nonce, value })
      }).catch(() => {
        if (!stale) setObservation({ space, refresh: nonce, value: { ...emptyProjection, note: '运行状态已失效，请刷新。' } })
      })
    }, 3000)
    return () => { stale = true; clearTimeout(timer) }
  }, [space, reader, projectId, nonce, projection, covered, backgrounded, panelObservation])

  const report = useCallback(
    (message: string) => {
      setNotice(message)
      onNotice?.(message)
    },
    [onNotice],
  )

  const dispatch = useCallback(
    (action: Parameters<UniverseStore['dispatch']>[0]) => {
      const result = store.dispatch(action)
      if (result.error) report(result.error)
      return result
    },
    [store, report],
  )

  const onSelectPlanet = useCallback(
    (id: string | null) => {
      dispatch({ type: 'select/planet', id })
      if (id) {
        setPanel('inspector')
        setDrawerPinned(true)
      }
    },
    [dispatch],
  )
  const onSelectRoute = useCallback(
    (id: string | null) => {
      dispatch({ type: 'select/route', id })
      if (id) {
        setPanel('inspector')
        setDrawerPinned(true)
      }
    },
    [dispatch],
  )

  // Closing the drawer puts the canvas back to its full width and drops the
  // selection that kept it open.
  const closeDrawer = useCallback(() => {
    setDrawerPinned(false)
    dispatch({ type: 'select/planet', id: null })
    dispatch({ type: 'select/route', id: null })
  }, [dispatch])

  // The drawer is open for what is selected, or because the reader asked for
  // it. The run view always shows the command center.
  const drawerOpen =
    viewMode === 'run' ||
    drawerPinned ||
    Boolean(runtime.selectedPlanetId || runtime.selectedRouteId)

  // The view switch. The run view brings the command center with it.
  const switchView = useCallback((next: 'edit' | 'run') => {
    setViewMode(next)
    if (next === 'run') {
      setPanel('command')
      setDrawerPinned(true)
    }
  }, [])

  const onMovePlanet = useCallback(
    (id: string, x: number, y: number, transient: boolean) => {
      if (!id) return
      dispatch({ type: 'planet/move', id, x, y, transient })
    },
    [dispatch],
  )

  const onConnect = useCallback(
    (source: string, target: string) => {
      dispatch({ type: 'route/add', source, target, kind: connectKind })
    },
    [dispatch, connectKind],
  )

  const onRemovePlanets = useCallback(
    (ids: string[]) => {
      for (const id of ids) dispatch({ type: 'planet/remove', id })
    },
    [dispatch],
  )

  const onRemoveRoutes = useCallback(
    (ids: string[]) => {
      for (const id of ids) dispatch({ type: 'route/remove', id })
    },
    [dispatch],
  )

  const onCopyPlanet = useCallback(
    (id: string) => {
      dispatch({ type: 'planet/copy', id })
    },
    [dispatch],
  )

  const onViewportChange = useCallback(
    (viewport: { x: number; y: number; zoom: number }) => {
      if (!space) return
      dispatch({ type: 'space/setViewport', id: space.id, viewport })
    },
    [dispatch, space],
  )

  const addInstance = useCallback(
    (agent: (typeof productAgentIds)[number]) => {
      dispatch({ type: 'planet/add', agent, name: AGENT_DISPLAY_NAMES[agent] })
    },
    [dispatch],
  )

  const layout = useCallback(() => {
    if (!space) return
    const placements = autoLayout(space)
    dispatch({ type: 'planet/layout', positions: placements })
    report('已按依赖关系重新排列，手动调整会在下次布局前保留。')
  }, [dispatch, report, space])

  // The templates are saved next to the layout, under their own key and
  // their own format version.
  const writeTemplates = useCallback(
    (next: ConstellationTemplate[]) => {
      if (storage && !providedStore) {
        const result = saveConstellations(storage, next)
        if (!result.ok) {
          report(result.error ?? '模板保存失败。')
          return false
        }
      }
      setTemplates(next)
      return true
    },
    [storage, providedStore, report],
  )

  const saveTemplate = useCallback(
    (name: string, description: string) => {
      if (!space) return
      const label = name.trim() || space.name
      const template = constellationFromSpace(
        space,
        localTemplateId(),
        description.trim(),
      )
      template.name = label
      if (!writeTemplates(templates.concat(template))) return
      report('已把「' + label + '」保存为模板。')
    },
    [space, templates, writeTemplates, report],
  )

  // A confirmed proposal becomes a template of this device, like any
  // other shape.
  const saveProposal = useCallback(
    (template: ConstellationTemplate) => {
      // A template that is already saved is replaced, not duplicated.
      const next = templates.some((item) => item.id === template.id)
        ? templates.map((item) => (item.id === template.id ? template : item))
        : templates.concat(template)
      if (!writeTemplates(next)) return
      report('已把方案「' + template.name + '」保存为模板。')
    },
    [templates, writeTemplates, report],
  )

  // A copy of a template is a template of its own.
  const copyTemplate = useCallback(
    (template: ConstellationTemplate) => {
      const copy: ConstellationTemplate = {
        ...template,
        id: localTemplateId(),
        name: template.name + ' · 副本',
        builtin: false,
      }
      if (!writeTemplates(templates.concat(copy))) return
      report('已复制模板「' + template.name + '」。')
    },
    [templates, writeTemplates, report],
  )

  const deleteTemplate = useCallback(
    (id: string) => {
      if (!writeTemplates(templates.filter((template) => template.id !== id))) return
      report('模板已删除。')
    },
    [templates, writeTemplates, report],
  )

  const createFromTemplate = useCallback(
    (template: ConstellationTemplate) => {
      dispatch({ type: 'space/fromTemplate', template, projectId })
      report('已用「' + template.name + '」新建空间。')
    },
    [dispatch, projectId, report],
  )

  const replaceWithTemplate = useCallback(
    (template: ConstellationTemplate) => {
      dispatch({ type: 'space/replaceTemplate', template })
      report('已用「' + template.name + '」替换当前空间。')
    },
    [dispatch, report],
  )

  const importTemplate = useCallback(
    (text: string) => {
      if (text.length > MAX_TEMPLATE_TEXT) {
        report('模板过大，未导入。')
        return
      }
      let raw: unknown = null
      try {
        raw = JSON.parse(text)
      } catch {
        report('模板内容不是有效的 JSON，未导入。')
        return
      }
      const parsed = parseConstellation(raw)
      if (!parsed.template) {
        report(parsed.issues[0] ?? '模板无法导入。')
        return
      }
      if (!writeTemplates(templates.concat(parsed.template))) return
      report(
        parsed.issues.length > 0
          ? '模板已导入，' + parsed.issues.length + ' 处已修复：' + parsed.issues[0]
          : '模板「' + parsed.template.name + '」已导入。',
      )
    },
    [templates, writeTemplates, report],
  )

  const exportTemplate = useCallback(
    (template: ConstellationTemplate) => {
      try {
        const output = serializeConstellation(template)
        if (output.length > MAX_TEMPLATE_TEXT) throw new Error()
        report('已生成脱敏结构，请核对下方文本后再复制。')
        return output
      } catch {
        report('模板过大或无法核对，未导出。')
        return ''
      }
    },
    [report],
  )

  const focusSelected = useCallback(() => {
    if (!runtime.selectedPlanetId) return
    setFocusRequest((current) => ({ id: runtime.selectedPlanetId!, nonce: (current?.nonce ?? 0) + 1 }))
  }, [runtime.selectedPlanetId])

  // The command center points at an instance: it selects it and brings the
  // canvas to it.
  const focusPlanet = useCallback(
    (planetId: string) => {
      dispatch({ type: 'select/planet', id: planetId })
      setFocusRequest((current) => ({ id: planetId, nonce: (current?.nonce ?? 0) + 1 }))
    },
    [dispatch],
  )

  // The next instance that waits for a human. The run view is a reading,
  // and this is the shortest way into the part that needs a decision.
  const focusNextAttention = useCallback(() => {
    const order: PlanetStatus[] = ['awaiting', 'failed', 'unknown', 'running']
    for (const status of order) {
      const planet = (space?.planets ?? []).find(
        (item) => (statuses[item.id] ?? 'unknown') === status,
      )
      if (planet) {
        focusPlanet(planet.id)
        return
      }
    }
    report('这个空间里没有需要处理的实例。')
  }, [space, statuses, focusPlanet, report])

  // The handover: the next instance of the chain stands beside the one that
  // hands the work over, and the two are joined by a handover line. Both
  // facts go into the space through the actions it already owns.
  const handoff = useCallback(
    (planetId: string, agent: Agent) => {
      const current = activeSpace(store.getState())
      if (!current) return
      const source = current.planets.find((planet) => planet.id === planetId)
      if (!source) return
      const spot = handoffPlacement(current.planets, planetId)
      dispatch({
        type: 'planet/add',
        agent,
        name: AGENT_DISPLAY_NAMES[agent],
        role: null,
        x: spot.x,
        y: spot.y,
        goal: '接续「' + source.name + '」的上下文。',
      })
      const created = store.getState().selectedPlanetId
      if (!created) return
      const linked = dispatch({
        type: 'route/add',
        source: planetId,
        target: created,
        kind: 'handoff',
        label: '计划交接',
      })
      if (linked.error) {
        dispatch({ type: 'planet/remove', id: created })
        return
      }
      if (onOpenWorkflow) report('已添加布局关系。请在“任务与验收”中选择交接原文，核对后才能发送。')
      dispatch({ type: 'select/planet', id: created })
      setFocusRequest((current) => ({ id: created, nonce: (current?.nonce ?? 0) + 1 }))
    },
    [dispatch, store, onOpenWorkflow, report],
  )

  const scope = useMemo<WorkflowScope | undefined>(() => space && !covered && observation?.space === space &&
    observation.refresh === nonce && mode === 'live' && projectId !== null && space.projectId === projectId &&
    !space.archived ? {
      space, projection,
      current: () => activeSpace(store.getState()) === space,
      refresh: () => setNonce(n => n + 1),
      map: flow => {
        const result = dispatch({ type: 'space/fromWorkflow', projectId, flow })
        if (!result.error) {
          setPanel('inspector')
          setDrawerPinned(true)
          report('已按指派建立新空间。人工节点和待指派任务可在“任务与验收”中查看。')
        }
      },
    } : undefined, [covered, dispatch, mode, nonce, observation, projectId, projection, report, space, store])
  const bound = scope && projection.observed ? scope : undefined
  const open = useMemo(() => sessionAction && bound ? (node: WorkflowNodeProjection) => sessionAction(node, bound) : undefined,
    [sessionAction, bound])

  // The actions a pod offers on the canvas: the session the host owns and
  // the handover the space owns.
  const podActions = useMemo<PodActions>(
    () => ({
      live: !!onOpenWorkflow,
      session: (planetId: string) => {
        const node = nodes[planetId]
        if (!node || !node.sessionId) return null
        return { id: node.sessionId, open: open?.(node) }
      },
      review: id => nodes[id]?.handoffNodeId && bound && onOpenWorkflow ?
        () => onOpenWorkflow(bound, id) : undefined,
      takeOver: id => {
        const node = nodes[id]
        const canTakeOver = Boolean(node && 'canTakeOver' in node && node.canTakeOver)
        return canTakeOver && bound && onTakeOverNode && !replaying
          ? () => onTakeOverNode(id, bound)
          : undefined
      },
      reject: id => {
        const canReject = Boolean(details[id]?.allowed.includes('reject'))
        return canReject && bound && !replaying
          ? () => {
              dispatch({ type: 'select/planet', id })
              setPanel('inspector')
              setDrawerPinned(true)
              setFocusRequest((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }))
            }
          : undefined
      },
      handoff,
    }),
    [nodes, details, open, handoff, bound, onOpenWorkflow, onTakeOverNode, replaying, dispatch],
  )

  // The proposal that is read in the constellation panel is previewed over
  // the canvas. It leaves the canvas the moment the panel is left.
  const onProposalChange = useCallback((proposal: ConstellationProposal | null) => {
    setGhost(proposal ? ghostDrawing(proposal) : null)
  }, [])

  // The pill of attention brings the reader to the instance that needs a
  // decision and opens its cockpit, in the run view as well.
  const focusAttention = useCallback(
    (planetId: string) => {
      dispatch({ type: 'select/planet', id: planetId })
      setPanel('inspector')
      setDrawerPinned(true)
      setFocusRequest((current) => ({ id: planetId, nonce: (current?.nonce ?? 0) + 1 }))
    },
    [dispatch],
  )

  // A space that leaves the screen stops its animations: the cost of the
  // view follows the view.
  useEffect(() => {
    const sync = () => setBackgrounded(window.document.visibilityState === 'hidden')
    sync()
    window.document.addEventListener('visibilitychange', sync)
    return () => window.document.removeEventListener('visibilitychange', sync)
  }, [])

  // The keyboard of the space. A field keeps its own keys, so the shortcuts
  // only work outside of the text the user is writing.
  useEffect(() => {
    if (covered) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (
        target?.isContentEditable === true ||
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT'
      ) {
        return
      }
      const meta = event.metaKey || event.ctrlKey
      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
        return
      }
      if (event.key === 'Escape') {
        // Escape drops the selection, so the drawer can close again.
        closeDrawer()
        setSpaceMenuOpen(false)
        setDockMenu(null)
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        // The search field lives in the list of spaces, so the list opens
        // before the focus can land in it.
        setSpaceMenuOpen(true)
        requestAnimationFrame(() => searchRef.current?.focus())
        return
      }
      if (event.key === 'f' || event.key === 'F') {
        focusSelected()
        return
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        // The perspective of the compute is held for as long as the key is
        // down. A field that has the focus keeps its own keys.
        const intent = xrayKeyIntent({
          key: event.key,
          phase: 'down',
          target: event.target as HTMLElement | null,
        })
        if (intent === 'hold') {
          setXrayHeld(true)
          return
        }
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && viewMode === 'edit') {
        const planetId = runtime.selectedPlanetId
        const routeId = runtime.selectedRouteId
        // The selection is checked before the removal: a key that arrives
        // twice must not report a second, false error.
        const planet = planetId ? space?.planets.find((item) => item.id === planetId) : undefined
        const route = routeId ? space?.routes.find((item) => item.id === routeId) : undefined
        if (planet) {
          event.preventDefault()
          dispatch({ type: 'planet/remove', id: planet.id })
        } else if (route) {
          event.preventDefault()
          dispatch({ type: 'route/remove', id: route.id })
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    dispatch,
    closeDrawer,
    focusSelected,
    runtime.selectedPlanetId,
    runtime.selectedRouteId,
    space,
    covered,
    viewMode,
  ])

  // The hold of the perspective of the compute ends with the key, and
  // with the window that had the focus.
  useEffect(() => {
    const onKeyUp = (event: KeyboardEvent) => {
      if (xrayKeyIntent({ key: event.key, phase: 'up' }) === 'release') setXrayHeld(false)
    }
    const onBlur = () => setXrayHeld(false)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  // What the run view shows first: how many instances are in which state.
  const runSummary = useMemo(() => {
    const counts = new Map<PlanetStatus, number>()
    for (const planet of space?.planets ?? []) {
      const status = statuses[planet.id] ?? 'unknown'
      counts.set(status, (counts.get(status) ?? 0) + 1)
    }
    const order: PlanetStatus[] = [
      'running',
      'awaiting',
      'failed',
      'unknown',
      'waiting',
      'stopped',
      'done',
      'unlinked',
    ]
    const parts = order
      .filter((status) => counts.has(status))
      .map((status) => planetStatusLabels[status] + ' ' + counts.get(status))
    if (parts.length === 0) return '这个空间还没有实例。'
    const overall = spaceStatusFromPlanets(
      statuses,
      (space?.planets ?? []).map((planet) => planet.id),
    )
    return '空间 ' + spaceStatusLabels[overall] + ' · ' + parts.join(' · ')
  }, [space?.planets, statuses])

  // The room the floating controls take, and whether the drawing area is
  // short enough for the compact ones. The framing of the canvas follows
  // these, so a card never lies under the capsule or the dock.
  useEffect(() => {
    const top = topRef.current
    const dock = dockRef.current
    const stage = stageRef.current
    if (!top || !dock || !stage) return
    if (typeof ResizeObserver === 'undefined') {
      // Without an observer the controls keep the room they ask for by
      // themselves, and the framing keeps the margin of the canvas.
      setBands({ top: 0, bottom: 0, ready: true })
      return
    }
    const measure = () => {
      const topBox = top.getBoundingClientRect()
      const dockBox = dock.getBoundingClientRect()
      const stageBox = stage.getBoundingClientRect()
      const topBand = topBox.height > 0 ? 12 + topBox.height + 12 : 0
      const bottomBand = dockBox.height > 0 ? 16 + dockBox.height + 12 : 0
      setBands((current) =>
        current.top === topBand && current.bottom === bottomBand && current.ready
          ? current
          : { top: topBand, bottom: bottomBand, ready: true },
      )
      setCompact(isCompactCanvas({ height: stageBox.height, top: topBand, bottom: bottomBand }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(top)
    observer.observe(dock)
    observer.observe(stage)
    return () => observer.disconnect()
    // The space may arrive after the first mount: the room of the floating
    // controls is measured again then.
  }, [space?.id])

  // The run that follows the space on its own. It stays off until the
  // reader asks for it, and the reader's own move of the canvas stops it.
  const followSeen = useRef<string[]>([])
  useEffect(() => {
    const seen = attention.map((item) => item.planetId)
    if (!follow) {
      followSeen.current = seen
      return
    }
    const fresh = newAttention(followSeen.current, attention)
    followSeen.current = seen
    if (!fresh) return
    setFocusRequest((current) => ({
      id: fresh.planetId,
      nonce: (current?.nonce ?? 0) + 1,
      zoom: viewRef.current.zoom,
    }))
  }, [attention, follow])

  // The selection the reader had before the trip to a session. It is read
  // once, when the surface comes back, and never guessed.
  const [remembered] = useState(() => {
    if (!storage || providedStore) return null
    try {
      const raw = storage.getItem(SELECTION_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as { spaceId?: unknown; planetId?: unknown }
      if (typeof parsed.spaceId !== 'string' || typeof parsed.planetId !== 'string') return null
      return { spaceId: parsed.spaceId, planetId: parsed.planetId }
    } catch {
      return null
    }
  })
  const restored = useRef(false)
  useEffect(() => {
    restored.current = true
    if (!remembered || !space) return
    if (remembered.spaceId !== space.id) return
    if (!space.planets.some((planet) => planet.id === remembered.planetId)) return
    dispatch({ type: 'select/planet', id: remembered.planetId })
    setPanel('inspector')
    setDrawerPinned(true)
  }, [remembered, space, dispatch])
  useEffect(() => {
    if (!storage || providedStore || !restored.current) return
    try {
      storage.setItem(
        SELECTION_KEY,
        JSON.stringify({
          spaceId: space?.id ?? null,
          planetId: runtime.selectedPlanetId ?? null,
        }),
      )
    } catch {
      // A store that refuses the write keeps the selection for this view.
    }
  }, [storage, providedStore, runtime.selectedPlanetId, space?.id])

  if (!space) {
    return (
      <div className="universe universe-empty">
        <p>还没有协作空间。</p>
        <button
          tabIndex={0}
          type="button"
          className="uni-button is-primary"
          onClick={() => dispatch({ type: 'space/create', name: '新建空间', projectId })}
        >
          新建空间
        </button>
      </div>
    )
  }

  const showControls = () => {
    dispatch({ type: 'select/planet', id: null })
    dispatch({ type: 'select/route', id: null })
    setPanel('inspector')
    setDrawerPinned(true)
  }
  return (
    <div
      className={
        'universe' +
        (mode === 'fixture' ? ' is-demo' : '') +
        (narrow ? ' is-narrow' : '') +
        (viewMode === 'run' ? ' is-run' : '') +
        (drawerOpen ? ' is-drawer-open' : '') +
        (ghost ? ' has-ghost' : '') +
        (compact ? ' is-compact' : '') +
        (replaying ? ' is-replay' : '')
      }
      data-xray={xrayOn ? 'energy' : undefined}
    >
      <header className="universe-bar">
        <SpaceManager
          runtime={runtime}
          projectId={projectId}
          projectName={projectName}
          statuses={statuses}
          searchRef={searchRef}
          open={spaceMenuOpen}
          onToggle={() => setSpaceMenuOpen((value) => !value)}
          onClose={() => setSpaceMenuOpen(false)}
          onActivate={(id) => {
            setSpaceMenuOpen(false)
            dispatch({ type: 'space/activate', id })
          }}
          onCreate={(name) => {
            setSpaceMenuOpen(false)
            dispatch({ type: 'space/create', name, projectId })
          }}
          onRename={(id, name) => dispatch({ type: 'space/rename', id, name })}
          onCopy={(id) => dispatch({ type: 'space/copy', id })}
          onArchive={(id, archived) => dispatch({ type: 'space/archive', id, archived })}
          onRemove={(id) => dispatch({ type: 'space/remove', id })}
        />
        <div className="universe-bar-center">
          <div className="uni-segmented" role="group" aria-label="视图">
            <button
              tabIndex={0}
              type="button"
              aria-pressed={viewMode === 'edit'}
              onClick={() => switchView('edit')}
            >
              编辑视图
            </button>
            <button
              tabIndex={0}
              type="button"
              aria-pressed={viewMode === 'run'}
              onClick={() => switchView('run')}
            >
              运行视图
            </button>
          </div>
          {viewMode === 'run' && <span className="uni-status-capsule">{runSummary}</span>}
        </div>
        <div className="universe-bar-right">
          {bound && onOpenWorkflow && <button tabIndex={0} type="button" className="uni-button is-primary"
            disabled={replaying}
            title={replaying ? '历史回放是只读的，回到实时后可继续操作' : undefined}
            onClick={() => onOpenWorkflow(bound)}>任务与验收</button>}
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => setNonce((value) => value + 1)}
            title="重新读取宿主状态"
          >
            刷新状态
          </button>
          {storage && !providedStore && (
            <span className="universe-save" data-state={saveState}>
              {saveState === 'failed'
                ? '保存失败'
                : saveState === 'saved'
                  ? '布局已保存'
                  : saveState === 'restored'
                    ? '已恢复本地布局'
                    : '尚未保存'}
            </span>
          )}
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={xrayOn}
            title="算力透视：按住 E 可临时打开，只读，不改运行"
            onClick={() => setXray((value) => !value)}
          >
            算力透视
          </button>
          <span className="universe-sep" />
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={drawerOpen && panel === 'inspector'}
            onClick={() => {
              setPanel('inspector')
              setDrawerPinned(true)
            }}
          >
            详情
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={drawerOpen && panel === 'command'}
            onClick={() => {
              setPanel('command')
              setDrawerPinned(true)
            }}
          >
            指挥中心
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={drawerOpen && panel === 'constellation'}
            onClick={() => {
              setPanel('constellation')
              setDrawerPinned(true)
            }}
          >
            星座
          </button>
        </div>
      </header>
      {note && mode !== 'fixture' && (
        <p className="universe-note" role="note">
          {note}
        </p>
      )}
      {boot.load && boot.load.issues.length > 0 && (
        <p className="universe-note" role="note">
          {boot.load.status === 'refused'
            ? '本地空间未加载：' + boot.load.issues[0]!.message
            : '本地空间已恢复 ' + boot.load.issues.length + ' 处：' + boot.load.issues[0]!.message}
        </p>
      )}
      {saveError && (
        <p className="universe-notice" role="status">
          {saveError}
        </p>
      )}
      <div className="universe-main">
        <div className="universe-stage" ref={stageRef}>
        <div className="uni-stage-top" ref={topRef}>
          {attention.length > 0 && attentionLine.text && (
            <button
              tabIndex={0}
              type="button"
              className="uni-attention"
              data-tone={attentionLine.tone}
              onClick={() => focusAttention(attention[0]!.planetId)}
            >
              <span className="uni-attention-dot" aria-hidden="true" />
              {attentionLine.text}
            </button>
          )}
          {notice && (
            <span className="uni-receipt" role="status">
              {notice}
            </span>
          )}
          {issues.length > 0 && (
            <div className="uni-issues-strip" role="alert" aria-label="工作流异常告警">
              {issues.map((issue) => (
                <span key={issue} className="uni-issue-chip">{issue}</span>
              ))}
            </div>
          )}
          {gates.length > 0 && (
            <div className="uni-gates-strip" aria-label="人工门控">
              {gates.map((gate) => (
                <button
                  key={gate.id}
                  tabIndex={0}
                  type="button"
                  className="uni-gate-chip"
                  data-state={gate.state}
                  data-taken-over={gate.continuedFrom ? 'true' : undefined}
                  disabled={!bound || !onOpenWorkflow || replaying}
                  onClick={() => bound && onOpenWorkflow?.(bound)}
                >
                  <span className="uni-gate-kind">
                    {gate.kind === 'approval' ? '人工审批' : '人工交接'}
                  </span>
                  <strong>{gate.title}</strong>
                  <span className="uni-gate-state">{gate.continuedFrom ? '已人工接管' : gate.state}</span>
                </button>
              ))}
            </div>
          )}
          <ReplayScrubber
            timeline={timeline}
            step={replayStep}
            nameOf={nameOfPlanet}
            onStep={setReplayStep}
            ledgerTimeline={ledgerTimeline}
            cursorSeq={replayCursorState?.seq ?? null}
            loadingEarlier={loadingEarlier}
            earlierError={earlierError}
            onSelectSeq={(seq) => {
              if (!ledgerTimeline || seq === null) {
                setReplayCursorState(null)
                return
              }
              setReplayCursorState(replayCursor(ledgerTimeline, seq))
            }}
            onLoadEarlier={ledgerTimeline && ledgerTimeline.earlierBefore !== null && bound && onLoadEarlierEvents
              ? () => {
                  const before = ledgerTimeline.earlierBefore
                  if (before === null || loadingEarlier) return
                  const anchor = replayCursor(ledgerTimeline, before)
                  const activeKey = ledgerKey
                  setLoadingEarlier(true)
                  setEarlierError(null)
                  void onLoadEarlierEvents(before, bound)
                    .then((page) => {
                      const next = withEarlierEvents(ledgerTimeline, anchor, page)
                      if (!next) {
                        setEarlierError('未能合并更早事件，请刷新状态后重试。')
                        return
                      }
                      setMergedEarlier({ key: activeKey, timeline: next })
                    })
                    .catch(() => {
                      setEarlierError('未能加载更早事件，请稍后重试。')
                    })
                    .finally(() => {
                      setLoadingEarlier(false)
                    })
                }
              : undefined}
          />
        </div>
        {note && mode === 'fixture' && (
          <span className="uni-demo-chip" title={note}>
            样例数据
          </span>
        )}
        <PodActionsProvider value={podActions}>
        <SpaceCanvas
          key={space.id}
          space={space}
          statuses={boardStatuses}
          routeStatuses={routeStatuses}
          selectedPlanetId={runtime.selectedPlanetId}
          selectedRouteId={runtime.selectedRouteId}
          connectKind={connectKind}
          reducedMotion={reducedMotion}
          editable={viewMode === 'edit' && !replaying}
          locked={replaying}
          backgrounded={backgrounded}
          focusRequest={focusRequest}
          bands={bands}
          onGestureStart={() => {
            dispatch({ type: 'history/checkpoint' })
            setFollow(false)
          }}
          onGesture={() => {
            // The reader took the view: the follow steps back and says so.
            const after = followAfterGesture(followRef.current)
            if (after.notice) report(after.notice)
            setFollow(after.follow)
          }}
          onSelectPlanet={onSelectPlanet}
          onSelectRoute={onSelectRoute}
          onMovePlanet={onMovePlanet}
          onConnect={onConnect}
          onRemovePlanets={onRemovePlanets}
          onRemoveRoutes={onRemoveRoutes}
          onCopyPlanet={onCopyPlanet}
          onFocusPlanet={focusPlanet}
          onViewportChange={onViewportChange}
          onView={(viewport) => { viewRef.current = { zoom: viewport.zoom } }}
          details={details}
          workflowNodes={nodes}
          ghost={ghost}
          xray={xrayByPlanet}
          xrayOn={xrayOn}
        />
        </PodActionsProvider>
        {/* The floating island under the canvas. In the edit view it holds
            the canvas actions; in the run view it becomes the control of
            the space. */}
        <div className="uni-dock" role="toolbar" aria-label={viewMode === 'run' ? '运行控制' : '画布操作'} ref={dockRef}>
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={follow}
            title="有新节点需要处理时自动居中"
            onClick={() => setFollow((value) => !value)}
          >
            自动跟焦
          </button>
          {viewMode === 'edit' ? (
            <>
              <div className="uni-dock-menu">
                <button
                  tabIndex={0}
                  type="button"
                  className="uni-button is-primary"
                  aria-expanded={dockMenu === 'agents'}
                  disabled={replaying}
                  title={replaying ? '历史回放是只读的，回到实时后可继续操作' : undefined}
                  onClick={() => setDockMenu(dockMenu === 'agents' ? null : 'agents')}
                >
                  + 添加星球
                </button>
                {dockMenu === 'agents' && (
                  <div className="uni-dock-pop" role="menu">
                    {productAgentIds.map((agent) => (
                      <button
                        key={agent}
                        tabIndex={0}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setDockMenu(null)
                          addInstance(agent)
                        }}
                      >
                        <AgentLogo id={agent} />
                        {AGENT_DISPLAY_NAMES[agent]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="uni-dock-menu">
                <button
                  tabIndex={0}
                  type="button"
                  className="uni-button"
                  aria-expanded={dockMenu === 'kinds'}
                  disabled={replaying}
                  title={replaying ? '历史回放是只读的，回到实时后可继续操作' : undefined}
                  onClick={() => setDockMenu(dockMenu === 'kinds' ? null : 'kinds')}
                >
                  连线类型 · {CONNECT_KINDS.find((item) => item.kind === connectKind)?.label ?? '交接'}
                </button>
                {dockMenu === 'kinds' && (
                  <div className="uni-dock-pop is-wide" role="menu">
                    {CONNECT_KINDS.map((item) => (
                      <button
                        key={item.kind}
                        tabIndex={0}
                        type="button"
                        role="menuitem"
                        aria-pressed={connectKind === item.kind}
                        onClick={() => {
                          setDockMenu(null)
                          setConnectKind(item.kind)
                        }}
                      >
                        <strong>{item.label}</strong>
                        <small>{item.hint}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="universe-sep" />
              <button tabIndex={0} type="button" className="uni-button" onClick={layout}
                disabled={replaying}
                title={replaying ? '历史回放是只读的，回到实时后可继续操作' : undefined}>
                自动布局
              </button>
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={() => dispatch({ type: 'undo' })}
                disabled={replaying || runtime.past.length === 0}
                title={replaying ? '历史回放是只读的，回到实时后可继续操作' : undefined}
              >
                撤销
              </button>
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={() => dispatch({ type: 'redo' })}
                disabled={replaying || runtime.future.length === 0}
                title={replaying ? '历史回放是只读的，回到实时后可继续操作' : undefined}
              >
                重做
              </button>
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={focusSelected}
                disabled={!runtime.selectedPlanetId}
              >
                聚焦
              </button>
            </>
          ) : (
            <>
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={showControls}
              >
                运行控制
              </button>
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={focusNextAttention}
              >
                定位下一个需处理节点
              </button>
            </>
          )}
        </div>
        </div>
        {/* The right side is a drawer. It opens for what is selected and
            closes again when the selection goes. */}
        {drawerOpen && (
        <aside className="universe-drawer" aria-label="空间侧栏">
          <div className="universe-drawer-head">
            <span>{PANEL_TITLES[panel]}</span>
            <button
              tabIndex={0}
              type="button"
              className="uni-button"
              aria-label="收起侧栏"
              onClick={closeDrawer}
            >
              收起
            </button>
          </div>
        {panel === 'constellation' ? (
          <Constellation
            key={space.id}
            space={space}
            captureKey={space.id + '/' + projection.observed?.id + '/' + projection.observed?.revision}
            onCapture={bound && projection.observed?.state === 'done' && onCaptureTemplate ?
              () => onCaptureTemplate(bound) : undefined}
            onDraft={scope && onProposeTemplate ?
              (doc, goal) => onProposeTemplate(doc, goal, scope) : undefined}
            onProposeLayout={scope && onProposeLayout && !replaying ?
              (layoutDraft, review) => onProposeLayout(layoutDraft, review, scope) : undefined}
            projectId={projectId}
            onApplyMethodProposal={scope && onApplyMethodProposal && !replaying ?
              (proposal) => onApplyMethodProposal(proposal, scope) : undefined}
            onOpenWorkflowId={scope && onOpenWorkflowId && !replaying ?
              (flowId) => onOpenWorkflowId(flowId, scope) : undefined}
            onAddAgent={!replaying ? addInstance : undefined}
            templates={templates}
            onSaveTemplate={saveTemplate}
            onDeleteTemplate={deleteTemplate}
            onCreateFromTemplate={createFromTemplate}
            onReplaceWithTemplate={replaceWithTemplate}
            onImport={importTemplate}
            onExport={exportTemplate}
            onSaveProposal={saveProposal}
            onCopyTemplate={copyTemplate}
            onProposalChange={onProposalChange}
          />
        ) : panel === 'command' ? (
          <CommandCenter
            space={space}
            statuses={statuses}
            nodes={nodes}
            projectEnergy={energy}
            projectBudget={projectBudget}
            routeStatuses={routeStatuses}
            gates={gates}
            issues={issues}
            context={context}
            sessionAction={open}
            onFocus={focusPlanet}
            onOpenWorkflow={bound && onOpenWorkflow && !replaying ? () => onOpenWorkflow(bound) : undefined}
            onProposeGoal={scope && onProposeGoal && !replaying ?
              (agent, goal, review) => onProposeGoal(agent, goal, scope, !!review) : undefined}
          />
        ) : (
          <Inspector
            projectEnergy={energy}
            runtime={runtime}
            space={space}
            projectId={projectId}
            statuses={statuses}
            routeStatuses={routeStatuses}
            nodes={nodes}
            flows={flows}
            choices={choices}
            onBindNode={(id, nodeId) => dispatch({ type: 'planet/update', id, patch: { nodeId, sessionId: null } })}
            details={details}
            controls={controls}
            actionVersion={JSON.stringify([space.id, space.workflow, projection.observed?.revision])}
            readOnly={viewMode === 'run' || replaying}
            sessionAction={open}
            onTakeOverNode={bound && onTakeOverNode && !replaying ?
              planetId => onTakeOverNode(planetId, bound) : undefined}
            onPrepareRejection={bound && onPrepareRejection && !replaying ?
              (planetId, reason) => onPrepareRejection(planetId, reason, bound) : undefined}
            onRequestAction={bound && onRequestAction ?
              (planetId, action, _scope, reason) => onRequestAction(planetId, action, bound, reason) : undefined}
            onRequestControl={bound && onRequestControl ? control => onRequestControl(control, bound) : undefined}
            onBindWorkflow={(workflow) =>
              dispatch({ type: 'space/bindWorkflow', id: space.id, workflow })
            }
            onRenamePlanet={(id, name) => dispatch({ type: 'planet/update', id, patch: { name } })}
            onSetRole={(id, role) => dispatch({ type: 'planet/update', id, patch: { role } })}
            onSetGoal={(id, goal) => dispatch({ type: 'planet/update', id, patch: { goal } })}
            onSetWorkingDirectory={(id, workingDirectory) =>
              dispatch({ type: 'planet/update', id, patch: { workingDirectory } })
            }
            onRemovePlanet={(id) => dispatch({ type: 'planet/remove', id })}
            onRemoveRoute={(id) => dispatch({ type: 'route/remove', id })}
          />
        )}
        </aside>
        )}
      </div>
    </div>
  )
}

export default UniverseView
