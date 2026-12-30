import type { CancelTurnBinding } from './harness.ts'
import { PROCESS_EXITED_LABEL, PROCESS_STARTED_LABEL, PROCESS_UNKNOWN_LABEL } from './userCopy.ts'
import { createSeenEventKeys, withSeenEventKey } from './seenEventKeys.ts'
import {
  RUNTIME_EVENT_VERSION,
  RUNTIME_TURN_NATIVE_FAILURE_KINDS,
  RUNTIME_TURN_SETTLEMENT_KINDS,
  turnEventDisposition,
  type RuntimeTurnStatus,
  type TurnEventDisposition,
} from './stateContract.ts'

export type ProcessIdentity = {
  pid: number
  created: string
  integrity: string
  rid: number | null
  elevated: boolean
}

export type RuntimeEventData = {
  text?: string
  reason?: string
  pid?: number
  code?: number | null
  ready?: boolean
  forced?: boolean
  status?: string | null
  itemId?: string
  itemType?: string
  publicSummary?: string
  method?: string
  contained?: boolean
  host?: Partial<ProcessIdentity> | null
  child?: Partial<ProcessIdentity> | null
  treeConfirmed?: boolean
  action?: string
  available?: boolean
  requestSeq?: number
  decision?: string
  source?: string
  expires?: number
  kind?: string
  changeCount?: number | null
  testStatus?: string | null
  authorized?: boolean
  bytes?: number
  sha256?: string
} | null

export type RuntimeEvent = {
  version: 1
  runtimeId: string
  seq: number
  kind: string
  sessionId: number | null
  requestId: string | null
  threadId: string | null
  turnId: string | null
  data: RuntimeEventData
}

export type EventTone = 'neutral' | 'blue' | 'teal' | 'warning' | 'violet'

export type RecordedEvent = RuntimeEvent & {
  receivedAt: number
  runtimeOrder: number
  gap: boolean
  label: string
  tone: EventTone
  isUnknownKind: boolean
  /** Turn-state disposition: non-`apply` events are diagnostic timeline only. */
  turnDisposition: TurnEventDisposition
}

export type ConnectionPhase =
  | 'disconnected'
  | 'connecting'
  | 'initializing'
  | 'ready'
  | 'running'
  | 'reconciling'
  | 'closing'
  | 'failed'
  | 'exited_user'
  | 'exited_idle'
  | 'exited_cancel'
  | 'exited_abnormal'
  | 'process_unknown'

export type ProcessStatus = {
  pid: number | null
  state: 'idle' | 'running' | 'exited' | 'unknown'
  exitCode: number | null
  forced: boolean | null
  treeConfirmed: boolean | null
  contained: boolean | null
  host: ProcessIdentity | null
  child: ProcessIdentity | null
  closeReason: string | null
}

export type TurnActivityStatus = RuntimeTurnStatus

export type TurnActivity = {
  status: TurnActivityStatus
  requestId: string | null
  threadId: string | null
  turnId: string | null
  startedAt: number | null
  finishedAt: number | null
  deltaCount: number
  lastLabel: string
}

export type SessionContinuityRecord = {
  status: 'native-started' | 'native-resumed'
  threadId: string | null
  runtimeId: string
  seq: number
}

export type ThreadContinuityView = {
  status: 'none' | 'local-history' | 'native-started' | 'native-resumed'
  threadId: string | null
  label: string
  detail: string
}

export type ApprovalRecord = {
  key: string
  runtimeId: string
  requestSeq: number
  resolvedSeq: number | null
  sessionId: number | null
  requestId: string | null
  threadId: string | null
  turnId: string | null
  action: string
  source: 'live' | 'fixture'
  available: boolean
  expires: number | null
  decision: string | null
  reason: string | null
  evidenceSha256: string | null
  localDecisionOnly: boolean
  requestedAt: number
  resolvedAt: number | null
}

export type EngineeringActivityRecord = {
  key: string
  runtimeId: string
  seq: number
  kind: 'tool.started' | 'tool.ended' | 'engineering.requested' | 'file.read' | 'evidence.linked'
  sessionId: number | null
  requestId: string | null
  threadId: string | null
  turnId: string | null
  source: string
  action: string | null
  toolKind: string | null
  status: string | null
  changeCount: number | null
  testStatus: string | null
  authorized: boolean | null
  bytes: number | null
  requestSeq: number | null
  sha256: string | null
  receivedAt: number
}

export type StopLifecycleState = {
  binding: CancelTurnBinding | null
  cancelInvokeAcceptedAt: number | null
  cancelRequested: { seq: number; at: number } | null
  providerAcknowledged: { seq: number; at: number } | null
  turnTerminated: { seq: number; status: string | null; at: number } | null
  processExited: {
    seq: number
    pid: number | null
    code: number | null
    forced: boolean | null
    treeConfirmed: boolean | null
    at: number
  } | null
  stopConfirmed: { seq: number; at: number; preemptedByCompletion: boolean } | null
  stopUnknown: { seq: number; at: number; active: boolean; reason: string } | null
}

export type RuntimeActivityState = {
  runtimeId: string | null
  runtimeOrder: Record<string, number>
  nextRuntimeOrder: number
  droppedEventCount: number
  seenEventKeys: Record<string, true>
  phase: ConnectionPhase
  process: ProcessStatus
  connectedAt: number | null
  disconnectedAt: number | null
  activeSessionId: number | null
  activeRequestId: string | null
  activeTurnBinding: CancelTurnBinding | null
  activeTurn: TurnActivity
  sessionTurns: Record<number, TurnActivity>
  sessionContinuity: Record<number, SessionContinuityRecord>
  stopState: StopLifecycleState
  approvals: ApprovalRecord[]
  engineeringActivities: EngineeringActivityRecord[]
  unauthorizedToolDetected: boolean
  events: RecordedEvent[]
  hasGap: boolean
  lastError: string | null
}

export type SavedTurnState = 'completed' | 'unknown' | 'pending' | 'note' | 'failed' | 'interrupted'

export type SavedTurnSummary = {
  model: string | null
  requestedEffort: string | null
  effectiveEffort?: string | null
  state?: SavedTurnState
  threadId?: string | null
  turnId?: string | null
  runtimeId?: string | null
  requestId?: string | null
}

