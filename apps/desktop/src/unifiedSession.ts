import { productByHost } from './productAgents.ts'
import { savedContextUsage, savedPreviewOutcome, type ContextUsage } from './providers/contextUsage.ts'
// Cross-vendor unified session model (LIBRAVION-UX-001 §1.2 / §4.2 #4).
//
// Codex sessions come from the local SQLite workspace; DeepSeek Harness
// sessions come from the persistent multi-agent host. Both are normalised into
// one list so the sidebar can mix them, and both render through the same
// `<UnifiedSessionView />`.

import type { RuntimeActivityState, SavedTurnState } from './runtime'
import { cancelBindingKey } from './harness.ts'
import type { PreviewAgent, PreviewOutcome, PreviewSession, PreviewSnapshot } from './nativePreviewModel'
import type { AgentId } from './agentCapability'
import {
  previewActivity,
  previewSessionStatus,
  previewStreamIsActive,
  type ActivityStage,
  type PreviewActivityTiming,
  type SessionActivity,
  type SessionStatus,
} from './stateContract.ts'

export type { ActivityStage, PreviewActivityTiming, SessionActivity } from './stateContract.ts'
export {
  activityStageIsActive,
  previewSessionStatus,
  previewStreamIsActive,
  previewStreamMatches,
  previewStreamTargetsSession,
  previewTurnRequiresAttention,
} from './stateContract.ts'

export type UnifiedAgentId = AgentId

export type UnifiedSessionStatus = SessionStatus

/** The provider-level workspace scope the host actually uses for this session. */
export type SessionWorkspaceMode = 'host-isolated-empty-runtime' | 'host-managed-preview-workspace'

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
  localTitleSupported?: boolean
  lifecycle?: { archived: boolean; blocked: boolean; revision: number; turns: number }
}

export type UnifiedSessionGroup = {
  label: string
  items: UnifiedSession[]
}

export type UnifiedMessage = {
  contextUsage?: ContextUsage
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  /** `unknown` means the outcome is not confirmed; the UI must not resend. */
  state: 'normal' | 'unknown' | 'not_sent' | 'failed' | 'interrupted' | 'reconciled'
    | 'cancelled' | 'empty' | 'refused' | 'truncated' | 'incomplete' | 'tool_denied'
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
  /** Older workspace snapshots are scoped to the selected project only. */
  projectId?: number | null
  needsReview?: boolean
  archived?: boolean
  lifecycleRevision?: number
  lifecycleBlocked?: boolean
  turnCount?: number
}

function lifecycleField(row: Pick<CodexSessionInput, 'archived' | 'lifecycleRevision' | 'lifecycleBlocked'>, turns?: number) {
  const { archived, lifecycleRevision: revision, lifecycleBlocked: blocked } = row
  if (typeof archived !== 'boolean') return {}
  // Absent or malformed evidence must never enable a write on an older host.
  const valid = typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 &&
    typeof turns === 'number' && Number.isSafeInteger(turns) && turns >= 0
  return { lifecycle: { archived, blocked: !valid || blocked !== false, revision: revision ?? -1, turns: turns ?? -1 } }
}

export type CodexTurnInput = {
  id: number
  requestId?: string | null
  state: SavedTurnState
}

export function codexFailureNotice(turns: readonly CodexTurnInput[]): string {
  const failure = turns.findLast(turn => turn.state === 'failed' || turn.state === 'interrupted')
  if (!failure) return ''
  return failure.state === 'interrupted'
    ? '这轮对话已中断，记录已保留。请新建会话继续。'
    : '这轮对话未取得可用回复，记录已保留。请新建会话继续。'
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
  needsReview = false,
): UnifiedSessionStatus {
  const turn = activityState.sessionTurns[sessionId]
  // A process event belongs to a connection, not every historical session.
  // Keep an interrupted request locked without inventing unrelated failures.
  if ((activityState.phase === 'exited_abnormal' || activityState.phase === 'process_unknown') &&
      ((isSelected && busy) || turn?.status === 'running' || turn?.status === 'checking' ||
        turn?.status === 'reconciling')) return 'needs_human'
  if (turn && (turn.status === 'running' || turn.status === 'checking')) return 'running'
  if (isSelected && busy) return 'running'
  if (turn?.status === 'unknown' || turn?.status === 'reconciliation_blocked') return 'needs_human'
  if (needsReview) return 'needs_human'
  if (isSelected && turns.some(item => item.state === 'unknown' || item.state === 'pending')) {
    return 'needs_human'
  }
  if (turn?.status === 'failed' || (isSelected && codexFailureNotice(turns))) return 'error'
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

// After restart only the selected conversation's ledger is available. Notes
// have no request and must not create an apparent completed Agent task.
function ledgerActivity(turns: readonly CodexTurnInput[]): SessionActivity | undefined {
  const turn = turns.findLast(item => item.state !== 'note')
  if (!turn?.requestId) return undefined
  return { requestId: turn.requestId, stage: turn.state === 'completed' ? 'completed'
    : turn.state === 'failed' || turn.state === 'interrupted' ? 'failed' : 'unknown',
    startedAt: null, finishedAt: null }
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
    ...lifecycleField(session, session.turnCount),
    ...activityField(codexActivity(input.activityState.sessionTurns[session.id], input.submittingSessionId === session.id)
      ?? (input.selectedSessionId === session.id ? ledgerActivity(input.turns) : undefined)),
    status: codexSessionStatus(
      session.id,
      session.id === input.selectedSessionId ? input.turns : [],
      input.activityState,
      input.submittingSessionId === undefined ? input.busy : input.submittingSessionId === session.id,
      input.submittingSessionId === session.id || input.selectedSessionId === session.id,
      session.needsReview,
    ),
    updatedAt: null,
    projectId: session.projectId === undefined ? input.projectId : session.projectId,
    cwd: null,
    workspaceMode: 'host-isolated-empty-runtime',
    ...(binding?.sessionId === session.id ? { stopToken: cancelBindingKey(binding) } : {}),
    pinned: false,
  }))
}

