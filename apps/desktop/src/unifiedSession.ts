// Cross-vendor unified session model (LIBRAVION-UX-001 §1.2 / §4.2 #4).
//
// Codex sessions come from the local SQLite workspace; DeepSeek Harness
// sessions come from the persistent multi-agent host. Both are normalised into
// one list so the sidebar can mix them, and both render through the same
// `<UnifiedSessionView />`.

import type { RuntimeActivityState } from './runtime'
import { cancelBindingKey } from './harness.ts'
import type { PreviewAgent, PreviewSession, PreviewSnapshot } from './nativePreviewModel'
import type { AgentId } from './agentCapability'

export type UnifiedAgentId = AgentId

export type UnifiedSessionStatus = 'running' | 'needs_human' | 'idle' | 'error'

/** The provider-level workspace scope the host actually uses for this session. */
export type SessionWorkspaceMode = 'host-isolated-empty-runtime' | 'host-managed-preview-workspace'

export type ActivityStage = 'submitting' | 'checking' | 'registered' | 'replying' | 'saving' |
  'cancelling' | 'cancelled' | 'completed' | 'incomplete' | 'failed' | 'notSent' | 'unknown' | 'reconciling' | 'reconciled'

// Only these stages describe work that is still in progress. Once the host has
// delivered a native terminal and persisted it, the stream may still be kept
// for display while the IPC reply is in flight, but the session itself is no
// longer running.
const TERMINAL_ACTIVITY_STAGES: ReadonlySet<ActivityStage> = new Set([
  'cancelled', 'completed', 'incomplete', 'failed', 'notSent', 'unknown', 'reconciled',
])

export function activityStageIsActive(stage: ActivityStage | null | undefined): boolean {
  return stage !== null && stage !== undefined && !TERMINAL_ACTIVITY_STAGES.has(stage)
}

export type SessionActivity = {
  requestId: string | null
  stage: ActivityStage
  startedAt: number | null
  finishedAt: number | null
}
export type PreviewActivityTiming = {
  agent: PreviewAgent; id: string; request: string; startedAt: number; finishedAt: number
}

export type UnifiedSession = {
  key: string
  agentId: UnifiedAgentId
  /** Identifier inside the owning backend (Codex session id, DSH session id). */
  sourceId: string
  title: string
  status: UnifiedSessionStatus
  /** Epoch milliseconds when the backend reports one; `null` when unknown. */
  updatedAt: number | null
  projectId: number | null
  /** Provider-reported cwd when one exists; null means the backend does not report a path. */
  cwd: string | null
  workspaceMode: SessionWorkspaceMode
  pinned: boolean
  /** Present only when the owning backend reports a cancellable turn identity. */
  stopToken?: string
  activity?: SessionActivity
}

export type UnifiedSessionGroup = {
  label: string
  items: UnifiedSession[]
}

export type UnifiedMessage = {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  /** `unknown` means the outcome is not confirmed; the UI must not resend. */
  state: 'normal' | 'unknown' | 'not_sent'
}

export const SESSION_STATUS_LABELS: Record<UnifiedSessionStatus, string> = {
  running: '运行中',
  needs_human: '需要你处理',
  idle: '空闲',
  error: '已中断',
}

export type CodexSessionInput = {
  id: number
  name: string
}

export type CodexTurnInput = {
  id: number
  state: 'completed' | 'unknown' | 'pending' | 'note'
}

/**
 * The workspace store only reports the turns of the selected session. The
 * turn ledger therefore decides the state of the selected session only; every
 * other session is described by the runtime activity it owns.
 */
export function codexSessionStatus(
  sessionId: number,
  turns: readonly CodexTurnInput[],
  activityState: RuntimeActivityState,
  busy: boolean,
  isSelected: boolean,
): UnifiedSessionStatus {
  if (activityState.phase === 'exited_abnormal' || activityState.phase === 'process_unknown') {
    return 'error'
  }
  const turn = activityState.sessionTurns[sessionId]
  if (turn && (turn.status === 'running' || turn.status === 'checking')) return 'running'
  if (isSelected && busy) return 'running'
  if (isSelected && turns.some(item => item.state === 'unknown' || item.state === 'pending')) {
    return 'needs_human'
  }
  return 'idle'
}

function codexActivity(turn: RuntimeActivityState['activeTurn'] | undefined, submitting: boolean): SessionActivity | undefined {
  if (!turn || turn.status === 'idle') {
    return submitting ? { requestId: null, stage: 'submitting', startedAt: null, finishedAt: null } : undefined
  }
  if (submitting && turn.finishedAt !== null) {
    return { requestId: null, stage: 'submitting', startedAt: null, finishedAt: null }
  }
  const stages: Record<Exclude<typeof turn.status, 'idle'>, ActivityStage> = {
    checking: 'checking', running: 'replying', completed: 'completed', failed: 'failed',
    unknown: 'unknown', rejected: 'notSent', reconciling: 'reconciling',
    reconciled: 'reconciled', reconciliation_blocked: 'unknown',
  }
  return { requestId: turn.requestId, stage: stages[turn.status], startedAt: turn.startedAt, finishedAt: turn.finishedAt }
}