export type EventScopeFilter = 'all' | 'session' | 'unassociated'

type Choice = { model: string; effort: string }
type Saved = { model: string | null; requestedEffort: string | null }

export const MAX_RETAINED_EVENTS = 160
const MAX_APPROVAL_RECORDS = 64
const MAX_ENGINEERING_ACTIVITIES = 80

// A single Tauri Channel preserves order. Gaps must never initiate another send.
export function eventCursor() {
  let runtime = ''
  let seq = 0
  return (event: RuntimeEvent) => {
    if (
      event.version !== RUNTIME_EVENT_VERSION ||
      !event.runtimeId ||
      !Number.isSafeInteger(event.seq) ||
      event.seq <= seq ||
      (runtime && event.runtimeId !== runtime)
    ) {
      return 'ignored'
    }
    runtime = event.runtimeId
    const gap = event.seq !== seq + 1
    seq = event.seq
    return gap ? 'gap' : 'next'
  }
}

export function sessionChoice(
  choices: Record<number, Choice>,
  id: number | undefined,
  turns: Saved[],
  fallback: Choice,
): Choice {
  if (!id) return fallback
  const existing = choices[id]
  if (existing) return existing
  const saved = [...turns].reverse().find(t => t.model)
  return saved?.model ? { model: saved.model, effort: saved.requestedEffort ?? '' } : fallback
}

export function emptyTurnActivity(): TurnActivity {
  return {
    status: 'idle',
    requestId: null,
    threadId: null,
    turnId: null,
    startedAt: null,
    finishedAt: null,
    deltaCount: 0,
    lastLabel: '空闲',
  }
}

export function emptyStopLifecycleState(): StopLifecycleState {
  return {
    binding: null,
    cancelInvokeAcceptedAt: null,
    cancelRequested: null,
    providerAcknowledged: null,
    turnTerminated: null,
    processExited: null,
    stopConfirmed: null,
    stopUnknown: null,
  }
}

export function createActivityState(): RuntimeActivityState {
  return {
    runtimeId: null,
    runtimeOrder: {},
    nextRuntimeOrder: 1,
    droppedEventCount: 0,
    seenEventKeys: createSeenEventKeys(),
    phase: 'disconnected',
    process: {
      pid: null,
      state: 'idle',
      exitCode: null,
      forced: null,
      treeConfirmed: null,
      contained: null,
      host: null,
      child: null,
      closeReason: null,
    },
    connectedAt: null,
    disconnectedAt: null,
    activeSessionId: null,
    activeRequestId: null,
    activeTurnBinding: null,
    activeTurn: emptyTurnActivity(),
    sessionTurns: {},
    sessionContinuity: {},
    stopState: emptyStopLifecycleState(),
    approvals: [],
    engineeringActivities: [],
    unauthorizedToolDetected: false,
    events: [],
    hasGap: false,
    lastError: null,
  }
}

export function beginConnectAttempt(prev: RuntimeActivityState): RuntimeActivityState {
  return {
    ...prev,
    runtimeId: null,
    phase: 'connecting',
    process: {
      pid: null,
      state: 'idle',
      exitCode: null,
      forced: null,
      treeConfirmed: null,
      contained: null,
      host: null,
      child: null,
      closeReason: null,
    },
    connectedAt: null,
    disconnectedAt: null,
    activeSessionId: null,
    activeRequestId: null,
    activeTurnBinding: null,
    activeTurn: emptyTurnActivity(),
    sessionContinuity: {},
    stopState: emptyStopLifecycleState(),
    unauthorizedToolDetected: false,
    hasGap: false,
    lastError: null,
  }
}

export function markCancelInvokeAccepted(
  prev: RuntimeActivityState,
  binding: CancelTurnBinding,
  nowMs = Date.now(),
): RuntimeActivityState {
  return {
    ...prev,
    stopState: {
      ...prev.stopState,
      binding,
      cancelInvokeAcceptedAt: nowMs,
    },
  }
}

function parseProcessIdentity(raw: Partial<ProcessIdentity> | null | undefined): ProcessIdentity | null {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.pid !== 'number' || typeof raw.integrity !== 'string') return null
  return {
    pid: raw.pid,
    created: typeof raw.created === 'string' ? raw.created : '',
    integrity: raw.integrity,
    rid: typeof raw.rid === 'number' ? raw.rid : null,
    elevated: raw.elevated === true,
  }
}

