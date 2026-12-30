import { currentPreviewCatalog } from './nativePreviewModel.ts'
import { macConnectionWarning } from './macRuntimeRecovery.ts'
import { antigravityWindows, QUOTA_LIVE_MS } from './antigravityQuota.ts'
import { grokRuntimeVerified, isLegacyGrok } from './productAgents.ts'
// Read-only projections. Provider units and model buckets are never pooled.
// Source of truth is a native account read on the current connection. The
// manifest describes a model catalog only; it cannot establish a balance.
import type { AgentCapabilityManifest } from './agentCapability'
import { hostUnavailable, type AccountHost } from './accountConnection.ts'
import { AGENT_STATUS_WORDS as STATUS } from './agentStatusWords.ts'
import {
  agentReadiness, codexBillingSource, codexFailureDetail, codexOrdinaryQuota,
  codexSpendCapped, codexWindowExpired, dshBillingView, formatPercent, isStale, parseQuotaEvidence,
  type AgentAuthSnapshot, type CodexAccountSnapshot, type QuotaBucket, type QuotaWindow, type RuntimeQuotaEvidence,
} from './agentAccountModel.ts'

export const QUOTA_AGENTS = [
  { id: 'codex', name: 'Codex', badge: 'CX' },
  { id: 'antigravity', name: 'Antigravity', badge: 'AG' },
  { id: 'deepseek-harness', name: 'DeepSeek Harness', badge: 'DS' },
  { id: 'minimax-code', name: 'MiniMax Code', badge: 'MM' },
  { id: 'grok-build', name: 'Grok Build', badge: 'GB' },
] as const
export type QuotaAgent = typeof QUOTA_AGENTS[number]['id']
export type QuotaHost = AccountHost & { manifests: readonly AgentCapabilityManifest[] }
export type QuotaState = 'offline' | 'disconnected' | 'unavailable' | 'unsupported' | 'unread' |
  'failed' | 'cached' | 'live' | 'expired'
export const AUTO_REFRESH_MS = 10 * 60_000
export const LIVE_MS = QUOTA_LIVE_MS

type Snapshot = CodexAccountSnapshot
type Auth = AgentAuthSnapshot | null
export type QuotaView = {
  id: QuotaAgent
  connection: string
  state: QuotaState
  status: string
  title: string
  hint: string
  account: string
  billing: string
  models: AgentCapabilityManifest['models']
  source: string
  receipt: Snapshot | null
  usage: Snapshot['usage'] | null
  allowed: boolean | null
  readBlock: string | null
  evidence?: RuntimeQuotaEvidence
}

export function quotaAgent(id: unknown) {
  return QUOTA_AGENTS.find(agent => agent.id === (isLegacyGrok(id) ? 'grok-build' : id))
}

function loginActive(auth: Auth) {
  const flow = auth?.agents.codex?.flow.state
  return flow === 'waiting' || flow === 'cancelling'
}

/** Shared by the button handler and the timer. Missing host evidence is closed. */
export function readBlock(host: QuotaHost, auth: Auth): string | null {
  if (host.noProviderMode == null) return '正在核对连接权限，请稍后查看。'
  if (hostUnavailable(host, auth)) return '当前处于离线模式，已暂停额度读取。'
  if (loginActive(auth)) return '登录正在进行，请完成登录后再核对额度。'
  if (auth?.agents.codex?.auth?.status === 'blocked') return '授权状态受限，请在 Agent 管理中核对。'
  const runtime = host.codexRuntime
  if (runtime?.connected !== true) return '请先连接 Codex，再读取 ChatGPT 订阅额度。'
  if (runtime.blocked !== false || host.codexDiscovered !== true ||
      !runtime.epoch || runtime.epoch < 1 || !Number.isSafeInteger(runtime.epoch) ||
      host.manifests.find(item => item.agentId === 'codex')?.availability !== 'ready') {
    return '请在 Agent 管理中重新核对 Codex 连接。'
  }
  if (host.codexBusy !== false) return '当前任务尚未结束，请在任务结束后刷新。'
  return null
}

