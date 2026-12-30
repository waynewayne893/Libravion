export type ExecutionProfileId =
  | 'chatOnly'
  | 'engineeringReadOnly'
  | 'controlledWorkspaceWrite'
  | 'controlledToolExecution'

export type CapabilityTier = 'live' | 'synthetic' | 'unadmitted'

export type HarnessProfileCapability = {
  profile: ExecutionProfileId
  available: boolean
}

export type HarnessCapabilities = {
  version: 1
  profiles: HarnessProfileCapability[]
  nativeApproval: boolean
  fileAccess: boolean
  tools: boolean
  engineeringDispatch: boolean
  cancelActiveTurn: boolean
  strictMediumVerified: boolean
}

export type HarnessCapabilityState =
  | { status: 'loading' }
  | { status: 'ready'; capabilities: HarnessCapabilities }
  | { status: 'blocked'; capabilities: null; reason: string }

export type ProfileCatalogEntry = {
  profile: ExecutionProfileId
  label: string
  tier: CapabilityTier
  tierLabel: string
  liveAvailable: boolean
  summary: string
  boundaryNote: string
}

export type WorkspaceBindingDraft = {
  projectId: number
  repository: string
  inputSha: string
  worktreeId: string
  rootPath: string
  cwdPath: string
  allowPaths: string[]
  denyPaths: string[]
  taskRef: string
  updatedAt: number
}

export type WorkspaceBindingValidation = {
  valid: boolean
  issues: string[]
  normalizedRoot: string
  normalizedCwd: string
  backendEnforced: false
  provenanceVerified: false
}

export type CancelTurnBinding = {
  runtimeId: string
  sessionId: number
  requestId: string
  threadId: string
  turnId: string
}

export type AdapterGateView = {
  executable: string | null
  warning: string | null
  blocked: boolean
}

export type SecurityGateRuntimeView = {
  phase: string
  process: {
    state: string
  }
  stopState: {
    stopUnknown: { active: boolean; reason: string } | null
  }
  unauthorizedToolDetected: boolean
}

export type GateNotice = {
  id: string
  severity: 'block' | 'warning'
  category: 'permission' | 'capability' | 'security'
  title: string
  detail: string
}

export const EXECUTION_PROFILE_ORDER: readonly ExecutionProfileId[] = [
  'chatOnly',
  'engineeringReadOnly',
  'controlledWorkspaceWrite',
  'controlledToolExecution',
]

const WORKSPACE_BINDINGS_STORAGE_KEY = 'libravion.workspaceBindings.v1'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProfileId(value: unknown): value is ExecutionProfileId {
  return (
    value === 'chatOnly' ||
    value === 'engineeringReadOnly' ||
    value === 'controlledWorkspaceWrite' ||
    value === 'controlledToolExecution'
  )
}

export function parseHarnessCapabilities(raw: unknown): HarnessCapabilityState {
  if (!isRecord(raw)) {
    return {
      status: 'blocked',
      capabilities: null,
      reason: '能力查询返回非对象载荷，已按 fail-closed 策略关闭连接入口。',
    }
  }
  if (raw.version !== 1) {
    return {
      status: 'blocked',
      capabilities: null,
      reason: `未知的 Harness 能力协议版本 (${String(raw.version)})，已关闭连接入口。`,
    }
  }
  if (!Array.isArray(raw.profiles)) {
    return {
      status: 'blocked',
      capabilities: null,
      reason: 'Harness 能力响应缺少 profiles 列表，已关闭连接入口。',
    }
  }

  const profileMap = new Map<ExecutionProfileId, boolean>()
  for (const item of raw.profiles) {
    if (!isRecord(item) || !isProfileId(item.profile) || typeof item.available !== 'boolean') {
      return {
        status: 'blocked',
        capabilities: null,
        reason: 'Harness 能力响应包含无效或未识别的 profile 条目，已关闭连接入口。',
      }
    }
    if (profileMap.has(item.profile)) {
      return {
        status: 'blocked',
        capabilities: null,
        reason: `Harness 能力响应包含重复的 profile (${item.profile})，已关闭连接入口。`,
      }
    }
    profileMap.set(item.profile, item.available)
  }

  for (const expected of EXECUTION_PROFILE_ORDER) {
    if (!profileMap.has(expected)) {
      return {
        status: 'blocked',
        capabilities: null,
        reason: `Harness 能力响应缺少必需配置 (${expected})，已关闭连接入口。`,
      }
    }
  }

  const flagNames = [
    'nativeApproval',
    'fileAccess',
    'tools',
    'engineeringDispatch',
    'cancelActiveTurn',
    'strictMediumVerified',
  ] as const

  for (const flag of flagNames) {
    if (typeof raw[flag] !== 'boolean') {
      return {
        status: 'blocked',
        capabilities: null,
        reason: `Harness 能力响应缺少布尔字段 ${flag}，已关闭连接入口。`,
      }
    }
  }

  const profiles: HarnessProfileCapability[] = EXECUTION_PROFILE_ORDER.map(profile => ({
    profile,
    available: profileMap.get(profile) === true,
  }))

  return {
    status: 'ready',
    capabilities: {
      version: 1,
      profiles,
      nativeApproval: raw.nativeApproval as boolean,
      fileAccess: raw.fileAccess as boolean,
      tools: raw.tools as boolean,
      engineeringDispatch: raw.engineeringDispatch as boolean,
      cancelActiveTurn: raw.cancelActiveTurn as boolean,
      strictMediumVerified: raw.strictMediumVerified as boolean,
    },
  }
}

