import { Channel, invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check, Pencil, Plus, Trash2 } from 'lucide-react'
import { ActivityPanel } from './ActivityPanel'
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
import { WorkspaceIdentityCard } from './HarnessPanels'
import { ProjectFolderCard } from './ProjectFolderCard'
import { Tier1aHostSurface } from './Tier1aHostSurface'
import { ProjectGithubMcpCard } from './ProjectGithubMcpCard'
import { ProjectWorkspaceContextCard } from './ProjectWorkspaceContextCard'
import { SoftwareUpdateConnected, SoftwareUpdateDiagnosticsConnected, UpdateAvailabilityConnected } from './SoftwareUpdateConnected'
import { type Catalog, type ModelSpec, selectEffortOnModelChange, validateSelection } from './models'
import {
  beginConnectAttempt,
  completeConnectAttempt,
  connectionPhaseLabel,
  createActivityState,
  createCodexRequest,
  eventCursor,
  failConnectAttempt,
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
import { confirmsChange, prepareChange, type ChangeSession } from './sessionLifecycle'
import { rememberLocation, restoreLocation, type HostSelection, type WorkspaceLocation } from './workspaceNavigation'
import { Alpha2App, type CodexSessionViewModel, type PreviewSessionViewModel } from './Alpha2App'
import { useGoogleIdentity } from './googleIdentity'
import { usePreviewHost } from './previewHost'
import { publicReplyDelta } from './executionVisibilityModel'
import { conversationExecution, useWorkbenchActivity } from './workbenchActivity'
import {
  agyIsolationGate,
  buildAgyManifest,
  buildCodexManifest,
  buildCursorManifest,
  buildDshManifest,
  buildMinimaxManifest,
  orderedManifests,
  previewHostFor,
  type AgentCapabilityManifest,
  type AgentId,
  type HostAgentId,
} from './agentCapability'
import {
  codexSessionsToUnified,
  codexTurnsToMessages,
  dshSessionMessages,
  previewSessionsToUnified,
  previewStreamMatches,
  previewStreamTargetsSession,
  previewTurnRequiresAttention,
  verifiedNewCodexSession,
  verifiedNewPreviewSession,
  groupUnifiedSessions,
  type UnifiedSession,
} from './unifiedSession'
import type { PendingDecision } from './GlobalActivityDrawer'
import { matchesPreviewTurn, previewNotSentUserCopy, type PreviewAgent, type PreviewSession } from './nativePreviewModel'
import {
  decidePreviewTurn,
  preparePreviewSelection,
  type PreviewExpectedSelection,
  PREVIEW_BLOCK_COPY,
  previewSelectionRequired,
} from './previewPolicy'

/** Maps the product Agent id onto the key the local host uses. */
function hostAgentOf(agent: HostAgentId): PreviewAgent {
  const host = previewHostFor(agent)
  if (host === null) throw new Error('Agent is not admitted to the local preview host')
  return host
}

function previewAgentLabel(agent: PreviewAgent): string {
  switch (agent) {
    case 'antigravity': return 'Antigravity'
    case 'minimax-code': return 'MiniMax Code'
    case 'cursor-agent': return 'Cursor / Grok Build'
    default: return 'DeepSeek Harness'
  }
}

function previewAgentId(agent: PreviewAgent): HostAgentId {
  switch (agent) {
    case 'antigravity': return 'antigravity'
    case 'minimax-code': return 'minimax-code'
    case 'cursor-agent': return 'cursor-agent'
    default: return 'deepseek-harness'
  }
}
import { copyToClipboard } from './clipboard'
import { AgentAccountCenter, AgentAccountDiagnostics } from './AgentAccountCenter'
import { AccountRuntimeContext } from './AgentBottomDock'
import { reconnectPreviewAccount, type ReconnectResult } from './accountReconnect'
import { peekAgentAuth, subscribeAgentAuth } from './agentAccountStore'
import type { AccountAgentId } from './agentAccountModel'
import { DshFixtureDiagnostics } from './DshNativePanel'
import { DshLive } from './DshLive'
import './desktop.css'
import './alpha2.css'

// A fresh object for each edit distinguishes retyped text from the submitted revision.
type Draft = { text: string; request?: string }
type CodexIssue = { kind: 'send' | 'cancel' | 'preflight'; request: string | null; detail?: string }

// Only an explicit native pre-reservation refusal can prove non-delivery.
function notSentNotice(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('notSent' in error) || error.notSent !== true) return null
  const reason = 'reason' in error ? error.reason : null
  switch (reason) {
    case 'login': return '未发送。请在「Agent 与账户」的 Codex 卡片选择「使用官方账号登录」，完成浏览器授权后重新连接。'
    case 'quota': return '未发送。普通订阅额度未通过核验，请在「Agent 与账户」核对额度。'
    case 'model': return '未发送。请重新连接并核对模型与思考强度。'
    case 'expiredThread': return '未发送。临时线程已结束，请新建会话。本地历史仍可查看。'
    case 'busy': return '未发送。Codex 正忙，请等待当前操作结束。'
    case 'runtime': return '未发送。隔离运行目录或连接未通过检查，请重新连接。'
    case 'workspace': return '未发送。工作区操作受限，请先核对更新状态。'
    default: return '未发送。连接或会话预检未通过，请重新连接并核对设置。'
  }
}
function previewDraftKey(session: PreviewSession) {
  return JSON.stringify([session.agent, session.id, session.nativeSessionId])
}

