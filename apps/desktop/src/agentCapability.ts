// Alpha.2 capability-driven contract (LIBRAVION-UX-001 §4.1).
//
// Every Agent / model / thinking control in the Composer, the session header and
// the Agent status strip is rendered from the manifests built here. No view is
// allowed to branch on a vendor name: a control exists because a manifest
// declares the capability, and disappears when it does not.

import { antigravityWindows } from './antigravityQuota.ts'
import { VENDOR_ACP_CANDIDATES } from './vendorAcpCandidate.ts'
import { grokRuntimeVerified, type ProductAgent, type AcpProduct } from './productAgents.ts'
import { GROK_IDENTITY_UNKNOWN } from './agentAccountModel.ts'
import { AGENT_STATUS_WORDS } from './agentStatusWords.ts'
import type { ModelSpec } from './models'
import type { HarnessCapabilityState } from './harness'
import type { PreviewAgentState, PreviewCatalog, PreviewSnapshot } from './nativePreviewModel'

export type AgentId = ProductAgent

/** The agents that are driven by the local multi-agent host. */
export type HostAgentId = AcpProduct

export type AgentAvailability = 'ready' | 'disconnected' | 'blocked_by_gate'

export type ThinkingLevel = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type ThinkingOption = {
  /** Canonical level used by the UI. `null` when the backend value is unknown. */
  level: ThinkingLevel | null
  /** Exact value the adapter expects on the wire. */
  value: string
  label: string
}

export type CapabilityModel = {
  id: string
  label: string
  supportsThinkingEffort: boolean
  thinkingLevels: ThinkingLevel[]
  defaultThinkingLevel?: ThinkingLevel
  defaultThinkingValue?: string
  effortOptions: ThinkingOption[]
}

export type AgentCapabilityManifest = {
  agentId: AgentId
  displayName: string
  badgeCode: string
  availability: AgentAvailability
  connecting?: boolean
  blockReasonUserCopy?: string
  executionScope: 'local' | 'cloud'
  models: CapabilityModel[]
  capabilities: {
    plainTextChat: boolean
    attachments: boolean
    workspaceWriteAdmitted: boolean
    cloudRelayAdmitted: boolean
    autoDispatchAdmitted: boolean
    quotaReporting: 'known' | 'unknown' | 'disabled_by_gate'
  }
}

export const AGENT_DISPLAY_NAMES: Record<AgentId, string> = {
  codex: 'Codex',
  'deepseek-harness': 'DeepSeek Harness',
  antigravity: 'Antigravity',
  'minimax-code': VENDOR_ACP_CANDIDATES['minimax-code'].label,
  'grok-build': VENDOR_ACP_CANDIDATES['cursor-agent'].label,
}

export const AGENT_BADGE_CODES: Record<AgentId, string> = {
  codex: 'CX',
  'deepseek-harness': 'DS',
  antigravity: 'AG',
  'minimax-code': 'MM',
  'grok-build': 'GB',
}

export const THINKING_LEVEL_LABELS: Record<ThinkingLevel, string> = {
  none: '无',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
}

/**
 * Maps a backend reasoning-effort value onto the canonical levels the
 * Alpha.2 UI renders. Checks `none`/`off` and `xhigh`/`extra` before `high`
 * so `xhigh` never collides with `high`. Keeps `default` and unknown values as
 * `null` so the UI preserves the raw label instead of silently colliding.
 */
export function normalizeThinkingLevel(raw: string): ThinkingLevel | null {
  const value = raw.trim().toLowerCase()
  if (!value || value === 'default') return null
  if (value === 'none' || value === 'off' || value.includes('no_think')) return 'none'
  if (value.includes('xhigh') || value.includes('extra')) return 'xhigh'
  if (value.includes('max') || value.includes('ultra')) return 'max'
  if (value.includes('high')) return 'high'
  if (value.includes('medium') || value.includes('balanced') || value.includes('mid')) return 'medium'
  if (value.includes('minimal') || value.includes('min') || value.includes('low')) return 'low'
  return null
}

