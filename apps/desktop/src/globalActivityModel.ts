import {
  isPreviewHostAgent,
  presentAgentStatus,
  previewHostFor,
  type AgentCapabilityManifest,
  type AgentId,
} from './agentCapability.ts'
import { cancelBindingKey, canRequestCancel, type CancelTurnBinding } from './harness.ts'
import { matchesPreviewTurn } from './nativePreviewModel.ts'
import type { PreviewStream } from './previewHost.ts'
import type { RuntimeActivityState } from './runtime.ts'
import { ACTIVITY_STAGES, activityStageIsActive } from './stateContract.ts'
import type { ActivityStage, UnifiedAgentId, UnifiedSession } from './unifiedSession.ts'

type ActivitySession = Pick<UnifiedSession,
  'key' | 'sourceId' | 'agentId' | 'title' | 'projectId' | 'activity' | 'status' | 'stopToken'>

type RuntimeFacts = Pick<RuntimeActivityState,
  'runtimeId' | 'phase' | 'activeSessionId' | 'activeRequestId' | 'activeTurn' | 'activeTurnBinding' | 'approvals' | 'stopState'>

export type ActivitySnapshot = {
  /** Caller observation order, monotone per session. Not wall time or a cross-agent WS02 sequence. */
  revision: number
  sessions: readonly ActivitySession[]
  runtime?: RuntimeFacts
  /** Same clock as approval expiry, when the caller knows it. */
  observedAt?: number
}

export type TaskStatus =
  | 'RUNNING' | 'WAITING' | 'WAITING_APPROVAL' | 'STOPPING' | 'STOPPED'
  | 'COMPLETED' | 'FAILED' | 'NOT_SENT' | 'INCOMPLETE' | 'RECONCILED' | 'UNKNOWN'

export type ActivityTask = Readonly<{
  id: string
  agentId: UnifiedAgentId
  sessionKey: string
  sourceId: string
  requestId: string | null
  projectId: number | null | 'UNKNOWN'
  title: string
  /** Null means no recognized stage. WS02 'unknown' is a real, locked settlement. */
  stage: ActivityStage | null
  status: TaskStatus
  needsAttention: boolean
  revision: number
  current: boolean
}>

export type GlobalActivity = {
  readonly tasks: readonly ActivityTask[]
  /** Includes idle observations and rejected transitions, even when no task row was written. */
  readonly revisions: Readonly<Record<string, number>>
  /** A partial set of observed sessions never establishes a workspace total. */
  readonly globalTotal: 'UNKNOWN'
}

