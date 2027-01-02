// Native Preview UI model. Mirrors the serde(camelCase) shapes of native_preview.rs.
export type PreviewAgent = 'dsh' | 'antigravity' | 'minimax-code' | 'cursor-agent'
export const PREVIEW_STORAGE_NOTICE = '本机会话记录暂时只读。请保留原文件和暂存记录，核对备份后再打开。'
export type PreviewAuthState = 'verified' | 'needsLogin' | 'unknown'
export type PreviewTurnIdentity = { agent: PreviewAgent; id: string; request: string }

export function matchesPreviewTurn(
  current: PreviewTurnIdentity | null | undefined,
  expected: PreviewTurnIdentity,
): boolean {
  return current?.agent === expected.agent && current.id === expected.id &&
    current.request === expected.request
}
export type PreviewModelOption = {
  group: string
  groupName: string
  value: string
  name: string
  description?: string | null
}
export type PreviewEffortOption = { value: string; name: string; description?: string | null }
export type PreviewCatalog = {
  modelConfigId: string | null
  effortConfigId: string | null
  models: PreviewModelOption[]
  efforts: PreviewEffortOption[]
  currentModel: string | null
  currentEffort: string | null
}
export type PreviewOutcome = {
  runtimeId: string
  sessionId: string
  requestId: string
  jsonRpcId: number
  text: string
  messageId: string | null
  stopReason: string
  businessResult: 'text' | 'empty' | 'truncated' | 'refused' | 'cancelled'
  usageUpdates: { used: number; size: number }[]
  textChunks: number
  permissionRequested: boolean
  stopConfirmed: boolean
}
export type PreviewTurn = {
  request: string
  prompt: string
  state: 'pending' | 'unknown' | 'notSent' | 'completed' | string
  outcome: PreviewOutcome | null
  cancelRegistered: boolean
  reconciled: boolean
}
export type PreviewSession = {
  projectId?: number | null
  archived?: boolean
  lifecycleRevision?: number
  lifecycleBlocked?: boolean
  localTitleSupported?: boolean
  configRecheckNeeded?: boolean
  flashSelected?: boolean
  id: string
  agent: PreviewAgent
  title: string
  nativeSessionId: string | null
  cwd: string
  createdAt: number
  model: string | null
  effort: string | null
  config: PreviewCatalog | null
  open: boolean
  present: boolean
  locked: boolean
  history: PreviewTurn[]
  /** Number of older settled turns still held by this exact native revision. */
  historyOffset?: number
  /** Optional in-memory hint for the next idle poll, never an authority. */
  historyTag?: string
}
export type PreviewQuotaBucket = {
  group: string
  bucketId: string
  bucketName: string
  window?: string | null
  disabled?: boolean | null
  remainingPercent: number | null
  usedPercent: number | null
  resetTime?: string | null
}
export type PreviewQuota = { status: string; runtimeId?: string; detail?: string | null; sampledAt?: number | null; buckets: PreviewQuotaBucket[]; evidence?: Record<string, unknown> }
export type PreviewHello = {
  protocolVersion: number
  agentName: string
  agentVersion: string
  sessionList: boolean
  sessionResume: boolean
  loadSession?: boolean
  sessionClose: boolean
}
export type MacLifecycle = {
  phase: 'idle' | 'connecting' | 'connected' | 'failed' | 'owned' | 'unconfirmed' | 'settled'
    | 'orphan' | 'unknown' | 'witness' | 'reboot' | 'ready'
  authorized: boolean
  profile?: 'personal' | 'isolated'
  approvedVersion?: string
  failure?: string
  ticket?: string
}
export type PreviewAgentState = {
  macLifecycle?: MacLifecycle | null
  label: string
  connected: boolean
  blocked: boolean
  reason: string | null
  sendBlockedReason?: string | null
  runtime: string | null
  transport: string | null
  hello: PreviewHello | null
  catalog?: PreviewCatalog | null
  loginAtConnect?: boolean | null
  authState?: PreviewAuthState
  jobActive: number | null
  connecting: boolean
  startAttempts?: number
  lastError: string | null
  safeToStart: boolean
  autoReconnectUsed: boolean
  manualDisconnect: boolean
  next: string | null
  install: Record<string, unknown>
  quota: PreviewQuota
}
export type PreviewSnapshot = {
  createdSessionId?: string
  schema: number
  mode: string
  autoStartDone?: boolean
  reconnectPending?: boolean
  closed?: boolean
  noProviderMode?: boolean
  providerStarts?: ProviderStartCounts
  productionAdmission: boolean
  autoDispatch: boolean
  strongIsolation: boolean
  stopConfirmed: boolean
  storeError: string | null
  agents: Record<PreviewAgent, PreviewAgentState>
  sessions: PreviewSession[]
}
// Connection evidence may outlive its process while a new snapshot is in
// flight. Launch permission and a historical session are not live model proof.
export function currentPreviewRuntime(snapshot: PreviewSnapshot | null, agent: PreviewAgent) {
  const state = snapshot?.agents?.[agent]
  if (!snapshot || snapshot.noProviderMode || snapshot.closed || snapshot.storeError ||
      !state?.connected || state.blocked !== false || state.connecting || state.safeToStart === false ||
      (state.macLifecycle && state.macLifecycle.phase !== 'connected')) return null
  return state
}