export function isLiveChatAdmitted(capState: HarnessCapabilityState): boolean {
  if (capState.status !== 'ready') return false
  return capState.capabilities.profiles.some(
    entry => entry.profile === 'chatOnly' && entry.available === true,
  )
}

export function isProfileAdmittedForLive(
  capState: HarnessCapabilityState,
  profile: ExecutionProfileId,
): boolean {
  return profile === 'chatOnly' && isLiveChatAdmitted(capState)
}

export function profileLabel(profile: ExecutionProfileId): string {
  switch (profile) {
    case 'chatOnly':
      return 'Chat Only（纯文本对话）'
    case 'engineeringReadOnly':
      return 'Engineering Read-Only（只读工程夹具）'
    case 'controlledWorkspaceWrite':
      return 'Controlled Workspace Write（受控写入）'
    case 'controlledToolExecution':
      return 'Controlled Tool Execution（受控工具执行）'
  }
}

export function capabilityTierLabel(tier: CapabilityTier): string {
  switch (tier) {
    case 'live':
      return '真实可用 (Live)'
    case 'synthetic':
      return '仅合成测试 (Fixture) · 真实未准入'
    case 'unadmitted':
      return '未准入 (Unadmitted)'
  }
}

export function buildProfileCatalog(capState: HarnessCapabilityState): ProfileCatalogEntry[] {
  const availability = new Map<ExecutionProfileId, boolean>()
  if (capState.status === 'ready') {
    for (const p of capState.capabilities.profiles) {
      availability.set(p.profile, p.available)
    }
  }
  const chatLive = availability.get('chatOnly') === true

  return [
    {
      profile: 'chatOnly',
      label: profileLabel('chatOnly'),
      tier: chatLive ? 'live' : 'unadmitted',
      tierLabel: capabilityTierLabel(chatLive ? 'live' : 'unadmitted'),
      liveAvailable: chatLive,
      summary: '只读沙箱、禁止网络、禁止工具与原生审批，仅传输纯文本提示词与回复。',
      boundaryNote: chatLive
        ? '当前真实环境唯一已准入模式；连接与发送仍需通过现有原生门禁。'
        : '能力查询未通过或 chatOnly 未就绪，真实连接入口已关闭。',
    },
    {
      profile: 'engineeringReadOnly',
      label: profileLabel('engineeringReadOnly'),
      tier: 'synthetic',
      tierLabel: capabilityTierLabel('synthetic'),
      liveAvailable: false,
      summary: '单文件只读权限审批与固定工作树句柄读取（≤ 64 KiB），目前仅在 Windows 离线合成测试驱动中运行。',
      boundaryNote: '真实环境 available=false：无真人认证、无真实仓库来源核验、无持久化授权账本，不得用于真实模型调用。',
    },
    {
      profile: 'controlledWorkspaceWrite',
      label: profileLabel('controlledWorkspaceWrite'),
      tier: 'unadmitted',
      tierLabel: capabilityTierLabel('unadmitted'),
      liveAvailable: false,
      summary: '受控工作区文件修改能力占位；当前宿主未实现且未准入。',
      boundaryNote: 'available=false：后端严格拒绝所有 fileChange 请求并中止轮次。',
    },
    {
      profile: 'controlledToolExecution',
      label: profileLabel('controlledToolExecution'),
      tier: 'unadmitted',
      tierLabel: capabilityTierLabel('unadmitted'),
      liveAvailable: false,
      summary: '受控命令与外部工具执行能力占位；当前宿主未实现且未准入。',
      boundaryNote: 'available=false：后端严格拒绝所有 commandExecution / tool 请求并中止轮次。',
    },
  ]
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isSafePathSegment(segment: string): boolean {
  if (!segment || segment === '.' || segment === '..') return false
  if (segment.endsWith('.') || segment.endsWith(' ')) return false
  if (/[:*?"<>|]/.test(segment)) return false
  if (segment.toLowerCase() === '.git') return false
  if (hasControlChar(segment)) return false
  return true
}

export function isSafeRelativePath(pathStr: string): boolean {
  const trimmed = pathStr.trim()
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('\\')) return false
  const parts = trimmed.split(/[\\/]/)
  return parts.length > 0 && parts.every(isSafePathSegment)
}

export function normalizeWindowsPath(pathStr: string): string {
  const replaced = pathStr.trim().replace(/\//g, '\\')
  if (/^[A-Za-z]:\\$/.test(replaced)) return replaced
  return replaced.replace(/\\+$/, '')
}

export function isWindowsDriveRootPath(pathStr: string): boolean {
  const normalized = normalizeWindowsPath(pathStr)
  if (!/^[A-Za-z]:\\/.test(normalized)) return false
  if (normalized.startsWith('\\\\')) return false
  const rest = normalized.slice(3)
  if (!rest) return false
  const segments = rest.split('\\')
  return segments.length > 0 && segments.every(isSafePathSegment)
}

export function parsePathListInput(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map(item => item.trim())
    .filter(Boolean)
}

// This is only a local declaration. It is never a filesystem capability or
// evidence that a directory exists. A Mac path never reaches the Win32 guard.
export type DeclarationPlatform = 'windows' | 'macos'

function macRoot(path: string) {
  return path.endsWith('/') && path !== '/' ? path.slice(0, -1) : path
}

function validMacRoot(path: string) {
  if (!path.startsWith('/') || path.includes('\\') || hasControlChar(path)) return false
  const parts = path.slice(1).split('/')
  return parts.length > 1 && parts.every(isSafePathSegment)
}

export function validateWorkspaceBinding(
  draft: WorkspaceBindingDraft, platform: DeclarationPlatform = 'windows',
): WorkspaceBindingValidation {
  const issues: string[] = []
  const repo = draft.repository.trim()
  const sha = draft.inputSha.trim()
  const worktree = draft.worktreeId.trim()
  const mac = platform === 'macos'
  const normalize = mac ? macRoot : normalizeWindowsPath
  const normalizedRoot = normalize(draft.rootPath)
  const normalizedCwd = normalize(draft.cwdPath)

  if (!repo) {
    issues.push('仓库声明（repository）不能为空，例如 owner/repo。')
  }
  if (!/^[0-9a-fA-F]{40}$/.test(sha)) {
    issues.push('输入基线 Commit SHA 必须为完整 40 位十六进制字符串。')
  }
  if (!worktree) {
    issues.push('工作树标识（worktree）不能为空。')
  }
  if (mac && !validMacRoot(normalizedRoot)) {
    issues.push('请填写独立工作树的绝对路径，不能含 .git、父目录跳转或控制字符。')
  } else if (!mac && !isWindowsDriveRootPath(normalizedRoot)) {
    issues.push('工作树根目录必须是本机盘符下的独立子目录（如 D:\\Libravion\\worktrees\\...），且不含 .git / 重解析危险段或控制字符。')
  }
  if (!normalizedCwd) {
    issues.push('运行 cwd 不能为空，且必须严格等于工作树根目录。')
  } else if (normalizedRoot && normalizedCwd !== normalizedRoot) {
    issues.push('运行 cwd 必须严格等于工作树根目录（workspace_guard.rs 约束 cwd == root）。')
  }
  const validRelative = (p: string) => isSafeRelativePath(p) && (!mac || (!p.includes('\\') && !hasControlChar(p)))
  if (draft.allowPaths.length === 0) {
    issues.push('至少配置一条允许只读范围（allow 相对路径）。')
  } else {
    for (const p of draft.allowPaths) {
      if (!validRelative(p)) {
        issues.push(`allow 路径不合法：${p}`)
      }
    }
  }
  for (const p of draft.denyPaths) {
    if (!validRelative(p)) {
      issues.push(`deny 路径不合法：${p}`)
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    normalizedRoot,
    normalizedCwd,
    backendEnforced: false,
    provenanceVerified: false,
  }
}

export function createEmptyWorkspaceBinding(projectId: number): WorkspaceBindingDraft {
  return {
    projectId,
    repository: '',
    inputSha: '',
    worktreeId: '',
    rootPath: '',
    cwdPath: '',
    allowPaths: ['src'],
    denyPaths: ['src/private'],
    taskRef: '',
    updatedAt: Date.now(),
  }
}

export function loadWorkspaceBindings(): Record<number, WorkspaceBindingDraft> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(WORKSPACE_BINDINGS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return {}
    const result: Record<number, WorkspaceBindingDraft> = {}
    for (const [key, value] of Object.entries(parsed)) {
      const id = Number(key)
      if (!Number.isSafeInteger(id) || id <= 0 || !isRecord(value)) continue
      if (
        typeof value.repository !== 'string' ||
        typeof value.inputSha !== 'string' ||
        typeof value.worktreeId !== 'string' ||
        typeof value.rootPath !== 'string' ||
        typeof value.cwdPath !== 'string' ||
        !Array.isArray(value.allowPaths) ||
        !Array.isArray(value.denyPaths)
      ) {
        continue
      }
      result[id] = {
        projectId: id,
        repository: value.repository,
        inputSha: value.inputSha,
        worktreeId: value.worktreeId,
        rootPath: value.rootPath,
        cwdPath: value.cwdPath,
        allowPaths: value.allowPaths.filter((p): p is string => typeof p === 'string'),
        denyPaths: value.denyPaths.filter((p): p is string => typeof p === 'string'),
        taskRef: typeof value.taskRef === 'string' ? value.taskRef : '',
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
      }
    }
    return result
  } catch {
    return {}
  }
}

export function saveWorkspaceBinding(
  existing: Record<number, WorkspaceBindingDraft>,
  binding: WorkspaceBindingDraft,
): Record<number, WorkspaceBindingDraft> {
  const next = { ...existing, [binding.projectId]: binding }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(WORKSPACE_BINDINGS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota / private mode failures without blocking UI state.
    }
  }
  return next
}

export function removeWorkspaceBinding(
  existing: Record<number, WorkspaceBindingDraft>,
  projectId: number,
): Record<number, WorkspaceBindingDraft> {
  const next = { ...existing }
  delete next[projectId]
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(WORKSPACE_BINDINGS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage errors.
    }
  }
  return next
}

export function isValidCancelBinding(binding: CancelTurnBinding | null | undefined): binding is CancelTurnBinding {
  if (!binding) return false
  return (
    binding.runtimeId.trim().length > 0 &&
    Number.isSafeInteger(binding.sessionId) &&
    binding.sessionId > 0 &&
    binding.requestId.trim().length > 0 &&
    binding.threadId.trim().length > 0 &&
    binding.turnId.trim().length > 0
  )
}

export function cancelBindingKey(binding: CancelTurnBinding): string {
  return `${binding.runtimeId}:${binding.sessionId}:${binding.requestId}:${binding.threadId}:${binding.turnId}`
}

export function canRequestCancel(params: {
  capState: HarnessCapabilityState
  runtimeId: string
  activeBinding: CancelTurnBinding | null
  turnActive: boolean
  sentCancelKey: string | null
}): boolean {
  if (params.capState.status !== 'ready' || !params.capState.capabilities.cancelActiveTurn) {
    return false
  }
  if (!params.turnActive || !isValidCancelBinding(params.activeBinding)) {
    return false
  }
  if (!params.runtimeId || params.runtimeId !== params.activeBinding.runtimeId) {
    return false
  }
  return params.sentCancelKey !== cancelBindingKey(params.activeBinding)
}

export function evaluateSecurityGates(params: {
  capState: HarnessCapabilityState
  selectedProfile: ExecutionProfileId
  adapter: AdapterGateView | undefined
  runtime: SecurityGateRuntimeView
}): GateNotice[] {
  const notices: GateNotice[] = []
  const { capState, selectedProfile, adapter, runtime } = params

  if (capState.status === 'loading') {
    notices.push({
      id: 'cap-loading',
      severity: 'warning',
      category: 'security',
      title: '正在确认运行环境',
      detail: '还没拿到运行环境的确认结果，连接与发送入口保持锁定。',
    })
  } else if (capState.status === 'blocked') {
    notices.push({
      id: 'cap-blocked',
      severity: 'block',
      category: 'security',
      title: '运行环境检查没有通过（已关闭入口）',
      detail: '运行环境检查没有通过，连接与发送入口保持锁定。',
    })
  } else {
    if (!isLiveChatAdmitted(capState)) {
      notices.push({
        id: 'chat-unadmitted',
        severity: 'block',
        category: 'capability',
        title: 'Chat Only（纯文本对话）还没有准入',
        detail: '当前环境还没有开放真实连接入口。',
      })
    }
    if (!capState.capabilities.strictMediumVerified) {
      notices.push({
        id: 'strict-medium-unverified',
        severity: 'warning',
        category: 'security',
        title: '更严格的运行模式还没有独立验证',
        detail: '请在普通目录中运行，不要放宽 .codex 目录权限，也不要用模拟审批绕过限制。',
      })
    }
  }

  if (selectedProfile !== 'chatOnly') {
    const tierNote =
      selectedProfile === 'engineeringReadOnly'
        ? '这个模式目前只能在 Windows 的离线测试环境里用，真实环境不能读工程文件，也不能派发任务。'
        : '这个模式在真实环境里还不能用。'
    notices.push({
      id: 'profile-unadmitted',
      severity: 'block',
      category: 'capability',
      title: `当前配置「${profileLabel(selectedProfile)}」未准入真实环境`,
      detail: `${tierNote} 真实环境目前只允许纯文本对话，发送入口已拦下。`,
    })
  }

  if (adapter?.blocked) {
    notices.push({
      id: 'adapter-blocked',
      severity: 'block',
      category: 'permission',
      title: '本地运行权限没有通过，连接被拦下',
      detail: adapter.warning ?? '本地运行环境的访问检查没有通过。',
    })
  } else if (adapter?.warning) {
    notices.push({
      id: 'adapter-warning',
      severity: 'warning',
      category: 'permission',
      title: '运行环境权限提示',
      detail: adapter.warning,
    })
  } else if (adapter && !adapter.executable) {
    notices.push({
      id: 'adapter-missing-exe',
      severity: 'block',
      category: 'permission',
      title: '没有找到可用的 Codex 程序',
      detail: '请确认桌面内置程序的位置，或 LIBRAVION_CODEX_EXE 的绝对路径，然后重启。',
    })
  }

  if (runtime.phase === 'process_unknown' || runtime.process.state === 'unknown') {
    notices.push({
      id: 'process-unknown',
      severity: 'block',
      category: 'security',
      title: '还没确认后台任务是否已结束（禁止重联）',
      detail: '运行的任务是否已经结束还没有证实，系统先保留连接；请复核后台任务退出后再继续。',
    })
  }

  if (runtime.stopState.stopUnknown?.active) {
    notices.push({
      id: 'stop-unknown',
      severity: 'block',
      category: 'security',
      title: '取消操作的结果还不确定',
      detail: runtime.stopState.stopUnknown.reason,
    })
  }

  if (runtime.unauthorizedToolDetected) {
    notices.push({
      id: 'unauthorized-tool',
      severity: 'block',
      category: 'security',
      title: '检测到未经允许的工具活动',
      detail: '真实环境不允许工具和文件改动，这次请求已经被拦下并停止；请先核对记录再继续。',
    })
  }

  return notices
}
