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

export function validateWorkspaceBinding(draft: WorkspaceBindingDraft): WorkspaceBindingValidation {
  const issues: string[] = []
  const repo = draft.repository.trim()
  const sha = draft.inputSha.trim()
  const worktree = draft.worktreeId.trim()
  const normalizedRoot = normalizeWindowsPath(draft.rootPath)
  const normalizedCwd = normalizeWindowsPath(draft.cwdPath)

  if (!repo) {
    issues.push('仓库声明（repository）不能为空，例如 owner/repo。')
  }
  if (!/^[0-9a-fA-F]{40}$/.test(sha)) {
    issues.push('输入基线 Commit SHA 必须为完整 40 位十六进制字符串。')
  }
  if (!worktree) {
    issues.push('工作树标识（worktree）不能为空。')
  }
  if (!isWindowsDriveRootPath(normalizedRoot)) {
    issues.push('工作树根目录必须是本机盘符下的独立子目录（如 D:\\Libravion\\worktrees\\...），且不含 .git / 重解析危险段或控制字符。')
  }
  if (!normalizedCwd) {
    issues.push('运行 cwd 不能为空，且必须严格等于工作树根目录。')
  } else if (normalizedRoot && normalizedCwd !== normalizedRoot) {
    issues.push('运行 cwd 必须严格等于工作树根目录（workspace_guard.rs 约束 cwd == root）。')
  }
  if (draft.allowPaths.length === 0) {
    issues.push('至少配置一条允许只读范围（allow 相对路径）。')
  } else {
    for (const p of draft.allowPaths) {
      if (!isSafeRelativePath(p)) {
        issues.push(`allow 路径不合法：${p}`)
      }
    }
  }
  for (const p of draft.denyPaths) {
    if (!isSafeRelativePath(p)) {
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
      title: '正在核验 Harness 能力契约',
      detail: '尚未取得 harness_capabilities v1 响应，连接与发送入口保持锁定。',
    })
  } else if (capState.status === 'blocked') {
    notices.push({
      id: 'cap-blocked',
      severity: 'block',
      category: 'security',
      title: 'Harness 能力校验失败（已关闭入口）',
      detail: capState.reason,
    })
  } else {
    if (!isLiveChatAdmitted(capState)) {
      notices.push({
        id: 'chat-unadmitted',
        severity: 'block',
        category: 'capability',
        title: 'Chat Only 能力未准入',
        detail: 'harness_capabilities 未声明 chatOnly.available=true，真实连接入口已禁用。',
      })
    }
    if (!capState.capabilities.strictMediumVerified) {
      notices.push({
        id: 'strict-medium-unverified',
        severity: 'warning',
        category: 'security',
        title: '严格 Medium IL 尚未独立验证',
        detail: 'strictMediumVerified=false：请在普通完整性独立目录中运行，严禁放宽 .codex 目录权限或依赖模拟审批绕过门禁。',
      })
    }
  }

  if (selectedProfile !== 'chatOnly') {
    const tierNote =
      selectedProfile === 'engineeringReadOnly'
        ? '仅支持 Windows 离线合成测试夹具（available=false），真实环境禁止工程文件读取与派发。'
        : '该执行配置在真实环境与后端均未准入（available=false）。'
    notices.push({
      id: 'profile-unadmitted',
      severity: 'block',
      category: 'capability',
      title: `当前配置「${profileLabel(selectedProfile)}」未准入真实环境`,
      detail: `${tierNote} 真实环境继续仅允许 Chat Only，发送入口已阻止。`,
    })
  }

  if (adapter?.blocked) {
    notices.push({
      id: 'adapter-blocked',
      severity: 'block',
      category: 'permission',
      title: '本地运行权限门禁阻断连接',
      detail: adapter.warning ?? '进程完整性或 installation_id 访问检查未通过。',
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
      title: '未找到可用的 Codex Runtime 程序',
      detail: '请确认桌面内置 CLI 或 LIBRAVION_CODEX_EXE 绝对路径后重启。',
    })
  }

  if (runtime.phase === 'process_unknown' || runtime.process.state === 'unknown') {
    notices.push({
      id: 'process-unknown',
      severity: 'block',
      category: 'security',
      title: '子进程树退出未确认（禁止重连）',
      detail: 'Windows Job 活动计数或根进程退出尚未证实，宿主保留连接所有权；请复核子进程退出。',
    })
  }

  if (runtime.stopState.stopUnknown?.active) {
    notices.push({
      id: 'stop-unknown',
      severity: 'block',
      category: 'security',
      title: '取消停止状态未知（Stop Unknown）',
      detail: runtime.stopState.stopUnknown.reason,
    })
  }

  if (runtime.unauthorizedToolDetected) {
    notices.push({
      id: 'unauthorized-tool',
      severity: 'block',
      category: 'security',
      title: '检测到未授权原生工具活动（authorized=false）',
      detail: '真实环境禁止工具与文件修改，宿主已按安全门禁拒绝并中止轮次；请核对原生记录后谨慎处理。',
    })
  }

  return notices
}
