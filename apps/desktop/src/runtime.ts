export type RuntimeEventData = {
  text?: string
  reason?: string
  pid?: number
  code?: number | null
  forced?: boolean
  status?: string
  itemId?: string
  itemType?: string
  method?: string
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
  gap: boolean
  label: string
  tone: EventTone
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
  | 'exited_abnormal'
  | 'process_unknown'

export type ProcessStatus = {
  pid: number | null
  state: 'idle' | 'running' | 'exited' | 'unknown'
  exitCode: number | null
  forced: boolean | null
  closeReason: string | null
}

export type TurnActivityStatus =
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

export type RuntimeActivityState = {
  runtimeId: string | null
  phase: ConnectionPhase
  process: ProcessStatus
  connectedAt: number | null
  disconnectedAt: number | null
  activeSessionId: number | null
  activeRequestId: string | null
  activeTurn: TurnActivity
  sessionTurns: Record<number, TurnActivity>
  sessionContinuity: Record<number, SessionContinuityRecord>
  events: RecordedEvent[]
  hasGap: boolean
  lastError: string | null
}

export type SavedTurnSummary = {
  model: string | null
  requestedEffort: string | null
  effectiveEffort?: string | null
  state?: 'completed' | 'unknown' | 'pending' | 'note'
  threadId?: string | null
  turnId?: string | null
  runtimeId?: string | null
  requestId?: string | null
}

type Choice = { model: string; effort: string }
type Saved = { model: string | null; requestedEffort: string | null }

const MAX_EVENTS = 160

// A single Tauri Channel preserves order. Gaps must never initiate another send.
export function eventCursor() {
  let runtime = ''
  let seq = 0
  return (event: RuntimeEvent) => {
    if (
      event.version !== 1 ||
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
  if (choices[id]) return choices[id]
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

export function createActivityState(): RuntimeActivityState {
  return {
    runtimeId: null,
    phase: 'disconnected',
    process: {
      pid: null,
      state: 'idle',
      exitCode: null,
      forced: null,
      closeReason: null,
    },
    connectedAt: null,
    disconnectedAt: null,
    activeSessionId: null,
    activeRequestId: null,
    activeTurn: emptyTurnActivity(),
    sessionTurns: {},
    sessionContinuity: {},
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
      closeReason: null,
    },
    connectedAt: null,
    disconnectedAt: null,
    activeSessionId: null,
    activeRequestId: null,
    activeTurn: emptyTurnActivity(),
    sessionContinuity: {},
    hasGap: false,
    lastError: null,
  }
}

export function describeRuntimeEvent(event: RuntimeEvent): { label: string; tone: EventTone } {
  const d = event.data
  switch (event.kind) {
    case 'runtime.connecting':
      return { label: '开始连接原生 Runtime', tone: 'blue' }
    case 'connection.failed':
      return { label: '连接预检或进程启动失败', tone: 'warning' }
    case 'process.started':
      return { label: d?.pid ? `子进程已启动 (PID ${d.pid})` : '子进程已启动', tone: 'blue' }
    case 'connection.initialized':
      return { label: '协议握手并发现模型目录', tone: 'blue' }
    case 'initialization.failed':
      return { label: '协议握手或模型发现失败', tone: 'warning' }
    case 'runtime.ready':
      return { label: '持久连接就绪', tone: 'teal' }
    case 'session.checking':
      return { label: '正在检查会话状态', tone: 'blue' }
    case 'account.checked':
      return { label: '已核验 ChatGPT 登录状态', tone: 'blue' }
    case 'resource.checked':
      return { label: '已核验普通订阅额度', tone: 'blue' }
    case 'models.checked':
      return { label: '已复验模型目录一致性', tone: 'blue' }
    case 'thread.started':
      return { label: '已创建新的原生线程', tone: 'teal' }
    case 'thread.resumed':
      return { label: '已接续原生线程并核对最新轮次', tone: 'teal' }
    case 'request.rejected':
      return { label: '发送前门禁校验未通过，已阻止提交', tone: 'warning' }
    case 'turn.started':
      return { label: '原生轮次已开始', tone: 'violet' }
    case 'text.delta':
      return { label: '已开始接收流式文本输出', tone: 'violet' }
    case 'provider.activity': {
      const itemType = d?.itemType ?? 'item'
      const action = d?.method === 'item/completed' ? '完成' : '开始'
      const itemLabel = itemType === 'userMessage' ? '用户消息' : itemType === 'agentMessage' ? '助手回复' : itemType
      return { label: `原生项目${action} · ${itemLabel}`, tone: 'blue' }
    }
    case 'turn.completed':
      return { label: '原生轮次完成并已提交 SQLite', tone: 'teal' }
    case 'turn.failed':
      return { label: d?.status ? `原生轮次未完成 (${d.status})` : '原生轮次失败或中断', tone: 'warning' }
    case 'turn.unknown':
      return { label: '发送结果未知，会话已锁定待核对', tone: 'warning' }
    case 'reconciliation.started':
      return { label: '开始只读核对原生记录', tone: 'blue' }
    case 'reconciliation.completed':
      return { label: '对账核对成功，已补录完整回复', tone: 'teal' }
    case 'reconciliation.blocked':
      return { label: '对账核对未通过，继续保持锁定', tone: 'warning' }
    case 'runtime.closing':
      return { label: `正在关闭连接 (${closeReasonLabel(d?.reason ?? null)})`, tone: 'neutral' }
    case 'process.exit': {
      const codeText = d?.code === null || d?.code === undefined ? '未知' : String(d.code)
      const forceText = d?.forced ? ' · 强制结束' : ''
      return { label: `子进程已退出 (code=${codeText}${forceText})`, tone: d?.code === 0 ? 'neutral' : 'warning' }
    }
    case 'process.unknown':
      return { label: '子进程退出未确认，禁止发起新连接', tone: 'warning' }
    case 'runtime.disconnected':
      return { label: '原生持久连接已释放', tone: 'neutral' }
    default:
      return { label: event.kind, tone: 'neutral' }
  }
}

export function eventSortKeyCompare(a: RuntimeEvent, b: RuntimeEvent): number {
  if (a.runtimeId === b.runtimeId) return a.seq - b.seq
  return a.runtimeId.localeCompare(b.runtimeId)
}

function appendSortedDeduped(
  existing: readonly RecordedEvent[],
  nextEvent: RecordedEvent,
): RecordedEvent[] {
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
  merged.sort(eventSortKeyCompare)
  if (merged.length > MAX_EVENTS) {
    return merged.slice(merged.length - MAX_EVENTS)
  }
  return merged
}

export function sortAndDedupeEvents<T extends RuntimeEvent>(events: readonly T[]): T[] {
  const byKey = new Map<string, T>()
  for (const ev of events) {
    if (!ev.runtimeId || !Number.isSafeInteger(ev.seq)) continue
    const key = `${ev.runtimeId}:${ev.seq}`
    if (!byKey.has(key)) {
      byKey.set(key, ev)
    }
  }
  return Array.from(byKey.values()).sort(eventSortKeyCompare)
}

function mapDisconnectedPhase(reason: string | null, currentPhase: ConnectionPhase): ConnectionPhase {
  if (currentPhase === 'failed') return 'failed'
  switch (reason) {
    case 'user':
    case 'window':
      return 'exited_user'
    case 'idle':
      return 'exited_idle'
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

export function reduceRuntimeEvent(
  prev: RuntimeActivityState,
  event: RuntimeEvent,
  cursorResult: 'next' | 'gap' | 'ignored',
  nowMs = Date.now(),
): RuntimeActivityState {
  if (cursorResult === 'ignored') return prev

  const duplicate = prev.events.some(
    e => e.runtimeId === event.runtimeId && e.seq === event.seq,
  )
  if (duplicate) return prev

  const isGap = cursorResult === 'gap'
  const meta = describeRuntimeEvent(event)
  const recorded: RecordedEvent = {
    ...event,
    receivedAt: nowMs,
    gap: isGap,
    label: meta.label,
    tone: meta.tone,
  }

  let phase = prev.phase
  const process: ProcessStatus = { ...prev.process }
  let connectedAt = prev.connectedAt
  let disconnectedAt = prev.disconnectedAt
  let activeSessionId = prev.activeSessionId
  let activeRequestId = prev.activeRequestId
  let activeTurn = { ...prev.activeTurn }
  const sessionTurns = { ...prev.sessionTurns }
  let sessionContinuity = { ...prev.sessionContinuity }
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

  switch (event.kind) {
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
      lastError = null
      break
    case 'session.checking':
    case 'account.checked':
    case 'resource.checked':
    case 'models.checked':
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
        threadId: event.threadId ?? cur.threadId,
        lastLabel: meta.label,
      }))
      break
    case 'request.rejected':
      lastError = meta.label
      updateSessionTurn(cur => ({
        ...cur,
        status: 'rejected',
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'turn.started':
      phase = 'running'
      activeSessionId = sid ?? activeSessionId
      activeRequestId = event.requestId ?? activeRequestId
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
    case 'provider.activity':
      phase = 'running'
      updateSessionTurn(cur => ({
        ...cur,
        status: 'running',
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
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        deltaCount: cur.deltaCount + 1,
        lastLabel: '正在接收流式文本输出',
      }))
      break
    }
    case 'turn.completed':
      updateSessionTurn(cur => ({
        ...cur,
        status: 'completed',
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'turn.failed':
      lastError = meta.label
      updateSessionTurn(cur => ({
        ...cur,
        status: 'failed',
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'turn.unknown':
      lastError = meta.label
      updateSessionTurn(cur => ({
        ...cur,
        status: 'unknown',
        threadId: event.threadId ?? cur.threadId,
        turnId: event.turnId ?? cur.turnId,
        finishedAt: nowMs,
        lastLabel: meta.label,
      }))
      break
    case 'reconciliation.started':
      phase = 'reconciling'
      activeSessionId = sid ?? activeSessionId
      activeRequestId = event.requestId ?? activeRequestId
      updateSessionTurn(() => ({
        status: 'reconciling',
        requestId: event.requestId,
        threadId: event.threadId,
        turnId: event.turnId,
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
    case 'process.exit':
      if (typeof event.data?.pid === 'number') {
        process.pid = event.data.pid
      }
      process.state = 'exited'
      process.exitCode =
        typeof event.data?.code === 'number' ? event.data.code : event.data?.code ?? null
      process.forced = typeof event.data?.forced === 'boolean' ? event.data.forced : null
      break
    case 'process.unknown':
      phase = 'process_unknown'
      process.state = 'unknown'
      disconnectedAt = nowMs
      activeSessionId = null
      activeRequestId = null
      sessionContinuity = {}
      lastError = meta.label
      break
    case 'runtime.disconnected':
      phase = mapDisconnectedPhase(process.closeReason, prev.phase)
      if (process.state === 'running') {
        process.state = 'exited'
      }
      disconnectedAt = nowMs
      activeSessionId = null
      activeRequestId = null
      sessionContinuity = {}
      break
    default:
      break
  }

  return {
    ...prev,
    runtimeId,
    phase,
    process,
    connectedAt,
    disconnectedAt,
    activeSessionId,
    activeRequestId,
    activeTurn,
    sessionTurns,
    sessionContinuity,
    events: appendToTimeline ? appendSortedDeduped(prev.events, recorded) : prev.events,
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

export function filterEventsForSession(
  events: readonly RecordedEvent[],
  sessionId: number | undefined,
  showAll: boolean,
): RecordedEvent[] {
  if (showAll || !sessionId) return [...events]
  return events.filter(ev => ev.sessionId === null || ev.sessionId === sessionId)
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
      return 'neutral'
  }
}

export function closeReasonLabel(reason: string | null): string {
  switch (reason) {
    case 'user':
      return '用户主动断开'
    case 'idle':
      return '空闲 15 分钟自动回收'
    case 'exit':
      return '子进程提前退出'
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