export function describeRuntimeEvent(event: RuntimeEvent): {
  label: string
  tone: EventTone
  isUnknownKind: boolean
} {
  const d = event.data
  switch (event.kind) {
    case 'runtime.connecting':
      return { label: '开始连接原生 Runtime', tone: 'blue', isUnknownKind: false }
    case 'connection.failed':
      return { label: '连接预检或进程启动失败', tone: 'warning', isUnknownKind: false }
    case 'process.started':
      return {
        label: PROCESS_STARTED_LABEL,
        tone: 'blue',
        isUnknownKind: false,
      }
    case 'connection.initialized':
      return { label: '协议握手并发现模型目录', tone: 'blue', isUnknownKind: false }
    case 'initialization.failed':
      return { label: '协议握手或模型发现失败', tone: 'warning', isUnknownKind: false }
    case 'runtime.ready':
      return { label: '持久连接就绪', tone: 'teal', isUnknownKind: false }
    case 'session.checking':
      return { label: '正在检查会话状态', tone: 'blue', isUnknownKind: false }
    case 'account.checked':
      if (d?.reason === 'accountChanged') return { label: '账号状态已变化，请重新核对', tone: 'warning', isUnknownKind: false }
      return { label: '已核验 ChatGPT 登录状态', tone: 'blue', isUnknownKind: false }
    case 'resource.checked':
      if (d?.reason === 'quotaChanged') return { label: '额度已变化，请重新读取', tone: 'warning', isUnknownKind: false }
      return { label: '已核验普通订阅额度', tone: 'blue', isUnknownKind: false }
    case 'models.checked':
      return { label: '已复验模型目录一致性', tone: 'blue', isUnknownKind: false }
    case 'thread.started':
      return { label: '已创建新的原生线程', tone: 'teal', isUnknownKind: false }
    case 'thread.resumed':
      return { label: '已接续原生线程并核对最新轮次', tone: 'teal', isUnknownKind: false }
    case 'request.rejected':
      return { label: '发送前门禁校验未通过，已阻止提交', tone: 'warning', isUnknownKind: false }
    case 'turn.started':
      return { label: '原生轮次已开始', tone: 'violet', isUnknownKind: false }
    case 'text.delta':
      return { label: '已开始接收流式文本输出', tone: 'violet', isUnknownKind: false }
    case 'provider.activity': {
      const itemType = d?.itemType ?? 'item'
      const action = d?.method === 'item/completed' ? '完成' : '开始'
      const itemLabel =
        itemType === 'userMessage'
          ? '用户消息'
          : itemType === 'agentMessage'
            ? '助手回复'
            : itemType
      return { label: `原生项目${action} · ${itemLabel}`, tone: 'blue', isUnknownKind: false }
    }
    case 'turn.completed':
      return { label: '原生轮次完成并已提交 SQLite', tone: 'teal', isUnknownKind: false }
    case 'turn.failed':
      return {
        label: d?.status ? `原生轮次未完成 (${d.status})` : '原生轮次失败或中断',
        tone: 'warning',
        isUnknownKind: false,
      }
    case 'turn.unknown':
      return { label: '发送结果未知，会话已锁定待核对', tone: 'warning', isUnknownKind: false }
    case 'reconciliation.started':
      return { label: '开始只读核对原生记录', tone: 'blue', isUnknownKind: false }
    case 'reconciliation.completed':
      return { label: '对账核对成功，已补录完整回复', tone: 'teal', isUnknownKind: false }
    case 'reconciliation.blocked':
      return { label: '对账核对未通过，继续保持锁定', tone: 'warning', isUnknownKind: false }
    case 'approval.requested': {
      const action = d?.action ?? 'unknown'
      const sourceLabel = d?.source === 'fixture' ? '合成夹具' : '真实环境已禁用'
      return { label: `收到权限审批请求 (${action} · ${sourceLabel})`, tone: 'warning', isUnknownKind: false }
    }
    case 'approval.resolved': {
      const decision = d?.decision ?? 'denied'
      return {
        label: `本地审批决定：${decision}`,
        tone: decision === 'allowed' ? 'teal' : 'warning',
        isUnknownKind: false,
      }
    }
    case 'tool.started': {
      const kind = d?.kind ?? 'tool'
      return {
        label: d?.authorized ? `工具活动开始 (${kind})` : `未授权工具活动开始 (${kind})`,
        tone: d?.authorized ? 'blue' : 'warning',
        isUnknownKind: false,
      }
    }
    case 'tool.ended': {
      const kind = d?.kind ?? 'tool'
      return {
        label: d?.authorized ? `工具活动结束 (${kind})` : `未授权工具活动结束 (${kind})`,
        tone: d?.authorized ? 'blue' : 'warning',
        isUnknownKind: false,
      }
    }
    case 'cancel.requested':
      return { label: 'Cancel Requested · 宿主已登记取消请求', tone: 'warning', isUnknownKind: false }
    case 'cancel.deferred':
      return { label: '取消已登记，等待当前轮次的原生消息事件', tone: 'warning', isUnknownKind: false }
    case 'cancel.sent':
      return { label: d?.ready ? '原生中断已写入 · 已收到本轮消息事件' : '原生中断已写入 · 未等到本轮消息事件', tone: 'blue', isUnknownKind: false }
    case 'cancel.rejected':
      return { label: '原生端拒绝了中断请求，仍待终态', tone: 'warning', isUnknownKind: false }
    case 'cancel.timeout':
      return { label: '等待原生中断终态超时', tone: 'warning', isUnknownKind: false }
    case 'cancel.acknowledged':
      return { label: 'Provider Acknowledged · 原生已确认收到中断请求', tone: 'blue', isUnknownKind: false }
    case 'turn.terminated':
      return {
        label: d?.status ? `Turn Terminated (${d.status})` : 'Turn Terminated · 原生轮次已终结',
        tone: d?.status === 'completed' ? 'teal' : 'warning',
        isUnknownKind: false,
      }
    case 'stop.confirmed':
      return { label: 'Stop Confirmed · 已证实原生终态与进程树退出', tone: 'teal', isUnknownKind: false }
    case 'stop.unknown':
      return { label: 'Stop Unknown · 停止证明缺失（禁止重派）', tone: 'warning', isUnknownKind: false }
    case 'engineering.requested':
      return { label: '工程请求 · 仅合成夹具 (fixture)', tone: 'blue', isUnknownKind: false }
    case 'file.read':
      return {
        label:
          typeof d?.bytes === 'number'
            ? `合成夹具只读 (${d.bytes} B)`
            : '合成夹具只读 (fixture)',
        tone: 'blue',
        isUnknownKind: false,
      }
    case 'evidence.linked':
      return { label: '合成夹具证据已关联 SHA-256', tone: 'teal', isUnknownKind: false }
    case 'runtime.closing':
      return {
        label: `正在关闭连接 (${closeReasonLabel(d?.reason ?? null)})`,
        tone: 'neutral',
        isUnknownKind: false,
      }
    case 'process.exit': {
      const codeText = d?.code === null || d?.code === undefined ? '未知' : String(d.code)
      const forceText = d?.forced ? ' · 强制结束' : ''
      return {
        label: `Process Exited (code=${codeText}${forceText})`,
        tone: d?.code === 0 ? 'neutral' : 'warning',
        isUnknownKind: false,
      }
    }
    case 'process.unknown':
      return { label: PROCESS_UNKNOWN_LABEL, tone: 'warning', isUnknownKind: false }
    case 'runtime.disconnected':
      return { label: '原生持久连接已释放', tone: 'neutral', isUnknownKind: false }
    default:
      return { label: `未知事件 (${event.kind})`, tone: 'neutral', isUnknownKind: true }
  }
}

