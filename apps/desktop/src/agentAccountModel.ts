import type { ProductAgent } from './productAgents.ts'
// Agent & Account Center model (LIBRAVION Track A · accounts and usage).
//
// Three questions per Agent — who is signed in, which billing source pays for
// the usage, and what quota can be read — are answered only from what the
// vendor or the host actually reported. A missing answer stays 未确认登录 /
// 未知 / 阻断 together with its reason; it is never inferred from a product
// name. Quotas are listed per Agent and are never summed into one pool.

import { currentPreviewCatalog, currentPreviewRuntime, type PreviewSession, type PreviewSnapshot } from './nativePreviewModel.ts'

export type AccountAgentId = ProductAgent

/** How the vendor bills this Agent's usage. `unknown` is an answer, not a gap to fill. */
export type BillingSource = 'subscription' | 'plan_key' | 'payg_api' | 'account_wallet' | 'unknown'
export type LoginState = 'signed_in' | 'signed_out' | 'unconfirmed' | 'not_integrated'
export type QuotaState = 'ok' | 'not_read' | 'unavailable' | 'blocked' | 'error' | 'not_integrated'
export type Tone = 'is-ready' | 'is-idle' | 'is-blocked'

export const BILLING_SOURCE_LABELS: Record<BillingSource, string> = {
  subscription: '订阅套餐',
  plan_key: '套餐专用密钥',
  payg_api: '按量付费 API',
  account_wallet: '账号钱包（按量扣减）',
  unknown: '未知',
}

export const LOGIN_STATE_LABELS: Record<LoginState, string> = {
  signed_in: '已登录',
  signed_out: '未登录',
  unconfirmed: '未确认登录',
  not_integrated: '未接入',
}

export const QUOTA_STATE_LABELS: Record<QuotaState, string> = {
  ok: '已读取',
  not_read: '未读取',
  unavailable: '不可读取',
  blocked: '阻断',
  error: '读取失败',
  not_integrated: '未接入',
}

export type ReadFailure = { kind: string; code: number | null }
export type QuotaWindow = {
  usedPercent: number
  remainingPercent: number
  windowMinutes: number | null
  resetsAt: number | null
}
export type QuotaBucket = {
  limitId: string | null
  limitName: string | null
  normalModelSlug?: string | null
  planType: string | null
  primary: QuotaWindow | null
  secondary: QuotaWindow | null
  credits: { hasCredits: boolean | null; unlimited: boolean | null; balance: string | null } | null
  limitReached: string | null
  spendControlReached: boolean | null
}
export type TokenUsage = {
  status: string
  lifetimeTokens: number | null
  peakDailyTokens: number | null
  longestRunningTurnSec: number | null
  currentStreakDays: number | null
  longestStreakDays: number | null
  failure: ReadFailure | null
}
/** Mirrors `agent_account.rs` (schema 1): what the host projects from three official reads. */
export type RuntimeQuotaEvidence = {
  observed: boolean
  revision: number
  refreshing: boolean
  runtime: {
    version: string | null
    fingerprint: string | null
    verified: boolean
    evidence: string
    source: string | null
  }
  account: {
    status: string
    evidence: string
  }
  quota: {
    status: string
    evidence: string
    source: string | null
  }
  reset: {
    evidence: string
    resetCredits: number | null
  }
  updatedAt: {
    sampledAt: number | null
    ageSecs: number | null
    fresh: boolean | null
    evidence: string
  }
}

export type CodexAccountSnapshot = {
  catalogEpoch?: number
  /** Local display generation only. Never accepted as an authorization. */
  accountRevision?: number | null
  schema: number
  readAt: number | null
  connection: string
  account: {
    status: string
    type: string | null
    planType: string | null
    emailMasked: string | null
    workspaceName: string | null
    failure: ReadFailure | null
  }
  quota: {
    status: string
    ordinaryUsageAllowed: boolean | null
    accountMatched?: boolean | null
    spendControlReached?: boolean | null
    resetCreditsAvailable: number | null
    buckets: QuotaBucket[]
    failure: ReadFailure | null
  }
  usage: TokenUsage
  evidence?: RuntimeQuotaEvidence
  /** The account view can still render safe fields. Do not rank this read. */
  incompleteQuotaEvidence?: true
}

export type PartView = { state: string; label: string; detail: string; tone: Tone }

export type BillingOption = { source: BillingSource; note: string }

/** What the vendor documents for an Agent. Shown as vendor documentation, never as the detected value. */
export type AgentAccountFacts = {
  id: AccountAgentId
  displayName: string
  badge: string
  /** The Agent runtime (connection, sessions) is part of this workbench. */
  integrated: boolean
  /** Official sign-in entry; the user operates it, Libravion never signs in for them. */
  loginCommand: string | null
  loginNote: string
  billingOptions: readonly BillingOption[]
  /** Official read-only quota interface, as documented on 2026-12-19. */
  quotaNote: string
}

export const ACCOUNT_AGENT_FACTS: readonly AgentAccountFacts[] = [
  {
    id: 'codex',
    displayName: 'Codex',
    badge: 'CX',
    integrated: true,
    loginCommand: 'codex login',
    loginNote:
      '点「使用官方账号登录」完成 ChatGPT 授权。Mac 版不会导入终端账号。请勿改用 API 密钥，以免切换到按量付费 API。',
    billingOptions: [
      { source: 'subscription', note: 'ChatGPT 账号登录：用量计入套餐含额度' },
      { source: 'payg_api', note: 'API Key：按 API 价格计费，不占套餐额度' },
    ],
    quotaNote:
      '通过官方只读接口读取额度窗口与使用量；也可在 CLI 会话内 /status 或官方网页用量页对账。',
  },
  {
    id: 'deepseek-harness',
    displayName: 'DeepSeek Harness',
    badge: 'DS',
    integrated: true,
    loginCommand: null,
    loginNote:
      '官方入口：在 DeepSeek Harness 应用内登录 DeepSeek 账号（系统浏览器授权）。当前接入通道不返回账号登录状态。',
    billingOptions: [
      { source: 'account_wallet', note: 'DeepSeek Account：充值钱包 + 赠送钱包，按量扣减' },
      { source: 'payg_api', note: 'DeepSeek API：API Key 按量计费' },
    ],
    quotaNote:
      '当前接入通道未提供账号或余额查询接口；余额仅可在 DeepSeek Harness 自身界面查看。额度用尽时会结束本轮，不改用 API Key。',
  },
  {
    id: 'antigravity',
    displayName: 'Antigravity',
    badge: 'AG',
    integrated: true,
    loginCommand: 'agy login',
    loginNote:
      '官方入口：点击「使用 Google 登录」打开系统浏览器完成官方 Google 授权，或在终端运行 agy login。已存在有效本机授权时会自动沿用。',
    billingOptions: [
      { source: 'subscription', note: 'Google AI 套餐额度：按模型组的 5 小时 / 每周限制' },
      {
        source: 'payg_api',
        note: '自带 Gemini API Key 按 API 价格计费；AI credits 是套餐外用量，仅当用户开启 Use AI Credits 时才使用（默认关闭）',
      },
    ],
    quotaNote:
      '当前版本的官方额度查询命令没有隔离参数，会先打开用户目录下的插件配置，因此已按安全门禁禁用额度读取。',
  },
  {
    id: 'minimax-code',
    displayName: 'MiniMax Code',
    badge: 'MM',
    integrated: false,
    loginCommand: 'mcode login',
    loginNote:
      '官方入口：点击「使用官方账号登录」，或在终端运行 mcode login。已在本机完成官方登录时会自动沿用。',
    billingOptions: [
      { source: 'subscription', note: 'Token Plan / M Plan 订阅套餐' },
      { source: 'plan_key', note: 'M Plan API 密钥（sk-cp-…）：套餐专用，与按量付费密钥分开计费' },
      { source: 'payg_api', note: 'MiniMax API Key 或自定义 Provider' },
    ],
    quotaNote:
      'MiniMax Code 没有非交互的额度命令。官方额度入口：MiniMax Code 设置「用量与模型」或会话内 /status。',
  },
  {
    id: 'grok-build',
    displayName: 'Grok Build',
    badge: 'GB',
    integrated: false,
    loginCommand: null,
    loginNote: '仅核对已授权的旧版命令行协议，不继承旧登录、订阅或模型。',
    billingOptions: [
      { source: 'unknown', note: '请在对应命令行工具的官方账户中核对套餐与按量用量' },
    ],
    quotaNote:
      '当前未接入个人额度查询，请在 Grok 账户内查看。',
  },
]

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')