export function currentAccount(host: QuotaHost, auth: Auth, snapshot: Snapshot | null, nowMs: number) {
  if (!snapshot || hostUnavailable(host, auth) || loginActive(auth)) return null
  const runtime = host.codexRuntime
  const entry = auth?.agents.codex
  const finished = entry?.flow.finishedAt
  if (!runtime?.connected || runtime.blocked !== false || host.codexDiscovered !== true ||
      !runtime.epoch || !Number.isSafeInteger(runtime.epoch) || runtime.epoch < 1 ||
      snapshot.connection !== 'connected' || snapshot.catalogEpoch !== runtime.epoch ||
      host.manifests.find(item => item.agentId === 'codex')?.availability !== 'ready' ||
      !snapshot.readAt || !Number.isSafeInteger(snapshot.readAt) || snapshot.readAt <= 0 ||
      !Number.isFinite(nowMs) || snapshot.readAt * 1000 > nowMs ||
      entry?.auth?.status === 'blocked' ||
      (entry?.auth?.status === 'signedOut' && (!entry.auth.checkedAt || entry.auth.checkedAt >= snapshot.readAt)) ||
      (finished != null && finished > snapshot.readAt)) return null
  return snapshot
}

export function measured(snapshot: Snapshot | null): snapshot is Snapshot {
  if (!snapshot || codexBillingSource(snapshot) !== 'subscription') return false
  const quota = snapshot.quota
  return quota.status === 'ok' && !quota.failure && (
    quota.ordinaryUsageAllowed != null || quota.resetCreditsAvailable != null ||
    codexSpendCapped(quota) || quota.buckets.some(bucket => bucket.primary || bucket.secondary ||
      bucket.limitReached || bucket.credits?.hasCredits != null || bucket.credits?.unlimited === true))
}

/** Only a native, process-local identity revision can join two observations.
 * Masked mail, a product name or a matching plan do not identify an account. */
export function sameAccount(previous: Snapshot | null, current: Snapshot | null) {
  return !!(previous && current && previous.catalogEpoch && previous.catalogEpoch === current.catalogEpoch &&
    previous.accountRevision && previous.accountRevision === current.accountRevision &&
    previous.account.planType === current.account.planType &&
    previous.account.emailMasked === current.account.emailMasked &&
    previous.account.workspaceName === current.account.workspaceName &&
    previous.readAt && current.readAt && previous.readAt <= current.readAt &&
    codexBillingSource(previous) === 'subscription' && codexBillingSource(current) === 'subscription')
}

export function mayAutoRefresh(host: QuotaHost, auth: Auth, current: Snapshot | null, nowMs: number) {
  const active = currentAccount(host, auth, current, nowMs)
  return !readBlock(host, auth) && measured(active) && !!active.accountRevision &&
    active.quota.accountMatched === true && !isStale(active.readAt, nowMs)
}

export function quotaWindows(bucket: QuotaBucket): QuotaWindow[] {
  return [bucket.primary, bucket.secondary].filter((item): item is QuotaWindow => item !== null)
}

function viewBase(id: QuotaAgent): QuotaView {
  return {
    id, state: 'unsupported', connection: STATUS.pending, status: '不支持查询',
    title: '当前连接不支持额度查询', hint: '', account: '未确认', billing: '未确认',
    models: [], source: '', receipt: null, usage: null, allowed: null, readBlock: null,
  }
}

