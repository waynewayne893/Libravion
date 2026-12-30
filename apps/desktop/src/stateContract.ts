// S01-WS02 frozen event/state contract (contract version 1).
//
// This module is the single TypeScript entry point for event classification,
// turn/activity/session state vocabulary, preview stream ordering, and the
// derived preview session projection. It is intentionally independent of
// React/Tauri I/O so reducers and downstream T5/T6/T7 code can import it.
//
// The machine-readable twin is `contracts/s01-ws02-contract.json`; the Rust
// twin is `src-tauri/src/state_contract.rs`. Both test suites compare their
// definitions against the same JSON file.
import type { PreviewAgent, PreviewSession } from './nativePreviewModel'

export const STATE_CONTRACT_ID = 'libravion.s01-ws02.event-state'
export const STATE_CONTRACT_VERSION = 1
/** Envelope version of RuntimeEvent v1 emitted by `events.rs`. */
export const RUNTIME_EVENT_VERSION = 1

// ---------------------------------------------------------------------------
// Session / activity vocabulary
// ---------------------------------------------------------------------------

export type SessionStatus = 'running' | 'needs_human' | 'idle' | 'error'
export const SESSION_STATUSES: readonly SessionStatus[] = ['running', 'needs_human', 'idle', 'error']

export type ActivityStage =
  | 'submitting'
  | 'checking'
  | 'registered'
  | 'replying'
  | 'saving'
  | 'cancelling'
  | 'cancelled'
  | 'completed'
  | 'incomplete'
  | 'failed'
  | 'notSent'
  | 'unknown'
  | 'reconciling'
  | 'reconciled'

export const ACTIVITY_STAGES: readonly ActivityStage[] = [
  'submitting', 'checking', 'registered', 'replying', 'saving', 'cancelling',
  'cancelled', 'completed', 'incomplete', 'failed', 'notSent', 'unknown',
  'reconciling', 'reconciled',
]