function activityField(activity: SessionActivity | undefined): Pick<UnifiedSession, 'activity'> {
  return activity ? { activity } : {}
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
    const activity = previewActivity(session, matching, timings)
    // A live committed frame was validated by the stream receiver. On
    // restart, require the matching saved outcome for a completed activity.
    const last = session.history.at(-1)
    let status = previewSessionStatus(session, active)
    if (last && activity?.stage === 'completed' && !(matching?.request && matching.observedStage)) {
      const result = savedPreviewOutcome(session, last)
      if (!result || previewMessageState(result) === 'unknown') {
        activity.stage = 'unknown'
        status = 'needs_human'
      } else if (result.permissionRequested) {
        activity.stage = 'incomplete'
      }
    }
    return {
      key: `${session.agent}:${session.id}`,
      agentId: productByHost[session.agent],
      sourceId: session.id,
      title: session.title,
      ...(session.localTitleSupported === true ? { localTitleSupported: true } : {}),
      ...lifecycleField(session, (session.historyOffset ?? 0) + session.history.length),
      ...activityField(activity),
      status,
      updatedAt: session.createdAt ? session.createdAt * 1000 : null,
      projectId: session.projectId ?? null,
      cwd: typeof session.cwd === 'string' && session.cwd.trim() ? session.cwd : null,
      workspaceMode: 'host-managed-preview-workspace',
      ...(active && matching?.request ? { stopToken: matching.request } : {}),
      pinned: false,
    }
  })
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

function previewMessageState(outcome: PreviewOutcome): UnifiedMessage['state'] {
  switch (outcome.businessResult) {
    case 'cancelled': return outcome.stopReason === 'cancelled' ? 'cancelled' : 'incomplete'
    case 'empty': case 'truncated': case 'refused': return outcome.businessResult
    case 'text':
      if (!outcome.text.trim() || outcome.stopReason !== 'end_turn') return 'unknown'
      return outcome.permissionRequested ? 'tool_denied' : 'normal'
    default: return 'unknown'
  }
}

/** Preserve each saved turn's settlement even after the live panel closes. */
export function dshSessionMessages(session: PreviewSession): UnifiedMessage[] {
  const messages: UnifiedMessage[] = []
  for (const turn of session.history) {
    const outcome = savedPreviewOutcome(session, turn)
    const state = outcome ? previewMessageState(outcome)
      : turn.state === 'notSent' && turn.outcome === null && !turn.reconciled ? 'not_sent'
        : turn.state === 'unknown' && turn.reconciled ? 'reconciled' : 'unknown'
    messages.push({
      id: `dsh-user-${turn.request}`,
      role: 'user',
      text: turn.prompt,
      state,
    })
    if (outcome) {
      const contextUsage = savedContextUsage(session, turn)
      messages.push({
        ...(contextUsage ? { contextUsage } : {}),
        id: `dsh-assistant-${turn.request}`,
        role: 'assistant',
        text: outcome.text,
        state,
      })
    }
  }
  return messages
}


export type CodexTurnDetail = {
  id: number
  prompt: string
  reply: string | null
  state: SavedTurnState
}