function thinkingOption(value: string, label?: string): ThinkingOption {
  const level = normalizeThinkingLevel(value)
  return {
    level,
    value,
    label: label && label.trim() ? label.trim() : level ? THINKING_LEVEL_LABELS[level] : value,
  }
}

function orderLevels(levels: ThinkingLevel[]): ThinkingLevel[] {
  const order: ThinkingLevel[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max']
  return order.filter(level => levels.includes(level))
}

export function isAgentSelectable(manifest: AgentCapabilityManifest): boolean {
  return manifest.availability !== 'blocked_by_gate'
}

/** A connection entry can remain visible while it cannot own a new draft.
 * Some ACP hosts choose the model when a session opens. Codex needs a
 * confirmed catalog and, on the Mac, the current account preflight. */
export function composerUnavailable(manifest: AgentCapabilityManifest | undefined, codexAccountRequired = false): string {
  if (!manifest) return '请选择可用的 Agent。'
  if (manifest.availability !== 'ready' || manifest.connecting) {
    return manifest.connecting ? AGENT_STATUS_WORDS.connecting
      : presentAgentStatus(manifest).reason ?? AGENT_STATUS_WORDS.disconnected
  }
  if (!manifest.capabilities.plainTextChat) return '此连接暂不支持对话。'
  if (manifest.agentId === 'codex') {
    if (codexAccountRequired) return '请先核对 Codex 账号与额度。'
    if (manifest.models.length === 0) return '尚未获得可用模型。'
  } else if (!isPreviewHostAgent(manifest.agentId)) return '此连接暂不支持对话。'
  return ''
}

export function presentAgentStatus(manifest: AgentCapabilityManifest) {
  if (manifest.availability === 'blocked_by_gate') return {
    label: AGENT_STATUS_WORDS.unavailable, connection: AGENT_STATUS_WORDS.unavailable, tone: 'is-blocked',
    reason: manifest.blockReasonUserCopy ?? '该 Agent 当前不可用。',
  } as const
  // `ready` means admitted and connected, so this agent can take a message.
  // The connection row still reports the pipe, not the chat gate.
  if (manifest.availability === 'ready') {
    return {
      label: AGENT_STATUS_WORDS.chatReady, connection: AGENT_STATUS_WORDS.connected,
      tone: 'is-ready', reason: null,
    } as const
  }
  return {
    label: manifest.connecting ? AGENT_STATUS_WORDS.connecting : AGENT_STATUS_WORDS.disconnected,
    connection: manifest.connecting ? AGENT_STATUS_WORDS.connecting : AGENT_STATUS_WORDS.disconnected,
    tone: 'is-idle', reason: null,
  } as const
}

export function findModel(
  manifest: AgentCapabilityManifest | undefined,
  modelId: string | null | undefined,
): CapabilityModel | undefined {
  if (!manifest || !modelId) return undefined
  return manifest.models.find(model => model.id === modelId)
}

/** Returns the first model that still accepts the given thinking level. */
export function defaultModelFor(manifest: AgentCapabilityManifest): CapabilityModel | undefined {
  return manifest.models[0]
}

export function defaultThinkingFor(model: CapabilityModel | undefined): string {
  if (!model || !model.supportsThinkingEffort) return ''
  if (model.effortOptions.some(option => option.value === model.defaultThinkingValue)) {
    return model.defaultThinkingValue ?? ''
  }
  const preferred = model.defaultThinkingLevel
  if (preferred) {
    const match = model.effortOptions.find(option => option.level === preferred)
    if (match) return match.value
  }
  return model.effortOptions[0]?.value ?? ''
}

export function thinkingValueValid(model: CapabilityModel, value: string): boolean {
  if (!model.supportsThinkingEffort) return true
  return model.effortOptions.some(option => option.value === value)
}

/**
 * Keeps a controlled model/thinking pair valid while a backend catalog is
 * loading, refreshed or replaced. Unknown option values are kept untouched as
 * long as they are still offered by the current model.
 */
export function reconcileCapabilitySelection(
  manifest: AgentCapabilityManifest | undefined,
  modelId: string,
  thinking: string,
): { modelId: string; thinking: string } {
  const models = manifest?.models ?? []
  if (models.length === 0) return { modelId: '', thinking: '' }
  const model = findModel(manifest, modelId) ?? models[0]
  if (!model) return { modelId: '', thinking: '' }
  return {
    modelId: model.id,
    thinking: model.supportsThinkingEffort && model.effortOptions.some(option => option.value === thinking)
      ? thinking
      : defaultThinkingFor(model),
  }
}

export function isModelSelectionValid(
  manifest: AgentCapabilityManifest | undefined,
  modelId: string,
  thinking: string,
): boolean {
  const models = manifest?.models ?? []
  if (models.length === 0) return true
  const model = findModel(manifest, modelId)
  return Boolean(model && thinkingValueValid(model, thinking))
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

export type CodexManifestInput = {
  models: readonly ModelSpec[]
  capabilityState: HarnessCapabilityState
  adapterBlocked: boolean
  adapterWarning: string | null
  connected: boolean
}

export function buildCodexManifest(input: CodexManifestInput): AgentCapabilityManifest {
  const models: CapabilityModel[] = input.models.map(spec => {
    const supports = spec.reasoningCapability === 'supported'
    const effortOptions = supports
      ? spec.supportedReasoningEfforts.map(option => thinkingOption(option.value, option.description))
      : []
    const levels = orderLevels(
      effortOptions.map(option => option.level).filter((level): level is ThinkingLevel => level !== null),
    )
    const defaultLevel = normalizeThinkingLevel(spec.defaultReasoningEffort ?? '')
    const model: CapabilityModel = {
      id: spec.model,
      label: spec.displayName === spec.model ? spec.model : spec.displayName,
      supportsThinkingEffort: supports,
      thinkingLevels: levels,
      effortOptions,
    }
    if (defaultLevel && levels.includes(defaultLevel)) model.defaultThinkingLevel = defaultLevel
    return model
  })

  const admitted =
    input.capabilityState.status === 'ready' &&
    input.capabilityState.capabilities.profiles.some(
      entry => entry.profile === 'chatOnly' && entry.available,
    )

  const manifest: AgentCapabilityManifest = {
    agentId: 'codex',
    displayName: AGENT_DISPLAY_NAMES.codex,
    badgeCode: AGENT_BADGE_CODES.codex,
    availability: !admitted || input.adapterBlocked
      ? 'blocked_by_gate'
      : input.connected
        ? 'ready'
        : 'disconnected',
    executionScope: 'local',
    models,
    capabilities: {
      plainTextChat: admitted && !input.adapterBlocked,
      attachments: false,
      workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false,
      autoDispatchAdmitted: false,
      quotaReporting: 'unknown',
    },
  }
  if (!admitted) {
    manifest.blockReasonUserCopy =
      input.capabilityState.status === 'blocked'
        ? '本地能力校验未通过，Codex 连接入口已关闭。'
        : '当前本地环境未准入纯文本对话，Codex 连接入口已关闭。'
  } else if (input.adapterBlocked) {
    // The host warning may name integrity levels. The default interface keeps a
    // fixed user copy; the raw warning stays in developer diagnostics.
    manifest.blockReasonUserCopy = '本地运行环境权限校验未通过，Codex 连接入口已关闭。'
  }
  return manifest
}

// ---------------------------------------------------------------------------
// DeepSeek Harness
// ---------------------------------------------------------------------------

export type DshManifestInput = {
  state: PreviewAgentState | undefined
  catalog: PreviewCatalog | null | undefined
  installedVersion: string | null
}

/** The isolation view the host reports for the Antigravity CLI. */
export type AgyIsolationView = {
  safe?: boolean
  proven?: boolean
  quotaAllowed?: boolean
  blockedReason?: string | null
  verifiedCliVersion?: string
}

export type AgyManifestInput = {
  state: PreviewAgentState | undefined
  catalog: PreviewCatalog | null | undefined
  isolation: AgyIsolationView | null | undefined
  /** Optional native auth status when checked explicitly by the user. */
  authStatus?: string | null
}

export type MinimaxManifestInput = {
  state: PreviewAgentState | undefined
  catalog: PreviewCatalog | null | undefined
  authStatus?: string | null
}

export type GrokManifestInput = {
  state: PreviewAgentState | undefined
  catalog: PreviewCatalog | null | undefined
  authStatus?: string | null
}

/** Builds the model and thinking level list from a host catalog. */
function modelsFromCatalog(catalog: PreviewCatalog | null | undefined): CapabilityModel[] {
  const supports = Boolean(catalog?.effortConfigId) && (catalog?.efforts.length ?? 0) > 0
  const effortOptions = supports
    ? (catalog?.efforts ?? []).map(effort => thinkingOption(effort.value, effort.name))
    : []
  const levels = orderLevels(
    effortOptions.map(option => option.level).filter((level): level is ThinkingLevel => level !== null),
  )
  return (catalog?.models ?? []).map(option => {
    const model: CapabilityModel = {
      id: option.value,
      label: option.name || option.value,
      supportsThinkingEffort: supports,
      thinkingLevels: levels,
      effortOptions,
    }
    if (option.value === catalog?.currentModel && catalog?.currentEffort) {
      model.defaultThinkingValue = catalog.currentEffort
      const current = normalizeThinkingLevel(catalog.currentEffort)
      if (current && levels.includes(current)) model.defaultThinkingLevel = current
    }
    return model
  })
}

export function buildDshManifest(input: DshManifestInput): AgentCapabilityManifest {
  const state = input.state
  const catalog = input.catalog
  const models = modelsFromCatalog(catalog)

  const notDiscovered = !state && !input.installedVersion
  const blocked = state?.blocked === true || notDiscovered || Boolean(state?.sendBlockedReason)
  const connected = state?.connected === true
  const manifest: AgentCapabilityManifest = {
    agentId: 'deepseek-harness',
    displayName: AGENT_DISPLAY_NAMES['deepseek-harness'],
    badgeCode: AGENT_BADGE_CODES['deepseek-harness'],
    availability: blocked ? 'blocked_by_gate' : connected ? 'ready' : 'disconnected',
    connecting: state?.connecting === true,
    executionScope: 'local',
    models,
    capabilities: {
      plainTextChat: !blocked,
      attachments: false,
      workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false,
      autoDispatchAdmitted: false,
      quotaReporting: 'unknown',
    },
  }
  if (blocked) {
    // The host reason may name the protocol and its internal states. The default
    // interface must stay free of engineering identifiers, so the user copy is
    // fixed here and the raw reason is only shown in developer diagnostics.
    manifest.blockReasonUserCopy = state?.sendBlockedReason || (notDiscovered ? '尚未发现本机 DeepSeek Harness。' : DSH_BLOCK_REASON)
  }
  return manifest
}

// ---------------------------------------------------------------------------
// Antigravity
// ---------------------------------------------------------------------------

export const DSH_BLOCK_REASON =
  'DeepSeek Harness 连接已锁定，需断开并重新连接后才能继续；本次对话不会自动重发。'

export const AGY_BLOCK_REASON =
  'Antigravity 的独立目录隔离尚未通过安全验证，当前无法启用，也不影响 Codex 与 DeepSeek Harness 使用。'

/**
 * Antigravity follows the same capability contract as the other agents. The
 * isolation decision belongs to the host: `safe` means the isolated launch was
 * audited, `connected` means the verified CLI answered the handshake. Only
 * an opted-in connection with a matching sample can report a measured quota.
 */
export function buildAgyManifest(input: AgyManifestInput): AgentCapabilityManifest {
  const isolation = input.isolation
  const safe = isolation?.safe === true
  const hostBlocked = input.state?.blocked === true || input.state?.safeToStart === false ||
    input.state?.connecting === true || Boolean(input.state?.sendBlockedReason)
  const connected = input.state?.connected === true
  const signedOut = input.authStatus === 'signedOut' || input.state?.authState === 'needsLogin'
  const hasLiveQuota = safe && !signedOut && isolation.quotaAllowed === true &&
    antigravityWindows(input.state) !== null
  const manifest: AgentCapabilityManifest = {
    agentId: 'antigravity',
    displayName: AGENT_DISPLAY_NAMES.antigravity,
    badgeCode: AGENT_BADGE_CODES.antigravity,
    availability: !safe || hostBlocked || signedOut ? 'blocked_by_gate' : connected ? 'ready' : 'disconnected',
    connecting: input.state?.connecting === true,
    executionScope: 'local',
    models: safe && !signedOut ? modelsFromCatalog(input.catalog) : [],
    capabilities: {
      plainTextChat: safe && !hostBlocked && !signedOut && connected,
      attachments: false,
      workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false,
      autoDispatchAdmitted: false,
      quotaReporting: hasLiveQuota ? 'known' : 'disabled_by_gate',
    },
  }
  if (!safe) {
    // The host reason may name the environment switch that gates the agent. The
    // default interface must stay free of engineering identifiers, so the user
    // copy is fixed here and the raw reason is only shown in developer
    // diagnostics.
    manifest.blockReasonUserCopy = AGY_BLOCK_REASON
  } else if (signedOut) {
    manifest.blockReasonUserCopy = 'Antigravity 尚未登录账号，请先在「设置 › Agent 与账户」使用 Google 登录。'
  } else if (input.state?.sendBlockedReason) {
    manifest.blockReasonUserCopy = 'Antigravity 当前发送受限，请先核对订阅与连接。'
  } else if (hostBlocked) {
    manifest.blockReasonUserCopy = 'Antigravity 当前无法连接，请在诊断页核对运行状态。'
  }
  return manifest
}

export function buildMinimaxManifest(input: MinimaxManifestInput): AgentCapabilityManifest {
  const state = input.state
  const install = (state?.install ?? {}) as { available?: boolean }
  const available = install.available === true
  const gateClosed = state?.safeToStart === false
  const hostBlocked = state?.blocked === true
  const signedOut = input.authStatus === 'signedOut' || state?.authState === 'needsLogin'
  const connected = state?.connected === true
  const blocked = gateClosed || !available || hostBlocked || signedOut || Boolean(state?.sendBlockedReason)
  const manifest: AgentCapabilityManifest = {
    agentId: 'minimax-code',
    displayName: AGENT_DISPLAY_NAMES['minimax-code'],
    badgeCode: AGENT_BADGE_CODES['minimax-code'],
    availability: blocked ? 'blocked_by_gate' : connected ? 'ready' : 'disconnected',
    connecting: state?.connecting === true,
    executionScope: 'local',
    models: !gateClosed && available && !signedOut ? modelsFromCatalog(input.catalog) : [],
    capabilities: {
      plainTextChat: !blocked && connected,
      attachments: false,
      workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false,
      autoDispatchAdmitted: false,
      quotaReporting: 'unknown',
    },
  }
  if (gateClosed) {
    manifest.blockReasonUserCopy = 'MiniMax Code 暂未开放连接，请在「Agent 与账户」查看原因。'
  } else if (!available) {
    manifest.blockReasonUserCopy = '尚未发现本机 MiniMax Code 命令行运行时。'
  } else if (signedOut) {
    manifest.blockReasonUserCopy = 'MiniMax Code 尚未登录账号，请先在「设置 › Agent 与账户」使用官方账号登录。'
  } else if (hostBlocked) {
    manifest.blockReasonUserCopy = 'MiniMax Code 连接已锁定或权限校验未通过，请断开后重连。'
  } else if (state?.sendBlockedReason) {
    manifest.blockReasonUserCopy = state.sendBlockedReason
  }
  return manifest
}

export function buildGrokManifest(input: GrokManifestInput = { state: undefined, catalog: null }): AgentCapabilityManifest {
  const state = input.state
  const install = state?.install
  const verified = grokRuntimeVerified(state)
  // No host evidence currently binds a subscription to this connection.
  // Opt-in permits only a handshake, never chat or catalog reuse.
  const blocked = !verified || state?.blocked !== false || state.connected !== false ||
    state.authState === 'needsLogin' || input.authStatus === 'signedOut'
  const manifest: AgentCapabilityManifest = {
    agentId: 'grok-build',
    displayName: AGENT_DISPLAY_NAMES['grok-build'],
    badgeCode: AGENT_BADGE_CODES['grok-build'],
    availability: blocked ? 'blocked_by_gate' : 'disconnected',
    connecting: state?.connecting === true,
    executionScope: 'local',
    models: [],
    capabilities: {
      plainTextChat: false,
      attachments: false,
      workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false,
      autoDispatchAdmitted: false,
      quotaReporting: 'unknown',
    },
  }
  manifest.blockReasonUserCopy = state?.sendBlockedReason || (state?.connected === true
    ? GROK_IDENTITY_UNKNOWN
    : !verified ? install?.grokBuildDetected || install?.available || install?.ideDetected
      ? '已发现安装，尚未核实可用的旧版命令行工具。请在「Agent 与账户」核对。'
      : '请在「Agent 与账户」检查 Grok Build 命令行工具。'
    : state?.authState === 'needsLogin' || input.authStatus === 'signedOut'
      ? '请先在「Agent 与账户」核对命令行授权。'
      : '目前仅支持核对连接，无法验证订阅与按量计费边界。')
  return manifest
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export function buildPendingAcpManifests(): AgentCapabilityManifest[] {
  return (['minimax-code', 'grok-build'] as const).map(agentId => ({
    agentId, displayName: AGENT_DISPLAY_NAMES[agentId], badgeCode: AGENT_BADGE_CODES[agentId],
    availability: 'blocked_by_gate', executionScope: 'local', models: [],
    blockReasonUserCopy: '本机连接与安全隔离尚未验证，暂不可用。',
    capabilities: {
      plainTextChat: false, attachments: false, workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'disabled_by_gate',
    },
  }))
}

export function findComposerManifest(
  manifests: readonly AgentCapabilityManifest[], agentId: AgentId,
): AgentCapabilityManifest | undefined {
  return manifests.find(manifest => manifest.agentId === agentId)
}

export function isPreviewHostAgent(agentId: string): agentId is HostAgentId {
  return (
    agentId === 'deepseek-harness' ||
    agentId === 'antigravity' ||
    agentId === 'minimax-code' ||
    agentId === 'grok-build'
  )
}

export function previewHostFor(agentId: string): 'dsh' | 'antigravity' | 'minimax-code' | 'cursor-agent' | null {
  if (agentId === 'deepseek-harness') return 'dsh'
  if (agentId === 'antigravity') return 'antigravity'
  if (agentId === 'minimax-code') return 'minimax-code'
  if (agentId === 'grok-build') return 'cursor-agent'
  return null
}

export type AgentRegistry = {
  manifests: AgentCapabilityManifest[]
  byId: (agentId: AgentId) => AgentCapabilityManifest | undefined
}

export function buildAgentRegistry(input: {
  codex: AgentCapabilityManifest
  dsh: AgentCapabilityManifest
  agy: AgentCapabilityManifest
}): AgentRegistry {
  const manifests = [input.codex, input.dsh, input.agy]
  return {
    manifests,
    byId: agentId => manifests.find(manifest => manifest.agentId === agentId),
  }
}

/** Selectable agents first, gate-blocked agents last (always kept visible). */
export function orderedManifests(manifests: readonly AgentCapabilityManifest[]): AgentCapabilityManifest[] {
  const blocked = manifests.filter(manifest => !isAgentSelectable(manifest))
  const usable = manifests.filter(manifest => isAgentSelectable(manifest))
  return [...usable, ...blocked]
}

/**
 * Reads the AGY isolation gate from the host snapshot without querying quota.
 * The decision belongs to the host: the frontend never re-derives it and never
 * turns a missing report into an approval.
 */
export function agyIsolationGate(snapshot: PreviewSnapshot | null | undefined): {
  isolation: AgyIsolationView | null
  blockedReason: string | null
  installAvailable: boolean
} {
  const state = snapshot?.agents?.antigravity
  const install = (state?.install ?? {}) as {
    available?: boolean
    isolation?: AgyIsolationView
  }
  const isolation = install.isolation ?? null
  return {
    isolation,
    blockedReason: isolation?.blockedReason ?? null,
    installAvailable: install.available === true,
  }
}