export function previewQuota(id: Exclude<QuotaAgent, 'codex'>, host: QuotaHost, auth: Auth, nowMs: number): QuotaView {
  const view = viewBase(id)
  const preview = host.previewSnapshot
  const offline = hostUnavailable(host, auth)
  const pending = host.noProviderMode == null
  const slot = id === 'deepseek-harness' ? 'dsh' : id === 'grok-build' ? 'cursor-agent' : id
  const warning = offline ? null : macConnectionWarning(preview?.agents?.[slot])
  if (warning) {
    return { ...view, state: 'unavailable', connection: warning.label, status: '额度未知',
      title: '没有可核对的当前额度', hint: warning.reason, readBlock: warning.reason }
  }
  // The old preview slot did not bind the launched product to its receipt.
  // Neither a historical Cursor/Grok login nor IDE detection identifies it.
  if (id === 'grok-build') {
    const state = preview?.agents?.['cursor-agent']
    const verifiedProduct = grokRuntimeVerified(state) && !preview?.closed && !preview?.storeError && !state?.connecting
    view.source = 'Grok Build · 旧版 cursor-agent 账户用量页'
    view.hint = '当前连接不能确认账户或剩余额度，请在对应账户的用量页核对。'
    view.connection = pending ? STATUS.pending : offline ? '离线'
      : verifiedProduct && state?.connected === true && state.blocked === false ? STATUS.handshakeOnly
      : STATUS.pending
    return view
  }

  const key = id === 'deepseek-harness' ? 'dsh' : id
  const state = preview?.agents?.[key]
  const manifest = host.manifests.find(item => item.agentId === id)
  const connected = !offline && !preview?.closed && !preview?.storeError && state?.connected === true &&
    Array.isArray(preview?.sessions) &&
    !state.connecting && state.blocked === false && state.safeToStart === true && manifest?.availability === 'ready'
  const entry = auth?.agents[id]
  const verified = connected && agentReadiness(id, undefined, null, auth, preview, nowMs, host.activeProjectId).auth === 'authorized'
  view.connection = pending ? STATUS.pending : offline ? '离线' : connected ? STATUS.connected
    : state?.connecting ? STATUS.connecting
    : state?.connected === false ? STATUS.disconnected : STATUS.pending
  if (verified || (id === 'deepseek-harness' && connected)) {
    const options = currentPreviewCatalog(preview, key, host.activeProjectId)?.models ?? []
    const offered = new Set(options.map(option => option.value))
    view.models = manifest?.models.filter(model => offered.has(model.id)) ?? []
  }
  if (verified) view.account = entry?.auth.status === 'signedIn' && !isStale(entry.auth.checkedAt, nowMs)
    ? entry.auth.emailMasked ?? '已授权' : '已授权'

  if (id === 'antigravity') {
    const isolation = state?.install?.['isolation'] as { quotaAllowed?: boolean } | undefined
    const allowed = connected && isolation?.quotaAllowed === true && state?.authState !== 'needsLogin' &&
      typeof state.runtime === 'string' && !!state.runtime.trim()
    view.readBlock = allowed ? null : '请先连接已授权的个人运行时。'
    const readings = allowed ? antigravityWindows(state) : null
    const agyEvidence = parseQuotaEvidence(state?.quota?.evidence)
    if (agyEvidence) view.evidence = agyEvidence
    if (readings && state) {
      const sample = (state.quota.sampledAt ?? 0) * 1000
      const resets = readings.flatMap(bucket => bucket.reset === null ? [] :
        [{ name: bucket.group + ' ' + bucket.name, reset: bucket.reset }])
      const summary = new Map<string, string[]>()
      for (const reading of readings) {
        const parts = summary.get(reading.group) ?? []
        parts.push(reading.name + ' ' + (reading.remaining === null ? '已禁用'
          : reading.remaining === 0 ? '额度已耗尽' : formatPercent(reading.remaining)))
        summary.set(reading.group, parts)
      }
      const stale = !Number.isSafeInteger(sample) || sample <= 0 || sample > nowMs ||
        nowMs - sample >= LIVE_MS || resets.some(item => item.reset <= nowMs)
      view.state = stale ? 'expired' : 'live'
      view.status = stale ? '需刷新' : '已核对（分组保护）'
      view.source = 'Antigravity CLI · agy usage'
      view.title = stale ? '额度快照已过期，请刷新'
        : [...summary].map(([label, parts]) => label + ' · ' + parts.join(' / ')).join('；')
      view.hint = stale ? '历史读数不能确认当前剩余额度。' : [
        '发送前重新核对所选分组。额度耗尽、受限或无法确认时停止发送。',
        ...resets.map(item => item.name + ' 重置于 ' + new Date(item.reset).toLocaleString('zh-CN')),
      ].join(' · ')
    } else if (allowed) {
      view.state = 'failed'
      view.status = '读取失败'
      view.source = 'Antigravity CLI · agy usage'
      view.title = state?.quota?.status === 'partial' ? '分组信息不完整，请重新核对' : '未取得当前额度'
      view.hint = '请刷新额度或在官方客户端中核对。'
    } else {
      view.state = 'unavailable'
      view.status = '读取受限'
      view.source = 'Antigravity 官方用量页'
      view.title = '已暂停本地额度查询'
      view.hint = '请先连接已授权的个人运行时，或在 Antigravity 中核对额度与重置时间。'
    }
  } else if (id === 'deepseek-harness') {
    view.source = 'DeepSeek Harness 账户钱包'
    view.hint = '请在 DeepSeek Harness 中分别核对充值和赠送钱包余额。当前连接不返回钱包金额。'
    const billing = connected && dshBillingView(preview)
    if (billing && billing.state !== 'unknown') view.billing = billing.label + ' · 会话分组'
  } else {
    view.source = 'MiniMax Code「用量与模型」'
    view.hint = '请在 MiniMax Code 设置的「用量与模型」中核对剩余额度，或在其会话中查看 /status。'
    if (verified && entry?.auth.billingSource === 'subscription') view.billing = '订阅套餐'
    if (verified && entry?.auth.billingSource === 'payg_api') view.billing = '按量付费 API'
  }
  return view
}