export function eventSortKeyCompare(
  a: RuntimeEvent & { runtimeOrder?: number },
  b: RuntimeEvent & { runtimeOrder?: number },
  orderMap?: Record<string, number>,
): number {
  const orderA = orderMap?.[a.runtimeId] ?? a.runtimeOrder
  const orderB = orderMap?.[b.runtimeId] ?? b.runtimeOrder
  if (orderA !== undefined && orderB !== undefined && orderA !== orderB) {
    return orderA - orderB
  }
  if (a.runtimeId === b.runtimeId) return a.seq - b.seq
  return 0
}

function appendSortedDeduped(
  existing: readonly RecordedEvent[],
  nextEvent: RecordedEvent,
  orderMap: Record<string, number>,
  maxEvents: number,
): { events: RecordedEvent[]; dropped: number } {
  const seen = new Set<string>()
  const merged: RecordedEvent[] = []
  let replaced = false
  for (const item of existing) {
    const key = `${item.runtimeId}:${item.seq}`
    if (seen.has(key)) continue
    seen.add(key)
    if (item.runtimeId === nextEvent.runtimeId && item.seq === nextEvent.seq) {
      replaced = true
      merged.push(nextEvent)
    } else {
      merged.push(item)
    }
  }
  if (!replaced) {
    const nextKey = `${nextEvent.runtimeId}:${nextEvent.seq}`
    if (!seen.has(nextKey)) {
      merged.push(nextEvent)
    }
  }
  merged.sort((a, b) => eventSortKeyCompare(a, b, orderMap))
  if (merged.length > maxEvents) {
    const dropped = merged.length - maxEvents
    return { events: merged.slice(dropped), dropped }
  }
  return { events: merged, dropped: 0 }
}