export function codexSessionsToUnified(input: {
  sessions: readonly CodexSessionInput[]
  turns: readonly CodexTurnInput[]
  selectedSessionId: number | null
  activityState: RuntimeActivityState
  busy: boolean
  submittingSessionId?: number | null
  projectId: number | null
}): UnifiedSession[] {
  const binding = input.activityState.activeTurnBinding
  return input.sessions.map(session => ({
    key: `codex:${session.id}`,
    agentId: 'codex',
    sourceId: String(session.id),
    title: session.name,
    ...activityField(codexActivity(input.activityState.sessionTurns[session.id], input.submittingSessionId === session.id)),
    status: codexSessionStatus(
      session.id,
      input.turns,
      input.activityState,
      input.submittingSessionId === undefined ? input.busy : input.submittingSessionId === session.id,
      input.submittingSessionId === session.id || input.selectedSessionId === session.id,
    ),
    updatedAt: null,
    projectId: input.projectId,
    cwd: null,
    workspaceMode: 'host-isolated-empty-runtime',
    ...(binding?.sessionId === session.id ? { stopToken: cancelBindingKey(binding) } : {}),
    pinned: false,
  }))
}

export function previewSessionStatus(session: PreviewSession, streaming: boolean): UnifiedSessionStatus {
  if (streaming) return 'running'
  if (session.locked) return 'needs_human'
  const last = session.history[session.history.length - 1]
  if (!last) return 'idle'
  if (last.state === 'pending') return 'needs_human'
  if (last.state === 'unknown') return 'needs_human'
  return 'idle'
}

function activityField(activity: SessionActivity | undefined): Pick<UnifiedSession, 'activity'> {
  return activity ? { activity } : {}
}

function previewActivity(
  session: PreviewSession,
  stream: { request?: string; observedStage?: ActivityStage; startedAt?: number } | null,
  timings: readonly PreviewActivityTiming[],
): SessionActivity | undefined {
  if (stream?.request && stream.observedStage) {
    return { requestId: stream.request, stage: stream.observedStage, startedAt: stream.startedAt ?? null, finishedAt: null }
  }
  const last = session.history.at(-1)
  if (!last) return undefined
  const timing = timings.find(item => item.agent === session.agent && item.id === session.id && item.request === last.request)
  const nativeCancelled = last.outcome?.businessResult === 'cancelled' &&
    last.outcome.stopReason === 'cancelled' && last.outcome.requestId === last.request &&
    last.outcome.sessionId === session.nativeSessionId
  const stage: ActivityStage = last.state === 'completed' && last.outcome
    ? nativeCancelled ? 'cancelled' : last.outcome.businessResult === 'text' ? 'completed' : 'incomplete'
    : last.state === 'notSent' ? 'notSent' : 'unknown'
  return { requestId: last.request, stage, startedAt: timing?.startedAt ?? null, finishedAt: timing?.finishedAt ?? null }
}

/** Every host session (DSH, Antigravity, MiniMax Code, Cursor / Grok Build) joins one list. */
function unifiedAgentIdForPreview(agent: PreviewAgent): UnifiedAgentId {
  if (agent === 'antigravity') return 'antigravity'
  if (agent === 'minimax-code') return 'minimax-code'
  if (agent === 'cursor-agent') return 'cursor-agent'
  return 'deepseek-harness'
}

export function previewSessionsToUnified(
  snapshot: PreviewSnapshot | null,
  streaming: { agent: PreviewAgent; id: string; request?: string; observedStage?: ActivityStage; startedAt?: number } | null,
  timings: readonly PreviewActivityTiming[] = [],
): UnifiedSession[] {
  const sessions = snapshot?.sessions ?? []
  return sessions.map(session => {
    const matching = streaming?.agent === session.agent && streaming.id === session.id ? streaming : null
    // A terminal stream is evidence of an ended turn, not of running work.
    // The persisted snapshot remains the source of truth for the final state
    // and the next request identity.
    const active = previewStreamIsActive(matching)
    return {
      key: `${session.agent}:${session.id}`,
      agentId: unifiedAgentIdForPreview(session.agent),
      sourceId: session.id,
      title: session.title,
      ...activityField(previewActivity(session, matching, timings)),
      status: previewSessionStatus(session, active),
      updatedAt: session.createdAt ? session.createdAt * 1000 : null,
      projectId: session.projectId ?? null,
      cwd: typeof session.cwd === 'string' && session.cwd.trim() ? session.cwd : null,
      workspaceMode: 'host-managed-preview-workspace',
      ...(active && matching?.request ? { stopToken: matching.request } : {}),
      pinned: false,
    }
  })
}