export type QuotaInput = {
  host: QuotaHost
  auth: Auth
  snapshot: Snapshot | null
  previous: Snapshot | null
  live: Snapshot | null
  recovered?: Snapshot | null
  error: string
  nowMs: number
}

export function codexQuota(input: QuotaInput): QuotaView {
  const { host, auth, snapshot, previous, live, error, nowMs } = input
  const view = viewBase('codex')
  const runtime = host.codexRuntime
  const offline = host.noProviderMode != null && hostUnavailable(host, auth)
  view.source = 'Codex 官方账户与额度接口'
  view.connection = host.noProviderMode == null ? STATUS.pending : offline ? '离线'
    : runtime?.connected === false ? STATUS.disconnected
    : runtime?.connected === true && !runtime.blocked ? STATUS.connected : STATUS.pending
  view.readBlock = readBlock(host, auth)
  const active = currentAccount(host, auth, snapshot, nowMs)
  if (active?.evidence) view.evidence = active.evidence
  if (view.readBlock && (!active || host.codexBusy !== true)) {
    view.state = host.noProviderMode == null ? 'unavailable' : offline ? 'offline' :
      runtime?.connected === false ? 'disconnected' : 'unavailable'
    view.status = offline ? '离线' : view.state === 'disconnected' ? STATUS.disconnected : '读取受限'
    view.title = offline ? '离线时无法读取额度' :
      view.state === 'disconnected' ? '连接 Codex 后查看额度' : '额度读取已暂停'
    view.hint = view.readBlock
    return view
  }
  if (!active) {
    const invalidTime = snapshot?.catalogEpoch === runtime?.epoch && snapshot?.connection === 'connected' &&
      (!snapshot.readAt || snapshot.readAt * 1000 > nowMs)
    view.state = invalidTime || error ? 'failed' : 'unread'
    view.status = view.state === 'failed' ? '读取失败' : '未读取'
    view.title = view.state === 'failed' ? '未取得当前额度' : '读取当前连接的额度'
    view.hint = error || (invalidTime ? '读取时间异常，请核对系统时间后刷新。' :
      '点击刷新，核对当前 ChatGPT 账户、套餐与额度窗口。')
    return view
  }
  const subscription = codexBillingSource(active) === 'subscription'
  if (!subscription) {
    const signedOut = active.account.status === 'signedOut' && !active.account.failure
    const api = codexBillingSource(active) === 'payg_api'
    view.state = signedOut || api ? 'unavailable' : 'failed'
    view.status = signedOut ? '未登录' : api ? '非订阅账户' : '读取失败'
    view.title = signedOut ? '请登录 ChatGPT' : api ? '此连接使用 API Key' : '无法核对当前账户'
    view.account = signedOut ? '未登录' : '未确认'
    if (api) view.billing = '按量付费 API'
    view.hint = signedOut || api ? '请在 Agent 管理中连接 ChatGPT 订阅账户。' :
      codexFailureDetail(active.account.failure)
    return view
  }

  view.account = [active.account.emailMasked, active.account.workspaceName].filter(Boolean).join(' · ') || 'ChatGPT'
  view.billing = active.account.planType ? 'ChatGPT · ' + active.account.planType : 'ChatGPT · 套餐类型未返回'
  if (runtime?.hasModels && !isStale(active.readAt, nowMs)) {
    view.models = host.manifests.find(item => item.agentId === 'codex')?.models ?? []
  }
  if (active.quota.failure?.kind === 'quotaChanged') {
    view.state = 'expired'
    view.status = '需刷新'
    view.title = '额度已变化'
    view.hint = '请刷新额度后再发送，已开始的对话不受影响。'
    return view
  }
  view.usage = active.usage
  const success = measured(active)
  const receipt = success ? active : measured(previous) && sameAccount(previous, active) ? previous : null
  view.receipt = receipt
  if (!success || error) {
    const unsupported = active.quota.failure?.code === -32601
    view.state = unsupported ? 'unsupported' : 'failed'
    view.status = unsupported ? '不支持查询' : '读取失败'
    view.title = unsupported ? '当前连接不支持额度查询' : '未能更新额度'
    view.hint = error || (unsupported ? '请在 Codex 官方用量页核对。' :
      active.quota.failure ? codexFailureDetail(active.quota.failure) : '未返回可识别的额度，请稍后刷新。')
    return view
  }
  const expired = codexWindowExpired(active.quota, nowMs)
  if (isStale(active.readAt, nowMs) || expired) {
    view.state = 'expired'
    view.status = '缓存已过期'
    view.title = expired ? '已到重置时间' : '额度记录已过期'
    view.hint = '下方为历史记录，请刷新确认剩余额度。'
    return view
  }

  view.state = live === active && active.readAt && nowMs - active.readAt * 1000 < LIVE_MS ? 'live' : 'cached'
  view.status = view.state === 'live' ? '实时读取' : '缓存'
  view.allowed = codexOrdinaryQuota(active, nowMs)
  const zero = active.quota.buckets.some(b => quotaWindows(b).some(w => w.remainingPercent === 0))
  view.title = codexSpendCapped(active.quota) ? '已达消费上限'
    : view.allowed === false ? zero ? '普通额度已用尽' : '普通额度受限'
    : zero ? '部分额度窗口已用尽' : !view.allowed ? '普通额度状态未返回'
      : input.recovered === active ? '普通额度已恢复' : '普通额度可用'
  view.hint = view.allowed === false || zero ? '可在新对话中手动选择其他 Agent 和要带入的项目上下文。' : ''
  return view
}