/** Normalises the Codex turn ledger into the shared message language. */
export function codexTurnsToMessages(turns: readonly CodexTurnDetail[]): UnifiedMessage[] {
  const messages: UnifiedMessage[] = []
  for (const turn of turns) {
    messages.push({
      id: `codex-user-${turn.id}`,
      role: 'user',
      text: turn.prompt,
      state: turn.state === 'note' ? 'not_sent'
        : turn.state === 'failed' || turn.state === 'interrupted' ? turn.state
          : turn.state === 'completed' && turn.reply?.trim() ? 'normal' : 'unknown',
    })
    if (turn.state === 'completed' && turn.reply) {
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
export type CodexSubmission = {
  session: number
  project: number | null
  runtimeId: string
  request: string
  model: string
  prompt: string
  threadId?: string
  turnId?: string
}

type SavedCodexTurn = CodexTurnDetail & Pick<CodexTurnInput, 'requestId'> & {
  model: string | null
  runtimeId: string | null
  threadId: string | null
  turnId: string | null
}

/** A change of tabs or an invoke response alone cannot identify a saved reply. */
export function verifiedCodexReceipt(
  snapshot: { session: number | null; project: number | null; turns: readonly SavedCodexTurn[] },
  expected: CodexSubmission,
): SavedTurnState | undefined {
  if (snapshot.session !== expected.session || snapshot.project !== expected.project ||
      !expected.runtimeId || !expected.request) return
  const rows = snapshot.turns.filter(item => item.requestId === expected.request)
  if (rows.length !== 1) return
  const [turn] = rows
  if (!turn || turn.runtimeId !== expected.runtimeId || turn.prompt !== expected.prompt ||
      turn.model !== expected.model || !turn.threadId?.trim() || turn.state === 'note' ||
      (expected.threadId && turn.threadId !== expected.threadId) ||
      (expected.turnId && turn.turnId !== expected.turnId)) return
  if (turn.state === 'pending' || turn.state === 'unknown') return turn.state
  if (!turn.turnId?.trim() || (turn.state === 'completed' ? !turn.reply?.trim() : turn.reply !== null)) return
  return turn.state
}

/** The store accepts at most 240 UTF-8 bytes. Keep whole characters in
 * the sidebar title without editing the actual prompt or breaking IPC. */
export function firstMessageTitle(prompt: string): string {
  const line = prompt.replace(/[\s\p{Cc}\p{Cs}]+/gu, ' ').trim()
  const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(line)
  const encoder = new TextEncoder()
  let title = ''
  let bytes = 0
  let count = 0
  for (const { segment } of characters) {
    bytes += encoder.encode(segment).length
    if (++count > 40 || bytes > 240) break
    title += segment
  }
  return title.trimEnd() || '新会话'
}

/** Use the response's confirmed selection, never array order. */
export function verifiedNewCodexSession<T extends { id: number; projectId?: number | null }>(
  receipt: {
    project: number | null; session: number | null; sessions: readonly T[]
    sessionDirectory?: readonly CodexSessionInput[]; turns?: readonly unknown[]; historyUnavailable?: boolean
  },
  projectId: number | null,
  previouslyKnown: ReadonlySet<number>,
): T | undefined {
  if (receipt.project !== projectId || receipt.session === null ||
    !Number.isSafeInteger(receipt.session) || receipt.session <= 0 || previouslyKnown.has(receipt.session)) return undefined
  const matches = receipt.sessions.filter(item => item.id === receipt.session)
  const row = matches[0]
  if (matches.length !== 1 || !row || (row.projectId !== undefined && row.projectId !== projectId) ||
      receipt.historyUnavailable || receipt.turns?.length) return undefined
  // A legacy snapshot may only contain scoped names. If a directory is
  // present, its lifecycle and owner must confirm a brand-new conversation.
  if (receipt.sessionDirectory !== undefined) {
    const records = receipt.sessionDirectory.filter(item => item.id === row.id)
    const record = records[0]
    if (records.length !== 1 || !record || record.projectId !== projectId ||
        record.archived !== false || record.lifecycleRevision !== 0 || record.turnCount !== 0 ||
        record.needsReview !== false || record.lifecycleBlocked !== false) return undefined
  }
  return row
}

/** The host returns one creation identity; no first-new-row inference. */
export function verifiedNewPreviewSession(
  receipt: Pick<PreviewSnapshot, 'sessions' | 'createdSessionId'>,
  agent: PreviewAgent,
  projectId: number | null,
  previouslyKnown: ReadonlySet<string>,
): PreviewSession | undefined {
  const id = receipt.createdSessionId
  if (typeof id !== 'string' || !id.trim() || previouslyKnown.has(id)) return undefined
  const rows = receipt.sessions.filter(item => item.id === id && item.agent === agent)
  const row = rows[0]
  if (rows.length !== 1 || !row || (row.projectId ?? null) !== projectId ||
      row.archived || row.locked !== false || row.open !== true || !Array.isArray(row.history) ||
      row.history.length || row.configRecheckNeeded || row.lifecycleBlocked ||
      (row.lifecycleRevision !== undefined && row.lifecycleRevision !== 0)) return undefined
  const sid = row.nativeSessionId
  if (typeof sid !== 'string' || !sid.trim() || receipt.sessions.some(
    item => item !== row && item.agent === agent && item.nativeSessionId === sid,
  )) return undefined
  return row
}