/** Local wall-clock stamp, `MM-DD HH:mm`. */
export function formatStamp(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Local wall-clock time, `HH:mm:ss`. */
export function formatClock(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10
  if (rounded === 0 && value > 0) return '<0.1%'
  if (rounded === 100 && value < 100) return '>99.9%'
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`
}

export function windowLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return '窗口长度未提供'
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

/** Remaining time until a reset, coarse on purpose: it is an estimate. */
export function countdown(targetMs: number, nowMs: number): string {
  const minutes = Math.floor((targetMs - nowMs) / 60000)
  if (targetMs <= nowMs) return '已到重置时间'
  if (minutes < 1) return '不到 1 分钟后'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  if (days > 0) return `约 ${days} 天 ${hours} 小时后`
  if (hours > 0) return `约 ${hours} 小时 ${rest} 分后`
  return `约 ${rest} 分钟后`
}

const STALE_AFTER_MS = 15 * 60 * 1000
export function isStale(readAt: number | null, nowMs: number): boolean {
  return readAt === null || !Number.isSafeInteger(readAt) || readAt <= 0 || !Number.isFinite(nowMs) ||
    readAt * 1000 > nowMs || nowMs - readAt * 1000 > STALE_AFTER_MS
}

// ---------------------------------------------------------------------------
// Codex: the only Agent with a live read in this workbench
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const optionalNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null
const unsigned = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
function timestamp(value: unknown): number | null {
  const seconds = unsigned(value)
  return seconds && Number.isFinite(new Date(seconds * 1000).getTime()) ? seconds : null
}
const optionalBoolean = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
const optionalText = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const quotaId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(value)
  ? value : null
const quotaLabel = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 160 &&
  !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value) ? value.trim() : null
const creditAmount = (value: unknown) => typeof value === 'string' && value.length <= 32 &&
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))
  ? value : null
const maskedEmail = (value: unknown) => typeof value === 'string' && /^[^@\s]?\*{3}(?:@[^@\s]+)?$/u.test(value)
  ? value : null

function parseFailure(value: unknown): ReadFailure | null {
  if (value == null) return null
  return isObject(value) && typeof value['kind'] === 'string'
    ? { kind: value['kind'], code: optionalNumber(value['code']) }
    : { kind: 'unknown', code: null }
}

function parseWindow(value: unknown): QuotaWindow | null {
  if (!isObject(value)) return null
  const used = optionalNumber(value['usedPercent'])
  const remaining = optionalNumber(value['remainingPercent'])
  // The native projection clamps the remainder to zero when usage exceeds the limit.
  if (used === null || remaining === null || used < 0 || remaining < 0 || remaining > 100 ||
      Math.abs(Math.max(0, 100 - used) - remaining) > 1e-6) return null
  return {
    usedPercent: used,
    remainingPercent: remaining,
    windowMinutes: unsigned(value['windowMinutes']) || null,
    resetsAt: timestamp(value['resetsAt']),
  }
}

function parseBucket(value: unknown): QuotaBucket | null {
  if (!isObject(value)) return null
  const credits = value['credits']
  return {
    limitId: quotaId(value['limitId']),
    limitName: quotaLabel(value['limitName']),
    normalModelSlug: quotaId(value['normalModelSlug']),
    planType: quotaId(value['planType']),
    primary: parseWindow(value['primary']),
    secondary: parseWindow(value['secondary']),
    credits: isObject(credits)
      ? {
          hasCredits: optionalBoolean(credits['hasCredits']),
          unlimited: optionalBoolean(credits['unlimited']),
          balance: creditAmount(credits['balance']),
        }
      : null,
    limitReached: quotaId(value['limitReached']),
    spendControlReached: optionalBoolean(value['spendControlReached']),
  }
}

/**
 * Accepts only the shape the host projects. Anything else is dropped, so a
 * receipt or a foreign object can never be presented as an account read.
 */
export function parseQuotaEvidence(value: unknown): RuntimeQuotaEvidence | undefined {
  if (!isObject(value) || !isObject(value['runtime']) || !isObject(value['account']) ||
      !isObject(value['quota']) || !isObject(value['reset']) || !isObject(value['updatedAt'])) {
    return undefined
  }
  const rt = value['runtime']
  const ac = value['account']
  const qt = value['quota']
  const rs = value['reset']
  const up = value['updatedAt']
  return {
    observed: value['observed'] === true,
    revision: unsigned(value['revision']) ?? 0,
    refreshing: value['refreshing'] === true,
    runtime: {
      version: optionalText(rt['version']),
      fingerprint: optionalText(rt['fingerprint']),
      verified: rt['verified'] === true,
      evidence: optionalText(rt['evidence']) ?? 'unknown',
      source: optionalText(rt['source']),
    },
    account: {
      status: optionalText(ac['status']) ?? 'unknown',
      evidence: optionalText(ac['evidence']) ?? 'unknown',
    },
    quota: {
      status: optionalText(qt['status']) ?? 'unknown',
      evidence: optionalText(qt['evidence']) ?? 'unknown',
      source: optionalText(qt['source']),
    },
    reset: {
      evidence: optionalText(rs['evidence']) ?? 'unknown',
      resetCredits: unsigned(rs['resetCredits']),
    },
    updatedAt: {
      sampledAt: timestamp(up['sampledAt']),
      ageSecs: unsigned(up['ageSecs']),
      fresh: optionalBoolean(up['fresh']),
      evidence: optionalText(up['evidence']) ?? 'unknown',
    },
  }
}

export function parseCodexSnapshot(value: unknown): CodexAccountSnapshot | null {
  if (!isObject(value) || value['schema'] !== 1 || !isObject(value['account'])) return null
  if (!isObject(value['quota']) || !isObject(value['usage'])) return null
  const account = value['account']
  const quota = value['quota']
  const usage = value['usage']
  const buckets = quota['buckets']
  const accountStatus = account['status']
  const quotaStatus = quota['status']
  const usageStatus = usage['status']
  if (
    typeof accountStatus !== 'string' ||
    typeof quotaStatus !== 'string' ||
    typeof usageStatus !== 'string' ||
    !Array.isArray(buckets)
  ) {
    return null
  }
  const evidence = parseQuotaEvidence(value['evidence'])
  const parsed = buckets.map(parseBucket)
  // Preserve only the fact that something was discarded. The raw input may
  // contain private data and must never be retained in a suggestion.
  const incomplete = (value['evidence'] !== undefined && !evidence) || parsed.some((b, i) => {
    const raw = buckets[i]
    if (!b || !isObject(raw) || (raw['limitId'] != null && !b.limitId)) return true
    return (['primary', 'secondary'] as const).some(k => {
      const window = raw[k]
      return window != null && (!b[k] || !isObject(window) ||
        (window['resetsAt'] != null && b[k].resetsAt == null))
    })
  })
  return {
    schema: 1,
    ...(unsigned(value['catalogEpoch']) !== null ? { catalogEpoch: Number(value['catalogEpoch']) } : {}),
    accountRevision: unsigned(value['accountRevision']) || null,
    readAt: timestamp(value['readAt']),
    connection: optionalText(value['connection']) ?? 'unknown',
    account: {
      status: accountStatus,
      type: optionalText(account['type']),
      planType: quotaId(account['planType']),
      emailMasked: maskedEmail(account['emailMasked']),
      workspaceName: quotaLabel(account['workspaceName']),
      failure: parseFailure(account['failure']),
    },
    quota: {
      status: quotaStatus,
      ordinaryUsageAllowed: optionalBoolean(quota['ordinaryUsageAllowed']),
      accountMatched: optionalBoolean(quota['accountMatched']),
      spendControlReached: optionalBoolean(quota['spendControlReached']),
      resetCreditsAvailable: unsigned(quota['resetCreditsAvailable']),
      buckets: parsed.filter((bucket): bucket is QuotaBucket => bucket !== null),
      failure: parseFailure(quota['failure']),
    },
    usage: {
      status: usageStatus,
      lifetimeTokens: unsigned(usage['lifetimeTokens']),
      peakDailyTokens: unsigned(usage['peakDailyTokens']),
      longestRunningTurnSec: unsigned(usage['longestRunningTurnSec']),
      currentStreakDays: unsigned(usage['currentStreakDays']),
      longestStreakDays: unsigned(usage['longestStreakDays']),
      failure: parseFailure(usage['failure']),
    },
    ...(evidence ? { evidence } : {}),
    ...(incomplete ? { incompleteQuotaEvidence: true } : {}),
  }
}

/** Fixed copy per failure kind. Host reasons never reach the default interface. */
const CODEX_FAILURE_COPY: Record<string, string> = {
  rpc: 'Codex 未完成这次读取',
  timeout: 'Codex 未在时限内应答',
  transport: 'Codex 运行时连接已中断',
  pendingTurn: 'Codex 有未结束或结果未知的轮次，读取已暂停',
  notConnected: 'Codex 运行时未连接，未读取',
  busy: 'Codex 正忙（对话进行中），稍后再读取',
  noProvider: '无 Provider GUI 测试模式，未读取',
  signedOut: 'Codex 报告未登录，未请求额度',
  accountUnconfirmed: '未能核对 Codex 账户，请重新连接后刷新',
  accountMismatch: '读取期间账户发生变化或额度归属不一致，请重新连接后核对',
  subscriptionOnly: '仅支持读取 ChatGPT 订阅额度',
  readRestricted: '当前连接未开放这项读取',
  usageNotReturned: 'Codex 未返回用量数据',
  quotaNotReturned: 'Codex 未返回可用的额度数据',
  quotaChanged: '额度已变化，请重新读取后再发送。',
  unknownAccountType: 'Codex 返回了无法识别的账号类型',
}

export function codexFailureDetail(failure: ReadFailure | null): string {
  if (!failure) return '未取得结果'
  const copy = Object.hasOwn(CODEX_FAILURE_COPY, failure.kind) ? CODEX_FAILURE_COPY[failure.kind]! : '未取得结果'
  return typeof failure.code === 'number' ? `${copy}（错误码 ${failure.code}）` : copy
}

const UNKNOWN_BEFORE_READ: PartView = {
  state: 'unknown',
  label: BILLING_SOURCE_LABELS.unknown,
  detail: '读取账号后，由 Codex 报告的凭证类型确定；不按产品名推断。',
  tone: 'is-idle',
}

export function codexLoginView(snapshot: CodexAccountSnapshot | null): PartView {
  if (!snapshot) {
    return {
      state: 'unconfirmed',
      label: LOGIN_STATE_LABELS.unconfirmed,
      detail: '尚未读取。点击「读取 Codex 账号与额度」后由 Codex 运行时报告账号；进程已启动不等于已登录。',
      tone: 'is-idle',
    }
  }
  const account = snapshot.account
  if (snapshot.connection === 'connected' && account.status === 'signedIn' && !account.failure) {
    const how =
      account.type === 'chatgpt'
        ? 'ChatGPT 账号登录'
        : account.type === 'apiKey'
          ? 'API Key'
          : `凭证类型 ${account.type ?? '未提供'}`
    const plan = account.planType ? `套餐类型 ${account.planType}` : ''
    const who = [account.emailMasked, account.workspaceName ? `工作区 ${account.workspaceName}` : null]
      .filter(Boolean)
      .join(' · ')
    const checked =
      snapshot.quota.status === 'ok' && !snapshot.quota.failure
        ? '服务端已验证（额度读取成功）'
        : '服务端未验证（额度未读取成功）'
    return {
      state: 'signed_in',
      label: LOGIN_STATE_LABELS.signed_in,
      detail: [how, plan, who, checked].filter(Boolean).join(' · '),
      tone: 'is-ready',
    }
  }
  if (account.status === 'signedOut') {
    return {
      state: 'signed_out',
      label: LOGIN_STATE_LABELS.signed_out,
      detail:
        'Codex 报告没有账号。请点击「使用官方账号登录」，完成浏览器授权后重新连接。不要使用 --with-api-key，那会改为按量付费 API。',
      tone: 'is-blocked',
    }
  }
  return {
    state: 'unconfirmed',
    label: LOGIN_STATE_LABELS.unconfirmed,
    detail: codexFailureDetail(account.failure),
    tone: 'is-idle',
  }
}

/** `subscription` and `payg_api` come from the vendor's own account type; everything else stays unknown. */
export function codexBillingSource(snapshot: CodexAccountSnapshot | null): BillingSource {
  const account = snapshot?.account
  if (!account || snapshot?.connection !== 'connected' || account.failure || account.status !== 'signedIn') return 'unknown'
  if (account.type === 'chatgpt') return 'subscription'
  if (account.type === 'apiKey') return 'payg_api'
  return 'unknown'
}

export function codexBillingView(snapshot: CodexAccountSnapshot | null): PartView {
  const source = codexBillingSource(snapshot)
  const account = snapshot?.account
  if (source === 'subscription' && account) {
    const plan = account.planType ? `，套餐类型 ${account.planType}` : ''
    return {
      state: source,
      label: BILLING_SOURCE_LABELS.subscription,
      detail: `Codex account/read 报告 type=chatgpt${plan}：用量计入 ChatGPT 套餐额度。`,
      tone: 'is-ready',
    }
  }
  if (source === 'payg_api') {
    return {
      state: source,
      label: BILLING_SOURCE_LABELS.payg_api,
      detail:
        'Codex account/read 报告 type=apiKey：按 API 价格计费，不占套餐额度。本工作台只允许 ChatGPT 登录，不会在额度不足时切换到它。',
      tone: 'is-blocked',
    }
  }
  if (account?.status === 'signedIn') {
    return {
      state: 'unknown',
      label: BILLING_SOURCE_LABELS.unknown,
      detail: `Codex 报告了 ${account.type ?? '未知'} 凭证，其计费方式未核实。`,
      tone: 'is-idle',
    }
  }
  return UNKNOWN_BEFORE_READ
}

export function codexSpendCapped(quota: CodexAccountSnapshot['quota']) {
  return quota.spendControlReached === true || quota.buckets.some(bucket => bucket.spendControlReached === true)
}

export function codexWindowExpired(quota: CodexAccountSnapshot['quota'], nowMs: number) {
  return quota.buckets.some(bucket => [bucket.primary, bucket.secondary].some(
    window => window?.resetsAt != null && window.resetsAt * 1000 <= nowMs,
  ))
}

/** Eligibility is a vendor boolean. A clock transition never restores a plan. */
export function codexOrdinaryQuota(snapshot: CodexAccountSnapshot, nowMs: number): boolean | null {
  const quota = snapshot.quota
  if (codexBillingSource(snapshot) !== 'subscription' || quota.status !== 'ok' || quota.failure ||
      isStale(snapshot.readAt, nowMs) || codexWindowExpired(quota, nowMs)) return null
  return codexSpendCapped(quota) ? false : quota.ordinaryUsageAllowed
}

export function codexQuotaView(snapshot: CodexAccountSnapshot | null, nowMs: number): PartView {
  if (!snapshot) {
    return {
      state: 'not_read',
      label: QUOTA_STATE_LABELS.not_read,
      detail: '尚未读取。读取只调用 Codex 官方只读接口，不消耗额度。',
      tone: 'is-idle',
    }
  }
  const quota = snapshot.quota
  if (quota.status === 'ok' && !quota.failure && codexBillingSource(snapshot) === 'subscription') {
    const stale = isStale(snapshot.readAt, nowMs) || codexWindowExpired(quota, nowMs)
    return {
      state: 'ok',
      label: stale ? '缓存已过期' : QUOTA_STATE_LABELS.ok,
      detail: `更新于 ${snapshot.readAt === null ? '时间未提供' : formatClock(snapshot.readAt * 1000)}${
        isStale(snapshot.readAt, nowMs) ? '（超过 15 分钟或时间异常，请重新读取）'
          : stale ? '（已到重置时间，请重新读取）' : ''
      }`,
      tone: stale ? 'is-idle' : 'is-ready',
    }
  }
  return {
    state: quota.status === 'error' ? 'error' : 'not_read',
    label: quota.status === 'error' ? QUOTA_STATE_LABELS.error : QUOTA_STATE_LABELS.not_read,
    detail: codexFailureDetail(quota.failure),
    tone: 'is-idle',
  }
}

function windowLine(prefix: string, window: QuotaWindow | null, nowMs: number): string | null {
  if (!window) return null
  const reset =
    window.resetsAt === null
      ? '重置时间未提供'
      : `${formatStamp(window.resetsAt * 1000)} 重置（${countdown(window.resetsAt * 1000, nowMs)}）`
  return `${prefix} ${windowLabel(window.windowMinutes)}：剩余 ${formatPercent(window.remainingPercent)} · ${reset}`
}

function creditsLine(credits: QuotaBucket['credits']): string | null {
  if (!credits) return null
  if (credits.unlimited === true) return 'Credits：不限量'
  if (credits.hasCredits === false) return 'Credits：无'
  if (credits.hasCredits !== true) return null
  return `Credits：有（余额 ${credits.balance ?? '未提供'}）`
}

const compact = (value: number) => new Intl.NumberFormat('zh-CN').format(value)

/** One line per quota window. Each Agent keeps its own lines; nothing is added up. */
export function codexQuotaLines(snapshot: CodexAccountSnapshot | null, nowMs: number): string[] {
  if (!snapshot || codexBillingSource(snapshot) !== 'subscription' ||
      snapshot.quota.status !== 'ok' || snapshot.quota.failure) return []
  const quota = snapshot.quota
  const lines: string[] = []
  for (const bucket of quota.buckets) {
    const name = bucket.limitName || bucket.limitId || '额度'
    for (const line of [
      windowLine(`${name} · 主窗口`, bucket.primary, nowMs),
      windowLine(`${name} · 次窗口`, bucket.secondary, nowMs),
      creditsLine(bucket.credits),
      bucket.limitReached ? `已达限制（${bucket.limitReached}）` : null,
      bucket.spendControlReached === true ? '已达消费上限' : null,
    ]) {
      if (line) lines.push(line)
    }
  }
  if (lines.length === 0) lines.push('Codex 未返回任何额度窗口。')
  if (isStale(snapshot.readAt, nowMs) || codexWindowExpired(quota, nowMs)) lines.push('以上为上次记录，请重新读取额度。')
  else if (codexSpendCapped(quota)) lines.push('普通额度受限，已达消费上限')
  else if (quota.ordinaryUsageAllowed === null) lines.push('普通额度是否可用：未提供')
  else if (quota.ordinaryUsageAllowed) lines.push('普通额度可用：是')
  else lines.push('普通额度可用：否（已达套餐限制）')
  if (quota.resetCreditsAvailable !== null) {
    lines.push(`可用额度重置次数：${quota.resetCreditsAvailable}（由你在 Codex 原生界面决定是否使用，Libravion 不代为使用）`)
  }
  return lines
}

export function codexUsageLines(snapshot: CodexAccountSnapshot | null): string[] {
  if (!snapshot || codexBillingSource(snapshot) !== 'subscription' ||
      snapshot.usage.status !== 'ok' || snapshot.usage.failure) return []
  const usage = snapshot.usage
  const count = (value: number | null, unit: string) => (value === null ? null : `${compact(value)} ${unit}`)
  const parts = [
    count(usage.lifetimeTokens, 'tokens（累计）'),
    count(usage.peakDailyTokens, 'tokens（单日峰值）'),
    count(usage.currentStreakDays, '天（连续使用）'),
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? [`Token 用量：${parts.join(' · ')}`] : []
}

/**
 * Only a completed read replaces the previous one. An idle answer (busy, not
 * connected, no-provider mode, an unresolved turn) carries no data, so the
 * last read stays on screen with its own timestamp and the idle reason is
 * reported next to it.
 */
export function mergeCodexSnapshot(
  previous: CodexAccountSnapshot | null,
  next: CodexAccountSnapshot,
): CodexAccountSnapshot {
  if (previous === null || previous.connection !== 'connected') return next
  if (next.connection !== 'connected') return previous
  if (previous.catalogEpoch !== undefined && next.catalogEpoch !== undefined &&
      next.catalogEpoch !== previous.catalogEpoch) {
    return next.catalogEpoch > previous.catalogEpoch ? next : previous
  }
  return (next.readAt ?? 0) >= (previous.readAt ?? 0) ? next : previous
}

// ---------------------------------------------------------------------------
// DeepSeek Harness: what the ACP catalog says, nothing more
// ---------------------------------------------------------------------------

function dshSessions(preview: PreviewSnapshot | null): PreviewSession[] {
  return (preview?.sessions ?? []).filter(session => session.agent === 'dsh')
}

/** A completed text turn on an account-group model is the only login evidence the host holds. */
function dshCompletedAccountSessions(preview: PreviewSnapshot | null): PreviewSession[] {
  return dshSessions(preview).filter(session =>
    dshModelGroup(session) === 'deepseek-account' && session.history.some(
      turn => turn.state === 'completed' && turn.outcome?.businessResult === 'text',
    ),
  )
}

/** The group is the vendor's own catalog label; it is never derived from the model name. */
function dshModelGroup(session: PreviewSession): string | null {
  const config = session.config
  const value = session.model ?? config?.currentModel
  if (config && value) {
    const option = config.models.find(model => model.value === value)
    if (option) return option.group
  }
  return null
}

export function dshLoginView(preview: PreviewSnapshot | null): PartView {
  const done = dshCompletedAccountSessions(preview)
  const detail =
    done.length > 0
      ? `Libravion 的接入通道不返回账号状态。本地记录显示会话「${done[done.length - 1]?.title ?? ''}」曾以账号模型完成对话（当时服务端已验证）；当前登录态未重新确认。`
      : 'Libravion 的接入通道不返回账号状态（连接时不提供登录方式）；进程已启动不等于已登录。官方登录入口：在 DeepSeek Harness 应用内登录 DeepSeek 账号（系统浏览器授权）。'
  return { state: 'unconfirmed', label: LOGIN_STATE_LABELS.unconfirmed, detail, tone: 'is-idle' }
}

export function dshBillingView(preview: PreviewSnapshot | null): PartView {
  const sessions = dshSessions(preview).filter(item => item.open && !item.locked && !item.configRecheckNeeded)
  const groups = new Set(sessions.map(dshModelGroup))
  const session = groups.size === 1 ? sessions[0] : undefined
  const group = session ? dshModelGroup(session) : null
  if (group === 'deepseek-account') {
    const option = session?.config?.models.find(model => model.group === group)
    return {
      state: 'account_wallet',
      label: BILLING_SOURCE_LABELS.account_wallet,
      detail: `厂商模型目录的分组为 ${option?.groupName || group}：按账号钱包扣减（充值钱包 + 赠送钱包）。本工作台只允许该分组，不会切换到 API 分组。`,
      tone: 'is-ready',
    }
  }
  if (group === 'deepseek-official') {
    return {
      state: 'payg_api',
      label: BILLING_SOURCE_LABELS.payg_api,
      detail: '厂商模型目录的分组为 DeepSeek API：API Key 按量计费。',
      tone: 'is-blocked',
    }
  }
  return {
    state: 'unknown',
    label: BILLING_SOURCE_LABELS.unknown,
    detail:
      sessions.length === 0
        ? '没有可核对计费分组的已打开会话。'
        : '会话使用的计费分组缺失或不一致。',
    tone: 'is-idle',
  }
}

export const DSH_QUOTA_VIEW: PartView = {
  state: 'unavailable',
  label: QUOTA_STATE_LABELS.unavailable,
  detail:
    '当前接入通道未提供账号或余额查询接口；充值钱包与赠送钱包余额只在 DeepSeek Harness 自身界面可用。',
  tone: 'is-blocked',
}

// ---------------------------------------------------------------------------
// Antigravity: the quota read stays behind the isolation gate
// ---------------------------------------------------------------------------

export const AGY_LOGIN_VIEW: PartView = {
  state: 'unconfirmed',
  label: LOGIN_STATE_LABELS.unconfirmed,
  detail:
    'Antigravity 授权保存在系统钥匙串中；点击「使用 Google 登录」或「重新连接」即可通过安全隔离通道确认可用模型与授权状态。',
  tone: 'is-idle',
}

export const AGY_BILLING_VIEW: PartView = {
  state: 'unknown',
  label: BILLING_SOURCE_LABELS.unknown,
  detail:
    '未读取 Antigravity 的套餐或 API Key 设置（属于用户配置，Libravion 不读取）。官方规则：套餐额度用尽后，只有用户自己开启「Use AI Credits」才会改用 AI credits，默认关闭。',
  tone: 'is-idle',
}

export function agyQuotaView(preview: PreviewSnapshot | null): PartView {
  // The host reports the gate as `install.isolation.quotaAllowed`; a missing
  // report is closed, never an approval.
  const install: unknown = preview?.agents?.antigravity?.install
  const isolation = isObject(install) ? install['isolation'] : undefined
  const allowed = isObject(isolation) && isolation['quotaAllowed'] === true
  if (allowed) {
    return {
      state: 'not_read',
      label: QUOTA_STATE_LABELS.not_read,
      detail: '请前往额度中心查看或刷新分组读数。发送时会重新核验。',
      tone: 'is-idle',
    }
  }
  return {
    state: 'blocked',
    label: QUOTA_STATE_LABELS.blocked,
    detail:
      '官方额度查询命令没有隔离参数，实机追踪显示它会先打开用户目录下的插件配置，因此已按安全门禁禁用额度读取。',
    tone: 'is-blocked',
  }
}

// ---------------------------------------------------------------------------
// Rows for the Account Center
// ---------------------------------------------------------------------------

/** Mirrors `agent_auth.rs` (schema 1): native auth status & login flow state per Agent. */
export type AuthRecord = {
  status: string
  billingSource: string
  accountLabel: string | null
  emailMasked: string | null
  reason: string | null
  ideDetected: boolean | null
  checkedAt: number | null
}
export type LoginFlowState = {
  state: string
  reason: string | null
  startedAt: number | null
  finishedAt: number | null
}
export type AgentAuthEntry = {
  auth: AuthRecord
  flow: LoginFlowState
}
export type AgentAuthSnapshot = {
  revision?: number
  codexAttempt?: number
  codexReadback?: CodexAccountSnapshot | null
  schema: number
  noProviderMode: boolean
  agents: Record<string, AgentAuthEntry>
}

export function authAgentKeyFor(id: AccountAgentId): string {
  return id === 'grok-build' ? 'cursor-agent' : id
}

// Schema 1 probes install.cliKind on every snapshot. Neither the launched
// runtime nor its catalog carries that product identity. A newer matching
// login can therefore belong to a different process than this connection.
export const GROK_IDENTITY_UNKNOWN = '当前连接无法核实账户、计费方式或可用模型，暂不可发送。'

export function codexLoginFailure(result: AgentAuthSnapshot): string {
  const state = flowOverlay(result.agents.codex)
  return state ? `${state.label}。${state.detail}` : '未确认登录结果，请重新核对。'
}

export function parseAgentAuthSnapshot(value: unknown): AgentAuthSnapshot | null {
  if (!isObject(value) || value['schema'] !== 1 || !isObject(value['agents']) ||
      typeof value['noProviderMode'] !== 'boolean' || ('revision' in value && unsigned(value['revision']) === null)) return null
  const rawAgents = value['agents']
  const agents: Record<string, AgentAuthEntry> = {}
  for (const [key, entry] of Object.entries(rawAgents)) {
    // No independent Grok host exists in schema 1. Never ingest an invented
    // Grok identity, or reinterpret a legacy Cursor record as one.
    if (key === 'grok-build' || !ACCOUNT_AGENT_FACTS.some(item => authAgentKeyFor(item.id) === key)) continue
    if (!isObject(entry) || !isObject(entry['auth']) || !isObject(entry['flow'])) continue
    const auth = entry['auth']
    const flow = entry['flow']
    if (typeof auth['status'] !== 'string' || typeof auth['billingSource'] !== 'string') continue
    if (typeof flow['state'] !== 'string') continue
    agents[key] = {
      auth: {
        status: auth['status'],
        billingSource: auth['billingSource'],
        accountLabel: optionalText(auth['accountLabel']),
        emailMasked: maskedEmail(auth['emailMasked']),
        reason: optionalText(auth['reason']),
        ideDetected: optionalBoolean(auth['ideDetected']),
        checkedAt: timestamp(auth['checkedAt']),
      },
      flow: {
        state: flow['state'],
        reason: optionalText(flow['reason']),
        startedAt: timestamp(flow['startedAt']),
        finishedAt: timestamp(flow['finishedAt']),
      },
    }
  }
  // Login closes the originating App Server and invalidates that catalog.
  // The readback can identify the completed login but must never make an
  // old runtime appear ready, even if a peer echoed its catalog epoch.
  const readback = agents.codex?.flow.state === 'succeeded' ? parseCodexSnapshot(value['codexReadback']) : null
  const attempt = unsigned(value['codexAttempt'])
  if (readback) delete readback.catalogEpoch
  return {
    schema: 1,
    ...(typeof value['revision'] === 'number' ? { revision: value['revision'] } : {}),
    ...(attempt ? { codexAttempt: attempt } : {}),
    codexReadback: readback,
    noProviderMode: value['noProviderMode'] === true,
    agents,
  }
}

const FLOW_STATUS_LABELS = {
  waiting: '等待浏览器登录',
  cancelling: '正在确认退出',
  cancelled: '已取消登录',
  expired: '登录已过期',
  failed: '登录未完成',
} as const

function flowOverlay(entry: AgentAuthEntry | undefined): PartView | null {
  if (!entry) return null
  const state = entry.flow.state
  if (state === 'waiting') {
    return {
      state: 'waiting',
      label: FLOW_STATUS_LABELS.waiting,
      detail: '已打开官方登录流程，请在系统浏览器中完成授权；完成后将自动回查状态。',
      tone: 'is-idle',
    }
  }
  if (state === 'cancelling') {
    return {
      state: 'cancelling',
      label: FLOW_STATUS_LABELS.cancelling,
      detail: '已发送取消指令，正在等待登录进程退出确认；未确认退出前不会标记为已完成，可再次点击取消重试。',
      tone: 'is-blocked',
    }
  }
  if (state === 'cancelled') {
    return {
      state: 'cancelled',
      label: FLOW_STATUS_LABELS.cancelled,
      detail: '你已取消本次登录流程；可重新发起官方浏览器登录。',
      tone: 'is-idle',
    }
  }
  if (state === 'expired') {
    return {
      state: 'expired',
      label: FLOW_STATUS_LABELS.expired,
      detail: '本次登录超过时限已自动终止；请重新发起官方浏览器登录。',
      tone: 'is-blocked',
    }
  }
  if (state === 'failed') {
    const reason = entry.flow.reason
    const detail =
      reason === 'cancelled'
        ? '浏览器登录已取消或未完成授权；可点击登录按钮重试。'
        : reason === 'browserFailed'
          ? '未能打开系统浏览器，请检查默认浏览器设置后重试。'
          : reason === 'networkError'
            ? '连接官方登录服务超时或网络异常，请检查网络或代理后重试。'
            : '官方登录流程未能完成；请检查网络后重试。'
    const classified = reason === 'cancelled' || reason === 'browserFailed' || reason === 'networkError'
      ? detail
      : undefined
    return {
      state: 'failed',
      label: FLOW_STATUS_LABELS.failed,
      detail: classified ?? AUTH_REASON_COPY[reason ?? ''] ?? detail,
      tone: 'is-blocked',
    }
  }
  return null
}

/** Fixed copy per auth failure/reason code. Never leaks raw provider stderr. */
const AUTH_REASON_COPY: Record<string, string> = {
  runtimeBusy: 'Codex 正在处理其他操作，请等待任务结束。',
  runtimeBlocked: '运行环境受限，无法启动 Codex 登录。',
  runtimeLaunchFailed: '无法启动 Codex 原生运行时，请检查安装与运行权限。',
  runtimeHandshakeFailed: 'Codex 原生运行时初始化失败。',
  loginRpcFailed: '当前 Codex 运行时未能启动浏览器登录，请检查版本与连接。',
  loginTransportFailed: '登录过程中 Codex 连接中断，请重新核对账户。',
  invalidLoginUrl: '官方授权地址或回调地址未通过校验，未打开浏览器。',
  browserFailed: '系统浏览器未能打开官方授权页。',
  loginRejected: '官方登录未获授权。',
  accountUnconfirmed: '授权后未确认 ChatGPT 账户，请重新读取。',
  cancelUnconfirmed: '取消结果未确认，请核对账户后再操作。',
  exitUnconfirmed: '登录运行时退出未确认，请先核对状态。',
  notChecked: '尚未核查登录状态；进程已启动不等于已登录。',
  noProvider: '无 Provider GUI 测试模式已禁止查询登录状态。',
  cliMissing: '未发现官方命令行入口。',
  loginStatusOpensUserConfig:
    '官方自动状态查询命令没有隔离参数，会先打开用户目录下的配置文件，因此自动状态核查保持阻断；你仍可点击「使用 Google 登录」或「重新连接」通过隔离通道验证可用模型。',
  loginCompletedReconnectToVerify:
    '官方登录流程已结束，请重新连接以核对本机授权与可用模型。',
  standaloneCliMissing:
    '检测到本机仅安装了桌面编辑器或缺少独立命令行工具；未发现可接入的官方入口，已保持阻断。',
  billingTierNotReported: '官方命令行只报告登录方式，不返回订阅或按量计费档位。',
  probeFailed: '官方状态查询未返回可识别结果。',
  timeout: '查询登录状态超时。',
  unexpectedOutput: '官方状态查询输出格式无法识别。',
  invalidJson: '官方状态输出无法解析。',
  unknownSource: '厂商报告了未知凭证来源。',
  channelNoAuthApi: '接入通道不提供账号或登录状态查询。',
  useCodexAccountRead: '请使用上方的「读取 Codex 账号与额度」查看状态。',
}

export type AccountRow = {
  id: AccountAgentId
  displayName: string
  badge: string
  integrated: boolean
  login: PartView
  billing: PartView
  quota: PartView
  /** Per-Agent quota and usage lines. Never merged across Agents. */
  lines: string[]
  loginCommand: string | null
  installCommand?: string | null
  loginNote: string
  /** Whether the Agent supports explicit host-driven status probe. */
  canProbe: boolean
  /** Whether the Agent supports explicit official browser login start. */
  canLogin: boolean
  /** True while the Agent's login flow is actively waiting. */
  loginWaiting: boolean
  /** Whether the Agent runtime can be reconnected after login. */
  canReconnect: boolean
  /** The vendor's documented billing sources and quota interface. */
  vendor: string
}

function billingLabelFor(source: string): BillingSource {
  if (source === 'subscription' || source === 'plan_key' || source === 'payg_api' || source === 'account_wallet') {
    return source
  }
  return 'unknown'
}

function authLoginView(entry: AgentAuthEntry | undefined, fallback: PartView): PartView {
  const flow = flowOverlay(entry)
  if (flow) return flow
  const auth = entry?.auth
  if (!auth || auth.reason === 'notChecked') return fallback
  if (auth.status === 'signedIn') {
    const who = [auth.accountLabel, auth.emailMasked].filter(Boolean).join(' · ')
    const extra = auth.reason && AUTH_REASON_COPY[auth.reason] ? ` · ${AUTH_REASON_COPY[auth.reason]}` : ''
    return {
      state: 'signed_in',
      label: LOGIN_STATE_LABELS.signed_in,
      detail: `${who || '官方命令行已确认登录'}${extra}`,
      tone: 'is-ready',
    }
  }
  if (auth.status === 'signedOut') {
    return {
      state: 'signed_out',
      label: LOGIN_STATE_LABELS.signed_out,
      detail: '官方命令行报告当前未登录；请点击「使用官方浏览器登录」或在终端运行官方登录命令。',
      tone: 'is-blocked',
    }
  }
  if (auth.status === 'blocked') {
    return {
      state: 'blocked',
      label: QUOTA_STATE_LABELS.blocked,
      detail: (auth.reason && AUTH_REASON_COPY[auth.reason]) || '当前环境已阻断自动状态核查。',
      tone: 'is-blocked',
    }
  }
  return {
    state: 'unconfirmed',
    label: LOGIN_STATE_LABELS.unconfirmed,
    detail: (auth.reason && AUTH_REASON_COPY[auth.reason]) || fallback.detail,
    tone: 'is-idle',
  }
}

function authBillingView(entry: AgentAuthEntry | undefined, fallback: PartView): PartView {
  const auth = entry?.auth
  if (!auth || auth.reason === 'notChecked' || auth.status !== 'signedIn') return fallback
  const source = billingLabelFor(auth.billingSource)
  if (source === 'subscription') {
    return {
      state: source,
      label: BILLING_SOURCE_LABELS.subscription,
      detail: `${auth.accountLabel ?? '官方订阅'}：用量计入订阅套餐额度；不会自动切换到按量付费密钥。`,
      tone: 'is-ready',
    }
  }
  if (source === 'payg_api') {
    return {
      state: source,
      label: BILLING_SOURCE_LABELS.payg_api,
      detail: `${auth.accountLabel ?? 'API Key'}：按 API 价格计费，不占订阅套餐额度。`,
      tone: 'is-blocked',
    }
  }
  return {
    state: 'unknown',
    label: BILLING_SOURCE_LABELS.unknown,
    detail: (auth.reason && AUTH_REASON_COPY[auth.reason]) || fallback.detail,
    tone: 'is-idle',
  }
}

function notIntegrated(facts: AgentAccountFacts): Pick<AccountRow, 'login' | 'billing' | 'quota'> {
  return {
    login: {
      state: 'not_integrated',
      label: LOGIN_STATE_LABELS.not_integrated,
      detail: facts.loginNote,
      tone: 'is-idle',
    },
    billing: {
      state: 'unknown',
      label: BILLING_SOURCE_LABELS.unknown,
      detail: `未读取。厂商按凭证来源区分计费：${facts.billingOptions.map(option => BILLING_SOURCE_LABELS[option.source]).join('、')}。`,
      tone: 'is-idle',
    },
    quota: {
      state: 'not_integrated',
      label: QUOTA_STATE_LABELS.not_integrated,
      detail: facts.quotaNote,
      tone: 'is-blocked',
    },
  }
}

const vendorLine = (facts: AgentAccountFacts) =>
  `厂商文档列出的计费来源：${facts.billingOptions.map(option => `${BILLING_SOURCE_LABELS[option.source]}＝${option.note}`).join('；')}。`

export function buildAccountRows(input: {
  snapshot: CodexAccountSnapshot | null
  preview: PreviewSnapshot | null
  auth?: AgentAuthSnapshot | null
  nowMs: number
}): AccountRow[] {
  return ACCOUNT_AGENT_FACTS.map((facts): AccountRow => {
    const authEntry = facts.id === 'grok-build'
      ? undefined : input.auth?.agents[authAgentKeyFor(facts.id)]
    const loginWaiting = authEntry?.flow.state === 'waiting' || authEntry?.flow.state === 'cancelling'
    const base = {
      id: facts.id,
      displayName: facts.displayName,
      badge: facts.badge,
      integrated: facts.integrated,
      lines: [],
      loginCommand: facts.loginCommand,
      loginNote: facts.loginNote,
      canProbe: false,
      canLogin: false,
      loginWaiting,
      canReconnect: false,
      vendor: vendorLine(facts),
    }
    switch (facts.id) {
      case 'codex': {
        const flow = flowOverlay(authEntry)
        return {
          ...base,
          login: codexLoginView(input.snapshot),
          billing: codexBillingView(input.snapshot),
          quota: codexQuotaView(input.snapshot, input.nowMs),
          canLogin: true,
          canReconnect: true,
          lines: [
            ...(flow ? ['本次登录 · ' + flow.label + ' · ' + flow.detail] : []),
            ...codexQuotaLines(input.snapshot, input.nowMs),
            ...codexUsageLines(input.snapshot),
          ],
        }
      }
      case 'deepseek-harness':
        return {
          ...base,
          login: dshLoginView(input.preview),
          billing: dshBillingView(input.preview),
          quota: DSH_QUOTA_VIEW,
          canReconnect: true,
        }
      case 'antigravity': {
        const agyState = input.preview?.agents?.antigravity
        const agyCatalogModels = agyState?.catalog?.models?.length ?? 0
        const flowActiveOrFailed =
          authEntry?.flow.state === 'waiting' ||
          authEntry?.flow.state === 'cancelling' ||
          authEntry?.flow.state === 'failed' ||
          authEntry?.flow.state === 'expired'
        const reusedGoogleAuth =
          !flowActiveOrFailed && !input.auth?.noProviderMode && authEntry?.auth.status !== 'signedOut' &&
          authEntry?.auth.status !== 'blocked' && currentPreviewRuntime(input.preview, 'antigravity')?.authState === 'verified' &&
          agyCatalogModels > 0
        const agyLogin: PartView = reusedGoogleAuth
          ? {
              state: 'signed_in',
              label: LOGIN_STATE_LABELS.signed_in,
              detail: '已沿用本机官方 Google 授权，无需重复登录。',
              tone: 'is-ready',
            }
          : !flowActiveOrFailed && agyState?.authState === 'needsLogin' &&
            authEntry?.auth.reason !== 'loginCompletedReconnectToVerify'
            ? {
                state: 'signed_out',
                label: LOGIN_STATE_LABELS.signed_out,
                detail: '当前未登录官方 Google 账号，请点击「使用 Google 登录」完成授权。',
                tone: 'is-blocked',
              }
            : authLoginView(authEntry, AGY_LOGIN_VIEW)
        return {
          ...base,
          login: agyLogin,
          billing: authBillingView(authEntry, AGY_BILLING_VIEW),
          quota: agyQuotaView(input.preview),
          canProbe: false,
          canLogin: true,
          canReconnect: true,
        }
      }
      case 'minimax-code': {
        const previewState = input.preview?.agents?.['minimax-code']
        const install = previewState?.install
        const available = isObject(install) && install['available'] === true
        const gateClosed = previewState?.safeToStart === false
        if (!available && !authEntry) {
          return { ...base, ...notIntegrated(facts), canProbe: true, canLogin: true }
        }
        return {
          ...base,
          integrated: available && !gateClosed,
          login: authLoginView(authEntry, {
            state: 'unconfirmed',
            label: LOGIN_STATE_LABELS.unconfirmed,
            detail: '点击「刷新状态」核对 MiniMax 官方登录与凭证来源；进程已启动不等于已登录。',
            tone: 'is-idle',
          }),
          billing: authBillingView(authEntry, {
            state: 'unknown',
            label: BILLING_SOURCE_LABELS.unknown,
            detail: '点击「刷新状态」后，仅根据官方返回的凭证来源判断（订阅套餐或按量付费），不读取或展示密钥。',
            tone: 'is-idle',
          }),
          quota: {
            state: 'unavailable',
            label: QUOTA_STATE_LABELS.unavailable,
            detail: facts.quotaNote,
            tone: 'is-blocked',
          },
          canProbe: true,
          canLogin: true,
          canReconnect: available && !gateClosed,
        }
      }
      case 'grok-build': {
        const state = input.preview?.agents?.['cursor-agent']
        const install = state?.install
        const detected = install?.grokBuildDetected === true || install?.available === true
        const detail = state?.connected ? GROK_IDENTITY_UNKNOWN : detected
          ? '已发现命令行工具，尚未验证当前账户。'
          : install?.ideDetected === true ? '已发现编辑器，尚未核实命令行工具。' : '尚未核实命令行工具与当前账户。'
        return {
          ...base,
          login: { state: 'unconfirmed', label: LOGIN_STATE_LABELS.unconfirmed, tone: 'is-idle', detail },
          billing: { state: 'unknown', label: BILLING_SOURCE_LABELS.unknown, tone: 'is-idle',
            detail: '当前通道未提供与账户绑定的计费来源。' },
          quota: { state: 'unavailable', label: QUOTA_STATE_LABELS.unavailable, detail: facts.quotaNote, tone: 'is-blocked' },
        }
      }
    }
  })
}

export const ACCOUNT_CENTER_NOTICE =
  '各家的用量和额度不做汇总。没有可靠来源时显示未知，Libravion 不会把任何 Agent 切换到按量付费。'

// Display projection only. Never use it to grant IPC permissions or to
// infer a successful turn from metadata. A new catalog invalidates old reads.
export type RuntimeEvidence = {
  connected: boolean
  epoch: number | null
  hasModels: boolean
  blocked: boolean
}
export function agentReadiness(id: AccountAgentId, codex: RuntimeEvidence | undefined,
  snapshot: CodexAccountSnapshot | null, auth: AgentAuthSnapshot | null,
  preview: PreviewSnapshot | null, nowMs: number, projectId: number | null = null) {
  // Legacy snapshots report an executable candidate, never the identity of
  // the running process. Neither product owns that connection or its catalog.
  if (id === 'grok-build') {
    return {
      agentId: id, runtime: 'unknown', auth: 'unknown', loginFlow: 'idle', models: 'unknown',
      quota: 'unknown', chat: 'unconfirmed', engineering: 'blocked', terminal: 'blocked',
      evidenceAt: null, reasons: ['尚未确认独立连接'],
    } as const
  }
  const entry = auth?.agents[authAgentKeyFor(id)]
  const key = id === 'deepseek-harness' ? 'dsh' : id
  const state = key === 'codex' ? undefined : preview?.agents?.[key]
  const connected = key === 'codex' ? codex?.connected : state?.connected
  const blocked = key === 'codex' ? codex?.blocked : state?.blocked || state?.safeToStart === false ||
    state?.connecting || preview?.closed || Boolean(preview?.storeError) ||
    (state?.macLifecycle && state.macLifecycle.phase !== 'connected' && connected)
  const flow = entry?.flow.state ?? 'idle'
  const observed = key === 'codex' ? snapshot?.readAt : entry?.auth?.checkedAt
  const fresh = !isStale(observed ?? null, nowMs)
  const matching = key !== 'codex' || (codex?.connected && snapshot?.connection === 'connected' &&
    codex?.epoch != null && codex.epoch > 0 && snapshot.catalogEpoch === codex.epoch && !snapshot.account.failure)
  const status = key === 'codex' ? snapshot?.account.status : entry?.auth.status
  const verifying = flow === 'waiting' || flow === 'cancelling'
  const verifiedCatalog = state?.authState === 'verified' && state.connected && state.blocked === false && !blocked &&
    (state.catalog?.models?.length ?? 0) > 0
  const authorization = key === 'dsh' || auth?.noProviderMode ||
    preview?.noProviderMode || verifying || !matching ? 'unknown'
    : state?.authState === 'needsLogin' || (fresh && status === 'signedOut') ? 'signedOut'
    : status === 'blocked' || status === 'signedOut' ? 'unknown'
    : (verifiedCatalog && key === 'antigravity') ||
      // Codex's generic probe is never performed. Its authority comes from
      // the fresh, epoch-bound account/read above, not the generic record.
      (fresh && status === 'signedIn' && (key === 'codex' || entry?.auth?.reason !== 'notChecked')) ? 'authorized'
    : 'unknown'
  const quota = key === 'codex' && authorization === 'authorized' && snapshot
    ? codexOrdinaryQuota(snapshot, nowMs) : null
  const models = !auth?.noProviderMode && !preview?.noProviderMode && (key === 'codex'
    ? connected && matching && codex?.hasModels
    : currentPreviewCatalog(preview, key, projectId)?.models?.length)
  const reasons: string[] = []
  if (blocked || auth?.noProviderMode || preview?.noProviderMode) reasons.push('运行受限')
  if (!connected) reasons.push(connected === false ? '未连接' : '连接未知')
  if (state?.sendBlockedReason) reasons.push('发送受限')
  if (verifying) reasons.push('登录处理中')
  if (authorization !== 'authorized') reasons.push(authorization === 'signedOut' ? '未登录' : '授权待核对')
  if (key === 'codex' && authorization === 'authorized' && snapshot?.account.type !== 'chatgpt') reasons.push('需要 ChatGPT 账户')
  if (!models) reasons.push('模型待核对')
  if (quota === false) reasons.push('普通额度受限')
  if (key === 'codex' && quota == null) reasons.push('额度未确认')
  if (key === 'minimax-code' && (!fresh || entry?.auth.billingSource !== 'subscription')) reasons.push('订阅待核对')
  if (key !== 'codex' && state?.safeToStart !== true) reasons.push('启动条件待核对')
  return {
    agentId: id, runtime: blocked ? 'blocked' : connected ? 'connected' : connected === false ? 'disconnected' : 'unknown',
    auth: authorization, loginFlow: flow, models: models ? 'available' : 'unknown',
    quota: quota == null ? 'unknown' : quota ? 'available' : 'exhausted',
    chat: reasons.length ? 'unconfirmed' : 'preflightPassed',
    engineering: 'blocked', terminal: 'blocked', evidenceAt: observed ?? null, reasons,
  } as const
}