export function previewStreamIsActive(
  stream: { observedStage?: ActivityStage | null } | null | undefined,
): boolean {
  if (!stream) return false
  // A stream without a stage is still an in-flight local submission.
  if (stream.observedStage === undefined || stream.observedStage === null) return true
  return activityStageIsActive(stream.observedStage)
}

function startOfDay(ts: number): number {
  const date = new Date(ts)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * Groups by recency where the backend reports a timestamp. Codex sessions are
 * stored without a timestamp, so they stay in a separate "最近会话" group
 * instead of being given a made-up day.
 */
export function groupUnifiedSessions(
  sessions: readonly UnifiedSession[],
  now: number = Date.now(),
): UnifiedSessionGroup[] {
  const today = startOfDay(now)
  const yesterday = today - 24 * 60 * 60 * 1000
  const pinned: UnifiedSession[] = []
  const todayItems: UnifiedSession[] = []
  const yesterdayItems: UnifiedSession[] = []
  const olderItems: UnifiedSession[] = []
  const undatedItems: UnifiedSession[] = []

  for (const session of sessions) {
    if (session.pinned) {
      pinned.push(session)
      continue
    }
    if (session.updatedAt === null) {
      undatedItems.push(session)
      continue
    }
    const day = startOfDay(session.updatedAt)
    if (day >= today) todayItems.push(session)
    else if (day >= yesterday) yesterdayItems.push(session)
    else olderItems.push(session)
  }

  const groups: UnifiedSessionGroup[] = []
  if (pinned.length) groups.push({ label: '置顶', items: pinned })
  // Sessions stored without a reported time stay under the section heading:
  // the backend does not report a timestamp for them, so no day bucket is
  // invented for them.
  if (undatedItems.length) groups.push({ label: '', items: undatedItems })
  if (todayItems.length) groups.push({ label: '今天', items: todayItems })
  if (yesterdayItems.length) groups.push({ label: '昨天', items: yesterdayItems })
  if (olderItems.length) groups.push({ label: '更早', items: olderItems })
  return groups
}

/** Normalises a DeepSeek Harness session into the shared message language. */
export function dshSessionMessages(session: PreviewSession): UnifiedMessage[] {
  const messages: UnifiedMessage[] = []
  for (const turn of session.history) {
    messages.push({
      id: `dsh-user-${turn.request}`,
      role: 'user',
      text: turn.prompt,
      state: turn.state === 'notSent' ? 'not_sent' : 'normal',
    })
    if (turn.outcome) {
      messages.push({
        id: `dsh-assistant-${turn.request}`,
        role: 'assistant',
        text: turn.outcome.text,
        state: 'normal',
      })
    }
  }
  return messages
}


export type CodexTurnDetail = {
  id: number
  prompt: string
  reply: string | null
  state: 'completed' | 'unknown' | 'pending' | 'note'
}

/** Normalises the Codex turn ledger into the shared message language. */
export function codexTurnsToMessages(turns: readonly CodexTurnDetail[]): UnifiedMessage[] {
  const messages: UnifiedMessage[] = []
  for (const turn of turns) {
    messages.push({
      id: `codex-user-${turn.id}`,
      role: 'user',
      text: turn.prompt,
      state: turn.state === 'note' ? 'not_sent' : 'normal',
    })
    if (turn.reply) {
      messages.push({
        id: `codex-assistant-${turn.id}`,
        role: 'assistant',
        text: turn.reply,
        state: 'normal',
      })
    }
  }
  return messages
}
/** Use the response's confirmed selection, never array order. */
export function verifiedNewCodexSession<T extends { id: number }>(
  receipt: { project: number | null; session: number | null; sessions: readonly T[] },
  projectId: number | null,
  previouslyKnown: ReadonlySet<number>,
): T | undefined {
  if (receipt.project !== projectId || receipt.session === null ||
    !Number.isSafeInteger(receipt.session) || receipt.session <= 0 || previouslyKnown.has(receipt.session)) return undefined
  return receipt.sessions.find(item => item.id === receipt.session)
}

/** The host returns one creation identity; no first-new-row inference. */
export function verifiedNewPreviewSession(
  receipt: Pick<PreviewSnapshot, 'sessions' | 'createdSessionId'>,
  agent: PreviewAgent,
  projectId: number | null,
  previouslyKnown: ReadonlySet<string>,
): PreviewSession | undefined {
  const id = receipt.createdSessionId
  if (!id || previouslyKnown.has(id)) return undefined
  return receipt.sessions.find(item => item.id === id && item.agent === agent &&
    (item.projectId ?? null) === projectId)
}