const statuses: Record<ActivityStage, TaskStatus> = {
  submitting: 'WAITING', checking: 'RUNNING', registered: 'WAITING', replying: 'RUNNING',
  saving: 'RUNNING', cancelling: 'STOPPING', cancelled: 'STOPPED', completed: 'COMPLETED',
  failed: 'FAILED', incomplete: 'INCOMPLETE', notSent: 'NOT_SENT', unknown: 'UNKNOWN',
  reconciling: 'RUNNING', reconciled: 'RECONCILED',
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function ownerKey(owner: Pick<ActivitySession, 'agentId' | 'sourceId'>): string {
  return JSON.stringify([owner.agentId, owner.sourceId])
}

function taskId(session: ActivitySession, request: string | null): string {
  // Tuple encoding avoids delimiter collisions. Renaming or moving a session
  // does not change its backend identity. A null request is only a placeholder.
  return JSON.stringify([session.agentId, session.sourceId, request])
}

function boundTo(session: ActivitySession, binding: CancelTurnBinding | null, runtimeId: string | null):
  binding is CancelTurnBinding {
  return !!binding && session.agentId === 'codex' && nonempty(runtimeId) && binding.runtimeId === runtimeId &&
    Number.isSafeInteger(binding.sessionId) && binding.sessionId > 0 && String(binding.sessionId) === session.sourceId &&
    nonempty(binding.requestId) && binding.requestId === session.activity?.requestId &&
    nonempty(binding.threadId) && nonempty(binding.turnId)
}

function approvalState(session: ActivitySession, runtime: RuntimeFacts, now?: number) {
  const binding = runtime.activeTurnBinding
  if (!boundTo(session, binding, runtime.runtimeId)) return null
  if (!Array.isArray(runtime.approvals)) return 'UNKNOWN'
  let uncertain = false
  for (const item of runtime.approvals) {
    if (item.runtimeId !== binding.runtimeId || item.sessionId !== binding.sessionId ||
        item.requestId !== binding.requestId || item.threadId !== binding.threadId || item.turnId !== binding.turnId ||
        item.resolvedSeq !== null || item.resolvedAt !== null || item.decision !== null ||
        (item.source !== 'fixture' && item.available !== true)) continue
    if (item.expires === null) return 'WAITING_APPROVAL'
    if (now === undefined || !Number.isFinite(now) || !Number.isFinite(item.expires)) uncertain = true
    else if (item.expires > now) return 'WAITING_APPROVAL'
  }
  return uncertain ? 'UNKNOWN' : null
}

function taskStatus(
  session: ActivitySession, stage: ActivityStage | null, snapshot: ActivitySnapshot, prior: ActivityTask | undefined,
): TaskStatus {
  if (!stage) return 'UNKNOWN'
  if (!activityStageIsActive(stage)) return statuses[stage]
  if (session.activity?.finishedAt != null || session.status === 'error') return 'UNKNOWN'
  // Ledger attention and an in-flight read-only reconciliation can coexist.
  if (stage === 'reconciling') return statuses[stage]
  if (session.status !== 'running') return 'UNKNOWN'
  const { runtime } = snapshot
  if (session.agentId === 'codex') {
    const stop = runtime?.stopState
    if (runtime && stop && boundTo(session, stop.binding, runtime.runtimeId)) {
      if (stop.stopUnknown?.active) return 'UNKNOWN'
      if (stop.stopConfirmed) {
        return stop.stopConfirmed.preemptedByCompletion === false && stop.turnTerminated?.status !== 'completed'
          ? 'STOPPED' : 'UNKNOWN'
      }
      if (stop.turnTerminated || stop.processExited) return 'UNKNOWN'
      if (stop.cancelRequested || stop.cancelInvokeAcceptedAt !== null || stop.providerAcknowledged) return 'STOPPING'
    }
    if (runtime && stage === 'replying' && boundTo(session, runtime.activeTurnBinding, runtime.runtimeId)) {
      return approvalState(session, runtime, snapshot.observedAt) ?? statuses[stage]
    }
    // A session-only refresh or a different runtime cannot clear this request's
    // prior uncertainty, cancellation or pending approval.
    if (prior?.stage === stage && (prior.status === 'UNKNOWN' || prior.status === 'STOPPING' ||
        prior.status === 'STOPPED' || prior.status === 'WAITING_APPROVAL')) return prior.status
  }
  return statuses[stage]
}

/** Keep durable outcomes closed. WS02 allows failed → unknown and read-only reconciliation. */
function canReplace(previous: ActivityTask, stage: ActivityStage | null, status: TaskStatus): boolean {
  if (previous.status === 'STOPPED' && status !== 'STOPPED') return false
  if (previous.status === 'STOPPING' && status === 'RUNNING' && stage !== 'saving') return false
  if (previous.stage === stage || previous.stage === null) return true
  if (stage === null) return activityStageIsActive(previous.stage)
  switch (previous.stage) {
    case 'completed': case 'cancelled': case 'notSent': case 'incomplete': case 'reconciled':
      return false
    case 'failed': return stage === 'unknown' || stage === 'reconciling' || stage === 'reconciled'
    case 'unknown': return stage === 'reconciling' || stage === 'reconciled'
    case 'reconciling': return stage === 'unknown' || stage === 'reconciled'
    case 'saving': return !activityStageIsActive(stage)
    case 'cancelling': return stage === 'saving' || !activityStageIsActive(stage)
    default: return true
  }
}

/**
 * Apply a partial observation. Absence is not a stop receipt. At most one
 * request per backend session is current in UnifiedSession; other agents and
 * unobserved sessions keep their own state across navigation.
 */
export function updateGlobalActivity(previous: GlobalActivity | null, snapshot: ActivitySnapshot | null): GlobalActivity {
  const base: GlobalActivity = previous ?? { tasks: [], revisions: {}, globalTotal: 'UNKNOWN' }
  if (!snapshot || !Array.isArray(snapshot.sessions) ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0) return base
  const tasks = new Map(base.tasks.map(task => [task.id, task]))
  const revisions = { ...base.revisions }
  const current = new Map<string, ActivityTask>()
  for (const task of tasks.values()) {
    if (task.current) current.set(ownerKey(task), task)
  }
  for (const session of snapshot.sessions) {
    if (!nonempty(session?.key) || !nonempty(session.sourceId) ||
        (session.agentId !== 'codex' && !isPreviewHostAgent(session.agentId))) continue
    const owner = ownerKey(session)
    if ((revisions[owner] ?? -1) >= snapshot.revision) continue
    revisions[owner] = snapshot.revision
    const last = current.get(owner)
    if (!session.activity && session.status === 'idle') {
      // Loss of evidence must disable stale controls without manufacturing
      // another task or overwriting a known settlement.
      if (last && activityStageIsActive(last.stage) && last.status !== 'STOPPED') {
        const unconfirmed = { ...last, revision: snapshot.revision, status: 'UNKNOWN' } as const
        tasks.set(last.id, unconfirmed)
        current.set(owner, unconfirmed)
      }
      continue
    }
    const request = nonempty(session.activity?.requestId) ? session.activity.requestId : null
    const id = taskId(session, request)
    const stage = request && session.activity && ACTIVITY_STAGES.includes(session.activity.stage)
      ? session.activity.stage : null
    const existing = tasks.get(id)
    const status = taskStatus(session, stage, snapshot, existing)
    if (existing && ((!existing.current && last?.requestId !== null) || !canReplace(existing, stage, status))) continue
    if (last && last.id !== id) {
      if (last.requestId === null) tasks.delete(last.id)
      else tasks.set(last.id, {
        ...last, current: false,
        status: activityStageIsActive(last.stage) && last.status !== 'STOPPED' ? 'UNKNOWN' : last.status,
      })
    }
    const project = session.projectId
    const task: ActivityTask = {
      id, agentId: session.agentId, sessionKey: session.key, sourceId: session.sourceId, requestId: request,
      projectId: project === null || (Number.isSafeInteger(project) && project > 0) ? project : 'UNKNOWN',
      title: session.title, stage, status,
      needsAttention: status === 'WAITING_APPROVAL' || session.status === 'needs_human' || session.status === 'error',
      revision: snapshot.revision, current: true,
    }
    tasks.set(id, task)
    current.set(owner, task)
  }
  return { tasks: [...tasks.values()], revisions, globalTotal: 'UNKNOWN' }
}

export type ActivityFilter = Partial<Pick<ActivityTask, 'projectId' | 'agentId' | 'sessionKey' | 'status' | 'current'>> & {
  taskId?: string
}

/** Selecting a different scope changes only the returned rows. */
export function selectActivityTasks(activity: GlobalActivity, filter: ActivityFilter = {}): readonly ActivityTask[] {
  return activity.tasks.filter(task =>
    (filter.projectId === undefined || task.projectId === filter.projectId) &&
    (filter.agentId === undefined || task.agentId === filter.agentId) &&
    (filter.sessionKey === undefined || task.sessionKey === filter.sessionKey) &&
    (filter.taskId === undefined || task.id === filter.taskId) &&
    (filter.status === undefined || task.status === filter.status) &&
    (filter.current === undefined || task.current === filter.current))
}

export type StopEvidence =
  | { kind: 'codex'; runtime: RuntimeFacts; ownsStop: boolean } &
    Omit<Parameters<typeof canRequestCancel>[0], 'activeBinding' | 'runtimeId'>
  | { kind: 'preview'; stream: Pick<PreviewStream, 'agent' | 'id' | 'request' | 'observedStage' | 'cancelRegistered'>
      cancelAvailable: boolean }

/** Button eligibility only. Never stores a stop token or calls the host. */
export function canStopActivityTask(
  activity: GlobalActivity, target: Pick<ActivityTask, 'id' | 'revision'>,
  session: ActivitySession, evidence: StopEvidence | null,
): boolean {
  const task = activity.tasks.find(item => item.id === target.id)
  if (!task?.current || task.revision !== target.revision || activity.revisions[ownerKey(task)] !== target.revision ||
      task.status !== 'RUNNING' || task.stage !== 'replying' ||
      !task.requestId || task.id !== taskId(session, session.activity?.requestId ?? null) ||
      task.sessionKey !== session.key || session.status !== 'running' || session.activity?.stage !== task.stage ||
      session.activity.finishedAt !== null || !nonempty(session.stopToken) || !evidence) return false
  if (evidence.kind === 'preview') {
    const agent = previewHostFor(task.agentId)
    return !!agent && evidence.cancelAvailable === true && evidence.stream?.cancelRegistered === false &&
      evidence.stream.observedStage === task.stage && session.stopToken === task.requestId &&
      matchesPreviewTurn(evidence.stream, { agent, id: task.sourceId, request: task.requestId })
  }
  if (evidence.kind !== 'codex' || !evidence.runtime?.stopState || evidence.ownsStop !== true) return false
  const { runtime, capState, turnActive, sentCancelKey } = evidence
  const { runtimeId, activeTurnBinding: binding, stopState: stop } = runtime
  if (capState?.status !== 'ready' || capState.capabilities?.cancelActiveTurn !== true || turnActive !== true ||
      sentCancelKey === undefined || !boundTo(session, binding, runtimeId) || !runtimeId ||
      runtime.phase !== 'running' || runtime.activeSessionId !== binding.sessionId ||
      runtime.activeRequestId !== binding.requestId || runtime.activeTurn?.status !== 'running' ||
      runtime.activeTurn.finishedAt !== null || runtime.activeTurn.threadId !== binding.threadId ||
      runtime.activeTurn.turnId !== binding.turnId || runtime.activeTurn.requestId !== binding.requestId ||
      !boundTo(session, stop.binding, runtimeId) ||
      stop.binding.threadId !== binding.threadId || stop.binding.turnId !== binding.turnId ||
      session.stopToken !== cancelBindingKey(binding) || stop.stopUnknown !== null ||
      stop.stopConfirmed !== null || stop.turnTerminated !== null || stop.processExited !== null ||
      stop.cancelRequested !== null || stop.cancelInvokeAcceptedAt !== null ||
      stop.providerAcknowledged !== null || approvalState(session, runtime) !== null) return false
  return canRequestCancel({ capState, runtimeId, activeBinding: binding, turnActive, sentCancelKey })
}

export type ActivityAnomaly =
  | { id: string; kind: 'agent_blocked' | 'agent_quota'; agentId: AgentId; title: string; detail: string }
  | { id: string; kind: 'session_error' | 'session_unknown'; agentId: AgentId; session: UnifiedSession; projectId: number | null; title: string; detail: string }

export type LocalResourceSummary = {
  connectedAgents: number
  totalAgents: number
  runningTasks: number
  projectCount: number
  sessionCount: number
}

export type ActivityNavigationTarget =
  | { kind: 'session'; session: UnifiedSession; projectId: number | null }
  | { kind: 'project'; projectId: number }
  | { kind: 'agent'; agentId: AgentId }
  | { kind: 'inbox' }

export function resolvePendingTarget(
  item: { id: string; agentId: AgentId },
  sessions: readonly UnifiedSession[],
): ActivityNavigationTarget {
  const match = sessions.find(session => session.key === item.id && session.agentId === item.agentId)
  return match ? { kind: 'session', session: match, projectId: match.projectId } : { kind: 'inbox' }
}

export function partitionActivityDrawer(input: {
  manifests?: readonly AgentCapabilityManifest[] | undefined
  sessions: readonly UnifiedSession[]
  running: readonly UnifiedSession[]
  pending: readonly { id: string; agentId: AgentId }[]
  recent: readonly UnifiedSession[]
  projects: readonly { id: number; name: string }[]
  workbench?: { bySession: ReadonlyMap<string, ActivityTask> } | undefined
  composerBlock?: ((agent: AgentId) => string) | undefined
}): {
  anomalies: ActivityAnomaly[]
  completedRecent: UnifiedSession[]
  resourceSummary: LocalResourceSummary
} {
  const manifests = input.manifests ?? []
  const anomalies: ActivityAnomaly[] = []
  for (const manifest of manifests) {
    if (manifest.availability === 'blocked_by_gate') {
      const status = presentAgentStatus(manifest)
      anomalies.push({
        id: `agent-blocked:${manifest.agentId}`,
        kind: 'agent_blocked',
        agentId: manifest.agentId,
        title: `${manifest.displayName} · 连接不可用`,
        detail: status.reason ?? '请前往「Agents 与额度」检查连接状态。',
      })
      continue
    }
    const blockReason = manifest.availability === 'ready' ? input.composerBlock?.(manifest.agentId) : ''
    if (blockReason) {
      anomalies.push({
        id: `agent-quota:${manifest.agentId}`,
        kind: 'agent_quota',
        agentId: manifest.agentId,
        title: `${manifest.displayName} · 额度或账户受限`,
        detail: blockReason,
      })
    }
  }

  const completedRecent: UnifiedSession[] = []
  for (const session of input.recent) {
    const task = input.workbench?.bySession.get(session.key)
    const isFailed = session.status === 'error' || task?.status === 'FAILED'
    const isUnknown = task?.status === 'UNKNOWN' || task?.status === 'INCOMPLETE'
    if (isFailed || isUnknown) {
      anomalies.push({
        id: `session:${session.key}`,
        kind: isFailed ? 'session_error' : 'session_unknown',
        agentId: session.agentId,
        session,
        projectId: session.projectId,
        title: session.title,
        detail: isFailed ? '任务执行失败或中断，点击定位核对' : '任务结果待核对，点击定位检查',
      })
    } else {
      completedRecent.push(session)
    }
  }

  return {
    anomalies,
    completedRecent,
    resourceSummary: {
      connectedAgents: manifests.filter(m => m.availability === 'ready').length,
      totalAgents: manifests.length,
      runningTasks: input.running.length,
      projectCount: input.projects.length,
      sessionCount: input.sessions.length,
    },
  }
}