export function currentPreviewCatalog(snapshot: PreviewSnapshot | null, agent: PreviewAgent,
  projectId: number | null = null): PreviewCatalog | null {
  const state = currentPreviewRuntime(snapshot, agent)
  if (!state || state.safeToStart !== true || state.authState === 'needsLogin') return null
  // An explicitly empty connection catalog also supersedes old session data.
  if (state.catalog) return state.catalog
  const candidates = snapshot?.sessions?.filter(session => session.agent === agent &&
    (session.projectId ?? null) === projectId && !session.archived && session.open &&
    session.present && !session.locked && !session.configRecheckNeeded && !session.lifecycleBlocked &&
    !session.history?.some(turn => turn.state !== 'completed' && turn.state !== 'notSent') && session.config)
  // A model from one of several sessions is not a connection-wide default.
  return candidates?.length === 1 ? candidates[0]?.config ?? null : null
}

export type PreviewToolEvent = {
  id: string
  kind: string
  title: string
  status: string
}

export type PreviewStreamEvent = {
  agent: PreviewAgent
  runtime: string
  transport: string
  session: string
  nativeSession: string
  request: string
  sequence: number
  kind: string
  payload: unknown
  message: string | null
  permissionDenied?: true
  planCounts?: unknown
  reasoningChunks?: unknown
  toolEvents?: unknown
}

export function previewReasoningChunks(frame: PreviewStreamEvent): number | undefined {
  if (frame.kind !== 'delta' || frame.payload !== '' || frame.message !== null ||
      frame.permissionDenied || !Object.hasOwn(frame, 'reasoningChunks')) return undefined
  const value = frame.reasoningChunks
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 100000
    ? value
    : undefined
}

export function previewToolEvents(frame: PreviewStreamEvent): PreviewToolEvent[] | undefined {
  if (frame.kind !== 'delta' || frame.payload !== '' || frame.message !== null ||
      frame.permissionDenied || !Object.hasOwn(frame, 'toolEvents')) return undefined
  const raw = frame.toolEvents
  if (!Array.isArray(raw) || raw.length > 32) return undefined
  const items: PreviewToolEvent[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined
    const { id, kind, title, status } = row as Partial<PreviewToolEvent>
    if (
      typeof id !== 'string' || !id || id.length > 64 ||
      typeof kind !== 'string' || !kind || kind.length > 32 ||
      typeof title !== 'string' || !title || title.length > 64 ||
      typeof status !== 'string' || !status || status.length > 32
    ) return undefined
    items.push({ id, kind, title, status })
  }
  return items
}

export type PreviewPlan = { pending: number; inProgress: number; completed: number }

/** Nothing here can close a turn. Undefined means no change. A malformed
 * replacement clears the previous checklist just like an empty plan. */
export function previewPlan(frame: PreviewStreamEvent): PreviewPlan | null | undefined {
  if (frame.kind !== 'delta' || frame.payload !== '' || frame.message !== null ||
      frame.permissionDenied || !Object.hasOwn(frame, 'planCounts')) return undefined
  const counts = frame.planCounts
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return null
  const { pending, inProgress, completed } = counts as PreviewPlan
  if (![pending, inProgress, completed].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 256)) return null
  const total = pending + inProgress + completed
  return total >= 1 && total <= 256 ? { pending, inProgress, completed } : null
}

export function previewPlanLabel(counts: PreviewPlan) {
  return '待办 ' + counts.pending + ' · 进行中 ' + counts.inProgress + ' · 已完成 ' + counts.completed
}

/** Optional public decision on an empty WS02 delta. No tool metadata. */
export function previewPermissionDenied(frame: PreviewStreamEvent) {
  return frame.kind === 'delta' && frame.payload === '' &&
    frame.message === null && frame.permissionDenied === true
}

export function lastPermissionDenied(session: PreviewSession | null | undefined) {
  const turn = session?.history.at(-1)
  return turn?.state === 'completed' && turn.outcome?.permissionRequested === true &&
    turn.outcome.requestId === turn.request && !!session?.nativeSessionId &&
    turn.outcome.sessionId === session.nativeSessionId
}