type Item = { id: number; name: string }
type Resource = Item & { text: string }
type Snapshot = {
  projects: Item[]
  sessions: Item[]
  sessionDirectory?: (Item & {
    projectId: number | null
    needsReview: boolean
    archived: boolean
    lifecycleRevision: number
    lifecycleBlocked: boolean
    turnCount: number
  })[]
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
type Adapter = { macB1Chat?: boolean; executable: string | null; warning: string | null; blocked: boolean }

const titles = {
  project: '新建项目',
  session: '新建会话',
  resource: '添加项目资源',
  renameProject: '重命名项目',
  renameSession: '重命名会话',
  removeResource: '移除资源',
  workspaceBinding: '绑定工程工作区身份（本地声明）',
}
type Modal = keyof typeof titles
const read = (edit?: object) => invoke<Snapshot>('workspace', { edit: edit ?? null })

export function Desktop() {
  const googleIdentity = useGoogleIdentity()
  const [data, setData] = useState<Snapshot>()
  const [adapter, setAdapter] = useState<Adapter>()
  const [capabilityState, setCapabilityState] = useState<HarnessCapabilityState>({ status: 'loading' })
  const [selectedProfile] = useState<ExecutionProfileId>('chatOnly')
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
  const codexRequest = useRef<ReturnType<typeof createCodexRequest> | null>(null)
  const cancelSentRef = useRef<string | null>(null)
  const [sentCancelKey, setSentCancelKey] = useState<string | null>(null)
  const [activityState, setActivityState] = useState<RuntimeActivityState>(() =>
    createActivityState(),
  )
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [codexIssues, setCodexIssues] = useState<Record<number, CodexIssue | null>>({})
  const [delta, setDelta] = useState('')
  const [light, setLight] = useState(() => localStorage.getItem('libravion.theme') === 'light')
  const [activePreview, setActivePreviewState] = useState<{ agent: PreviewAgent; id: string } | null>(null)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [diagnosticCopyState, setDiagnosticCopyState] = useState('')
  const [dshDrafts, setDshDrafts] = useState<Record<string, Draft>>({})
  // The last blocked host operation, per agent. The copy shown here is fixed
  // and free of engineering identifiers; the raw host reason stays in the
  // developer diagnostics.
  const [previewNotice, setPreviewNotice] = useState<{
    agent: HostAgentId
    sessionId?: string
    text: string
  } | null>(null)
  const agentAuth = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const [exitAcknowledged, setExitAcknowledged] = useState(false)
  // The session the user picked, tracked until the workspace store confirms it.
  const [switching, setSwitching] = useState(false)
  const [navigationError, setNavigationError] = useState('')
  const [destination, setDestination] = useState<WorkspaceLocation>()
  // The Codex session whose turn is currently streaming, so a background turn is
  // never rendered inside an unrelated session.
  const [submittedMessage, setSubmittedMessage] = useState<{ session: number; request: string; prompt: string } | null>(null)
  const [streamingSessionId, setStreamingSessionId] = useState<number | null>(null)
  const [codexActivityOrigin, setCodexActivityOrigin] = useState<(Item & { projectId: number | null }) | null>(null)
  // Create, select and lifecycle edits can all write SQLite selection. Reserve
  // their positions synchronously, before any await. Do not queue model turns
  // or wait for one agent to finish replying before navigating to another.
  const backgroundNavigation = useRef(Promise.resolve())
  function queueSelection<T>(work: () => Promise<T>): Promise<T> {
    const result = backgroundNavigation.current.then(work)
    backgroundNavigation.current = result.then(() => {}, () => {})
    return result
  }
  // The runtime resets its process record when a new connection attempt
  // starts. The interrupted execution is remembered here so the workspace can
  // still tell the user that the running turn was cut off and never resumed.
  const [lastExit, setLastExit] = useState<{ exitCode: number | null; at: number } | null>(null)
  // Only the host adapter's matching recovery evidence may consume an
  // uncertain submission. Any subsequent edit has a new, untagged revision.
  const clearRecoveredDraft = useCallback((target: PreviewSession, request: string) => {
    const key = previewDraftKey(target)
    setDshDrafts(prev => prev[key]?.request === request ? { ...prev, [key]: { text: '' } } : prev)
  }, [])
  const preview = usePreviewHost(clearRecoveredDraft)
  const previewStreamRef = useRef(preview.stream)
  previewStreamRef.current = preview.stream
  const activePreviewRef = useRef(activePreview)
  function setActivePreview(target: typeof activePreview) {
    activePreviewRef.current = target
    setActivePreviewState(target)
  }
  const cancelBindingRef = useRef(activityState.activeTurnBinding)
  cancelBindingRef.current = activityState.activeTurnBinding
  const [autoConnectNote, setAutoConnectNote] = useState('')
  const [noProviderMode, setNoProviderMode] = useState<boolean | null>(null)
  const autoConnectAttempted = useRef(false)
  const autoReconnectUsed = useRef(false)
  const autoReconnectInFlight = useRef(false)
  const accountReconnectInFlight = useRef(false)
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
  const projectNavigationVersion = useRef(0)
  const latestComposerStart = useRef(0)

  const project = data?.projects.find(p => p.id === data.project)
  const session = data?.sessions.find(s => s.id === data.session)
  const issue = session && codexIssues[session.id]
  // A lost invoke response is not a negative receipt. When navigation later
  // exposes the owning ledger, settle only that request and that draft revision.
  useEffect(() => {
    if (!session || !issue?.request || !data?.turns.some(turn =>
      turn.requestId === issue.request && turn.state === 'completed')) return
    const id = session.id
    setCodexIssues(prev => prev[id] === issue ? { ...prev, [id]: null } : prev)
    setDrafts(prev => prev[id]?.request === issue.request ? { ...prev, [id]: { text: '' } } : prev)
  }, [data, session, issue])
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
  const draft = session ? (drafts[session.id]?.text ?? '') : ''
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
        if (!current) return
        if (db.sessionDirectory) {
          const location = restoreLocation(db)
          setDestination(location)
          setActivePreview(location.preview ?? null)
        }
        setData(db)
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
        if (current && typeof mode?.noProvider === 'boolean') setNoProviderMode(mode.noProvider)
      })
      .catch(() => {
        // A missing mode receipt is not authorization to start a connection.
        if (current) setAutoConnectNote('未能核对本机连接权限，请重新打开应用。')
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
      setAutoConnectNote('无 Provider GUI 测试模式：已禁止 Codex 自动初始化')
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
    if (noProviderMode !== false) return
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
    if (!diagnosticsOpen) return
    void refreshScheduler(selectedTaskId, selectedPoolId)
  }, [diagnosticsOpen, selectedTaskId, selectedPoolId])

  useEffect(() => {
    setAmbiguousReceipt('')
  }, [contextKey])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (modal || event.defaultPrevented || event.repeat || event.shiftKey || event.altKey ||
          !(event.ctrlKey || event.metaKey) || event.isComposing || event.keyCode === 229) return
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault()
        window.dispatchEvent(new CustomEvent('libravion:open-search'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modal])

  function open(kind: Modal, initial = '') {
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

  async function run(label: string, fn: () => Promise<void>): Promise<boolean> {
    if (working.current) return false
    working.current = true
    setBusy(label)
    setError('')
    let ok = true
    try {
      await fn()
      setModal(undefined)
    } catch (e) {
      ok = false
      setError(String(e))
    } finally {
      working.current = false
      setBusy('')
      setDelta('')
    }
    return ok
  }

  const save = (edit: { kind: string } & Record<string, unknown>) =>
    run('正在保存', async () => {
      const revision = projectNavigationVersion.current
      const next = await queueSelection(() => {
        if (revision !== projectNavigationVersion.current) throw new Error('选择已更改，请重新确认。')
        return read(edit)
      })
      if (revision !== projectNavigationVersion.current) return
      setData(next)
      if (edit.kind === 'project' && next.project !== null) {
        setActivePreview(null)
        setNavigationError('')
        const location = { view: 'project', projectId: next.project } as const
        setDestination(location)
        rememberLocation(location)
      }
    })

  // Selection writes are ordered independently of sends. Superseded responses
  // must not paint an old transcript or redirect an editor to another project.
  function select(projectId: number | null, sessionId: number | null = null, host: HostSelection | null = null) {
    const revision = ++projectNavigationVersion.current
    setSwitching(true)
    setNavigationError('')
    return queueSelection(async () => {
      if (projectNavigationVersion.current !== revision) return false
      try {
        const next = await read({ kind: 'select', project: projectId, session: sessionId })
        if (projectNavigationVersion.current !== revision) return false
        if (next.project !== projectId || (next.sessionDirectory && next.session !== sessionId) || (sessionId !== null &&
            (next.session !== sessionId || !next.sessions.some(item => item.id === sessionId)))) {
          throw new Error('选择未确认')
        }
        setActivePreview(host)
        setData(next)
        rememberLocation({
          view: host || sessionId !== null ? 'session' : projectId === null ? 'home' : 'project',
          projectId, ...(host && { preview: host }),
        })
        return true
      } catch {
        if (projectNavigationVersion.current === revision) {
          setNavigationError('未能打开所选位置，请从侧栏重新选择。')
        }
        return false
      } finally {
        if (projectNavigationVersion.current === revision) setSwitching(false)
      }
    })
  }

  function update(value: string) {
    if (session) setDrafts(prev => ({ ...prev, [session.id]: { text: value } }))
  }

  function selectModel(nextModel: string, nextEffort = selectEffortOnModelChange(models, nextModel)) {
    if (session) setChoices(prev => ({ ...prev, [session.id]: { model: nextModel, effort: nextEffort } }))
  }

  function clearConnection(keepRuntimeForRetry = false) {
    if (!keepRuntimeForRetry) runtime.current = ''
    setModels([])
    setCatalogEpoch(null)
  }

  function disconnect() {
    return run('正在断开', async () => {
      await invoke('disconnect', { runtimeId: runtime.current })
      clearConnection()
      setActivityState(prev => markManualDisconnect(prev))
    })
  }

  async function cancelActiveTurn(targetSessionId?: string, targetToken?: string) {
    const binding = cancelBindingRef.current
    const owner = codexRequest.current
    if (!binding || !owner?.ownsStop(binding)) return
    if (targetSessionId !== undefined &&
        (String(binding.sessionId) !== targetSessionId ||
         cancelBindingKey(binding) !== targetToken)) return
    if (
      !canRequestCancel({
        capState: capabilityState,
        runtimeId: runtime.current,
        activeBinding: binding,
        turnActive: busy === '等待 Codex 回复',
        sentCancelKey: cancelSentRef.current,
      })
    ) {
      return
    }
    const key = cancelBindingKey(binding)
    cancelSentRef.current = key
    setSentCancelKey(key)
    try {
      // Must invoke directly without going through run(), because working.current is true during send_text.
      await invoke('cancel_turn', { binding })
      if (owner !== codexRequest.current || !owner.ownsStop(binding)) return
      setActivityState(prev => markCancelInvokeAccepted(prev, binding))
    } catch (e) {
      if (owner !== codexRequest.current || !owner.ownsStop(binding)) return
      setCodexIssues(prev => ({ ...prev, [binding.sessionId]: { kind: 'cancel', request: binding.requestId } }))
      setError('取消请求失败：' + String(e))
    }
  }

  async function connectCodex() {
    if (noProviderMode !== false) {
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
      // Consume channel sequence numbers even for retired requests. Only the
      // owner may update the turn reducer (including its cancellation binding).
      // Process exit and stop proof can arrive after the turn's terminal event.
      const owner = codexRequest.current
      const lifecycle = /^(runtime|process|stop|connection|initialization)\./.test(event.kind)
      if (!lifecycle && !owner?.accept(event)) return
      if (event.kind === 'process.exit') {
        const exitCode = typeof event.data?.code === 'number' ? event.data.code : null
        setExitAcknowledged(false)
        setLastExit({ exitCode, at: Date.now() })
      }
      setActivityState(prev => reduceRuntimeEvent(prev, event, result))
      if (result === 'gap') {
        setError('事件有缺口，请核对本地记录。')
        if (!working.current) {
          const barrier = backgroundNavigation.current
          void barrier.then(() => read()).then(next => {
            if (barrier === backgroundNavigation.current) setData(next)
          }).catch(() => {})
        }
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
      if (lifecycle || owner?.settled) return
      const part = publicReplyDelta(event)
      if (part) setDelta(prev => prev + part)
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

    if (kind === 'project') return save({ kind, name })
    if (kind === 'session') return save({ kind, name, project: data?.project })
    if (kind === 'resource') return save({ kind, name, text, project: data?.project })
    if (kind === 'removeResource') return save({ kind, project: data?.project, id: resource?.id })
    return save({ kind, name, id: kind === 'renameProject' ? project?.id : session?.id })
  }

  // ---- Alpha.2 capability manifests (driven by real adapter state) --------
  const previewSessions = preview.snapshot?.sessions ?? []
  const activePreviewSession =
    previewSessions.find(item => !item.archived && item.id === activePreview?.id && item.agent === activePreview?.agent &&
      (item.projectId ?? null) === (data?.project ?? null)) ?? null
  const previewDraft = activePreviewSession ? dshDrafts[previewDraftKey(activePreviewSession)]?.text ?? '' : ''
  const dshCatalog =
    preview.snapshot?.agents?.dsh?.catalog ??
    previewSessions.find(item => item.agent === 'dsh' && item.config)?.config ??
    null
  const agyCatalog =
    preview.snapshot?.agents?.antigravity?.catalog ??
    previewSessions.find(item => item.agent === 'antigravity' && item.config)?.config ??
    null
  const minimaxCatalog =
    preview.snapshot?.agents?.['minimax-code']?.catalog ??
    previewSessions.find(item => item.agent === 'minimax-code' && item.config)?.config ??
    null
  const cursorCatalog =
    preview.snapshot?.agents?.['cursor-agent']?.catalog ??
    previewSessions.find(item => item.agent === 'cursor-agent' && item.config)?.config ??
    null

  const codexManifest: AgentCapabilityManifest = buildCodexManifest({
    models,
    capabilityState,
    adapterBlocked: adapter?.blocked === true,
    adapterWarning: adapter?.warning ?? null,
    connected: isConnectedPhase(activityState.phase),
  })
  const dshManifest: AgentCapabilityManifest = buildDshManifest({
    state: preview.snapshot?.agents?.dsh,
    catalog: dshCatalog,
    installedVersion: null,
  })
  const agyGate = agyIsolationGate(preview.snapshot)
  const agyManifest: AgentCapabilityManifest = buildAgyManifest({
    state: preview.snapshot?.agents?.antigravity,
    catalog: agyCatalog,
    isolation: agyGate.isolation,
    authStatus: agentAuth?.agents?.antigravity?.auth.status ?? null,
  })
  const minimaxManifest: AgentCapabilityManifest = buildMinimaxManifest({
    state: preview.snapshot?.agents?.['minimax-code'],
    catalog: minimaxCatalog,
    authStatus: agentAuth?.agents?.['minimax-code']?.auth.status ?? null,
  })
  const cursorManifest: AgentCapabilityManifest = buildCursorManifest({
    state: preview.snapshot?.agents?.['cursor-agent'],
    catalog: cursorCatalog,
    authStatus: agentAuth?.agents?.['cursor-agent']?.auth.status ?? null,
  })
  const manifests = orderedManifests([codexManifest, dshManifest, agyManifest, minimaxManifest, cursorManifest])

  // ---- Cross-vendor unified session list ---------------------------------
  const unifiedCodex = codexSessionsToUnified({
    sessions: data?.sessionDirectory ?? data?.sessions ?? [],
    turns: data?.turns ?? [],
    selectedSessionId: session?.id ?? null,
    activityState,
    busy: busy === '等待 Codex 回复',
    submittingSessionId: streamingSessionId,
    projectId: data?.project ?? null,
  })
  const unifiedHost = previewSessionsToUnified(
    preview.snapshot,
    preview.stream,
    preview.timings,
  )
  // Older workspace snapshots only list the currently selected project.
  // Keep the last locally launched Codex turn visible by its captured origin,
  // using the same runtime events and exact cancellation binding as the sidebar.
  const backgroundCodex = codexActivityOrigin &&
    !unifiedCodex.some(item => item.sourceId === String(codexActivityOrigin.id))
    ? codexSessionsToUnified({
        sessions: [codexActivityOrigin],
        turns: [],
        selectedSessionId: null,
        activityState,
        busy: false,
        submittingSessionId: streamingSessionId,
        projectId: codexActivityOrigin.projectId,
      }).filter(item => item.activity !== undefined || codexIssues[Number(item.sourceId)]?.kind === 'send')
    : []
  // An invoke error with neither a matching native event nor a journal row
  // is not proof of non-delivery. Suppress older success and stop controls
  // until the owning session can be re-read. Do not manufacture a task ID.
  const codexSessions = [...unifiedCodex, ...backgroundCodex].map((item): UnifiedSession => {
    const problem = codexIssues[Number(item.sourceId)]
    if (problem?.kind === 'preflight' && problem.request && item.status !== 'needs_human') {
      return { ...item, activity: { stage: 'notSent', requestId: problem.request, startedAt: null, finishedAt: null } }
    }
    if (problem?.kind !== 'send' || item.activity?.requestId === problem.request) return item
    return { ...item, status: 'needs_human',
      activity: { stage: 'unknown', requestId: null, startedAt: null, finishedAt: null } }
  })
  const allSessions = [...codexSessions, ...unifiedHost]
  const offline = noProviderMode || agentAuth?.noProviderMode || preview.snapshot?.noProviderMode
  const modeHint = offline ? '离线模式下可查看记录和编辑草稿。'
    : noProviderMode === null ? '尚未确认本机连接权限，暂时无法发送。' : ''
  const previewHostHint = modeHint || (!preview.snapshot || preview.snapshot.closed || preview.snapshot.storeError
    ? '暂时无法核对本机会话，请检查连接。' : '')
  function composerBlock(agent: AgentId) {
    if (agent === 'codex') return modeHint || (busy || stopBlocked || !profileAdmitted ||
      activityState.phase === 'process_unknown' ? 'Codex 暂时无法开始新会话。' : '')
    const state = preview.snapshot?.agents[hostAgentOf(agent)]
    if (previewHostHint) return previewHostHint
    if (agent === 'cursor-agent' && !cursorManifest.capabilities.plainTextChat)
      return cursorManifest.blockReasonUserCopy ?? '当前连接产品未知，暂时无法发送。'
    if (preview.busy || accountReconnectInFlight.current) return '另一个会话正在执行，请等待其完成。'
    if (state?.authState === 'needsLogin') return '请先在「Agent 与账户」中核对登录。'
    return state?.blocked === false && !state.connecting ? '' : '暂时无法开始新会话，请检查连接。'
  }
  const unifiedSessions = allSessions.filter(item => !item.lifecycle?.archived)
  const archivedSessions = allSessions.filter(item => item.lifecycle?.archived)
  const sessionGroups = groupUnifiedSessions(unifiedSessions)
  const activeSessionKey = activePreviewSession
    ? activePreviewSession.agent + ':' + activePreviewSession.id
    : !activePreview && session
      ? 'codex:' + session.id
      : null
  const workbench = useWorkbenchActivity(unifiedSessions, activityState, nowMs, item => {
    if (modeHint || (item.agentId !== 'codex' && previewHostHint)) return null
    if (item.agentId === 'codex') {
      const binding = activityState.activeTurnBinding
      return { kind: 'codex', runtime: activityState, capState: capabilityState,
        ownsStop: !!binding && runtime.current === binding.runtimeId &&
          codexRequest.current?.ownsStop(binding) === true,
        turnActive, sentCancelKey: cancelSentRef.current }
    }
    return preview.stream ? { kind: 'preview', stream: preview.stream, cancelAvailable: preview.canCancel() } : null
  }, (item, request) => {
    if (item.agentId === 'codex') {
      return data?.session === Number(item.sourceId) && data.turns.some(turn =>
        turn.requestId === request && turn.state === 'completed')
    }
    const host = hostAgentOf(item.agentId)
    const saved = previewSessions.find(row => row.id === item.sourceId && row.agent === host)
    const last = saved?.history.at(-1)
    return !preview.snapshot?.storeError && !!saved?.nativeSessionId && !saved.locked &&
      last?.state === 'completed' && last.request === request && last.outcome?.requestId === request &&
      last.outcome.sessionId === saved.nativeSessionId && !!last.outcome.runtimeId
  })
  const visibleSession = unifiedSessions.find(item => item.key === activeSessionKey)
  const execution = conversationExecution(visibleSession,
    visibleSession && workbench.bySession.get(visibleSession.key), activityState)
  const workspaceError = navigationError || (activePreview && preview.snapshot && !activePreviewSession
    ? '这段会话暂时不可用，请重新选择。' : '')
  const workspaceReady = !switching && !workspaceError

  const unresolvedTurn =
    data?.turns.find(turn => turn.state === 'unknown' || turn.state === 'pending') ?? null
  // A local process that exited with a non-zero code interrupts the running
  // turn. It is reported even when the one allowed reconnect restored the
  // connection, because the interrupted turn itself is never resumed.
  const codexExited =
    lastExit !== null && lastExit.exitCode !== null && lastExit.exitCode !== 0 && !exitAcknowledged
  const previewLastTurn = activePreviewSession
    ? activePreviewSession.history[activePreviewSession.history.length - 1] ?? null
    : null
  const previewUnknown = activePreviewSession
    ? activePreviewSession.locked ||
      (previewLastTurn !== null && previewTurnRequiresAttention(previewLastTurn.state))
    : false
  const previewAgentKey = activePreviewSession?.agent ?? 'dsh'
  const previewConnected = preview.snapshot?.agents?.[previewAgentKey]?.connected === true
  const previewStreaming = previewStreamTargetsSession(
    preview.stream, previewAgentKey, activePreviewSession?.id,
  )
  const previewAgentName = previewAgentLabel(previewAgentKey)
  const previewManifest =
    previewAgentKey === 'antigravity'
      ? agyManifest
      : previewAgentKey === 'minimax-code'
        ? minimaxManifest
        : previewAgentKey === 'cursor-agent'
          ? cursorManifest
          : dshManifest

  const receiptMissing = issue?.kind === 'send' && !unresolved &&
    (visibleSession?.activity?.requestId !== issue.request || visibleSession.status === 'needs_human')
  const previewState = preview.snapshot?.agents[previewAgentKey]
  const unboundProduct = previewAgentKey === 'cursor-agent' && !previewManifest.capabilities.plainTextChat
  const hostReady = !previewHostHint && !preview.busy && !previewState?.connecting
  const previewAllowed = hostReady && previewState?.blocked === false
  const editable = previewAllowed && previewConnected && !unboundProduct && previewManifest.availability === 'ready' &&
    previewState?.authState !== 'needsLogin' && !previewUnknown && !activePreviewSession?.configRecheckNeeded
  const previewControls = {
    connect: previewAllowed && !previewConnected && previewState?.install?.available === true &&
      previewState.safeToStart === true,
    disconnect: hostReady && previewConnected,
    reconcile: previewAllowed && previewConnected && !!activePreviewSession?.locked &&
      !!activePreviewSession.nativeSessionId && !!previewLastTurn?.request,
    resume: editable && !!activePreviewSession?.nativeSessionId && !activePreviewSession.open,
    recheck: previewAllowed && previewConnected && !unboundProduct && !previewUnknown && !!activePreviewSession?.configRecheckNeeded,
    select: editable && !!activePreviewSession?.open,
  }

  function codexSendHint(): string {
    if (modeHint) return modeHint
    if (receiptMissing) return '请重新打开这段会话核对记录，确认前无法再次发送。'
    if (!profileAdmitted) return '当前仅准入纯文本对话模式，发送入口保持关闭。'
    if (stopBlocked) return '停止状态尚未确认，禁止发送。'
    if (unresolved) return '当前会话存在待确认记录，请先完成只读核对。'
    if (turnActive && streamingSessionId !== null && streamingSessionId !== session?.id)
      return 'Codex 正在另一段会话中执行，请等待其完成。'
    return catalogEpoch === null ? 'Codex 尚未连接，请在「Agent 与账户」中核对。' : ''
  }

  function previewSendHint(): string {
    if (previewHostHint) return previewHostHint
    if (previewState?.blocked) return '该连接已隔离，请在「Agent 与账户」中核对。'
    if (previewState?.authState === 'needsLogin') return '请在「Agent 与账户」中核对登录。'
    if (!previewConnected) return previewAgentName + ' 尚未连接，请核对登录与连接状态。'
    if (unboundProduct) return previewManifest.blockReasonUserCopy ?? '当前连接产品未知，暂时无法发送。'
    if (previewUnknown) return '该会话存在尚未确认的轮次，需先只读核对结果。'
    if (activePreviewSession?.configRecheckNeeded) return '模型设置待重新核对，草稿未发送。'
    if (!activePreviewSession?.open) return '该会话尚未打开，请先恢复原会话或新建会话。'
    if (preview.busy) return previewAgentName + ' 正在执行另一轮，请等待其完成。'
    if (!previewControls.select || !previewState?.next) return '暂时无法发送，请检查连接和模型设置。'
    return ''
  }

  const inFlight = submittedMessage && submittedMessage.session === session?.id &&
    !data?.turns.some(turn => turn.requestId === submittedMessage.request) ? submittedMessage : null
  const codexView: CodexSessionViewModel | null =
    activePreview || !session || !workspaceReady
      ? null
      : {
          title: session.name,
          draft: inFlight && draft.trim() === inFlight.prompt ? '' : draft,
          canCheck: !modeHint && !busy && !!unresolvedTurn?.requestId,
          canReconnect: !modeHint && !busy && !stopBlocked && chatAdmitted && adapter?.blocked === false,
          messages: [...codexTurnsToMessages(
            (data?.turns ?? []).map(turn => ({
              id: turn.id,
              prompt: turn.prompt,
              reply: turn.reply,
              state: turn.state,
            })),
          ), ...(inFlight ? [{
            id: 'codex-pending-' + inFlight.request, role: 'user' as const,
            text: inFlight.prompt, state: 'normal' as const,
          }] : [])],
          modelId: model,
          thinking: effort,
          canSend:
            !modeHint && !receiptMissing && draft.trim().length > 0 &&
            !busy &&
            catalogEpoch !== null &&
            selection.ok &&
            !unresolved &&
            profileAdmitted &&
            !stopBlocked,
          sendHint: codexSendHint(),
          notice: unresolved || !issue ? '' : issue.kind === 'preflight'
            ? issue.detail ?? '消息未发送，请核对连接与模型设置。'
            : issue.kind === 'cancel'
              ? '停止请求尚未确认，请在活动面板核对任务状态。'
              : '未收到发送确认。请先核对这段会话的记录，系统不会自动重发。',
          streaming: busy === '等待 Codex 回复' && streamingSessionId === session.id,
          streamingText:
            busy === '等待 Codex 回复' && streamingSessionId === session.id
              ? delta || null
              : null,
          unknownOutcome: unresolvedTurn
            ? {
                detail:
                  '该记录的结果尚未确认，系统不会自动重发；只读核对不会触发任何新指令。',
              }
            : null,
          processExit: codexExited
            ? { exitCode: lastExit?.exitCode ?? null }
            : null,
          manifest: codexManifest,
        }

  const previewView: PreviewSessionViewModel | null = workspaceReady && activePreviewSession
    ? {
        agentId: previewAgentId(activePreviewSession.agent),
        id: activePreviewSession.id,
        editorKey: previewDraftKey(activePreviewSession),
        stopToken: previewStreamTargetsSession(preview.stream, activePreviewSession.agent, activePreviewSession.id)
          ? preview.stream!.request : null,
        title: activePreviewSession.title,
        draft: previewDraft,
        messages: dshSessionMessages(activePreviewSession),
        modelId: unboundProduct ? '' :
          previewManifest.models.find(item => item.id === activePreviewSession.model)?.id ??
          activePreviewSession.model ??
          '',
        thinking: unboundProduct ? '' : activePreviewSession.effort ?? '',
        controls: previewControls,
        canSend: previewControls.select && previewDraft.trim().length > 0 &&
          Boolean(previewState?.next) && !previewStreaming,
        sendHint: previewSendHint(),
        streaming: previewStreamTargetsSession(preview.stream, activePreviewSession.agent, activePreviewSession.id),
        cancelPending: previewStreamTargetsSession(preview.stream, activePreviewSession.agent, activePreviewSession.id) &&
          preview.stream!.cancelRegistered,
        connected: previewConnected,
        needsResume: !activePreviewSession.open,
        needsReconcile: activePreviewSession.locked,
        needsConfigRecheck: activePreviewSession.configRecheckNeeded === true,
        streamingText: preview.stream &&
          previewStreamMatches(preview.stream, activePreviewSession.agent, activePreviewSession.id)
            ? preview.stream.text
            : null,
        unknownOutcome: previewUnknown
          ? { detail: '结果待核对。只有本次请求的确认记录才能解除锁定。' }
          : null,
        lockedNotice: activePreviewSession.locked && !previewHostHint && !previewState?.blocked
          ? '该会话存在尚未确认的轮次，需先只读核对结果（不会重发）。'
          : '',
        manifest: previewManifest,
      }
    : null

  const pendingDecisions: PendingDecision[] = unifiedSessions
    .filter(item => item.status === 'needs_human' || workbench.bySession.get(item.key)?.status === 'WAITING_APPROVAL')
    .map(item => workbench.bySession.get(item.key)?.status === 'WAITING_APPROVAL' ? {
      id: item.key, typeLabel: '等待审批', risk: '请核对操作范围',
      title: '「' + item.title + '」正在等待审批', source: '会话：' + item.title,
      agentId: item.agentId,
    } : {
      id: item.key,
      typeLabel: '状态待确认',
      risk: '需要人工核对',
      title: '「' + item.title + '」存在尚未确认的指令结果',
      source: '会话：' + item.title,
      agentId: item.agentId,
    })

  const changingSession = useRef(false)
  const changeSession: ChangeSession = async (target, action, projectId) => {
    const current = allSessions.find(row => row.key === target.key)
    const change = prepareChange(current, target, action, projectId)
    if (!change || changingSession.current || switching || !validComposerProject(projectId)) return false
    if (target.agentId === 'codex' && (working.current || stopBlocked || activityState.phase === 'process_unknown')) return false
    const version = projectNavigationVersion.current
    const active = activeSessionKey === target.key
    const host = target.agentId === 'codex' ? null : { agent: hostAgentOf(target.agentId), id: target.sourceId }
    changingSession.current = true
    try {
      if (host) {
        const next = await preview.run({ op: 'sessionLifecycle', ...host, ...change })
        const receipt = next?.sessions.find(row => row.agent === host.agent && row.id === host.id)
        if (!confirmsChange(receipt, change)) return false
      } else {
        const id = Number(target.sourceId)
        const next = await queueSelection(() => {
          if (version !== projectNavigationVersion.current) throw new Error('选择已更改')
          return read({ kind: 'sessionLifecycle', id, ...change })
        })
        if (version !== projectNavigationVersion.current) return false
        setData(next)
        if (!confirmsChange(next.sessionDirectory?.find(row => row.id === id), change)) return false
      }
      if (version !== projectNavigationVersion.current) return true
      if (action === 'restore' || (action === 'move' && active)) {
        if (!await select(projectId, host ? null : Number(target.sourceId), host)) return false
        setDestination({ view: 'session', projectId })
      } else if (action === 'archive' && active) {
        setActivePreview(null)
        const location: WorkspaceLocation = { view: projectId === null ? 'home' : 'project', projectId }
        rememberLocation(location)
        setDestination(location)
      }
      return true
    } catch {
      // Read back after a lost receipt. Never retry a mutation implicitly.
      const fresh = await read().catch(() => null)
      if (fresh && version === projectNavigationVersion.current) setData(fresh)
      return false
    } finally {
      changingSession.current = false
    }
  }

  // ---- Alpha.2 actions ----------------------------------------------------
  function selectUnifiedSession(item: UnifiedSession) {
    const current = unifiedSessions.find(row => row.key === item.key && row.agentId === item.agentId &&
      row.sourceId === item.sourceId && row.projectId === item.projectId)
    if (!current) {
      setNavigationError('会话列表已更新，请重新选择。')
      return
    }
    if (current.agentId === 'codex') void select(current.projectId, Number(current.sourceId))
    else void select(current.projectId, null, { agent: hostAgentOf(current.agentId), id: current.sourceId })
  }

  async function sendToCodex(
    target: Item & { projectId: number | null },
    prompt: string,
    modelOverride: string,
    effortOverride: string,
    submitted = drafts[target.id],
  ) {
    const validated = validateSelection(models, modelOverride, effortOverride || null)
    const id = target.id
    if (modeHint || !profileAdmitted || stopBlocked || activityState.phase === 'process_unknown' ||
        catalogEpoch === null || !validated.ok || working.current) {
      setCodexIssues(prev => ({ ...prev, [id]: { kind: 'preflight', request: null } }))
      return false
    }
    setCodexIssues(prev => prev[id] ? { ...prev, [id]: null } : prev)
    const requestId = crypto.randomUUID()
    let unconfirmed = false
    let refusal: string | null = null
    let committed = false
    const sent = await run('等待 Codex 回复', async () => {
      const sessionId = target.id
      setCodexActivityOrigin(target)
      cancelSentRef.current = null
      setSentCancelKey(null)
      const owner = createCodexRequest(runtime.current, sessionId, requestId)
      codexRequest.current = owner
      setStreamingSessionId(sessionId)
      setSubmittedMessage({ session: sessionId, request: requestId, prompt })
      try {
        await invoke('send_text', {
          session: sessionId,
          runtimeId: runtime.current,
          requestId,
          catalogEpoch,
          model: modelOverride,
          effort: validated.effort,
          prompt,
        })
      } catch (error) {
        refusal = notSentNotice(error)
        throw refusal ?? error
      } finally {
        owner.settle()
        cancelSentRef.current = null
        setSentCancelKey(null)
        setStreamingSessionId(null)
        const revision = projectNavigationVersion.current
        const barrier = backgroundNavigation.current
        await barrier
        if (projectNavigationVersion.current === revision && barrier === backgroundNavigation.current) {
          const next = await read()
          const receipt = next.session === sessionId && next.turns.find(turn =>
            turn.requestId === requestId && turn.prompt === prompt)
          if (receipt) {
            committed = receipt.state === 'completed'
            unconfirmed = receipt.state === 'pending' || receipt.state === 'unknown'
          }
          if (projectNavigationVersion.current === revision && barrier === backgroundNavigation.current) setData(next)
        }
      }
    })
    setSubmittedMessage(null)
    const delivered = committed || (sent && !unconfirmed)
    if (!committed && !unconfirmed && refusal) {
      const detail: string = refusal
      setCodexIssues(prev => ({ ...prev, [id]: { kind: 'preflight', request: requestId, detail } }))
      return false
    }
    if (submitted) {
      setDrafts(prev => prev[id] !== submitted ? prev : { ...prev,
        [id]: delivered ? { text: '' } : { ...submitted, request: requestId },
      })
    }
    if (!delivered) {
      setCodexIssues(prev => ({ ...prev, [id]: { kind: 'send', request: requestId } }))
    }
    return unconfirmed ? 'unknown' as const : delivered
  }

  async function sendCodexMessage(
    text: string,
    modelOverride: string,
    effortOverride: string,
  ): Promise<boolean> {
    const prompt = text.trim()
    if (!prompt) return false
    try {
      if (!session || !workspaceReady || activePreviewRef.current || unresolved || receiptMissing) return false
      const target = { ...session, projectId: data?.project ?? null }
      return (await sendToCodex(target, prompt, modelOverride, effortOverride)) === true
    } catch (e) {
      setError(String(e))
      return false
    }
  }

  /**
   * Reports a blocked host operation in the default surface. The copy is
   * fixed and free of engineering identifiers; the raw host reason stays in
   * the developer diagnostics.
   */
  function notePreviewFailure(agent: PreviewAgent, text: string, sessionId?: string) {
    setPreviewNotice({
      ...(sessionId ? { sessionId } : {}),
      agent: previewAgentId(agent),
      text,
    })
  }

  /**
   * Applies the chosen model and thinking strength to the session that will
   * carry the turn. A failed selection stops the send: the message must never
   * run with a model or strength the user did not pick.
   */
  async function applyPreviewSelection(
    modelValue: string,
    effortValue: string | null,
    target: PreviewSession | null = activePreviewSession,
    snapshot = preview.snapshot,
  ) {
    if (!target || !snapshot || previewHostHint || snapshot.noProviderMode || snapshot.closed || snapshot.storeError ||
        snapshot.agents[target.agent]?.blocked !== false || snapshot.agents[target.agent]?.authState === 'needsLogin' ||
        !target.open || target.locked || target.archived || target.configRecheckNeeded) return null
    const prepared = await preparePreviewSelection(
      snapshot, target, modelValue, effortValue,
      async (key, value) => {
        const next = await preview.run({ op: 'select', agent: target.agent, id: target.id, key, value })
        if (!next) await preview.refresh() // Status only: never retries the selector or sends the draft.
        return next
      },
    )
    if (!prepared.ok) {
      notePreviewFailure(target.agent, prepared.reason)
      return null
    }
    return prepared
  }

  function validComposerProject(projectId: number | null): boolean {
    return projectId === null || (Number.isSafeInteger(projectId) && projectId > 0 &&
      Boolean(data?.projects.some(item => item.id === projectId)))
  }

  async function startCodexSession(
    text: string,
    modelOverride: string,
    effortOverride: string,
    projectId: number | null,
    onCreated: () => void,
  ): Promise<boolean | 'unknown'> {
    const prompt = text.trim()
    if (!prompt || !validComposerProject(projectId) || composerBlock('codex')) return false
    const start = ++latestComposerStart.current
    const navigation = projectNavigationVersion.current
    try {
      const known = new Set((data?.sessionDirectory ?? data?.sessions ?? []).map(item => item.id))
      const created = await queueSelection(async () => {
        if (projectNavigationVersion.current !== navigation) return null
        return read({ kind: 'session', name: prompt.slice(0, 40), project: projectId })
      })
      if (!created) return false
      const fresh = verifiedNewCodexSession(created, projectId, known)
      if (!fresh) throw new Error('未能确认新建会话属于所选项目，消息未发送。')
      if (projectNavigationVersion.current !== navigation) return false
      const submitted = { text: prompt }
      setDrafts(prev => ({ ...prev, [fresh.id]: submitted }))
      // A slower creation may still send to its verified session, but must
      // not take focus back from the other agent's newer conversation.
      if (start === latestComposerStart.current) {
        setData(created)
        setActivePreview(null)
        rememberLocation({ view: 'session', projectId })
        onCreated()
      }
      setChoices(prev => ({ ...prev, [fresh.id]: { model: modelOverride, effort: effortOverride } }))
      return await sendToCodex({ ...fresh, projectId }, prompt, modelOverride, effortOverride, submitted)
    } catch (e) {
      setError(String(e))
      return false
    }
  }

  async function startPreviewSession(
    text: string,
    modelOverride: string,
    effortOverride: string,
    agent: PreviewAgent,
    projectId: number | null,
    onCreated: () => void,
  ): Promise<boolean | 'unknown'> {
    const prompt = text.trim()
    if (!prompt || !validComposerProject(projectId) || composerBlock(previewAgentId(agent))) return false
    const start = ++latestComposerStart.current
    const navigation = projectNavigationVersion.current
    const agentName = previewAgentLabel(agent)
    try {
      // A new conversation always opens a new host session. When the host
      // refuses, the send stops here: falling back to an older session would
      // put the message into a conversation the user did not pick.
      const known = new Set(
        previewSessions.filter(item => item.agent === agent).map(item => item.id),
      )
      const created = await preview.run(projectId === null ? { op: 'new', agent } :
        { op: 'newInProject', agent, projectId })
      if (!created) {
        notePreviewFailure(
          agent,
          agentName + ' 未能新建会话，已停止发送，未向任何既有会话发送内容。',
        )
        return false
      }
      const fresh = verifiedNewPreviewSession(created, agent, projectId, known)
      if (!fresh) {
        notePreviewFailure(
          agent,
          agentName + ' 未返回新会话，已停止发送，未向任何既有会话发送内容。',
        )
        return false
      }
      if (projectNavigationVersion.current !== navigation) return false
      // The starting render can predate another agent's SQLite create. Even
      // for the same project, explicitly clear its Codex selection in order.
      const anchored = await queueSelection(async () => {
        if (projectNavigationVersion.current !== navigation) return false
        if (start !== latestComposerStart.current) return true
        const selected = await read({ kind: 'select', project: projectId, session: null })
        if (projectNavigationVersion.current !== navigation || selected.project !== projectId ||
            selected.session !== null) return false
        if (start === latestComposerStart.current) {
          const target = { agent, id: fresh.id }
          setData(selected)
          setActivePreview(target)
          rememberLocation({ view: 'session', projectId, preview: target })
          onCreated()
        }
        return true
      })
      if (!anchored || projectNavigationVersion.current !== navigation) return false
      // The model and the thinking strength are applied to the fresh session
      // before the turn starts. A failure here stops the send.
      const submitted = { text: prompt }
      const key = previewDraftKey(fresh)
      setDshDrafts(previous => ({ ...previous, [key]: submitted }))
      const prepared = await applyPreviewSelection(modelOverride, effortOverride, fresh, created)
      if (projectNavigationVersion.current !== navigation) return false
      if (!prepared) return false
      // The state of the fresh snapshot is used, not the one from the render
      // that started this call: it is the only one that knows the new session.
      const state = prepared.snapshot.agents[agent]
      const request = state?.next ?? null
      const decision = decidePreviewTurn({
        agentName,
        connected: state?.connected === true,
        hasRequest: request !== null,
        sessionOpen: fresh.open,
        sessionLocked: fresh.locked,
        hasCatalog: Boolean(fresh.config),
        selectionRequired: previewSelectionRequired(
          fresh.config,
          modelOverride,
          effortOverride,
        ),
      })
      if (!decision.ok) {
        notePreviewFailure(agent, decision.reason)
        return false
      }
      // The policy only allows the turn when a request identity exists.
      if (request === null) return false
      setPreviewNotice(null)
      const sent = await sendPreviewTurn(prompt, agent, fresh, request, prepared.selection, submitted)
      return preview.pendingRequest(fresh.id) === request ? 'unknown' : sent
    } catch (e) {
      notePreviewFailure(agent, agentName + ' 未能开始这次对话，已停止发送。')
      return false
    }
  }

  async function sendPreviewMessage(
    text: string,
    modelOverride: string,
    effortOverride: string,
    sessionTarget?: PreviewSession | null,
  ): Promise<boolean> {
    const prompt = text.trim()
    if (!prompt || !previewControls.select) return false
    // A send always targets the session the user is looking at. There is no
    // fallback to another session.
    const target = sessionTarget ?? activePreviewSession
    if (!target) {
      notePreviewFailure('dsh', '尚未建立会话，已停止发送。')
      return false
    }
    const agent = target.agent
    if (agent === 'cursor-agent' && !cursorManifest.capabilities.plainTextChat) return false
    const agentName = previewAgentLabel(agent)
    const state = preview.snapshot?.agents?.[agent]
    const request = state?.next ?? null
    const decision = decidePreviewTurn({
      agentName,
      connected: state?.connected === true,
      hasRequest: request !== null,
      sessionOpen: target.open,
      sessionLocked: target.locked,
      hasCatalog: Boolean(target.config),
      selectionRequired: previewSelectionRequired(
        target.config,
        modelOverride,
        effortOverride,
      ),
    })
    if (!decision.ok) {
      notePreviewFailure(agent, decision.reason)
      return false
    }
    // The policy only allows the turn when a request identity exists.
    if (request === null) return false
    // The model and thinking strength must be applied before the turn starts.
    const prepared = await applyPreviewSelection(modelOverride, effortOverride, target)
    if (!prepared) return false
    if (prepared.snapshot.agents[agent].next !== request) {
      notePreviewFailure(agent, PREVIEW_BLOCK_COPY.requestChanged)
      return false
    }
    setPreviewNotice(null)
    return await sendPreviewTurn(prompt, agent, target, request, prepared.selection)
  }

  /** Sends one turn into an open host session. */
  async function sendPreviewTurn(
    prompt: string,
    agent: PreviewAgent,
    target: PreviewSession,
    request: string,
    selection: PreviewExpectedSelection,
    submitted = dshDrafts[previewDraftKey(target)],
  ): Promise<boolean> {
    try {
      const sent = await preview.run({
        op: 'send',
        agent,
        id: target.id,
        request,
        selection,
        text: prompt,
      })
      const key = previewDraftKey(target)
      const unknown = preview.pendingRequest(target.id) === request
      if (submitted && (sent || unknown)) {
        setDshDrafts(prev => prev[key] === submitted
          ? { ...prev, [key]: sent ? { text: '' } : { ...submitted, request } }
          : prev)
      }
      if (!sent && preview.notSentRef.current) notePreviewFailure(agent, previewNotSentUserCopy(preview.lastErrorRef.current), target.id)
      return sent !== null
    } catch (e) {
      notePreviewFailure(agent, '未收到完成确认，输入已保留。', target.id)
      return false
    }
  }

  // The cancel request must reach the host even while the turn is running.
  // A registered cancel is not a proof that the turn stopped.
  async function stopPreviewTurn(agent: HostAgentId, id: string, request: string) {
    const host = hostAgentOf(agent)
    if (!matchesPreviewTurn(previewStreamRef.current, { agent: host, id, request })) return
    const accepted = await preview.cancel(host, id, request)
    if (!accepted) notePreviewFailure(host, '取消请求未送达，当前轮次仍在运行。')
  }

  async function connectPreviewAgent(agent: PreviewAgent) {
    const agentName = previewAgentLabel(agent)
    const connected = await preview.run({ op: 'connect', agent })
    if (!connected) {
      notePreviewFailure(agent, agentName + ' 未能建立连接，请查看开发者诊断。')
      return
    }
    setPreviewNotice(null)
  }

  async function reconnectAccountAgent(agent: AccountAgentId, signal: AbortSignal): Promise<ReconnectResult> {
    if (accountReconnectInFlight.current || preview.loading) return 'busy'
    if (modeHint || signal.aborted) return 'disconnectUnknown'
    accountReconnectInFlight.current = true
    try {
      if (agent === 'codex') return await reconnectCodex() ? 'connected' : 'connectUnknown'
      const host: PreviewAgent = agent === 'cursor' ? 'cursor-agent' : agent === 'deepseek-harness' ? 'dsh' : agent
      const result = await reconnectPreviewAccount(host, preview.snapshot, preview.run, signal)
      if (result === 'connected') setPreviewNotice(null)
      return result
    } finally {
      accountReconnectInFlight.current = false
    }
  }

  async function disconnectPreviewAgent(agent: PreviewAgent) {
    await preview.run({ op: 'disconnect', agent })
  }

  async function resumePreviewSession(agent: PreviewAgent, id: string) {
    await preview.run({ op: 'resume', agent, id })
  }

  async function reconcilePreviewSession(agent: PreviewAgent, id: string) {
    const request = previewSessions.find(s => s.agent === agent && s.id === id)?.history.at(-1)?.request
    if (request) await preview.run({ op: 'reconcile', agent, id, request })
  }

  async function checkStatus() {
    if (!session || !unresolvedTurn?.requestId || modeHint || busy) return
    const requestId = unresolvedTurn.requestId
    await run('正在核对连接状态', async () => {
      const owner = createCodexRequest(runtime.current, session.id, requestId)
      codexRequest.current = owner
      try {
        await invoke('reconcile', { runtimeId: runtime.current, session: session.id })
      } finally {
        owner.settle()
        const revision = projectNavigationVersion.current
        const barrier = backgroundNavigation.current
        await barrier
        const next = await read()
        if (next.session === session.id && next.turns.some(turn =>
          turn.requestId === requestId && turn.state === 'completed' && turn.prompt === unresolvedTurn.prompt)) {
          setDrafts(prev => prev[session.id]?.request === requestId
            ? { ...prev, [session.id]: { text: '' } } : prev)
        }
        if (projectNavigationVersion.current === revision && barrier === backgroundNavigation.current) setData(next)
      }
    })
  }

  async function reconnectCodex() {
    setExitAcknowledged(true)
    setLastExit(null)
    autoReconnectUsed.current = false
    autoConnectAttempted.current = true
    return run('正在重新连接 Codex', connectCodex)
  }

  async function copyDiagnosticBundle() {
    const bundle = {
      schema: 'libravion.diagnostic.v1',
      generatedAt: new Date().toISOString(),
      codex: {
        phase: activityState.phase,
        runtimeId: activityState.runtimeId,
        process: activityState.process,
        stopState: activityState.stopState,
        capabilities: capabilityState,
        sessionTurns: activityState.sessionTurns,
      },
      agents: preview.snapshot?.agents ?? null,
      providerStarts: preview.snapshot?.providerStarts ?? null,
      scheduler: {
        pools,
        policy: schedulerPolicyData,
        quota: quotaHistory,
        agents: agentsList,
        decision,
        reservations,
        usage: usageList,
      },
      continuity: { goals, taskInspect },
    }
    const ok = await copyToClipboard(JSON.stringify(bundle, null, 2))
    setDiagnosticCopyState(
      ok
        ? '诊断包已复制到剪贴板（运行时、进程、门禁与只读观测快照）。'
        : '当前宿主不允许访问剪贴板，请手动复制诊断内容。',
    )
  }
  if (!data) return <div className="loading">{error || '正在读取本地工作区…'}</div>
  const entry = modal && !['removeResource', 'workspaceBinding'].includes(modal)
  const workspaceValidation =
    modal === 'workspaceBinding' && project
      ? validateWorkspaceBinding({
          ...bindingForm,
          projectId: project.id,
          allowPaths: parsePathListInput(allowPathsText),
          denyPaths: parsePathListInput(denyPathsText),
        })
      : null

  // Account, billing source and quota for every Agent. The panel keeps the
  // "Agent 与账户" tab as its only surface and reads nothing until asked.
  const accountHost = {
    noProviderMode,
    codexDiscovered: adapter?.executable ? true : adapter?.blocked === false ? false : undefined,
    codexRuntime: { connected: isConnectedPhase(activityState.phase), epoch: catalogEpoch,
      hasModels: models.length > 0, blocked: stopBlocked || !chatAdmitted },
  }
  const agentAccountPanel = (
    <AgentAccountCenter
      macB1Chat={adapter?.macB1Chat === true}
      googleIdentity={googleIdentity}
      manifests={manifests}
      {...accountHost}
      codexBusy={Boolean(busy || unresolved || activityState.phase === 'process_unknown')}
      previewBusy={Boolean(preview.busy || preview.stream)}
      previewSnapshot={preview.snapshot}
      onReconnectAgent={reconnectAccountAgent}
      onAfterAuthProbe={async () => { await preview.run({ op: 'status' }) }}
    />
  )

  const diagnosticsPanel = (
    <div className="alpha2-diagnostics">
      {project && (
        <WorkspaceIdentityCard
          projectName={project.name}
          binding={projectBinding}
          busy={busy}
          onOpenEditor={() => open('workspaceBinding')}
          onClear={() => setWorkspaceBindings(prev => removeWorkspaceBinding(prev, project.id))}
        />
      )}
      <section className="alpha2-diag-section">
        <h3>安全门禁观测</h3>
        {gateNotices.map(notice => (
          <div key={notice.id} className="alpha2-diag-box">
            <small>{notice.title}</small>
            <span>{notice.detail}</span>
          </div>
        ))}
        {autoConnectNote && (
          <div className="alpha2-diag-box">
            <small>自动初始化</small>
            <span>{autoConnectNote}</span>
          </div>
        )}
      </section>

      <section className="alpha2-diag-section">
        <h3>Codex 运行时观测</h3>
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
          onDisconnect={() => void disconnect()}
        />
      </section>

      <section className="alpha2-diag-section">
        <h3>Control Center 只读观测快照</h3>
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
          onBackToWorkspace={() => setDiagnosticsOpen(true)}
          capabilityState={capabilityState}
          selectedProfile={selectedProfile}
          adapter={adapter}
          activityState={activityState}
          currentModelName={model}
        />
      </section>

      <section className="alpha2-diag-section">
        <h3>本地多 Agent 宿主观测</h3>
        <div className="alpha2-diag-grid">
          <div className="alpha2-diag-box">
            <small>连接阶段</small>
            <span>{connectionPhaseLabel(activityState.phase)}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>Runtime ID</small>
            <span>{activityState.runtimeId ? shortId(activityState.runtimeId, 12) : '未启动'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>进程</small>
            <span>
              {activityState.process.pid ? 'PID ' + activityState.process.pid : '未启动'}
              {activityState.process.exitCode === null ? '' : ' · code=' + activityState.process.exitCode}
            </span>
          </div>
          <div className="alpha2-diag-box">
            <small>执行配置</small>
            <span>{profileLabel(selectedProfile)}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>连接状态</small>
            <span>{codexLiveStatus.label}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>线程接续</small>
            <span>{continuity.label}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>严格 Medium IL</small>
            <span>
              {capabilityState.status === 'ready'
                ? String(capabilityState.capabilities.strictMediumVerified)
                : '未知'}
            </span>
          </div>
          <div className="alpha2-diag-box">
            <small>AGY 隔离标志</small>
            <span>
              {agyGate.isolation?.safe === true
                ? '隔离条件已满足 · 已核验 CLI ' +
                  (agyGate.isolation?.verifiedCliVersion ?? '未知')
                : '隔离未证明'}
            </span>
            <span>入口：{agyGate.installAvailable ? '已发现' : '不可用'}</span>
            {agyGate.blockedReason && <span>{agyGate.blockedReason}</span>}
          </div>
        </div>
        <div className="alpha2-diag-grid">
          <div className="alpha2-diag-box">
            <small>DSH 宿主原始原因</small>
            <span>{preview.snapshot?.agents?.dsh?.reason ?? '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>AGY 宿主原始原因</small>
            <span>{preview.snapshot?.agents?.antigravity?.reason ?? '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>DSH 宿主最近一次错误</small>
            <span>{preview.snapshot?.agents?.dsh?.lastError ?? '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>AGY 宿主最近一次错误</small>
            <span>{preview.snapshot?.agents?.antigravity?.lastError ?? '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>MiniMax Code 宿主最近一次错误</small>
            <span>{preview.snapshot?.agents?.['minimax-code']?.lastError ?? '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>Cursor / Grok Build 宿主最近一次错误</small>
            <span>{preview.snapshot?.agents?.['cursor-agent']?.lastError ?? '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>AGY 状态文件争用</small>
            <span>
              {String((preview.snapshot?.agents?.antigravity?.install as { isolation?: { stateFileContention?: boolean } } | undefined)?.isolation?.stateFileContention ?? false)}
            </span>
          </div>
          <div className="alpha2-diag-box">
            <small>宿主最近一次错误</small>
            <span>{preview.error || '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>宿主最近一次原始原因</small>
            <span>{preview.lastErrorRef.current || '无'}</span>
          </div>
          <div className="alpha2-diag-box">
            <small>本地运行权限提示</small>
            <span>{adapter?.warning ?? '无'}</span>
          </div>
        </div>
        <div className="alpha2-diag-grid">
          <div className="alpha2-diag-box">
            <small>Provider 启动次数</small>
            <span>
              {preview.snapshot?.providerStarts
                ? Object.entries(preview.snapshot.providerStarts)
                    .map(([key, value]) => key + '=' + String(value))
                    .join(' · ')
                : '未读取'}
            </span>
          </div>
          <div className="alpha2-diag-box">
            <small>DSH 额度</small>
            <span>未知</span>
          </div>
        </div>
        <details>
          <summary>DeepSeek Account 连接面板（授权额度与原生会话）</summary>
          <DshLive />
        </details>
        <details>
          <summary>DSH 离线合成 fixture 诊断</summary>
          <DshFixtureDiagnostics />
        </details>
      </section>
      <section className="alpha2-diag-section">
        <h3>软件更新诊断</h3>
        <SoftwareUpdateDiagnosticsConnected />
      </section>
      <AgentAccountDiagnostics previewSnapshot={preview.snapshot} />
    </div>
  )

  const projectPanel = project ? (
    <div className="alpha2-project-panel">
      <div className="alpha2-card">
        <div className="alpha2-card-row">
          <div>
            <strong>{project.name}</strong>
          </div>
          <button
            aria-label="重命名项目"
            className="icon"
            disabled={!!busy}
            onClick={() => open('renameProject', project.name)}
          >
            <Pencil />
          </button>
        </div>
      </div>

      <ProjectFolderCard projectId={project.id} />
      <Tier1aHostSurface projectId={project.id} />
      <ProjectWorkspaceContextCard
        projectId={project.id}
        previewSessions={previewSessions}
        codexSessionCount={data.sessions.length}
      />
      <ProjectGithubMcpCard projectId={project.id} />

      <div className="alpha2-card">
        <div className="alpha2-card-row">
          <div>
            <strong>项目资源 · {data.resources.length}</strong>
            <small>可保存文本或链接，不会自动发送给模型</small>
          </div>
          <button
            aria-label="添加资源"
            className="icon"
            disabled={!!busy}
            onClick={() => open('resource')}
          >
            <Plus />
          </button>
        </div>
        {data.resources.map(item => (
          <details key={item.id}>
            <summary>{item.name}</summary>
            <div>{item.text}</div>
            <button
              className="outline"
              disabled={!!busy}
              onClick={() => {
                setResource(item)
                open('removeResource')
              }}
            >
              <Trash2 />
              移除
            </button>
          </details>
        ))}
      </div>

      <details className="alpha2-card">
        <summary>高级：项目规划与工程状态</summary>
        <p>
          {activeGoal ? '当前 Goal #' + activeGoal.id + ' · rev ' + activeGoal.revision : '当前项目尚无 Goal'}
          {activeTaskSummary ? ' · Task #' + activeTaskSummary.id + ' (' + activeTaskSummary.logical + ')' : ''}
        </p>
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
        onReviseGoal={(id, version, goal) => runContinuityWrite({ kind: 'revise', id, version, goal })}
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
        onOpenControlCenter={() => setDiagnosticsOpen(true)}
      />
      </details>
    </div>
  ) : (
    <p className="alpha2-side-empty">请选择一个项目，或从左侧新建一个通用项目。</p>
  )
  return (
    <AccountRuntimeContext.Provider value={accountHost}>
      <Alpha2App
        googleIdentity={googleIdentity}
        light={light}
        onToggleTheme={() => setLight(value => !value)}
        manifests={manifests}
        composerBlock={composerBlock}
        sessions={unifiedSessions}
        workbench={workbench}
        execution={execution}
        archivedSessions={archivedSessions}
        onChangeSession={changeSession}
        groups={sessionGroups}
        activeSessionKey={activeSessionKey}
        destination={destination}
        switching={switching}
        navigationError={workspaceError}
        onSelectSession={selectUnifiedSession}
        projects={data.projects.map(item => ({ id: item.id, name: item.name }))}
        activeProjectId={data.project}
        onSelectProject={projectId => void select(projectId)}
        onNewConversation={() => {
          rememberLocation({ view: 'home', projectId: null })
          // Home is also an explicit navigation intent. A pending creation
          // may have changed SQLite even if this render was already at home.
          void select(null)
        }}
        onCreateProject={() => open('project')}
        onSendCodex={sendCodexMessage}
        onSendPreview={sendPreviewMessage}
        onStartCodexSession={startCodexSession}
        onStartPreviewSession={(text, model, effort, agent, projectId, onCreated) =>
          startPreviewSession(text, model, effort, hostAgentOf(agent), projectId, onCreated)
        }
        onStopCodex={cancelActiveTurn}
        onStopPreview={stopPreviewTurn}
        onPreviewConnect={agent => {
          if (previewControls.connect && activePreviewRef.current?.agent === hostAgentOf(agent))
            void connectPreviewAgent(hostAgentOf(agent))
        }}
        onPreviewDisconnect={agent => {
          if (previewControls.disconnect && activePreviewRef.current?.agent === hostAgentOf(agent))
            void disconnectPreviewAgent(hostAgentOf(agent))
        }}
        onPreviewResume={(agent, id) => {
          if (!previewControls.resume) return
          const host = hostAgentOf(agent)
          const selected = activePreviewRef.current
          if (selected?.agent === host && selected.id === id) {
            void resumePreviewSession(host, id)
          }
        }}
        onPreviewReconcile={(agent, id) => {
          if (!previewControls.reconcile) return
          const host = hostAgentOf(agent)
          const selected = activePreviewRef.current
          if (selected?.agent === host && selected.id === id) {
            void reconcilePreviewSession(host, id)
          }
        }}
        onPreviewRecheckConfig={(agent, id) => {
          if (!previewControls.recheck) return
          const host = hostAgentOf(agent)
          const selected = activePreviewRef.current
          if (selected?.agent !== host || selected.id !== id) return
          void preview.run({ op: 'recheckConfig', agent: host, id }).then(next => {
            const current = activePreviewRef.current
            if (current?.agent !== host || current.id !== id) return
            const observed = next?.sessions.find(item => item.agent === host && item.id === id)
            notePreviewFailure(host, observed?.configRecheckNeeded === false
              ? '已重新核对设置。请核对草稿后手动发送。'
              : '未能确认新的模型设置；草稿仍未发出。')
          })
        }}
        onCheckStatus={() => void checkStatus()}
        onReconnect={() => void reconnectCodex()}
        onOpenDiagnostics={() => setDiagnosticsOpen(true)}
        codexView={codexView}
        previewView={previewView}
        previewNotice={previewNotice?.sessionId && (previewNotice.sessionId !== activePreviewSession?.id || previewUnknown) ? null : previewNotice}
        onCodexDraftChange={value => update(value)}
        onPreviewDraftChange={value => {
          if (!activePreviewSession) return
          setDshDrafts(prev => ({ ...prev, [previewDraftKey(activePreviewSession)]: { text: value } }))
        }}
        onCodexModelChange={(modelValue, effortValue) => selectModel(modelValue, effortValue)}
        onPreviewModelChange={(modelValue, effortValue) => {
          if (previewControls.select) void applyPreviewSelection(modelValue, effortValue)
        }}
        pendingDecisions={pendingDecisions}
        onCopyDiagnosticBundle={() => void copyDiagnosticBundle()}
        diagnosticCopyState={diagnosticCopyState}
        agentAccountPanel={agentAccountPanel}
        diagnosticsPanel={diagnosticsPanel}
        updatePanel={<SoftwareUpdateConnected />}
        projectPanel={projectPanel}
        capabilityState={capabilityState}
        previewSnapshot={preview.snapshot}
        projectName={project?.name ?? null}
      />

      <UpdateAvailabilityConnected />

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
                    placeholder="D:\\Libravion\\worktrees\\harness-ui-15\\Libravion"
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
                    placeholder="D:\\Libravion\\worktrees\\harness-ui-15\\Libravion"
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
            {error && <div role="alert">{error}</div>}
            <button
              className="primary"
              disabled={
                !!busy ||
                (entry && !name.trim()) ||
                (modal === 'resource' && !text.trim()) ||
                (modal === 'workspaceBinding' && !workspaceValidation?.valid)
              }
            >
              <Check />
              {busy || '保存'}
            </button>
          </form>
        </Dialog>
      )}
    </AccountRuntimeContext.Provider>
  )
}
