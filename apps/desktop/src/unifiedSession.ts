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
  pinned: boolean
  /** Present only when the owning backend reports a cancellable turn identity. */
  stopToken?: string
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

export function codexSessionsToUnified(input: {
  sessions: readonly CodexSessionInput[]
  turns: readonly CodexTurnInput[]
  selectedSessionId: number | null
  activityState: RuntimeActivityState
  busy: boolean
  projectId: number | null
}): UnifiedSession[] {
  const binding = input.activityState.activeTurnBinding
  return input.sessions.map(session => ({
    key: `codex:${session.id}`,
    agentId: 'codex',
    sourceId: String(session.id),
    title: session.name,
    status: codexSessionStatus(
      session.id,
      input.turns,
      input.activityState,
      input.busy,
      input.selectedSessionId === session.id,
    ),
    updatedAt: null,
    projectId: input.projectId,
    ...(binding?.sessionId === session.id ? { stopToken: cancelBindingKey(binding) } : {}),
    pinned: false,
  }))
}

export function previewSessionStatus(session: PreviewSession, streaming: boolean): UnifiedSessionStatus {
  if (streaming) return 'running'
  if (session.locked) return 'needs_human'
  const last = session.history[session.history.length - 1]
  if (!last) return 'idle'
  if (last.state === 'pending') return 'running'
  if (last.state === 'unknown') return 'needs_human'
  return 'idle'
}

/** Every host session (DeepSeek Harness and Antigravity) joins one list. */
export function previewSessionsToUnified(
  snapshot: PreviewSnapshot | null,
  streaming: { agent: PreviewAgent; id: string; request?: string } | null,
): UnifiedSession[] {
  const sessions = snapshot?.sessions ?? []
  return sessions.map(session => ({
    key: `${session.agent}:${session.id}`,
    agentId: session.agent === 'antigravity' ? 'antigravity' : 'deepseek-harness',
    sourceId: session.id,
    title: session.title,
    status: previewSessionStatus(
      session,
      streaming !== null && streaming.agent === session.agent && streaming.id === session.id,
    ),
    updatedAt: session.createdAt ? session.createdAt * 1000 : null,
    projectId: null,
    ...(streaming?.agent === session.agent && streaming.id === session.id && streaming.request
      ? { stopToken: streaming.request } : {}),
    pinned: false,
  }))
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