export function validHistoryTail(s: PreviewSession): boolean {
  if (s.historyOffset === undefined) return true
  return Number.isSafeInteger(s.historyOffset + s.history.length) && s.historyOffset > 0 &&
    s.locked === false && !!s.historyTag && /^[a-f0-9]{64}$/.test(s.historyTag) &&
    !!s.nativeSessionId && s.history.length > 0 && s.history.every(turn =>
      turn?.state === 'completed' && typeof turn.request === 'string' && !!turn.request.trim() &&
      typeof turn.prompt === 'string' && turn.outcome?.businessResult === 'text' &&
      typeof turn.outcome.text === 'string' && typeof turn.outcome.runtimeId === 'string' &&
      !!turn.outcome.runtimeId.trim() && turn.outcome.requestId === turn.request &&
      turn.outcome.sessionId === s.nativeSessionId)
}

/** A cancellation receipt or history page can never replace the workspace. */
export function isPreviewSnapshot(value: unknown): value is PreviewSnapshot {
  return (
    typeof value === 'object' &&
    value !== null &&
    'agents' in value &&
    value.agents !== null && typeof value.agents === 'object' &&
    'sessions' in value && Array.isArray(value.sessions) &&
    value.sessions.every(s => s && typeof s.id === 'string' && Array.isArray(s.history) && validHistoryTail(s))
  )
}

/**
 * Decides what the cancel arm may commit.
 *
 * The host answers a cancel with a receipt (`queued`, `stopConfirmed`), never
 * with a workspace snapshot. Committing that receipt would empty the
 * workspace, so only a real snapshot may replace the committed one.
 */
export function resolveCancelReceipt(receipt: unknown, snapshot: unknown): PreviewSnapshot | null {
  // The receipt never replaces the committed snapshot, not even when it
  // happens to look like one. Only the re-read snapshot may.
  if (isPreviewSnapshot(receipt)) return null
  return isPreviewSnapshot(snapshot) ? snapshot : null
}

export const PREVIEW_STREAM_LABELS: Record<string, string> = {
  registered: '请求已登记',
  delta: '正在回复',
  usage: '正在回复',
  terminal: '收到原生终态，正在保存',
  committed: '已保存',
  cancelRegistered: '取消已登记，等待原生终态',
  unknown: 'UNKNOWN · 禁止重发',
  notSent: '未发送',
}

export const PREVIEW_BUSINESS_LABELS: Record<string, string> = {
  text: '文本回复',
  empty: '空回复',
  truncated: '回复截断',
  refused: '拒绝',
  cancelled: '已取消',
}

export const PREVIEW_NOTICE =
  '持久连接 Preview：打开工作台即自动初始化已配置且满足启动安全条件的 Agent，并保持连接至退出软件；切换 Agent 或会话不释放 Runtime。异常断线仅在无未决轮次、旧进程退出已确认时有限重连一次，绝不自动重发消息。不继承生产准入；权限请求一律拒绝；无 OS 沙箱或完整停止证明。AGY 使用官方 --gemini-dir、--app-data-dir 与 --include-default-customizations=false，不设置 GEMINI_HOME。额度读取保持禁用。'

export type ProviderStartCounts = {
  codex?: number
  dsh?: number
  antigravity?: number
  agyUsage?: number
  minimaxCode?: number
  cursorAgent?: number
  authFlow?: number
}

export const PROVIDER_START_CONTROLS = [
  { id: 'provider-starts-codex', label: 'Codex', key: 'codex' },
  { id: 'provider-starts-dsh', label: 'DSH', key: 'dsh' },
  { id: 'provider-starts-antigravity', label: 'AGY', key: 'antigravity' },
  { id: 'provider-starts-agy-usage', label: 'AGY Usage', key: 'agyUsage' },
  { id: 'provider-starts-minimax-code', label: 'MiniMax Code', key: 'minimaxCode' },
  { id: 'provider-starts-cursor-agent', label: 'Grok Build 旧版命令行（来源待核对）', key: 'cursorAgent' },
  { id: 'provider-starts-auth-flow', label: 'Auth Flow', key: 'authFlow' },
] as const

/** A missing or non-integer count stays visible as 缺失. Never substitute 0. */
export function providerStartAccessibleName(label: string, value: unknown): string {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return `${label} 启动次数 缺失`
  return `${label} 启动次数 ${value}`
}

export function previewModelLabel(option: Pick<PreviewModelOption, 'groupName' | 'name' | 'value'>): string {
  const name = option.name || option.value
  return option.groupName && option.groupName !== name ? `${option.groupName} · ${name}` : name
}