function shortWindow(window: QuotaWindow) {
  const mins = window.windowMinutes
  const period = !mins ? '' : mins % 1440 === 0 ? mins / 1440 + '天' :
    mins % 60 === 0 ? mins / 60 + 'h' : mins + '分'
  return [period, formatPercent(window.remainingPercent)].filter(Boolean).join(' ')
}

export function quotaSummary(view: QuotaView, modelId?: string): string {
  if (view.id !== 'codex') return '额度'
  if (view.state === 'expired') return '额度过期'
  if (view.state === 'failed') return '读取失败'
  if (!view.receipt || !['live', 'cached'].includes(view.state)) return '额度'
  const { quota } = view.receipt
  if (codexSpendCapped(quota)) return '消费受限'
  if (view.allowed === false) return quota.buckets.some(b => quotaWindows(b).some(w => w.remainingPercent === 0))
    ? '额度用尽' : '额度受限'
  // Only the exact host-provided model identifier can select a model bucket.
  const specific = modelId && view.models.some(model => model.id === modelId)
    ? quota.buckets.filter(bucket => bucket.normalModelSlug === modelId) : []
  const general = quota.buckets.filter(bucket => !bucket.normalModelSlug && bucket.limitId === 'codex')
  const bucket = specific.length === 1 ? specific[0] : general.length === 1 ? general[0] : null
  const windows = bucket && quotaWindows(bucket)
  if (windows?.length) {
    const window = windows.find(item => item.remainingPercent === 0) ?? windows[0]!
    return (specific.length === 1 ? '模型 ' : '套餐 ') + shortWindow(window)
  }
  return view.allowed === true ? '套餐可用' : '额度待核'
}
