import { Channel, invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowUp,
  Bot,
  Cable,
  Check,
  Database,
  FileText,
  Folder,
  FolderPlus,
  House,
  LayoutGrid,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  ShieldCheck,
  Square,
  Sun,
  Trash2,
} from 'lucide-react'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
import { ActivityPanel } from './ActivityPanel'
import { DshNativePanel } from './DshNativePanel'
import { NativePreview } from './NativePreview'
import { codexAutoConnectBlock, codexAutoReconnectBlock } from './connectionLifecycle'
import { ContinuityPanel } from './ContinuityPanel'
import { ControlCenterNative, deriveCodexLiveStatus } from './ControlCenterNative'
import {
  continuityInspect,
  continuityList,
  continuityLookup,
  continuityMutate,
  type AttemptLookup,
  type Baseline,
  type GoalSummary,
  type TaskInspect,
} from './continuity'
import {
  schedulerAgents,
  schedulerEvaluate,
  schedulerPolicy,
  schedulerPools,
  schedulerQuota,
  schedulerReservations,
  schedulerUsage,
  type PolicySnapshot,
  type PoolSnapshot,
  type QuotaHistoryEntry,
  type ReservationRecord,
  type SchedulerAgentEntry,
  type SchedulerDecision,
  type UsageLedgerRecord,
} from './scheduler'
import {
  cancelBindingKey,
  canRequestCancel,
  createEmptyWorkspaceBinding,
  evaluateSecurityGates,
  isLiveChatAdmitted,
  isProfileAdmittedForLive,
  loadWorkspaceBindings,
  parseHarnessCapabilities,
  parsePathListInput,
  profileLabel,
  removeWorkspaceBinding,
  saveWorkspaceBinding,
  validateWorkspaceBinding,
  type ExecutionProfileId,
  type HarnessCapabilityState,
  type WorkspaceBindingDraft,
} from './harness'
import {
  ExecutionProfilePanel,
  SecurityGatesBanner,
  WorkspaceIdentityCard,
} from './HarnessPanels'
import { type Catalog, effortPlaceholder, type ModelSpec, selectEffortOnModelChange, validateSelection } from './models'
import {
  beginConnectAttempt,
  completeConnectAttempt,
  connectionPhaseLabel,
  connectionPhaseTone,
  createActivityState,
  eventCursor,
  failConnectAttempt,
  formatElapsed,
  isConnectedPhase,
  markCancelInvokeAccepted,
  markManualDisconnect,
  reduceRuntimeEvent,
  resolveThreadContinuity,
  sessionChoice,
  shortId,
  type RuntimeActivityState,
  type RuntimeEvent,
} from './runtime'
import { Dialog } from './parts'
import { createRequestGate } from './requestGate'
import { runContextBoundContinuityWrite, type ContinuityWriteOutcome } from './continuityWrite'
import {
  beginObservation,
  emptyObservation,
  selectTaskAfterList,
  settleObservation,
  visibleObservation,
  type ObservationScope,
} from './observation'
import {
  emptyContinuityObservationBook,
  emptySchedulerObservationBook,
  type ContinuityObservationBook,
  type ControlCenterObservationBook,
  type SchedulerObservationBook,
} from './observationModel'
import './desktop.css'

type Item = { id: number; name: string }
type Resource = Item & { text: string }
type Snapshot = {
  projects: Item[]
  sessions: Item[]
  resources: Resource[]
  project: number | null
  session: number | null
  turns: {
    id: number
    prompt: string
    reply: string | null
    model: string | null
    requestedEffort: string | null
    effectiveEffort: string | null
    runtimeId: string | null
    requestId: string | null
    threadId: string | null
    turnId: string | null
    state: 'completed' | 'unknown' | 'pending' | 'note'
  }[]
}
type Adapter = { executable: string | null; warning: string | null; blocked: boolean }

const titles = {
  project: '新建项目',
  session: '新建会话',
  resource: '添加项目资源',
  renameProject: '重命名项目',
  renameSession: '重命名会话',
  removeResource: '移除资源',
  workspaceBinding: '绑定工程工作区身份（本地声明）',
  connect: '连接 Codex',
  send: '确认发送',
}
type Modal = keyof typeof titles
const read = (edit?: object) => invoke<Snapshot>('workspace', { edit: edit ?? null })