/** These stages describe work that is still in progress. */
export const TERMINAL_ACTIVITY_STAGES: ReadonlySet<ActivityStage> = new Set([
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
  agent: PreviewAgent
  id: string
  request: string
  startedAt: number
  finishedAt: number
}

// ---------------------------------------------------------------------------
// Runtime (Codex) event classification and turn state machine policy
// ---------------------------------------------------------------------------

export type RuntimeEventClass =
  | 'runtime'
  | 'session'
  | 'turn'
  | 'output'
  | 'approval'
  | 'tool'
  | 'engineering'
  | 'cancel'
  | 'stop'
  | 'process'
  | 'unknown'

/** Closed classification of RuntimeEvent v1 kinds. Unknown kinds are "unknown". */
export const RUNTIME_EVENT_CLASS: Readonly<Record<string, RuntimeEventClass>> = {
  'runtime.connecting': 'runtime',
  'connection.failed': 'runtime',
  'process.started': 'process',
  'connection.initialized': 'runtime',
  'initialization.failed': 'runtime',
  'runtime.ready': 'runtime',
  'session.checking': 'session',
  'account.checked': 'session',
  'resource.checked': 'session',
  'models.checked': 'session',
  'thread.started': 'session',
  'thread.resumed': 'session',
  'request.rejected': 'turn',
  'turn.started': 'turn',
  'text.delta': 'output',
  'provider.activity': 'output',
  'turn.completed': 'turn',
  'turn.failed': 'turn',
  'turn.unknown': 'turn',
  'reconciliation.started': 'session',
  'reconciliation.completed': 'session',
  'reconciliation.blocked': 'session',
  'approval.requested': 'approval',
  'approval.resolved': 'approval',
  'tool.started': 'tool',
  'tool.ended': 'tool',
  'cancel.requested': 'cancel',
  'cancel.deferred': 'cancel',
  'cancel.sent': 'cancel',
  'cancel.rejected': 'cancel',
  'cancel.timeout': 'cancel',
  'cancel.acknowledged': 'cancel',
  'turn.terminated': 'turn',
  'stop.confirmed': 'stop',
  'stop.unknown': 'stop',
  'engineering.requested': 'engineering',
  'file.read': 'engineering',
  'evidence.linked': 'engineering',
  'runtime.closing': 'runtime',
  'process.exit': 'process',
  'process.unknown': 'process',
  'runtime.disconnected': 'runtime',
}

export function classifyRuntimeEvent(kind: string): RuntimeEventClass {
  return RUNTIME_EVENT_CLASS[kind] ?? 'unknown'
}

export type RuntimeTurnStatus =
  | 'idle'
  | 'checking'
  | 'running'
  | 'completed'
  | 'failed'
  | 'unknown'
  | 'rejected'
  | 'reconciling'
  | 'reconciled'
  | 'reconciliation_blocked'

export const RUNTIME_TURN_STATUSES: readonly RuntimeTurnStatus[] = [
  'idle', 'checking', 'running', 'completed', 'failed', 'unknown',
  'rejected', 'reconciling', 'reconciled', 'reconciliation_blocked',
]

export const TERMINAL_TURN_STATUSES: ReadonlySet<RuntimeTurnStatus> = new Set([
  'completed', 'failed', 'unknown', 'rejected', 'reconciled', 'reconciliation_blocked',
])

/**
 * Events that can change the turn status or session turn request identity.
 * `turn.terminated` is native terminal evidence for the stop lifecycle but does
 * not settle or re-open a turn; cancel/stop/approval/process/runtime events do
 * not mutate turn status either.
 */
export const RUNTIME_TURN_START_KINDS: ReadonlySet<string> = new Set([
  'session.checking', 'thread.started', 'thread.resumed', 'turn.started',
  'reconciliation.started', 'request.rejected',
])
export const RUNTIME_TURN_PROGRESS_KINDS: ReadonlySet<string> = new Set([
  'text.delta', 'provider.activity',
])
export const RUNTIME_TURN_SETTLEMENT_KINDS: ReadonlySet<string> = new Set([
  'turn.completed', 'turn.unknown', 'request.rejected',
  'reconciliation.completed', 'reconciliation.blocked',
])
export const RUNTIME_TURN_NATIVE_FAILURE_KINDS: ReadonlySet<string> = new Set(['turn.failed'])
export const RUNTIME_TURN_SCOPED_KINDS: ReadonlySet<string> = new Set([
  ...RUNTIME_TURN_START_KINDS,
  ...RUNTIME_TURN_PROGRESS_KINDS,
  ...RUNTIME_TURN_SETTLEMENT_KINDS,
  ...RUNTIME_TURN_NATIVE_FAILURE_KINDS,
])

export type TurnEventDisposition =
  | 'apply'
  | 'stale-request'
  | 'active-request-conflict'
  | 'previous-request-unresolved'
  | 'late-after-terminal'
  | 'duplicate-or-illegal'

/**
 * Classifies a RuntimeEvent for the session turn reducer. Only `apply` may
 * mutate `sessionTurns`/`activeTurn`; every other result is retained only as
 * diagnostic timeline evidence.
 *
 * Rules:
 * - completed/rejected/reconciled/reconciliation_blocked are final for the
 *   request: no late progress or conflicting settlement may revive or change it.
 * - unknown may only be followed by reconciliation.started (then its settlement).
 * - reconciliation_blocked may be re-reconciled via reconciliation.started.
 * - failed is native failure evidence; the runtime's settlement turn.unknown is
 *   still accepted, but late progress / conflicting completion is not.
 * - a new request id may start only after the previous request is terminal (or
 *   when there is no current request). A foreign request while work is active is
 *   ignored, and an old request's late events are ignored.
 * - an event without requestId cannot revive a terminal turn.
 */
export function turnEventDisposition(
  current: { status: RuntimeTurnStatus; requestId: string | null } | undefined,
  event: { kind: string; requestId: string | null },
): TurnEventDisposition {
  if (!current || current.status === 'idle' || !RUNTIME_TURN_SCOPED_KINDS.has(event.kind)) {
    return 'apply'
  }
  const terminal = TERMINAL_TURN_STATUSES.has(current.status)
  const sameRequest = current.requestId !== null && event.requestId !== null &&
    current.requestId === event.requestId
  const otherRequest = current.requestId !== null && event.requestId !== null &&
    current.requestId !== event.requestId
  const otherOrMissing = current.requestId !== null && !sameRequest

  if (otherRequest) {
    if (!terminal) return 'active-request-conflict'
    // Only a fully resolved previous request may be followed by a new one.
    // unknown / failed / reconciliation_blocked still await a settlement.
    const resolved = current.status === 'completed' || current.status === 'rejected' ||
      current.status === 'reconciled'
    if (!resolved) return 'previous-request-unresolved'
    // A settled session may start a new request; anything else is stale.
    return RUNTIME_TURN_START_KINDS.has(event.kind) &&
      event.kind !== 'reconciliation.started' ? 'apply' : 'stale-request'
  }
  if (otherOrMissing) {
    // Current turn is bound to a request, but this event has no requestId.
    if (terminal) return 'late-after-terminal'
    return 'apply'
  }
  if (current.status === 'reconciling') {
    // Reconciliation is a locked read-only window. Only its settlement may
    // change the turn; late output must not revive running work.
    if (sameRequest &&
        (event.kind === 'reconciliation.completed' || event.kind === 'reconciliation.blocked')) {
      return 'apply'
    }
    return 'late-after-terminal'
  }
  if (!terminal) {
    if (event.kind === 'reconciliation.started' ||
        event.kind === 'reconciliation.completed' ||
        event.kind === 'reconciliation.blocked') {
      return 'duplicate-or-illegal'
    }
    if (event.kind === 'request.rejected' && current.status === 'running') {
      return 'duplicate-or-illegal'
    }
    if (event.kind === 'turn.started' && current.status === 'running' && sameRequest) {
      return 'duplicate-or-illegal'
    }
    return 'apply'
  }
  if (!sameRequest) {
    // Current turn is terminal; an unbound event must not revive it. A new
    // request with a different id is handled above; an event without an id is
    // not enough evidence to open a new turn.
    return 'late-after-terminal'
  }
  if (current.status === 'failed' && event.kind === 'turn.unknown') return 'apply'
  if (current.status === 'unknown' && event.kind === 'reconciliation.started') return 'apply'
  if (current.status === 'reconciliation_blocked' && event.kind === 'reconciliation.started') return 'apply'
  return 'late-after-terminal'
}

// ---------------------------------------------------------------------------
// Native Preview (ACP) turn/stream contract and frontend projection
// ---------------------------------------------------------------------------

export type PreviewTurnState = 'pending' | 'unknown' | 'notSent' | 'completed'
export const PREVIEW_TURN_STATES: readonly PreviewTurnState[] = [
  'pending', 'unknown', 'notSent', 'completed',
]
export const PREVIEW_ATTENTION_TURN_STATES: readonly PreviewTurnState[] = ['pending', 'unknown']
export const PREVIEW_TERMINAL_TURN_STATES: readonly PreviewTurnState[] = ['completed', 'notSent', 'unknown']
export const PREVIEW_BUSINESS_RESULTS = ['text', 'empty', 'truncated', 'refused', 'cancelled'] as const
export type PreviewBusinessResult = typeof PREVIEW_BUSINESS_RESULTS[number]

/** Unknown/garbled persisted turn state is not a success; it needs attention. */
export function previewTurnState(raw: unknown): PreviewTurnState | 'invalid' {
  return typeof raw === 'string' && (PREVIEW_TURN_STATES as readonly string[]).includes(raw)
    ? raw as PreviewTurnState
    : 'invalid'
}

export function previewTurnRequiresAttention(raw: unknown): boolean {
  const state = previewTurnState(raw)
  return state !== 'completed' && state !== 'notSent'
}

export type PreviewStreamKind =
  | 'registered'
  | 'delta'
  | 'usage'
  | 'terminal'
  | 'committed'
  | 'cancelRegistered'
  | 'unknown'
  | 'notSent'

export const PREVIEW_STREAM_KINDS: readonly PreviewStreamKind[] = [
  'registered', 'delta', 'usage', 'terminal', 'committed', 'cancelRegistered', 'unknown', 'notSent',
]
export const PREVIEW_STREAM_PROGRESS_KINDS: ReadonlySet<PreviewStreamKind> = new Set([
  'registered', 'delta', 'usage', 'cancelRegistered',
])
export const PREVIEW_STREAM_NATIVE_TERMINAL_KINDS: ReadonlySet<PreviewStreamKind> = new Set(['terminal'])
export const PREVIEW_STREAM_SETTLEMENT_KINDS: ReadonlySet<PreviewStreamKind> = new Set([
  'committed', 'unknown', 'notSent',
])

const PREVIEW_STREAM_PHASES: Record<string, string> = {
  registered: '请求已登记',
  delta: '正在回复',
  usage: '正在回复',
  terminal: '收到原生终态，正在保存',
  committed: '已保存',
  cancelRegistered: '取消已登记，等待原生终态',
  unknown: '上一条指令状态尚未确认',
  notSent: '未发送',
}

const PREVIEW_STREAM_STAGES: Record<string, ActivityStage> = {
  registered: 'registered',
  delta: 'replying',
  usage: 'replying',
  terminal: 'saving',
  cancelRegistered: 'cancelling',
  unknown: 'unknown',
  notSent: 'notSent',
}

/** `committed` carries the persisted business result; never display it as saving. */
export function committedStage(payload: unknown): ActivityStage {
  if (payload === 'text') return 'completed'
  if (payload === 'cancelled') return 'cancelled'
  // empty, truncated, refused and any unrecognized result are ended without a
  // complete textual answer. They are terminal, but not "running".
  return 'incomplete'
}

export function previewStreamPhase(kind: string): string {
  return PREVIEW_STREAM_PHASES[kind] ?? '处理中'
}

export function previewStreamObservedStage(kind: string, payload: unknown): ActivityStage | null {
  if (kind === 'committed') return committedStage(payload)
  return PREVIEW_STREAM_STAGES[kind] ?? null
}

export function previewStreamDisablesCancel(kind: string): boolean {
  return kind === 'cancelRegistered' || kind === 'terminal' ||
    PREVIEW_STREAM_SETTLEMENT_KINDS.has(kind as PreviewStreamKind)
}

export type PreviewStreamProgress = {
  expectedSequence: number
  nativeTerminalSeen: boolean
  settled: boolean
}

export function previewStreamProgress(): PreviewStreamProgress {
  return { expectedSequence: 1, nativeTerminalSeen: false, settled: false }
}

export type PreviewStreamVerdict = {
  accepted: boolean
  progress: PreviewStreamProgress
  reason: 'accepted' | 'duplicate' | 'out-of-order' | 'after-terminal' | 'after-settlement' | 'unknown-kind'
}

/**
 * Single-request stream contract: sequence starts at 1 and must be contiguous;
 * duplicate, out-of-order, foreign and post-terminal frames are ignored without
 * synthesizing terminal evidence. `terminal` only records native termination;
 * durable settlement is `committed` (or `notSent`/`unknown` as honest terminal
 * outcomes). Once settled, no further frame is accepted.
 */
export function acceptPreviewStreamFrame(
  progress: PreviewStreamProgress,
  frame: { kind: string; sequence: number },
): PreviewStreamVerdict {
  if (!PREVIEW_STREAM_KINDS.includes(frame.kind as PreviewStreamKind)) {
    return { accepted: false, progress, reason: 'unknown-kind' }
  }
  if (progress.settled) return { accepted: false, progress, reason: 'after-settlement' }
  if (frame.sequence !== progress.expectedSequence) {
    return {
      accepted: false, progress,
      reason: frame.sequence < progress.expectedSequence ? 'duplicate' : 'out-of-order',
    }
  }
  if (progress.nativeTerminalSeen && frame.kind !== 'committed') {
    return { accepted: false, progress, reason: 'after-terminal' }
  }
  const next: PreviewStreamProgress = {
    expectedSequence: progress.expectedSequence + 1,
    nativeTerminalSeen: progress.nativeTerminalSeen || frame.kind === 'terminal',
    settled: progress.settled || PREVIEW_STREAM_SETTLEMENT_KINDS.has(frame.kind as PreviewStreamKind),
  }
  return { accepted: true, progress: next, reason: 'accepted' }
}

export function previewStreamIsActive(
  stream: { observedStage?: ActivityStage | null } | null | undefined,
): boolean {
  if (!stream) return false
  // A stream without a stage is still an in-flight local submission.
  if (stream.observedStage === undefined || stream.observedStage === null) return true
  return activityStageIsActive(stream.observedStage)
}

export function previewStreamMatches(
  stream: { agent?: string; id?: string } | null | undefined,
  agent: string | null | undefined,
  id: string | null | undefined,
): boolean {
  return !!stream && typeof agent === 'string' && typeof id === 'string' &&
    stream.agent === agent && stream.id === id
}

/** True only for the active stream of the session; terminal stages are not running. */
export function previewStreamTargetsSession(
  stream: { agent?: string; id?: string; observedStage?: ActivityStage | null } | null | undefined,
  agent: string | null | undefined,
  id: string | null | undefined,
): boolean {
  return previewStreamMatches(stream, agent, id) && previewStreamIsActive(stream)
}

export function previewSessionStatus(
  session: Pick<PreviewSession, 'locked' | 'history'>,
  streaming: boolean,
): SessionStatus {
  if (streaming) return 'running'
  if (session.locked) return 'needs_human'
  const last = session.history[session.history.length - 1]
  if (!last) return 'idle'
  // pending / unknown / any unrecognized state needs attention; fail closed.
  if (previewTurnRequiresAttention(last.state)) return 'needs_human'
  return 'idle'
}

export function previewActivity(
  session: PreviewSession,
  stream: { request?: string; observedStage?: ActivityStage; startedAt?: number } | null,
  timings: readonly PreviewActivityTiming[] = [],
): SessionActivity | undefined {
  if (stream?.request && stream.observedStage) {
    return {
      requestId: stream.request,
      stage: stream.observedStage,
      startedAt: stream.startedAt ?? null,
      finishedAt: null,
    }
  }
  const last = session.history.at(-1)
  if (!last) return undefined
  const timing = timings.find(item =>
    item.agent === session.agent && item.id === session.id && item.request === last.request)
  const nativeCancelled = last.outcome?.businessResult === 'cancelled' &&
    last.outcome.stopReason === 'cancelled' && last.outcome.requestId === last.request &&
    last.outcome.sessionId === session.nativeSessionId
  const state = previewTurnState(last.state)
  const stage: ActivityStage = state === 'completed' && last.outcome
    ? nativeCancelled ? 'cancelled' : last.outcome.businessResult === 'text' ? 'completed' : 'incomplete'
    : state === 'notSent' ? 'notSent' : 'unknown'
  return { requestId: last.request, stage, startedAt: timing?.startedAt ?? null, finishedAt: timing?.finishedAt ?? null }
}