export function previewTurnStatus(turn: PreviewTurn): string {
  if (turn.state === 'completed' && turn.outcome) {
    const result = PREVIEW_BUSINESS_LABELS[turn.outcome.businessResult] ?? turn.outcome.businessResult
    const cancel = turn.cancelRegistered ? '取消已登记 · ' : ''
    const tool = turn.outcome.permissionRequested ? '已拒绝工具权限请求 · ' : ''
    return `${cancel}${tool}${result} · ${turn.outcome.stopReason} · 已保存`
  }
  if (turn.state === 'notSent') return '未发送 · 未扣额度'
  if (turn.reconciled) return 'UNKNOWN · 已人工核对（不代表成功或停止）'
  if (turn.state === 'unknown' || turn.state === 'pending') return 'UNKNOWN · 禁止重发'
  return turn.state
}

export function previewQuotaLabel(quota: PreviewQuota): string {
  switch (quota.status) {
    case 'ok': return '已采样（只读，非账单）'
    case 'notRead': return '未读取'
    case 'unknown': return 'UNKNOWN · 无已核验接口'
    case 'unavailable': return '不可用 / 无法解析'
    default: return quota.status
  }
}

export function previewQuotaBucketLabel(bucket: PreviewQuotaBucket): string {
  const parts = [bucket.group]
  if (bucket.bucketName) parts.push(bucket.bucketName)
  if (bucket.window) parts.push(bucket.window)
  return parts.join(' · ')
}

export function previewSessionStateLabel(session: PreviewSession): string {
  if (session.locked) return 'UNKNOWN 锁'
  if (session.open) return '已打开'
  if (session.present) return '待恢复'
  return '未在原生清单'
}

/** Maps host not-sent reasons to fixed, user-facing Chinese copy free of engineering tokens. */
export function previewNotSentUserCopy(rawReason: string | null | undefined): string {
  if (!rawReason) return '未发送，输入已保留。'
  if (rawReason.includes('本机会话记录') || rawReason.includes('本地 Preview 记录不可用')) {
    return '未发送，输入已保留。' + PREVIEW_STORAGE_NOTICE
  }
  if (rawReason.includes('分组额度') || rawReason.includes('额度查询') || rawReason.includes('未知 Antigravity 模型分组')) {
    return '未发送，输入已保留。当前无法核对所选模型的额度，请在额度中心刷新后再试。'
  }
  if (
    rawReason.includes('额度已耗尽') ||
    rawReason.includes('AI Credits') ||
    rawReason.includes('受限状态') ||
    rawReason.includes('额度分组')
  ) {
    return '未发送，输入已保留：当前所选模型分组额度已耗尽或受限，已阻止发送以免动用额外付费额度；请切换到仍有额度的模型分组。'
  }
  if (rawReason.includes('摘要已变化') || rawReason.includes('重新核验')) {
    return '未发送，输入已保留：本机程序版本或摘要已变化，请在「Agent 与账户」重新核验后再连接。'
  }
  if (rawReason.includes('permissionMode') || rawReason.includes('权限')) {
    return '未发送，输入已保留：未确认默认安全权限模式，不会自动放宽或重发。'
  }
  if (rawReason.includes('计费') || rawReason.includes('付费') || rawReason.includes('providerId') || rawReason.includes('订阅') || rawReason.includes('自定义')) {
    return '未发送，输入已保留：未确认订阅计费来源或当前模型不在订阅目录内，不会切到付费 API。'
  }
  if (rawReason.includes('过期')) {
    return '未发送，输入已保留：当前会话的权限或计费确认已过期，请重新核查后再发送。'
  }
  if (rawReason.includes('漂移') || rawReason.includes('不一致') || rawReason.includes('模型')) {
    return '未发送，输入已保留：实际模型或配置与预期不一致，不会自动切换或重发。'
  }
  return '未发送，输入已保留。'
}

export function previewSendGuard(snapshot: PreviewSnapshot, agent: PreviewAgent, session: PreviewSession | null, draft: string): string | null {
  const state = snapshot.agents[agent]
  if (!state.connected) return '请先连接该 Agent 的 Preview'
  if (state.blocked) return '连接已锁定，请断开并重新连接后再核对/恢复'
  if (state.sendBlockedReason) return state.sendBlockedReason
  if (!state.next) return '当前没有可用的请求身份，请刷新或重新连接'
  if (!session) return '请选择或新建一个会话'
  if (session.agent !== agent) return '会话不属于当前 Agent'
  if (session.locked) return '会话存在 UNKNOWN 轮次；请只读核对结果（不会重发）'
  if (!session.open) return '会话尚未打开；请恢复原会话或新建会话'
  if (!session.config) return '会话没有已验证的模型/强度选项'
  if (agent === 'dsh' && session.flashSelected === false) return '请在账户目录中选择已核验的 DeepSeek V4.1 Flash'
  if (!draft.trim()) return '请输入文本'
  if (new TextEncoder().encode(draft).length > 32768) return '文本超过 32768 字节上限'
  return null
}