export function Desktop() {
  const [data, setData] = useState<Snapshot>()
  const [adapter, setAdapter] = useState<Adapter>()
  const [capabilityState, setCapabilityState] = useState<HarnessCapabilityState>({ status: 'loading' })
  const [selectedProfile, setSelectedProfile] = useState<ExecutionProfileId>('chatOnly')
  const [profileOpen, setProfileOpen] = useState(false)
  const [workspaceBindings, setWorkspaceBindings] = useState<Record<number, WorkspaceBindingDraft>>(
    () => loadWorkspaceBindings(),
  )
  const [bindingForm, setBindingForm] = useState<WorkspaceBindingDraft>(() =>
    createEmptyWorkspaceBinding(0),
  )
  const [allowPathsText, setAllowPathsText] = useState('src')
  const [denyPathsText, setDenyPathsText] = useState('src/private')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [modal, setModal] = useState<Modal>()
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [resource, setResource] = useState<Resource>()
  const [catalogEpoch, setCatalogEpoch] = useState<number | null>(null)
  const [models, setModels] = useState<ModelSpec[]>([])
  const [choices, setChoices] = useState<Record<number, { model: string; effort: string }>>({})
  const runtime = useRef('')
  const connectAttempt = useRef(0)
  const active = useRef('')
  const activeSession = useRef<number | null>(null)
  const cancelSentRef = useRef<string | null>(null)
  const [sentCancelKey, setSentCancelKey] = useState<string | null>(null)
  const [activity, setActivity] = useState('')
  const [activityState, setActivityState] = useState<RuntimeActivityState>(() =>
    createActivityState(),
  )
  const [activityOpen, setActivityOpen] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [delta, setDelta] = useState('')
  const [light, setLight] = useState(() => localStorage.getItem('libravion.theme') === 'light')
  const [dshVisited, setDshVisited] = useState(false)
  const [view, setView] = useState<'workspace' | 'control' | 'dsh' | 'preview'>('workspace')
  const [autoConnectNote, setAutoConnectNote] = useState('')
  const [noProviderMode, setNoProviderMode] = useState<boolean | null>(null)
  const autoConnectAttempted = useRef(false)
  const autoReconnectUsed = useRef(false)
  const autoReconnectInFlight = useRef(false)
  const [rightTab, setRightTab] = useState<'continuity' | 'workspace'>('continuity')
  const [continuityObservations, setContinuityObservations] = useState<ContinuityObservationBook>(
    () => emptyContinuityObservationBook(),
  )
  const [schedulerObservations, setSchedulerObservations] = useState<SchedulerObservationBook>(
    () => emptySchedulerObservationBook(),
  )
  const [selectedGoalId, setSelectedGoalId] = useState<number | null>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null)
  const [selectedPoolId, setSelectedPoolId] = useState<string | null>(null)
  // Busy/error UI is bound to the exact Project + selection context that started it.
  const [continuityBusyFor, setContinuityBusyFor] = useState<string | null>(null)
  const [ambiguousReceipt, setAmbiguousReceipt] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const working = useRef(false)

  const project = data?.projects.find(p => p.id === data.project)
  const session = data?.sessions.find(s => s.id === data.session)
  const projectBinding = project ? workspaceBindings[project.id] : undefined
  const continuityGate = useRef(createRequestGate())
  const inspectGate = useRef(createRequestGate())
  const lookupGate = useRef(createRequestGate())
  const schedulerGate = useRef(createRequestGate())
  // Selection keys captured by async responses. Mutated together with state
  // so a response for a previous Task, Goal, Pool or request cannot land.
  const selectionRef = useRef({
    projectId: project?.id ?? null,
    goalId: selectedGoalId,
    taskId: selectedTaskId,
    poolId: selectedPoolId,
  })
  selectionRef.current.projectId = project?.id ?? null
  selectionRef.current.goalId = selectedGoalId
  selectionRef.current.taskId = selectedTaskId
  selectionRef.current.poolId = selectedPoolId
  // Snapshots carry per-dimension selection generations. context is bumped by
  // explicit selection changes and is what old mutation receipts are bound to.
  const epochsRef = useRef({ project: 0, task: 0, pool: 0, context: 0 })
  const lastObservedProjectId = useRef<number | null | undefined>(undefined)
  const taskClearedRef = useRef(false)
  const contextKey = `${project?.id ?? 'none'}:${epochsRef.current.context}`
  const contextKeyRef = useRef(contextKey)
  contextKeyRef.current = contextKey

  const projectScope: ObservationScope = {
    projectId: project?.id ?? null,
    taskId: null,
    poolId: null,
  }
  const taskScope: ObservationScope = {
    projectId: project?.id ?? null,
    taskId: selectedTaskId,
    poolId: null,
  }
  const poolScope: ObservationScope = {
    projectId: project?.id ?? null,
    taskId: null,
    poolId: selectedPoolId,
  }
  const goalsView = visibleObservation(
    continuityObservations.goals,
    projectScope,
    epochsRef.current.project,
  )
  const inspectView = visibleObservation(
    continuityObservations.inspect,
    taskScope,
    epochsRef.current.task,
  )
  const lookupView = visibleObservation(
    continuityObservations.lookup,
    taskScope,
    epochsRef.current.task,
  )
  const poolsView = visibleObservation(
    schedulerObservations.pools,
    projectScope,
    epochsRef.current.project,
  )
  const policyView = visibleObservation(
    schedulerObservations.policy,
    projectScope,
    epochsRef.current.project,
  )
  const quotaView = visibleObservation(schedulerObservations.quota, poolScope, epochsRef.current.pool)
  const agentsView = visibleObservation(
    schedulerObservations.agents,
    taskScope,
    epochsRef.current.task,
  )
  const decisionView = visibleObservation(
    schedulerObservations.decision,
    taskScope,
    epochsRef.current.task,
  )
  const reservationsView = visibleObservation(
    schedulerObservations.reservations,
    taskScope,
    epochsRef.current.task,
  )
  const usageView = visibleObservation(
    schedulerObservations.usage,
    taskScope,
    epochsRef.current.task,
  )

  const goals = goalsView?.data ?? []
  const taskInspect = inspectView?.data ?? null
  const lookupResult = lookupView?.data ?? null
  const pools = poolsView?.data ?? []
  const quotaHistory = quotaView?.data ?? []
  const agentsList = agentsView?.data ?? []
  const schedulerPolicyData = policyView?.data ?? null
  const decision = decisionView?.data ?? null
  const reservations = reservationsView?.data ?? []
  const usageList = usageView?.data ?? []
  const continuityError =
    goalsView?.status === 'error' ? (goalsView.error ?? 'continuity list observation error') : ''
  const inspectError =
    inspectView?.status === 'error' ? (inspectView.error ?? 'task inspect observation error') : ''
  const lookupError =
    lookupView?.status === 'error' ? (lookupView.error ?? 'lookup observation error') : ''
  const schedulerViews = [
    poolsView,
    policyView,
    quotaView,
    agentsView,
    decisionView,
    reservationsView,
    usageView,
  ]
  const schedulerLoading = schedulerViews.some(view => view?.status === 'loading')
  const schedulerErrors = schedulerViews.flatMap(view =>
    view && (view.status === 'error' || view.status === 'partial')
      ? [view.error ?? (view.missing.join(', ') || 'observation incomplete')]
      : [],
  )
  const continuityBusy = continuityBusyFor === contextKey
  const controlCenterObservations: ControlCenterObservationBook = {
    pools: poolsView ?? emptyObservation<PoolSnapshot[]>(),
    policy: policyView ?? emptyObservation<PolicySnapshot | null>(),
    quota: quotaView ?? emptyObservation<QuotaHistoryEntry[]>(),
    agents: agentsView ?? emptyObservation<SchedulerAgentEntry[]>(),
    decision: decisionView ?? emptyObservation<SchedulerDecision | null>(),
    reservations: reservationsView ?? emptyObservation<ReservationRecord[]>(),
    usage: usageView ?? emptyObservation<UsageLedgerRecord[]>(),
    inspect: inspectView ?? emptyObservation<TaskInspect | null>(),
  }
  const first = models[0]?.model ?? ''
  const choice = sessionChoice(choices, session?.id, data?.turns ?? [], {
    model: first,
    effort: selectEffortOnModelChange(models, first),
  })
  const model = models.some(m => m.model === choice.model) ? choice.model : ''
  const effort = validateSelection(models, model, choice.effort || null).ok ? choice.effort : ''
  const currentModel = models.find(m => m.model === model)
  const selection = validateSelection(models, model, effort || null)
  const draft = session ? (drafts[session.id] ?? '') : ''
  const unresolved = data?.turns.some(t => ['pending', 'unknown'].includes(t.state)) ?? false
  const continuity = resolveThreadContinuity(session?.id, data?.turns ?? [], activityState)

  const chatAdmitted = isLiveChatAdmitted(capabilityState)
  const profileAdmitted = isProfileAdmittedForLive(capabilityState, selectedProfile)
  const stopBlocked = activityState.stopState.stopUnknown?.active === true
  const turnActive = busy === '等待 Codex 回复'
  const canCancel = canRequestCancel({
    capState: capabilityState,
    runtimeId: runtime.current,
    activeBinding: activityState.activeTurnBinding,
    turnActive,
    sentCancelKey,
  })
  const cancelPending =
    sentCancelKey !== null &&
    activityState.activeTurnBinding !== null &&
    sentCancelKey === cancelBindingKey(activityState.activeTurnBinding)
  const gateNotices = evaluateSecurityGates({
    capState: capabilityState,
    selectedProfile,
    adapter,
    runtime: activityState,
  })
  const codexLiveStatus = deriveCodexLiveStatus({
    capabilityState,
    adapter,
    activityState,
    selectedProfile,
  })
  const activeGoal = goals.find(g => g.id === selectedGoalId) ?? goals[0] ?? null
  const activeTaskSummary =
    goals.flatMap(g => g.tasks).find(t => t.id === selectedTaskId) ?? null

  async function refreshContinuity(projectId: number | undefined) {
    const gate = continuityGate.current
    const request = gate.begin()
    inspectGate.current.invalidate()
    lookupGate.current.invalidate()
    if (!projectId) {
      setSelectedGoalId(null)
      setSelectedTaskId(null)
      selectionRef.current.goalId = null
      selectionRef.current.taskId = null
      setContinuityObservations(prev => ({
        ...prev,
        goals: emptyObservation<GoalSummary[]>(),
        inspect: emptyObservation<TaskInspect | null>(),
        lookup: emptyObservation<AttemptLookup | null>(),
      }))
      return
    }
    const projectEpoch = epochsRef.current.project
    const scope: ObservationScope = { projectId, taskId: null, poolId: null }
    const token = { scope, selectionEpoch: projectEpoch, requestId: request }
    setContinuityObservations(prev => ({
      ...prev,
      goals: beginObservation(prev.goals, scope, projectEpoch, request),
    }))
    try {
      const list = await continuityList(projectId)
      if (!gate.isCurrent(request) || epochsRef.current.project !== projectEpoch) return
      setContinuityObservations(prev => ({
        ...prev,
        goals: settleObservation(prev.goals, token, { status: 'known', data: list }),
      }))
      const selected = selectionRef.current
      const nextGoal = list.find(g => g.id === selected.goalId) ?? list[0] ?? null
      if ((nextGoal?.id ?? null) !== selected.goalId) {
        selectionRef.current.goalId = nextGoal?.id ?? null
        setSelectedGoalId(nextGoal?.id ?? null)
      }
      const allTasks = list.flatMap(g => g.tasks)
      const keepTask = selectTaskAfterList(
        selected.taskId,
        taskClearedRef.current,
        allTasks,
        nextGoal?.tasks[0] ?? null,
      )
      if (keepTask) {
        await inspectTaskById(keepTask.id, keepTask.baseline)
      } else {
        if (selectionRef.current.taskId !== null) epochsRef.current.task += 1
        selectionRef.current.taskId = null
        setSelectedTaskId(null)
        setContinuityObservations(prev => ({
          ...prev,
          inspect: emptyObservation<TaskInspect | null>(),
          lookup: emptyObservation<AttemptLookup | null>(),
        }))
      }
    } catch (err) {
      if (!gate.isCurrent(request) || epochsRef.current.project !== projectEpoch) return
      setContinuityObservations(prev => ({
        ...prev,
        goals: settleObservation(prev.goals, token, { status: 'error', error: String(err) }),
      }))
    }
  }

  async function inspectTaskById(taskId: number, baseline: Baseline) {
    const gate = inspectGate.current
    const request = gate.begin()
    lookupGate.current.invalidate()
    if (selectionRef.current.taskId !== taskId) epochsRef.current.task += 1
    const taskEpoch = epochsRef.current.task
    const scope: ObservationScope = {
      projectId: selectionRef.current.projectId,
      taskId,
      poolId: null,
    }
    const token = { scope, selectionEpoch: taskEpoch, requestId: request }
    selectionRef.current.taskId = taskId
    taskClearedRef.current = false
    setSelectedTaskId(taskId)
    setContinuityObservations(prev => ({
      ...prev,
      inspect: beginObservation(prev.inspect, scope, taskEpoch, request),
      lookup: emptyObservation<AttemptLookup | null>(),
    }))
    try {
      const inspected = await continuityInspect(taskId, baseline)
      if (
        !gate.isCurrent(request) ||
        selectionRef.current.taskId !== taskId ||
        epochsRef.current.task !== taskEpoch
      )
        return
      setContinuityObservations(prev => ({
        ...prev,
        inspect: settleObservation(prev.inspect, token, { status: 'known', data: inspected }),
      }))
    } catch (err) {
      if (
        !gate.isCurrent(request) ||
        selectionRef.current.taskId !== taskId ||
        epochsRef.current.task !== taskEpoch
      )
        return
      setContinuityObservations(prev => ({
        ...prev,
        inspect: settleObservation(prev.inspect, token, { status: 'error', error: String(err) }),
      }))
    }
  }

  async function refreshScheduler(taskId: number | null, poolId: string | null) {
    const gate = schedulerGate.current
    const request = gate.begin()
    const projectId = selectionRef.current.projectId
    const projectEpoch = epochsRef.current.project
    const taskEpoch = epochsRef.current.task
    const poolEpoch = epochsRef.current.pool
    const isCurrent = () =>
      gate.isCurrent(request) &&
      selectionRef.current.projectId === projectId &&
      selectionRef.current.taskId === taskId &&
      selectionRef.current.poolId === poolId &&
      epochsRef.current.project === projectEpoch &&
      epochsRef.current.task === taskEpoch &&
      epochsRef.current.pool === poolEpoch
    const projectScope: ObservationScope = { projectId, taskId: null, poolId: null }
    const taskScope: ObservationScope = { projectId, taskId, poolId: null }
    const poolScope: ObservationScope = { projectId, taskId: null, poolId }
    const projectToken = { scope: projectScope, selectionEpoch: projectEpoch, requestId: request }
    const taskToken = { scope: taskScope, selectionEpoch: taskEpoch, requestId: request }
    const poolToken = { scope: poolScope, selectionEpoch: poolEpoch, requestId: request }

    setSchedulerObservations(prev => ({
      ...prev,
      pools: beginObservation(prev.pools, projectScope, projectEpoch, request),
      policy: beginObservation(prev.policy, projectScope, projectEpoch, request),
      quota: poolId
        ? beginObservation(prev.quota, poolScope, poolEpoch, request)
        : emptyObservation<QuotaHistoryEntry[]>(),
      agents:
        taskId !== null
          ? beginObservation(prev.agents, taskScope, taskEpoch, request)
          : emptyObservation<SchedulerAgentEntry[]>(),
      decision:
        taskId !== null
          ? beginObservation(prev.decision, taskScope, taskEpoch, request)
          : emptyObservation<SchedulerDecision | null>(),
      reservations:
        taskId !== null
          ? beginObservation(prev.reservations, taskScope, taskEpoch, request)
          : emptyObservation<ReservationRecord[]>(),
      usage:
        taskId !== null
          ? beginObservation(prev.usage, taskScope, taskEpoch, request)
          : emptyObservation<UsageLedgerRecord[]>(),
    }))

    let loadedPools: PoolSnapshot[] = []
    let poolsKnown = true
    try {
      loadedPools = await schedulerPools()
      if (!isCurrent()) return
      setSchedulerObservations(prev => ({
        ...prev,
        pools: settleObservation(prev.pools, projectToken, { status: 'known', data: loadedPools }),
      }))
    } catch (err) {
      if (!isCurrent()) return
      poolsKnown = false
      setSchedulerObservations(prev => ({
        ...prev,
        pools: settleObservation(prev.pools, projectToken, {
          status: 'error',
          error: 'pools: ' + String(err),
        }),
      }))
    }

    try {
      const policy = await schedulerPolicy()
      if (!isCurrent()) return
      setSchedulerObservations(prev => ({
        ...prev,
        policy: settleObservation(prev.policy, projectToken, { status: 'known', data: policy }),
      }))
    } catch (err) {
      if (!isCurrent()) return
      setSchedulerObservations(prev => ({
        ...prev,
        policy: settleObservation(prev.policy, projectToken, {
          status: 'error',
          error: 'policy: ' + String(err),
        }),
      }))
    }

    if (poolsKnown) {
      const effectivePool =
        poolId && loadedPools.some(p => p.id === poolId) ? poolId : loadedPools[0]?.id ?? null
      if (effectivePool !== poolId) {
        epochsRef.current.pool += 1
        selectionRef.current.poolId = effectivePool
        setSelectedPoolId(effectivePool)
        return
      }
    }

    if (poolId) {
      try {
        const history = await schedulerQuota(poolId)
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          quota: settleObservation(prev.quota, poolToken, { status: 'known', data: history }),
        }))
      } catch (err) {
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          quota: settleObservation(prev.quota, poolToken, {
            status: 'error',
            error: 'quota(' + poolId + '): ' + String(err),
          }),
        }))
      }
    }

    if (taskId !== null) {
      try {
        const agents = await schedulerAgents(taskId)
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          agents: settleObservation(prev.agents, taskToken, { status: 'known', data: agents }),
        }))
      } catch (err) {
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          agents: settleObservation(prev.agents, taskToken, {
            status: 'error',
            error: 'agents: ' + String(err),
          }),
        }))
      }
      try {
        const nextDecision = await schedulerEvaluate(taskId)
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          decision: settleObservation(prev.decision, taskToken, {
            status: 'known',
            data: nextDecision,
          }),
        }))
      } catch (err) {
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          decision: settleObservation(prev.decision, taskToken, {
            status: 'error',
            error: 'evaluate: ' + String(err),
          }),
        }))
      }
      try {
        const nextReservations = await schedulerReservations(taskId)
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          reservations: settleObservation(prev.reservations, taskToken, {
            status: 'known',
            data: nextReservations,
          }),
        }))
      } catch (err) {
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          reservations: settleObservation(prev.reservations, taskToken, {
            status: 'error',
            error: 'reservations: ' + String(err),
          }),
        }))
      }
      try {
        const nextUsage = await schedulerUsage(taskId)
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          usage: settleObservation(prev.usage, taskToken, {
            status: 'known',
            data: nextUsage,
          }),
        }))
      } catch (err) {
        if (!isCurrent()) return
        setSchedulerObservations(prev => ({
          ...prev,
          usage: settleObservation(prev.usage, taskToken, {
            status: 'error',
            error: 'usage: ' + String(err),
          }),
        }))
      }
    }
  }

  function runContinuityWrite(
    request: Parameters<typeof continuityMutate>[0],
    onSuccess?: (id: number | null) => void,
  ): Promise<ContinuityWriteOutcome> {
    return runContextBoundContinuityWrite(
      {
        contextKey: () => contextKeyRef.current,
        projectId: () => selectionRef.current.projectId,
        write: continuityMutate,
        refreshContinuity,
        setContinuityBusyFor,
        setAmbiguousReceipt,
      },
      request,
      onSuccess,
    )
  }

  useEffect(() => {
    let current = true
    read()
      .then(db => {
        if (current) setData(db)
      })
      .catch(e => {
        if (current) setError(String(e))
      })
    invoke<unknown>('harness_capabilities')
      .then(raw => {
        if (current) setCapabilityState(parseHarnessCapabilities(raw))
      })
      .catch(e => {
        if (current) {
          setCapabilityState({
            status: 'blocked',
            capabilities: null,
            reason: `能力查询失败（已关闭连接与发送入口）：${String(e)}`,
          })
        }
      })
    invoke<Adapter>('adapter')
      .then(a => {
        if (current) setAdapter(a)
      })
      .catch(e => {
        if (current) {
          setAdapter({
            executable: null,
            warning: `运行环境预检失败：${String(e)}`,
            blocked: true,
          })
        }
      })
    invoke<{ noProvider?: boolean }>('gui_test_mode')
      .then(mode => {
        if (current) setNoProviderMode(mode?.noProvider === true)
      })
      .catch(() => {
        // Older hosts/tests without the command keep normal operation.
        if (current) setNoProviderMode(false)
      })
    return () => {
      current = false
    }
  }, [])

  // Persistent workbench: once the local data, adapter and harness capability
  // are all known, try Codex exactly once. A failure is shown and leaves the
  // manual "连接 Codex" recovery path untouched; there is no retry loop.
  useEffect(() => {
    if (autoConnectAttempted.current) return
    if (noProviderMode === null) return
    if (noProviderMode) {
      autoConnectAttempted.current = true
      setAutoConnectNote('无 Provider GUI 测试模式：已禁止 Codex 自动初始化（Provider 启动次数 0）')
      return
    }
    if (!data || adapter === undefined || capabilityState.status === 'loading') return
    if (busy || working.current || models.length > 0 || activityState.phase !== 'disconnected') return
    autoConnectAttempted.current = true
    const blocker = codexAutoConnectBlock({
      dataLoaded: true,
      adapter,
      capabilityState,
      stopBlocked,
      phase: activityState.phase,
      hasModels: models.length > 0,
      busy: false,
    })
    if (blocker) {
      setAutoConnectNote(`Codex 未自动初始化：${blocker}`)
      return
    }
    autoReconnectUsed.current = false
    void run('正在自动连接 Codex', connectCodex)
  }, [data, adapter, capabilityState, busy, models.length, activityState.phase, stopBlocked, noProviderMode])

  // One limited reconnect only after a confirmed old-process exit and with no
  // pending/unknown turn. It connects (no message resend) and never loops.
  useEffect(() => {
    if (noProviderMode) return
    if (autoReconnectUsed.current || autoReconnectInFlight.current) return
    const blocker = codexAutoReconnectBlock({
      activityState,
      adapter,
      capabilityState,
      busy: !!busy || working.current,
      unresolved,
      autoReconnectUsed: autoReconnectUsed.current,
    })
    if (blocker) return
    autoReconnectUsed.current = true
    autoReconnectInFlight.current = true
    autoConnectAttempted.current = true
    setAutoConnectNote('Codex 异常断线：旧进程退出已确认且无未决轮次，正在执行一次有限重连（不重发消息）…')
    void run('正在有限重连 Codex', async () => {
      try {
        await connectCodex()
      } finally {
        autoReconnectInFlight.current = false
      }
    })
  }, [activityState, adapter, capabilityState, busy, unresolved, noProviderMode])

  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    localStorage.setItem('libravion.theme', light ? 'light' : 'dark')
  }, [light])

  useEffect(() => {
    if (!isConnectedPhase(activityState.phase) && !busy) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activityState.phase, busy])

  useEffect(() => {
    end.current?.scrollIntoView()
  }, [data, delta])

  useEffect(() => {
    const projectId = project?.id ?? null
    if (lastObservedProjectId.current !== projectId) {
      lastObservedProjectId.current = projectId
      epochsRef.current.project += 1
      epochsRef.current.task += 1
      epochsRef.current.pool += 1
      epochsRef.current.context += 1
      taskClearedRef.current = false
      selectionRef.current.goalId = null
      selectionRef.current.taskId = null
      selectionRef.current.poolId = null
      setSelectedGoalId(null)
      setSelectedTaskId(null)
      setSelectedPoolId(null)
      setAmbiguousReceipt('')
      setSchedulerObservations(emptySchedulerObservationBook())
      setContinuityObservations(prev => ({
        ...prev,
        goals: emptyObservation<GoalSummary[]>(),
        inspect: emptyObservation<TaskInspect | null>(),
        lookup: emptyObservation<AttemptLookup | null>(),
      }))
    }
    void refreshContinuity(project?.id)
    return () => {
      continuityGate.current.invalidate()
      inspectGate.current.invalidate()
      lookupGate.current.invalidate()
      schedulerGate.current.invalidate()
    }
  }, [project?.id])

  useEffect(() => {
    if (view === 'control') {
      void refreshScheduler(selectedTaskId, selectedPoolId)
    }
  }, [view, selectedTaskId, selectedPoolId])

  useEffect(() => {
    setAmbiguousReceipt('')
  }, [contextKey])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (modal || !(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return
      if (event.shiftKey && event.key.toLowerCase() === 'm') {
        event.preventDefault()
        setView(v => (v === 'workspace' ? 'control' : 'workspace'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modal])

  function open(kind: Modal, initial = '') {
    if (kind === 'connect') {
      setAdapter(undefined)
      invoke<Adapter>('adapter')
        .then(setAdapter)
        .catch(e => setError(String(e)))
    }
    if (kind === 'workspaceBinding' && project) {
      const existing = workspaceBindings[project.id] ?? createEmptyWorkspaceBinding(project.id)
      setBindingForm(existing)
      setAllowPathsText(existing.allowPaths.join(', '))
      setDenyPathsText(existing.denyPaths.join(', '))
    }
    setError('')
    setName(initial)
    setText('')
    setModal(kind)
  }

  async function run(label: string, fn: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setBusy(label)
    setError('')
    try {
      await fn()
      setModal(undefined)
    } catch (e) {
      setError(String(e))
    } finally {
      working.current = false
      setBusy('')
      setDelta('')
    }
  }

  const save = (edit: object) =>
    run('正在保存', async () => {
      setData(await read(edit))
    })
  const select = (projectId: number | null, sessionId: number | null = null) =>
    save({ kind: 'select', project: projectId, session: sessionId })

  function update(value: string) {
    if (session) setDrafts(prev => ({ ...prev, [session.id]: value }))
  }

  function selectModel(nextModel: string, nextEffort = selectEffortOnModelChange(models, nextModel)) {
    if (session) setChoices(prev => ({ ...prev, [session.id]: { model: nextModel, effort: nextEffort } }))
  }

  function clearConnection(keepRuntimeForRetry = false) {
    if (!keepRuntimeForRetry) runtime.current = ''
    setModels([])
    setCatalogEpoch(null)
    setActivity('')
  }

  function disconnect() {
    return run('正在断开', async () => {
      await invoke('disconnect', { runtimeId: runtime.current })
      clearConnection()
      setActivityState(prev => markManualDisconnect(prev))
    })
  }

  async function cancelActiveTurn() {
    const binding = activityState.activeTurnBinding
    if (
      !canRequestCancel({
        capState: capabilityState,
        runtimeId: runtime.current,
        activeBinding: binding,
        turnActive: busy === '等待 Codex 回复',
        sentCancelKey: cancelSentRef.current,
      }) ||
      !binding
    ) {
      return
    }
    const key = cancelBindingKey(binding)
    cancelSentRef.current = key
    setSentCancelKey(key)
    try {
      // Must invoke directly without going through run(), because working.current is true during send_text.
      await invoke('cancel_turn', { binding })
      setActivityState(prev => markCancelInvokeAccepted(prev, binding))
      setActivity('已受理取消请求，等待原生中断')
    } catch (e) {
      setError(`取消请求失败：${String(e)}`)
    }
  }

  async function connectCodex() {
    if (noProviderMode) {
      throw new Error('无 Provider GUI 测试模式已禁用 Codex 连接（LIBRAVION_GUI_NO_PROVIDER=1）')
    }
    if (!chatAdmitted) {
      throw new Error('Harness 能力查询未通过或 chatOnly 未准入，已关闭连接入口')
    }
    if (stopBlocked) {
      throw new Error('停止证明缺失（Stop Unknown），禁止重新连接')
    }
    const attempt = ++connectAttempt.current
    let boundRuntime = ''
    let sawUnknownStopOrProcess = false
    setActivityState(prev => beginConnectAttempt(prev))
    const events = new Channel<RuntimeEvent>()
    const accept = eventCursor()
    events.onmessage = event => {
      if (attempt !== connectAttempt.current) return
      const result = accept(event)
      if (result === 'ignored') return
      if (!boundRuntime) {
        boundRuntime = event.runtimeId
        runtime.current = event.runtimeId
      } else if (event.runtimeId !== boundRuntime) {
        return
      }
      setActivityState(prev => reduceRuntimeEvent(prev, event, result))
      if (result === 'gap') {
        setError('事件有缺口，请核对本地记录。')
        if (!working.current) read().then(setData).catch(() => {})
      }
      if (event.kind === 'stop.unknown') {
        sawUnknownStopOrProcess = true
        clearConnection(true)
        setError('停止状态未证实（Stop Unknown），禁止重派或重连')
        return
      }
      if (event.kind === 'runtime.disconnected') {
        clearConnection()
        return
      }
      if (event.kind === 'process.unknown') {
        sawUnknownStopOrProcess = true
        clearConnection(true)
        setError('子进程退出待确认，已禁止发起新连接')
        return
      }
      if (
        !active.current ||
        event.requestId !== active.current ||
        (event.sessionId !== null && event.sessionId !== activeSession.current)
      ) {
        return
      }
      const labels: Record<string, string> = {
        'session.checking': '正在检查会话',
        'account.checked': '已核验登录',
        'resource.checked': '已核验普通额度',
        'models.checked': '已核验模型',
        'thread.resumed': '已接续原生线程',
        'thread.started': '已建立原生线程',
        'turn.started': '原生轮次已开始',
        'provider.activity': '正在接收消息',
        'cancel.requested': '已登记取消请求',
        'cancel.acknowledged': '原生已回执取消（等待终态）',
        'turn.terminated': '原生轮次已终结',
        'approval.requested': '收到原生审批请求（真实环境自动拒绝）',
        'approval.resolved': '已本地拒绝审批请求',
        'tool.started': '检测到未授权工具活动，正在中止',
        'tool.ended': '工具活动已结束',
        'reconciliation.started': '正在核对原生记录',
        'reconciliation.completed': '对账完成',
        'reconciliation.blocked': '对账未通过',
      }
      const label = labels[event.kind]
      if (label) setActivity(label)
      if (event.kind === 'text.delta' && event.data?.text) {
        const part = event.data.text
        setDelta(prev => prev + part)
      }
    }
    try {
      const catalog = await invoke<Catalog>('connect', { events })
      if (attempt !== connectAttempt.current) return
      runtime.current = catalog.runtimeId
      setCatalogEpoch(catalog.epoch)
      setModels(catalog.models)
      setActivityState(prev => completeConnectAttempt(prev, catalog.runtimeId))
      setAutoConnectNote('')
    } catch (e) {
      if (attempt === connectAttempt.current) {
        setActivityState(prev => failConnectAttempt(prev, String(e)))
        clearConnection(sawUnknownStopOrProcess)
      }
      throw e
    }
  }

  function confirm(kind: Modal) {
    if (kind === 'workspaceBinding') {
      if (!project) return
      const candidate: WorkspaceBindingDraft = {
        ...bindingForm,
        projectId: project.id,
        allowPaths: parsePathListInput(allowPathsText),
        denyPaths: parsePathListInput(denyPathsText),
        updatedAt: Date.now(),
      }
      const validation = validateWorkspaceBinding(candidate)
      if (!validation.valid) {
        setError(validation.issues[0] ?? '工作区绑定格式未通过校验')
        return
      }
      const normalized: WorkspaceBindingDraft = {
        ...candidate,
        rootPath: validation.normalizedRoot,
        cwdPath: validation.normalizedCwd,
      }
      setWorkspaceBindings(prev => saveWorkspaceBinding(prev, normalized))
      setModal(undefined)
      setError('')
      return
    }

    if (kind === 'connect') {
      return run('正在发现模型', async () => {
        autoReconnectUsed.current = false
        setAutoConnectNote('')
        await connectCodex()
      })
    }

    if (kind === 'send' && session) {
      return run('等待 Codex 回复', async () => {
        if (!profileAdmitted) {
          throw new Error('真实环境仅允许 Chat Only，所选工程模式尚未准入')
        }
        if (stopBlocked || activityState.phase === 'process_unknown') {
          throw new Error('当前存在未证实停止或未确认退出进程，禁止发送')
        }
        if (catalogEpoch === null) throw new Error('请先连接 Codex')
        if (!selection.ok) throw new Error(selection.reason)
        setModal(undefined)
        cancelSentRef.current = null
        setSentCancelKey(null)
        active.current = crypto.randomUUID()
        activeSession.current = session.id
        try {
          await invoke('send_text', {
            session: session.id,
            runtimeId: runtime.current,
            requestId: active.current,
            catalogEpoch,
            model,
            effort: selection.effort,
            prompt: draft,
          })
          update('')
        } finally {
          active.current = ''
          activeSession.current = null
          cancelSentRef.current = null
          setSentCancelKey(null)
          setActivity('')
          setData(await read())
        }
      })
    }

    if (kind === 'project') return save({ kind, name })
    if (kind === 'session') return save({ kind, name, project: data?.project })
    if (kind === 'resource') return save({ kind, name, text, project: data?.project })
    if (kind === 'removeResource') return save({ kind, project: data?.project, id: resource?.id })
    return save({ kind, name, id: kind === 'renameProject' ? project?.id : session?.id })
  }

  if (!data) return <div className="loading">{error || '正在读取本地工作区…'}</div>
  const entry =
    modal && !['connect', 'send', 'removeResource', 'workspaceBinding'].includes(modal)
  const workspaceValidation =
    modal === 'workspaceBinding' && project
      ? validateWorkspaceBinding({
          ...bindingForm,
          projectId: project.id,
          allowPaths: parsePathListInput(allowPathsText),
          denyPaths: parsePathListInput(denyPathsText),
        })
      : null

  const connectButtonDisabled =
    noProviderMode === true ||
    !!busy ||
    (!models.length &&
      activityState.phase !== 'process_unknown' &&
      (!chatAdmitted || stopBlocked))

  return (
    <div className="app native">
      <header>
        <div className="brand">
          <img alt="" src={light ? lightMark : darkMark} />
          Libravion<code>本地</code>
        </div>
        <nav className="switch" aria-label="工作模式">
          <button
            type="button"
            aria-pressed={view === 'workspace'}
            onClick={() => setView('workspace')}
          >
            <House />
            Workspace
          </button>
          <button
            type="button"
            aria-pressed={view === 'control'}
            onClick={() => setView('control')}
          >
            <LayoutGrid />
            Control Center
          </button>
          <button
            type="button"
            aria-pressed={view === 'dsh'}
            onClick={() => { setDshVisited(true); setView('dsh') }}
          >
            <Bot />
            DSH Native
          </button>
          <button
            type="button"
            aria-pressed={view === 'preview'}
            onClick={() => setView('preview')}
          >
            <Bot />
            Native Preview
          </button>
        </nav>
        {view !== 'dsh' && view !== 'preview' && <>
        <span className="crumb">{project?.name ?? '独立会话'}</span>
        <span
          className={`badge ${connectionPhaseTone(activityState.phase)}`}
          title={activityState.runtimeId ?? undefined}
        >
          {connectionPhaseLabel(activityState.phase)}
          {activityState.process.pid && isConnectedPhase(activityState.phase)
            ? ` · PID ${activityState.process.pid}`
            : ''}
        </span>
        <button
          className="outline"
          disabled={connectButtonDisabled}
          onClick={() =>
            models.length || activityState.phase === 'process_unknown'
              ? disconnect()
              : open('connect')
          }
        >
          <Cable />
          {activityState.phase === 'process_unknown'
            ? '复核进程退出'
            : models.length
              ? '断开 Codex'
              : '连接 Codex'}
        </button>
        </>}
        <button className="icon" aria-label="切换主题" onClick={() => setLight(!light)}>
          {light ? <Moon /> : <Sun />}
        </button>
      </header>

      <aside className="library">
        {view === 'preview' ? <><h3>Native Preview</h3><small>三 Agent · Human 手动操作</small></> : view === 'dsh' ? <><h3>DSH Native</h3><small>DeepSeek Account · 仅聊天</small></> : <>
        <button className="primary" disabled={!!busy} onClick={() => open('project')}>
          <FolderPlus />
          新建项目
        </button>
        <h3>工作空间</h3>
        <button aria-pressed={!project} disabled={!!busy} onClick={() => select(null)}>
          <MessageSquare />
          独立会话
        </button>
        {data.projects.map(p => (
          <button
            key={p.id}
            aria-pressed={project?.id === p.id}
            disabled={!!busy}
            onClick={() => select(p.id)}
          >
            <Folder />
            <span>{p.name}</span>
          </button>
        ))}
        <div className="between">
          <h3>当前会话</h3>
          <button
            aria-label="添加会话"
            className="icon"
            disabled={!!busy}
            onClick={() => open('session')}
          >
            <Plus />
          </button>
        </div>
        {data.sessions.map(s => (
          <button
            key={s.id}
            disabled={!!busy}
            aria-pressed={session?.id === s.id}
            onClick={() => select(data.project, s.id)}
          >
            <MessageSquare />
            <span>{s.name}</span>
          </button>
        ))}
        {!data.sessions.length && <small>这里还没有会话</small>}
        </>}
      </aside>

      <div className="body">
        {view !== 'dsh' && view !== 'preview' && <>
        <div className="native-bar">
          <strong>{project?.name ?? '独立会话'}</strong>
          {project && (
            <button
              className="icon"
              aria-label="重命名项目"
              disabled={!!busy}
              onClick={() => open('renameProject', project.name)}
            >
              <Pencil />
            </button>
          )}
          <div className="native-bar-actions">
            <button
              className="outline"
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen(v => !v)}
            >
              <ShieldCheck />
              {profileLabel(selectedProfile)} ·{' '}
              {profileAdmitted ? '真实可用' : selectedProfile === 'engineeringReadOnly' ? '仅合成测试' : '未准入'}
            </button>
            <button
              className="outline"
              aria-expanded={activityOpen}
              onClick={() => setActivityOpen(v => !v)}
            >
              <Activity />
              Agent 活动{activityState.events.length ? ` (${activityState.events.length})` : ''}
            </button>
            <button className="outline" disabled={!!busy} onClick={() => open('session')}>
              <Plus />
              新建会话
            </button>
          </div>
        </div>

        <SecurityGatesBanner
          notices={gateNotices}
          onSelectChatOnly={() => setSelectedProfile('chatOnly')}
        />

        {autoConnectNote && (
          <div className="gate-banner" role="status">
            <div className="gate-item"><small>{autoConnectNote}</small></div>
          </div>
        )}

        {profileOpen && (
          <ExecutionProfilePanel
            capState={capabilityState}
            selectedProfile={selectedProfile}
            onSelectProfile={setSelectedProfile}
            onClose={() => setProfileOpen(false)}
          />
        )}

        {error && !modal && <div role="alert">{error}</div>}

        </>}
        {dshVisited && <div className="control-scroll" hidden={view !== 'dsh'}>
          <DshNativePanel />
        </div>}
        <div className="control-scroll" hidden={view !== 'preview'}>
          <NativePreview
            codex={{
              phase: connectionPhaseLabel(activityState.phase),
              connected: isConnectedPhase(activityState.phase),
              model: model || null,
              effort: effort || null,
              sessions: data.sessions.length,
              turns: data.turns.length,
            }}
            onOpenCodex={() => setView('workspace')}
          />
        </div>
        {view === 'control' ? (
          <div className="control-scroll">
            <ControlCenterNative
              projectName={project?.name}
              goals={goals}
              selectedTaskId={selectedTaskId}
              taskInspect={taskInspect}
              onSelectTaskId={id => {
                inspectGate.current.invalidate()
                lookupGate.current.invalidate()
                schedulerGate.current.invalidate()
                epochsRef.current.context += 1
                setAmbiguousReceipt('')
                if (id === null) {
                  taskClearedRef.current = true
                  epochsRef.current.task += 1
                  selectionRef.current.taskId = null
                  setSelectedTaskId(null)
                  setContinuityObservations(prev => ({
                    ...prev,
                    inspect: emptyObservation<TaskInspect | null>(),
                    lookup: emptyObservation<AttemptLookup | null>(),
                  }))
                  return
                }
                const found = goals.flatMap(g => g.tasks).find(t => t.id === id)
                if (found) {
                  void inspectTaskById(id, found.baseline)
                } else {
                  taskClearedRef.current = false
                  selectionRef.current.taskId = id
                  setSelectedTaskId(id)
                }
              }}
              observations={controlCenterObservations}
              pools={pools}
              selectedPoolId={selectedPoolId}
              onSelectPoolId={poolId => {
                schedulerGate.current.invalidate()
                epochsRef.current.context += 1
                epochsRef.current.pool += 1
                selectionRef.current.poolId = poolId
                setSelectedPoolId(poolId)
                setAmbiguousReceipt('')
              }}
              quotaHistory={quotaHistory}
              agents={agentsList}
              policy={schedulerPolicyData}
              decision={decision}
              reservations={reservations}
              usage={usageList}
              loading={schedulerLoading}
              errors={schedulerErrors}
              onRefresh={() => void refreshScheduler(selectedTaskId, selectedPoolId)}
              onBackToWorkspace={() => setView('workspace')}
              capabilityState={capabilityState}
              selectedProfile={selectedProfile}
              adapter={adapter}
              activityState={activityState}
              currentModelName={model}
            />
          </div>
        ) : view === 'dsh' || view === 'preview' ? null : (
        <div className="columns">
          <div className="chat">
            <main>
              {!session ? (
                <div className="welcome">
                  <MessageSquare />
                  <h1>{project ? '开始项目会话' : '开始一段独立会话'}</h1>
                  <p>会话记录保存在此设备。连接 Codex 前，可以先记录本地笔记。</p>
                  <button className="primary" disabled={!!busy} onClick={() => open('session')}>
                    <Plus />
                    创建会话
                  </button>
                </div>
              ) : (
                <>
                  <div className="tags">
                    <h1>{session.name}</h1>
                    <button
                      aria-label="重命名会话"
                      className="icon"
                      disabled={!!busy}
                      onClick={() => open('renameSession', session.name)}
                    >
                      <Pencil />
                    </button>
                    <span
                      className={`badge continuity-badge ${continuity.status === 'native-resumed' ? 'teal' : continuity.status === 'native-started' ? 'blue' : 'neutral'}`}
                      title={continuity.detail}
                    >
                      {continuity.label}
                      {continuity.threadId ? ` · ${shortId(continuity.threadId)}` : ''}
                    </span>
                  </div>
                  <div className="session-context-bar" aria-label="会话 Agent 与 Goal 上下文">
                    <div className="tags">
                      <span className="badge neutral">单会话单 Agent</span>
                      <strong>Codex Native</strong>
                      <span className={`badge ${codexLiveStatus.tone}`}>
                        {codexLiveStatus.label}
                      </span>
                    </div>
                    <div className="session-context-meta">
                      <small>
                        Runtime: <code>{activityState.runtimeId ? shortId(activityState.runtimeId, 10) : '未启动'}</code>
                      </small>
                      <small>
                        模型: <code>{model || '未选择'}</code>
                      </small>
                      <small>
                        执行位置: <code>local</code>
                      </small>
                      <small>
                        Goal / Task:{' '}
                        {!project
                          ? '独立会话（未绑定项目）'
                          : activeTaskSummary
                            ? `Goal #${activeGoal?.id ?? '?'} · Task #${activeTaskSummary.id} (${activeTaskSummary.logical})`
                            : activeGoal
                              ? `Goal #${activeGoal.id} (rev ${activeGoal.revision})`
                              : '尚无 Goal'}
                      </small>
                    </div>
                  </div>
                  {!data.turns.length && <p>尚无消息。笔记和项目资源只保存在本地。</p>}
                  {data.turns.map(t => (
                    <article key={t.id}>
                      <small>{t.state === 'note' ? '本地笔记' : '你'}</small>
                      <div>{t.prompt}</div>
                      {t.reply && (
                        <>
                          <small>
                            Codex · {t.model}
                            {t.effectiveEffort
                              ? ` · 思考 ${t.effectiveEffort}`
                              : t.requestedEffort
                                ? ` · 请求思考 ${t.requestedEffort}（生效值未返回）`
                                : ''}
                          </small>
                          <div>{t.reply}</div>
                        </>
                      )}
                      {['unknown', 'pending'].includes(t.state) && (
                        <div role="alert" className="reconcile-box">
                          <div>
                            {t.requestedEffort ? `请求思考强度：${t.requestedEffort} · ` : ''}
                            {t.state === 'pending'
                              ? '发送进行中状态尚未落定，已暂停本会话的后续发送。'
                              : '发送结果待核对，已暂停本会话的后续发送（切勿重发）。'}
                          </div>
                          {(t.requestId || t.turnId || t.runtimeId) && (
                            <small className="reconcile-meta">
                              {t.runtimeId ? `runtime ${shortId(t.runtimeId)} · ` : ''}
                              {t.requestId ? `request ${shortId(t.requestId)} · ` : ''}
                              {t.turnId ? `turn ${shortId(t.turnId)}` : ''}
                            </small>
                          )}
                          {t.state === 'unknown' && (
                            <div className="reconcile-actions">
                              {!t.requestId ? (
                                <small>
                                  该未知记录缺少请求标识，按安全策略保持锁定，不支持强制解锁。
                                </small>
                              ) : models.length > 0 ? (
                                <button
                                  className="outline"
                                  disabled={!!busy || stopBlocked}
                                  onClick={() =>
                                    run('正在核对', async () => {
                                      active.current = t.requestId ?? ''
                                      activeSession.current = session.id
                                      try {
                                        await invoke('reconcile', {
                                          runtimeId: runtime.current,
                                          session: session.id,
                                        })
                                        if (draft.trim() === t.prompt) update('')
                                      } finally {
                                        active.current = ''
                                        activeSession.current = null
                                        setActivity('')
                                        setData(await read())
                                      }
                                    })
                                  }
                                >
                                  核对原生记录
                                </button>
                              ) : (
                                <>
                                  <small>连接 Codex 后可只读核对远端原生记录（不会重发消息）。</small>
                                  <button
                                    className="outline"
                                    disabled={
                                      !!busy ||
                                      activityState.phase === 'process_unknown' ||
                                      stopBlocked ||
                                      !chatAdmitted
                                    }
                                    onClick={() => open('connect')}
                                  >
                                    连接 Codex 以核对
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                  {busy === '等待 Codex 回复' && (
                    <article className="streaming-turn">
                      <div className="between">
                        <small>
                          Codex · {model}
                          {selection.ok && selection.effort
                            ? ` · 请求思考 ${selection.effort}`
                            : ''}
                        </small>
                        <button
                          type="button"
                          className="outline cancel-turn-btn"
                          disabled={!canCancel || cancelPending}
                          onClick={cancelActiveTurn}
                        >
                          <Square />
                          {cancelPending ? '已申请取消' : '取消当前轮次'}
                        </button>
                      </div>
                      <div>{delta || activity || busy}</div>
                    </article>
                  )}
                  <div ref={end} />
                </>
              )}
            </main>

            {session && (
              <section className="compose panel">
                <textarea
                  aria-label="消息"
                  value={draft}
                  placeholder="写下笔记，或发送给 Codex…"
                  disabled={!!busy}
                  maxLength={10000}
                  onChange={e => update(e.target.value)}
                />
                {unresolved && (
                  <small className="compose-hint">
                    当前会话存在待核对记录，暂不可继续发送，请先完成原生核对。
                  </small>
                )}
                {!profileAdmitted && (
                  <small className="compose-hint">
                    当前 Execution Profile（{profileLabel(selectedProfile)}）未准入真实环境，请切换回 Chat Only 后再发送。
                  </small>
                )}
                <div className="actions">
                  <select
                    aria-label="模型"
                    disabled={!models.length || !!busy}
                    value={model}
                    onChange={e => selectModel(e.target.value)}
                  >
                    {!model && (
                      <option value="">
                        {models.length ? '请重新选择模型' : '未连接 Codex'}
                      </option>
                    )}
                    {models.map(m => (
                      <option key={m.model} value={m.model}>
                        {m.displayName === m.model ? m.model : `${m.displayName} (${m.model})`}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="思考强度"
                    disabled={
                      !models.length ||
                      !!busy ||
                      currentModel?.reasoningCapability !== 'supported'
                    }
                    value={effort}
                    onChange={e => selectModel(model, e.target.value)}
                  >
                    {currentModel?.reasoningCapability === 'supported' ? (
                      <>
                        {!effort && <option value="">请选择思考强度</option>}
                        {currentModel.supportedReasoningEfforts.map(opt => (
                          <option key={opt.value} value={opt.value} title={opt.description}>
                            {opt.value === currentModel.defaultReasoningEffort
                              ? `${opt.value}（默认）`
                              : opt.value}
                          </option>
                        ))}
                      </>
                    ) : (
                      <option value="">{effortPlaceholder(currentModel)}</option>
                    )}
                  </select>
                  <button
                    disabled={!draft.trim() || !!busy}
                    onClick={() =>
                      run('正在保存', async () => {
                        setData(await read({ kind: 'note', session: session.id, text: draft }))
                        update('')
                      })
                    }
                  >
                    <FileText />
                    存为笔记
                  </button>
                  <button
                    className="primary"
                    disabled={
                      !draft.trim() ||
                      !!busy ||
                      catalogEpoch === null ||
                      !selection.ok ||
                      unresolved ||
                      !profileAdmitted ||
                      stopBlocked
                    }
                    onClick={() => open('send')}
                  >
                    发送
                    <ArrowUp />
                  </button>
                </div>
              </section>
            )}
          </div>

          {project && (
            <section className="resources">
              <div className="switch resources-switch" role="tablist" aria-label="项目右侧栏">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'continuity'}
                  aria-pressed={rightTab === 'continuity'}
                  onClick={() => setRightTab('continuity')}
                >
                  Goals & Tasks
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'workspace'}
                  aria-pressed={rightTab === 'workspace'}
                  onClick={() => setRightTab('workspace')}
                >
                  工作区与资源
                </button>
              </div>
              {rightTab === 'continuity' ? (
                <ContinuityPanel
                  contextKey={contextKey}
                  projectId={project.id}
                  projectName={project.name}
                  goals={goals}
                  listError={continuityError}
                  selectedGoalId={selectedGoalId}
                  selectedTaskId={selectedTaskId}
                  taskInspect={taskInspect}
                  inspectError={inspectError}
                  busy={continuityBusy}
                  ambiguousReceipt={ambiguousReceipt}
                  lookupResult={lookupResult}
                  lookupError={lookupError}
                  onSelectGoal={goalId => {
                    epochsRef.current.context += 1
                    setAmbiguousReceipt('')
                    setSelectedGoalId(goalId)
                    selectionRef.current.goalId = goalId
                    const g = goals.find(item => item.id === goalId)
                    const firstTask = g?.tasks[0]
                    if (firstTask) {
                      void inspectTaskById(firstTask.id, firstTask.baseline)
                    } else {
                      inspectGate.current.invalidate()
                      lookupGate.current.invalidate()
                      schedulerGate.current.invalidate()
                      epochsRef.current.task += 1
                      selectionRef.current.taskId = null
                      setSelectedTaskId(null)
                      setContinuityObservations(prev => ({
                        ...prev,
                        inspect: emptyObservation<TaskInspect | null>(),
                        lookup: emptyObservation<AttemptLookup | null>(),
                      }))
                    }
                  }}
                  onSelectTask={(taskId, baseline) => {
                    epochsRef.current.context += 1
                    setAmbiguousReceipt('')
                    void inspectTaskById(taskId, baseline)
                  }}
                  onRefresh={() => void refreshContinuity(project.id)}
                  onCreateGoal={goal =>
                    runContinuityWrite({ kind: 'create', project: project.id, goal }, id => {
                      if (id === null) return
                      setSelectedGoalId(id)
                      selectionRef.current.goalId = id
                    })
                  }
                  onReviseGoal={(id, version, goal) =>
                    runContinuityWrite({ kind: 'revise', id, version, goal })
                  }
                  onLifecycleGoal={(id, version, state) =>
                    runContinuityWrite({ kind: 'lifecycle', id, version, state })
                  }
                  onCreateTask={(goalId, version, logical, spec, dependencies) =>
                    runContinuityWrite(
                      { kind: 'task', goal: goalId, version, logical, spec, dependencies },
                      id => {
                        if (id === null) return
                        taskClearedRef.current = false
                        setSelectedTaskId(id)
                        selectionRef.current.taskId = id
                      },
                    )
                  }
                  onAddDependency={(taskId, dependencyId) =>
                    runContinuityWrite({ kind: 'depend', task: taskId, dependency: dependencyId })
                  }
                  onInspectTask={(taskId, baseline) => {
                    epochsRef.current.context += 1
                    setAmbiguousReceipt('')
                    void inspectTaskById(taskId, baseline)
                  }}
                  onLookupDispatch={dispatch => {
                    const request = lookupGate.current.begin()
                    const taskId = selectionRef.current.taskId
                    if (taskId === null) return
                    const taskEpoch = epochsRef.current.task
                    const scope: ObservationScope = {
                      projectId: selectionRef.current.projectId,
                      taskId,
                      poolId: null,
                    }
                    const token = { scope, selectionEpoch: taskEpoch, requestId: request }
                    setContinuityObservations(prev => ({
                      ...prev,
                      lookup: beginObservation(prev.lookup, scope, taskEpoch, request),
                    }))
                    void continuityLookup(dispatch)
                      .then(res => {
                        if (!lookupGate.current.isCurrent(request)) return
                        setContinuityObservations(prev => ({
                          ...prev,
                          lookup: settleObservation(prev.lookup, token, { status: 'known', data: res }),
                        }))
                      })
                      .catch(err => {
                        if (!lookupGate.current.isCurrent(request)) return
                        setContinuityObservations(prev => ({
                          ...prev,
                          lookup: settleObservation(prev.lookup, token, { status: 'error', error: String(err) }),
                        }))
                      })
                  }}
                  onOpenControlCenter={() => setView('control')}
                />
              ) : (
                <>
                  <WorkspaceIdentityCard
                    projectName={project.name}
                    binding={projectBinding}
                    busy={busy}
                    onOpenEditor={() => open('workspaceBinding')}
                    onClear={() =>
                      setWorkspaceBindings(prev => removeWorkspaceBinding(prev, project.id))
                    }
                  />
                  <div className="between resources-head">
                    <h2>项目资源 · {data.resources.length}</h2>
                    <button
                      aria-label="添加资源"
                      className="icon"
                      disabled={!!busy}
                      onClick={() => open('resource')}
                    >
                      <Plus />
                    </button>
                  </div>
                  <p>可保存文本或链接，不会自动发送给模型。</p>
                  {data.resources.map(r => (
                    <details key={r.id}>
                      <summary>{r.name}</summary>
                      <div>{r.text}</div>
                      <button
                        className="outline"
                        disabled={!!busy}
                        onClick={() => {
                          setResource(r)
                          open('removeResource')
                        }}
                      >
                        <Trash2 />
                        移除
                      </button>
                    </details>
                  ))}
                </>
              )}
            </section>
          )}

          {activityOpen && (
            <ActivityPanel
              state={activityState}
              capabilityState={capabilityState}
              selectedProfile={selectedProfile}
              workspaceBinding={projectBinding}
              sessionId={session?.id}
              sessionName={session?.name}
              turns={data.turns}
              model={model}
              currentModel={currentModel}
              effort={effort}
              busy={busy}
              nowMs={nowMs}
              canCancel={canCancel}
              cancelPending={cancelPending}
              onCancelTurn={cancelActiveTurn}
              onDisconnect={() => disconnect()}
              onClose={() => setActivityOpen(false)}
            />
          )}
        </div>
        )}
      </div>

      <footer>
        <Database />
        {view !== 'dsh' && view !== 'preview' && <>
        SQLite · 本机
        <span>
          {busy ||
            (isConnectedPhase(activityState.phase)
              ? `${connectionPhaseLabel(activityState.phase)} · ${models.length} 个模型 · rt ${shortId(activityState.runtimeId)} · ${formatElapsed(activityState.connectedAt, nowMs)}`
              : connectionPhaseLabel(activityState.phase))}
        </span>
        </>}
        <span>{view === 'control' ? 'Control Center · Ctrl+Shift+M 切换' : view === 'dsh' ? 'DSH Native · Chat-only' : view === 'preview' ? 'Native Preview · Human 手动 · 默认不启动' : `${data.turns.length} 条记录`}</span>
      </footer>

      {modal && (
        <Dialog
          title={titles[modal]}
          close={() => {
            if (!busy) setModal(undefined)
          }}
        >
          <form
            className="edit"
            onSubmit={e => {
              e.preventDefault()
              confirm(modal)
            }}
          >
            {entry && (
              <label>
                名称
                <input
                  autoFocus
                  required
                  maxLength={80}
                  value={name}
                  onChange={e => setName(e.target.value)}
                />
              </label>
            )}
            {modal === 'resource' && (
              <label>
                内容
                <textarea
                  required
                  maxLength={20000}
                  value={text}
                  onChange={e => setText(e.target.value)}
                />
              </label>
            )}
            {modal === 'removeResource' && (
              <p>将从本地项目中移除「{resource?.name}」，此操作无法撤销。</p>
            )}
            {modal === 'workspaceBinding' && (
              <>
                <p>
                  登记项目对应的仓库身份、40 位基线 Commit SHA 与独立工作树声明（仅前端声明与格式校验；后端 fileAccess=false，不授予文件访问）。
                </p>
                <label>
                  仓库声明（repository）
                  <input
                    required
                    placeholder="waynewayne893/Libravion"
                    value={bindingForm.repository}
                    onChange={e =>
                      setBindingForm(prev => ({ ...prev, repository: e.target.value }))
                    }
                  />
                </label>
                <label>
                  输入基线 SHA（40 位十六进制）
                  <input
                    required
                    maxLength={40}
                    placeholder="58a1eecdccda4e8ce7a75f1ea94cd03a3bbf225b"
                    value={bindingForm.inputSha}
                    onChange={e =>
                      setBindingForm(prev => ({ ...prev, inputSha: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Worktree 标识
                  <input
                    required
                    placeholder="harness-ui-15"
                    value={bindingForm.worktreeId}
                    onChange={e =>
                      setBindingForm(prev => ({ ...prev, worktreeId: e.target.value }))
                    }
                  />
                </label>
                <label>
                  工作树根目录（本机盘符独立子目录）
                  <input
                    required
                    placeholder="D:\Libravion\worktrees\harness-ui-15\Libravion"
                    value={bindingForm.rootPath}
                    onChange={e =>
                      setBindingForm(prev => ({ ...prev, rootPath: e.target.value }))
                    }
                  />
                </label>
                <label>
                  运行 cwd（必须等于根目录）
                  <input
                    required
                    placeholder="D:\Libravion\worktrees\harness-ui-15\Libravion"
                    value={bindingForm.cwdPath}
                    onChange={e =>
                      setBindingForm(prev => ({ ...prev, cwdPath: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Allow 相对路径（逗号或换行分隔）
                  <input
                    required
                    placeholder="src, apps/desktop/src"
                    value={allowPathsText}
                    onChange={e => setAllowPathsText(e.target.value)}
                  />
                </label>
                <label>
                  Deny 相对路径（逗号或换行分隔）
                  <input
                    placeholder="src/private, secrets"
                    value={denyPathsText}
                    onChange={e => setDenyPathsText(e.target.value)}
                  />
                </label>
                <label>
                  关联任务（可选，如 #15）
                  <input
                    placeholder="waynewayne893/Libravion#15"
                    value={bindingForm.taskRef}
                    onChange={e =>
                      setBindingForm(prev => ({ ...prev, taskRef: e.target.value }))
                    }
                  />
                </label>
                {workspaceValidation && !workspaceValidation.valid && (
                  <div role="alert">
                    {workspaceValidation.issues.map(issue => (
                      <div key={issue}>{issue}</div>
                    ))}
                  </div>
                )}
              </>
            )}
            {modal === 'connect' && (
              <>
                <p>将启动下列程序，使用已有登录状态获取模型列表。请确认路径可信。</p>
                {!chatAdmitted && (
                  <p role="alert">
                    Harness 能力校验未通过或 chatOnly 未准入，禁止启动原生连接。
                  </p>
                )}
                {stopBlocked && (
                  <p role="alert">停止状态未知（Stop Unknown），禁止建立新连接。</p>
                )}
                {adapter?.warning && !error && <p role="alert">{adapter.warning}</p>}
                <code>
                  {!adapter
                    ? '正在检查本机运行环境…'
                    : (adapter.executable ??
                      '未找到原生程序，请通过 LIBRAVION_CODEX_EXE 指定 codex.exe 绝对路径后重启。')}
                </code>
              </>
            )}
            {modal === 'send' && (
              <>
                <p>
                  仅将这条消息发给 {model}（
                  {selection.ok && selection.effort
                    ? `思考强度：${selection.effort}`
                    : effortPlaceholder(currentModel)}
                  ），继续当前 Codex 线程并消耗已有额度。当前配置：{profileLabel(selectedProfile)}
                  。原生运行时也会保留线程。连接会随工作台保持至退出软件或手动断开；异常断线仅在无未决轮次且旧进程退出已确认时有限重连一次，不自动重发消息。
                </p>
                <div className="preview">{draft}</div>
              </>
            )}
            {error && <div role="alert">{error}</div>}
            <button
              className="primary"
              disabled={
                !!busy ||
                (entry && !name.trim()) ||
                (modal === 'resource' && !text.trim()) ||
                (modal === 'workspaceBinding' && !workspaceValidation?.valid) ||
                (modal === 'connect' &&
                  (!adapter?.executable || adapter.blocked || !chatAdmitted || stopBlocked))
              }
            >
              <Check />
              {busy ||
                (modal === 'send'
                  ? '确认发送一次'
                  : modal === 'connect'
                    ? '确认连接'
                    : modal === 'removeResource'
                      ? '确认移除'
                      : '保存')}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  )
}