export function sortAndDedupeEvents<T extends RuntimeEvent>(
  events: readonly T[],
  runtimeOrder?: Record<string, number>,
): T[] {
  const effectiveOrder: Record<string, number> = { ...runtimeOrder }
  let nextFallback =
    Object.values(effectiveOrder).reduce((max, n) => (n > max ? n : max), 0) + 1
  const byKey = new Map<string, T>()
  for (const ev of events) {
    if (!ev.runtimeId || !Number.isSafeInteger(ev.seq)) continue
    if (effectiveOrder[ev.runtimeId] === undefined) {
      const embedded = (ev as { runtimeOrder?: unknown }).runtimeOrder
      if (typeof embedded === 'number' && Number.isFinite(embedded)) {
        effectiveOrder[ev.runtimeId] = embedded
      } else {
        effectiveOrder[ev.runtimeId] = nextFallback++
      }
    }
    const key = `${ev.runtimeId}:${ev.seq}`
    if (!byKey.has(key)) {
      byKey.set(key, ev)
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    eventSortKeyCompare(a, b, effectiveOrder),
  )
}

function mapDisconnectedPhase(reason: string | null, currentPhase: ConnectionPhase): ConnectionPhase {
  if (currentPhase === 'failed') return 'failed'
  switch (reason) {
    case 'user':
    case 'account-change':
    case 'window':
      return 'exited_user'
    case 'idle':
      return 'exited_idle'
    case 'cancel':
      return 'exited_cancel'
    case 'initialization':
      return 'failed'
    default:
      return 'exited_abnormal'
  }
}

function ensureSessionTurn(
  state: RuntimeActivityState,
  sessionId: number,
): TurnActivity {
  return state.sessionTurns[sessionId] ?? emptyTurnActivity()
}

function upsertApproval(
  list: readonly ApprovalRecord[],
  updated: ApprovalRecord,
): ApprovalRecord[] {
  const index = list.findIndex(item => item.key === updated.key)
  const next =
    index >= 0
      ? list.map((item, i) => (i === index ? updated : item))
      : [...list, updated]
  return next.length > MAX_APPROVAL_RECORDS
    ? next.slice(next.length - MAX_APPROVAL_RECORDS)
    : next
}

function appendEngineeringActivity(
  list: readonly EngineeringActivityRecord[],
  item: EngineeringActivityRecord,
): EngineeringActivityRecord[] {
  if (list.some(existing => existing.key === item.key)) return [...list]
  const next = [...list, item]
  return next.length > MAX_ENGINEERING_ACTIVITIES
    ? next.slice(next.length - MAX_ENGINEERING_ACTIVITIES)
    : next
}

function extractTurnBinding(event: RuntimeEvent): CancelTurnBinding | null {
  if (
    event.runtimeId.trim().length > 0 &&
    typeof event.sessionId === 'number' &&
    Number.isSafeInteger(event.sessionId) &&
    event.sessionId > 0 &&
    typeof event.requestId === 'string' &&
    event.requestId.trim().length > 0 &&
    typeof event.threadId === 'string' &&
    event.threadId.trim().length > 0 &&
    typeof event.turnId === 'string' &&
    event.turnId.trim().length > 0
  ) {
    return {
      runtimeId: event.runtimeId,
      sessionId: event.sessionId,
      requestId: event.requestId,
      threadId: event.threadId,
      turnId: event.turnId,
    }
  }
  return null
}

// One owner per Codex send or reconciliation. The channel outlives the IPC
// promise, so its last ledger event may still arrive after settle().
export function createCodexRequest(runtimeId: string, sessionId: number, requestId: string) {
  let binding: CancelTurnBinding | null = null
  let settled = false
  let terminated = false
  let terminal = false
  const matches = (target: CancelTurnBinding | RuntimeEvent) =>
    target.runtimeId === runtimeId && target.sessionId === sessionId && target.requestId === requestId &&
    (!binding || (binding.turnId === target.turnId && binding.threadId === target.threadId))

  return {
    settle() { settled = true },
    get settled() { return settled },
    get acknowledged() { return binding && { threadId: binding.threadId, turnId: binding.turnId } },
    ownsStop(target: CancelTurnBinding) {
      return !!binding && !settled && !terminated && !terminal && matches(target)
    },
    accept(event: RuntimeEvent) {
      if (terminal || !matches(event)) return false
      if (RUNTIME_TURN_SETTLEMENT_KINDS.has(event.kind)) {
        terminal = true
        return true
      }
      if (settled) return false
      if (RUNTIME_TURN_NATIVE_FAILURE_KINDS.has(event.kind) || event.kind === 'turn.terminated') {
        terminated = true
        return true
      }
      if (terminated) return false
      if (event.kind === 'turn.started') {
        if (binding) return false
        binding = extractTurnBinding(event)
      }
      return true
    },
  }
}

export function reduceRuntimeEvent(
  prev: RuntimeActivityState,
  event: RuntimeEvent,
  cursorResult: 'next' | 'gap' | 'ignored',
  nowMs = Date.now(),
  options?: { maxEvents?: number },
): RuntimeActivityState {
  if (cursorResult === 'ignored') return prev

  const eventKey = `${event.runtimeId}:${event.seq}`
  if (prev.seenEventKeys[eventKey]) return prev

  const existingOrder = prev.runtimeOrder[event.runtimeId]
  const order = existingOrder ?? prev.nextRuntimeOrder
  const runtimeOrder =
    existingOrder !== undefined
      ? prev.runtimeOrder
      : { ...prev.runtimeOrder, [event.runtimeId]: order }
  const nextRuntimeOrder =
    existingOrder !== undefined ? prev.nextRuntimeOrder : prev.nextRuntimeOrder + 1
  // The seen-key set is an immutable persistent set: inserting one key copies
  // only the trie path it touches instead of every key seen so far.
  const seenEventKeys = withSeenEventKey(prev.seenEventKeys, eventKey)

  const isGap = cursorResult === 'gap'
  const meta = describeRuntimeEvent(event)
  const turnDisposition = turnEventDisposition(
    event.sessionId !== null ? prev.sessionTurns[event.sessionId] : undefined,
    { kind: event.kind, requestId: event.requestId },
  )
  const recorded: RecordedEvent = {
    ...event,
    receivedAt: nowMs,
    runtimeOrder: order,
    gap: isGap,
    label: meta.label,
    tone: meta.tone,
    isUnknownKind: meta.isUnknownKind,
    turnDisposition,
  }

  let phase = prev.phase
  const process: ProcessStatus = { ...prev.process }
  let connectedAt = prev.connectedAt
  let disconnectedAt = prev.disconnectedAt
  let activeSessionId = prev.activeSessionId
  let activeRequestId = prev.activeRequestId
  let activeTurnBinding = prev.activeTurnBinding
  let activeTurn = { ...prev.activeTurn }
  const sessionTurns = { ...prev.sessionTurns }
  let sessionContinuity = { ...prev.sessionContinuity }
  let stopState: StopLifecycleState = { ...prev.stopState }
  let approvals = prev.approvals
  let engineeringActivities = prev.engineeringActivities
  let unauthorizedToolDetected = prev.unauthorizedToolDetected
  let lastError = prev.lastError

  // Bind runtimeId immediately on the first accepted event so initialization events are never dropped.
  const runtimeId = prev.runtimeId ?? event.runtimeId

  const sid = event.sessionId
  const updateSessionTurn = (mutator: (cur: TurnActivity) => TurnActivity) => {
    activeTurn = mutator(activeTurn)
    if (sid !== null) {
      sessionTurns[sid] = mutator(ensureSessionTurn(prev, sid))
    }
  }

  let appendToTimeline = true

  // A non-apply disposition stays only as diagnostic timeline evidence.
  if (turnDisposition === 'apply') switch (event.kind) {
    case 'runtime.connecting':
      phase = 'connecting'
      disconnectedAt = null
      lastError = null
      break
    case 'connection.failed':
      phase = 'failed'
      disconnectedAt = nowMs
      lastError = meta.label
      break
    case 'process.started':
      process.pid = typeof event.data?.pid === 'number' ? event.data.pid : process.pid
      process.state = 'running'
      process.exitCode = null
      process.forced = null
      process.treeConfirmed = null
      process.contained =
        typeof event.data?.contained === 'boolean' ? event.data.contained : process.contained
      process.host = parseProcessIdentity(event.data?.host) ?? process.host
      process.child = parseProcessIdentity(event.data?.child) ?? process.child
      process.closeReason = null
      break
    case 'connection.initialized':
      phase = 'initializing'
      break
    case 'initialization.failed':
      phase = 'failed'
      disconnectedAt = nowMs
      lastError = meta.label
      break
    case 'runtime.ready':
      phase = 'ready'
      connectedAt = connectedAt ?? nowMs
      disconnectedAt = null
      activeSessionId = null
      activeRequestId = null
      activeTurnBinding = null
      lastError = null
      break
    case 'session.checking':
    case 'account.checked':
    case 'resource.checked':
    case 'models.checked':
      // A passive revocation is not a new turn, successful login, or stop.
      if (event.kind === 'account.checked' && event.data?.reason === 'accountChanged') break
      if (event.kind === 'resource.checked' && event.data?.reason === 'quotaChanged') break
      phase = phase === 'reconciling' ? 'reconciling' : 'running'
      activeSessionId = sid ?? activeSessionId
      activeRequestId = event.requestId ?? activeRequestId
      updateSessionTurn(cur => {
        const isNewReq = event.requestId !== null && cur.requestId !== event.requestId
        return {
          status: phase === 'reconciling' ? 'reconciling' : 'checking',
          requestId: event.requestId ?? cur.requestId,
          threadId: event.threadId ?? (isNewReq ? null : cur.threadId),
          turnId: isNewReq ? null : cur.turnId,
          startedAt: isNewReq || cur.startedAt === null ? nowMs : cur.startedAt,
          finishedAt: isNewReq ? null : cur.finishedAt,
          deltaCount: isNewReq ? 0 : cur.deltaCount,
          lastLabel: meta.label,
        }
      })
      break
    case 'thread.started':
      if (sid !== null) {
        sessionContinuity[sid] = {
          status: 'native-started',
          threadId: event.threadId,
          runtimeId: event.runtimeId,
          seq: event.seq,
        }
      }
      updateSessionTurn(cur => ({
        ...cur,
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        lastLabel: meta.label,
      }))
      break
    case 'thread.resumed':
      if (sid !== null) {
        sessionContinuity[sid] = {
          status: 'native-resumed',
          threadId: event.threadId,
          runtimeId: event.runtimeId,
          seq: event.seq,
        }
      }
      updateSessionTurn(cur => ({
        ...cur,
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        lastLabel: meta.label,
      }))
      break
    case 'request.rejected':
      lastError = meta.label
      activeTurnBinding = null
      updateSessionTurn(cur => ({
        ...cur,
        status: 'rejected',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'turn.started': {
      phase = 'running'
      activeSessionId = sid ?? activeSessionId
      activeRequestId = event.requestId ?? activeRequestId
      const binding = extractTurnBinding(event)
      activeTurnBinding = binding
      stopState = {
        ...emptyStopLifecycleState(),
        binding,
      }
      updateSessionTurn(cur => ({
        ...cur,
        status: 'running',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        startedAt: cur.startedAt ?? nowMs,
        finishedAt: null,
        lastLabel: meta.label,
      }))
      break
    }
    case 'provider.activity':
      phase = 'running'
      updateSessionTurn(cur => ({
        ...cur,
        status: 'running',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        lastLabel: meta.label,
      }))
      break
    case 'text.delta': {
      phase = 'running'
      const firstDelta =
        sid !== null
          ? ensureSessionTurn(prev, sid).deltaCount === 0
          : activeTurn.deltaCount === 0
      appendToTimeline = firstDelta
      updateSessionTurn(cur => ({
        ...cur,
        status: 'running',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        deltaCount: cur.deltaCount + 1,
        lastLabel: '正在接收流式文本输出',
      }))
      break
    }
    case 'cancel.requested':
      stopState = {
        ...stopState,
        cancelRequested: { seq: event.seq, at: nowMs },
      }
      break
    case 'cancel.acknowledged':
      stopState = {
        ...stopState,
        providerAcknowledged: { seq: event.seq, at: nowMs },
      }
      break
    case 'turn.terminated':
      activeTurnBinding = null
      stopState = {
        ...stopState,
        turnTerminated: {
          seq: event.seq,
          status: typeof event.data?.status === 'string' ? event.data.status : null,
          at: nowMs,
        },
      }
      break
    case 'turn.completed':
      activeTurnBinding = null
      updateSessionTurn(cur => ({
        ...cur,
        status: 'completed',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'turn.failed':
      activeTurnBinding = null
      lastError = meta.label
      updateSessionTurn(cur => ({
        ...cur,
        status: 'failed',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'turn.unknown':
      activeTurnBinding = null
      lastError = meta.label
      updateSessionTurn(cur => ({
        ...cur,
        status: 'unknown',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'approval.requested': {
      const recordKey = `${event.runtimeId}:${event.seq}`
      const existing = approvals.find(item => item.key === recordKey)
      const source = event.data?.source === 'fixture' ? 'fixture' : 'live'
      approvals = upsertApproval(approvals, {
        key: recordKey,
        runtimeId: event.runtimeId,
        requestSeq: event.seq,
        resolvedSeq: existing?.resolvedSeq ?? null,
        sessionId: event.sessionId,
        requestId: event.requestId,
        threadId: event.threadId,
        turnId: event.turnId,
        action: typeof event.data?.action === 'string' ? event.data.action : 'unknown',
        source,
        available: event.data?.available === true,
        expires: typeof event.data?.expires === 'number' ? event.data.expires : null,
        decision: existing?.decision ?? null,
        reason: existing?.reason ?? null,
        evidenceSha256: existing?.evidenceSha256 ?? null,
        localDecisionOnly: true,
        requestedAt: nowMs,
        resolvedAt: existing?.resolvedAt ?? null,
      })
      break
    }
    case 'approval.resolved': {
      const reqSeq =
        typeof event.data?.requestSeq === 'number' && Number.isSafeInteger(event.data.requestSeq)
          ? event.data.requestSeq
          : event.seq
      const recordKey = `${event.runtimeId}:${reqSeq}`
      const existing = approvals.find(item => item.key === recordKey)
      const source =
        event.data?.source === 'fixture'
          ? 'fixture'
          : existing?.source ?? 'live'
      approvals = upsertApproval(approvals, {
        key: recordKey,
        runtimeId: event.runtimeId,
        requestSeq: reqSeq,
        resolvedSeq: event.seq,
        sessionId: existing?.sessionId ?? event.sessionId,
        requestId: existing?.requestId ?? event.requestId,
        threadId: existing?.threadId ?? event.threadId,
        turnId: existing?.turnId ?? event.turnId,
        action: existing?.action ?? 'unknown',
        source,
        available: existing?.available ?? false,
        expires: existing?.expires ?? null,
        decision: typeof event.data?.decision === 'string' ? event.data.decision : 'denied',
        reason: typeof event.data?.reason === 'string' ? event.data.reason : null,
        evidenceSha256: existing?.evidenceSha256 ?? null,
        localDecisionOnly: true,
        requestedAt: existing?.requestedAt ?? nowMs,
        resolvedAt: nowMs,
      })
      break
    }
    case 'tool.started':
    case 'tool.ended': {
      const authorized = event.data?.authorized === true
      if (!authorized) {
        unauthorizedToolDetected = true
        lastError = meta.label
      }
      engineeringActivities = appendEngineeringActivity(engineeringActivities, {
        key: eventKey,
        runtimeId: event.runtimeId,
        seq: event.seq,
        kind: event.kind,
        sessionId: event.sessionId,
        requestId: event.requestId,
        threadId: event.threadId,
        turnId: event.turnId,
        source: typeof event.data?.source === 'string' ? event.data.source : 'provider',
        action: null,
        toolKind: typeof event.data?.kind === 'string' ? event.data.kind : null,
        status: typeof event.data?.status === 'string' ? event.data.status : null,
        changeCount:
          typeof event.data?.changeCount === 'number' ? event.data.changeCount : null,
        // Strictly verbatim from trusted driver field; never infer from text.
        testStatus:
          typeof event.data?.testStatus === 'string' ? event.data.testStatus : null,
        authorized,
        bytes: null,
        requestSeq: null,
        sha256: null,
        receivedAt: nowMs,
      })
      break
    }
    case 'engineering.requested':
    case 'file.read':
    case 'evidence.linked': {
      const reqSeq =
        typeof event.data?.requestSeq === 'number' && Number.isSafeInteger(event.data.requestSeq)
          ? event.data.requestSeq
          : null
      const sha256 = typeof event.data?.sha256 === 'string' ? event.data.sha256 : null
      if (event.kind === 'evidence.linked' && reqSeq !== null && sha256) {
        const approvalKey = `${event.runtimeId}:${reqSeq}`
        const existing = approvals.find(item => item.key === approvalKey)
        if (existing) {
          approvals = upsertApproval(approvals, {
            ...existing,
            evidenceSha256: sha256,
          })
        }
      }
      engineeringActivities = appendEngineeringActivity(engineeringActivities, {
        key: eventKey,
        runtimeId: event.runtimeId,
        seq: event.seq,
        kind: event.kind,
        sessionId: event.sessionId,
        requestId: event.requestId,
        threadId: event.threadId,
        turnId: event.turnId,
        source: typeof event.data?.source === 'string' ? event.data.source : 'fixture',
        action: typeof event.data?.action === 'string' ? event.data.action : null,
        toolKind: null,
        status: null,
        changeCount: null,
        testStatus: null,
        authorized: null,
        bytes: typeof event.data?.bytes === 'number' ? event.data.bytes : null,
        requestSeq: reqSeq,
        sha256,
        receivedAt: nowMs,
      })
      break
    }
    case 'reconciliation.started':
      phase = 'reconciling'
      activeSessionId = sid ?? activeSessionId
      activeRequestId = event.requestId ?? activeRequestId
      updateSessionTurn(cur => ({
        status: 'reconciling',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        startedAt: nowMs,
        finishedAt: null,
        deltaCount: 0,
        lastLabel: meta.label,
      }))
      break
    case 'reconciliation.completed':
      updateSessionTurn(cur => ({
        ...cur,
        status: 'reconciled',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'reconciliation.blocked':
      lastError = meta.label
      updateSessionTurn(cur => ({
        ...cur,
        status: 'reconciliation_blocked',
        requestId: event.requestId ?? cur.requestId,
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'runtime.closing':
      phase = prev.phase === 'failed' ? 'failed' : 'closing'
      process.closeReason = event.data?.reason ?? process.closeReason
      break
    case 'process.exit': {
      const pid = typeof event.data?.pid === 'number' ? event.data.pid : process.pid
      const exitCode =
        typeof event.data?.code === 'number' ? event.data.code : event.data?.code ?? null
      const forced = typeof event.data?.forced === 'boolean' ? event.data.forced : null
      const treeConfirmed =
        typeof event.data?.treeConfirmed === 'boolean' ? event.data.treeConfirmed : null
      process.pid = pid
      process.state = 'exited'
      process.exitCode = exitCode
      process.forced = forced
      process.treeConfirmed = treeConfirmed
      stopState = {
        ...stopState,
        processExited: {
          seq: event.seq,
          pid,
          code: exitCode,
          forced,
          treeConfirmed,
          at: nowMs,
        },
      }
      break
    }
    case 'process.unknown':
      phase = 'process_unknown'
      process.state = 'unknown'
      process.treeConfirmed = false
      disconnectedAt = nowMs
      activeSessionId = null
      activeRequestId = null
      activeTurnBinding = null
      sessionContinuity = {}
      lastError = meta.label
      break
    case 'stop.confirmed':
      stopState = {
        ...stopState,
        stopConfirmed: {
          seq: event.seq,
          at: nowMs,
          preemptedByCompletion: stopState.turnTerminated?.status === 'completed',
        },
        stopUnknown: stopState.stopUnknown
          ? { ...stopState.stopUnknown, active: false }
          : null,
      }
      break
    case 'stop.unknown':
      lastError = meta.label
      stopState = {
        ...stopState,
        stopUnknown: {
          seq: event.seq,
          at: nowMs,
          active: true,
          reason: '还没确认这次操作是否已经结束，暂时不能重新派发、接管或重连。',
        },
      }
      break
    case 'runtime.disconnected':
      phase = mapDisconnectedPhase(process.closeReason, prev.phase)
      if (process.state === 'running') {
        process.state = 'exited'
      }
      disconnectedAt = nowMs
      activeSessionId = null
      activeRequestId = null
      activeTurnBinding = null
      sessionContinuity = {}
      break
    default:
      break
  }

  const maxEvents = options?.maxEvents ?? MAX_RETAINED_EVENTS
  const timelineResult = appendToTimeline
    ? appendSortedDeduped(prev.events, recorded, runtimeOrder, maxEvents)
    : { events: prev.events, dropped: 0 }

  return {
    ...prev,
    runtimeId,
    runtimeOrder,
    nextRuntimeOrder,
    droppedEventCount: prev.droppedEventCount + timelineResult.dropped,
    seenEventKeys,
    phase,
    process,
    connectedAt,
    disconnectedAt,
    activeSessionId,
    activeRequestId,
    activeTurnBinding,
    activeTurn,
    sessionTurns,
    sessionContinuity,
    stopState,
    approvals,
    engineeringActivities,
    unauthorizedToolDetected,
    events: timelineResult.events,
    hasGap: prev.hasGap || isGap,
    lastError,
  }
}

export function completeConnectAttempt(
  prev: RuntimeActivityState,
  runtimeId: string,
  nowMs = Date.now(),
): RuntimeActivityState {
  const readyPhase =
    prev.phase === 'connecting' || prev.phase === 'initializing' || prev.phase === 'disconnected'
      ? 'ready'
      : prev.phase
  return {
    ...prev,
    runtimeId: runtimeId || prev.runtimeId,
    phase: readyPhase,
    connectedAt: prev.connectedAt ?? nowMs,
  }
}

export function failConnectAttempt(
  prev: RuntimeActivityState,
  reason: string,
  nowMs = Date.now(),
): RuntimeActivityState {
  const nextPhase =
    prev.phase === 'connecting' || prev.phase === 'initializing' ? 'failed' : prev.phase
  return {
    ...prev,
    phase: nextPhase,
    disconnectedAt: nextPhase === 'failed' ? (prev.disconnectedAt ?? nowMs) : prev.disconnectedAt,
    lastError: reason,
  }
}

export function markManualDisconnect(
  prev: RuntimeActivityState,
  nowMs = Date.now(),
): RuntimeActivityState {
  if (
    prev.phase === 'exited_user' ||
    prev.phase === 'exited_idle' ||
    prev.phase === 'exited_cancel' ||
    prev.phase === 'exited_abnormal' ||
    prev.phase === 'process_unknown'
  ) {
    return prev
  }
  return {
    ...prev,
    phase: 'exited_user',
    process: {
      ...prev.process,
      state: prev.process.state === 'running' ? 'exited' : prev.process.state,
      closeReason: prev.process.closeReason ?? 'user',
    },
    disconnectedAt: prev.disconnectedAt ?? nowMs,
    activeSessionId: null,
    activeRequestId: null,
    activeTurnBinding: null,
    sessionContinuity: {},
  }
}

export function resolveThreadContinuity(
  sessionId: number | undefined,
  turns: readonly SavedTurnSummary[],
  state: RuntimeActivityState,
): ThreadContinuityView {
  if (!sessionId) {
    return {
      status: 'none',
      threadId: null,
      label: '未选择会话',
      detail: '选择或新建会话后显示线程状态。',
    }
  }
  const live = state.sessionContinuity[sessionId]
  const persisted = [...turns].reverse().find(t => !!t.threadId)?.threadId ?? null
  if (live && (!state.runtimeId || live.runtimeId === state.runtimeId)) {
    const tid = live.threadId ?? persisted
    if (live.status === 'native-resumed') {
      return {
        status: 'native-resumed',
        threadId: tid,
        label: '已验证原生接续 (thread.resumed)',
        detail: '当前持久连接已通过 thread/resume 与最新轮次校验。',
      }
    }
    return {
      status: 'native-started',
      threadId: tid,
      label: '本次连接新建线程 (thread.started)',
      detail: '当前会话已在本次持久连接中建立原生线程，可继续多轮发送。',
    }
  }
  if (persisted) {
    return {
      status: 'local-history',
      threadId: persisted,
      label: '本地历史恢复（尚未 thread.resumed）',
      detail: '当前仅恢复自本地 SQLite 线程映射；发送或对账后才会核验原生接续。',
    }
  }
  return {
    status: 'none',
    threadId: null,
    label: '尚无原生线程',
    detail: '首次发送成功后将绑定原生线程标识。',
  }
}

// Preserve empty association (sessionId === null) distinctly from session-bound events.
export function filterEventsForSession(
  events: readonly RecordedEvent[],
  sessionId: number | undefined,
  scope: EventScopeFilter | boolean = 'all',
): RecordedEvent[] {
  const mode: EventScopeFilter =
    typeof scope === 'boolean' ? (scope ? 'all' : 'session') : scope
  if (mode === 'all') return [...events]
  if (mode === 'unassociated') return events.filter(ev => ev.sessionId === null)
  if (!sessionId) return []
  return events.filter(ev => ev.sessionId === sessionId)
}

export function isConnectedPhase(phase: ConnectionPhase): boolean {
  return phase === 'ready' || phase === 'running' || phase === 'reconciling'
}

export function connectionPhaseLabel(phase: ConnectionPhase): string {
  switch (phase) {
    case 'disconnected':
      return '未连接'
    case 'connecting':
      return '正在连接'
    case 'initializing':
      return '正在握手'
    case 'ready':
      return '持久连接就绪'
    case 'running':
      return '运行中'
    case 'reconciling':
      return '正在对账核对'
    case 'closing':
      return '正在断开'
    case 'failed':
      return '连接失败'
    case 'exited_user':
      return '已主动断开'
    case 'exited_idle':
      return '空闲自动回收'
    case 'exited_cancel':
      return '已因取消关闭'
    case 'exited_abnormal':
      return '异常退出已断开'
    case 'process_unknown':
      return '退出未确认（已禁连）'
  }
}

export function connectionPhaseTone(phase: ConnectionPhase): EventTone {
  switch (phase) {
    case 'ready':
      return 'teal'
    case 'connecting':
    case 'initializing':
    case 'reconciling':
      return 'blue'
    case 'running':
      return 'violet'
    case 'failed':
    case 'exited_abnormal':
    case 'process_unknown':
      return 'warning'
    case 'disconnected':
    case 'closing':
    case 'exited_user':
    case 'exited_idle':
    case 'exited_cancel':
      return 'neutral'
  }
}

export function closeReasonLabel(reason: string | null): string {
  switch (reason) {
    case 'account-change':
      return '登录后释放原连接'
    case 'user':
      return '用户主动断开'
    case 'idle':
      return '空闲 15 分钟自动回收'
    case 'cancel':
      return '主动取消轮次关闭'
    case 'unexpected-request':
      return '拒绝未授权客户端请求并关闭'
    case 'exit':
      return PROCESS_EXITED_LABEL
    case 'transport':
      return '通信通道异常'
    case 'initialization':
      return '初始化失败关闭'
    case 'preflight':
      return '发送前检查未通过'
    case 'unknown':
      return '发送结果未知隔离关闭'
    case 'reconciliation':
      return '对账核对受阻关闭'
    case 'window':
      return '窗口关闭清理'
    case 'drop':
      return '宿主回收关闭'
    default:
      return reason || '无'
  }
}

export function turnStatusLabel(status: TurnActivityStatus): string {
  switch (status) {
    case 'idle':
      return '空闲'
    case 'checking':
      return '发送前核验中'
    case 'running':
      return '执行中'
    case 'completed':
      return '已完成'
    case 'failed':
      return '原生失败'
    case 'unknown':
      return '未知待核对'
    case 'rejected':
      return '门禁拒绝'
    case 'reconciling':
      return '对账核对中'
    case 'reconciled':
      return '对账已补录'
    case 'reconciliation_blocked':
      return '对账受阻'
  }
}

export function shortId(value: string | null | undefined, keep = 8): string {
  if (!value) return '无'
  if (value.length <= keep) return value
  return `${value.slice(0, keep)}…`
}

export function formatElapsed(startMs: number | null, endMs: number | null): string {
  if (startMs === null || endMs === null || endMs < startMs) return '—'
  const totalSec = Math.floor((endMs - startMs) / 1000)
  if (totalSec < 60) return `${totalSec}s`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) return `${mins}m ${secs}s`
  const hours = Math.floor(mins / 60)
  return `${hours}h ${mins % 60}m`
}

export function formatClock(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
