// Read-only projection for the bottom Agent quick-status cards.
//
// The dock reuses the same account snapshots and session lists as the rest of
// the workbench. Missing data stays "not read" / "unknown"; this module never
// invents an account, a quota percentage or a running task count.

import {
  presentAgentStatus, previewHostFor,
  type AgentCapabilityManifest,
  type AgentId,
} from './agentCapability.ts'
import {
  buildAccountRows,
  type AccountAgentId,
  type AccountRow,
  type AgentAuthSnapshot,
  type CodexAccountSnapshot,
  type Tone,
} from './agentAccountModel.ts'
import type { PreviewSnapshot } from './nativePreviewModel'
import { macConnectionWarning } from './macRuntimeRecovery.ts'
import { describeConnection, type AccountHost } from './accountConnection.ts'
import type { UnifiedSession } from './unifiedSession'
import type { PendingDecision } from './GlobalActivityDrawer'

const ACCOUNT_TO_AGENT: Record<AccountAgentId, AgentId> = {
  codex: 'codex',
  'deepseek-harness': 'deepseek-harness',
  antigravity: 'antigravity',
  'minimax-code': 'minimax-code',
  'grok-build': 'grok-build',
}

export type QuickTaskStatus = {
  known: boolean
  running: number
  attention: number
  label: string
  tone: Tone
}

export type QuickStatus = {
  agentId: AgentId
  displayName: string
  connectionLabel: string
  connectionTone: 'is-ready' | 'is-idle' | 'is-blocked'
  connectionReason: string | null
  accountLabel: string
  accountDetail: string
  accountTone: Tone
  billingLabel: string
  quotaLabel: string
  quotaLines: string[]
  quotaTone: Tone
  readAt: number | null
  tasks: QuickTaskStatus
  modelCount: number
}

// The dock chip carries the same four fields as the panel it opens, and the
// names of the fields travel with them: a reader of the chip alone has to
// know what "未读取" is about.
export function agentStatusDetail(status: QuickStatus): string {
  const account = status.accountLabel === '已登录' ? '上次核对时已登录' : status.accountLabel
  return `连接${status.connectionLabel}，账号${account}，额度${status.quotaLabel}，${status.tasks.label}`
}

export type QuickStatusInput = {
  accountHost?: Pick<AccountHost, 'codexRuntime' | 'codexDiscovered' | 'noProviderMode'> & {
    macConnection?: 'available' | 'connecting' | 'restricted' | 'missing' | 'unverified' | 'rejected' | 'enabled' | undefined
  }
  manifests: readonly AgentCapabilityManifest[]
  snapshot?: CodexAccountSnapshot | null | undefined
  preview?: PreviewSnapshot | null | undefined
  auth?: AgentAuthSnapshot | null | undefined
  sessions?: readonly UnifiedSession[] | undefined
  pendingDecisions?: readonly PendingDecision[] | undefined
  nowMs: number
}

function accountDetail(row: AccountRow): string {
  switch (row.login.state) {
    case 'signed_in':
      return row.login.detail
    case 'waiting':
    case 'cancelling':
    case 'cancelled':
    case 'failed':
    case 'expired':
      return row.login.detail
    case 'signed_out':
      return '当前未登录，请先登录。'
    case 'not_integrated':
      return '暂未接入此 Agent。'
    case 'blocked':
      return '当前无法确认登录状态。'
    default:
      return '尚未确认登录状态。'
  }
}

function taskStatus(
  agentId: AgentId,
  sessions: readonly UnifiedSession[] | undefined,
  pending: readonly PendingDecision[] | undefined,
): QuickTaskStatus {
  if (!sessions && !pending) {
    return { known: false, running: 0, attention: 0, label: '任务状态暂不可用', tone: 'is-idle' }
  }
  const owned = (sessions ?? []).filter(session => session.agentId === agentId)
  const running = owned.filter(session => session.status === 'running').length
  const sessionAttention = owned.filter(session => session.status === 'needs_human' || session.status === 'error').length
  const pendingCount = (pending ?? []).filter(item => item.agentId === agentId).length
  const attention = Math.max(sessionAttention, pendingCount)
  const label = running > 0 && attention > 0
    ? `${running} 个运行中 · ${attention} 项待处理`
    : running > 0
      ? `${running} 个运行中`
      : attention > 0
        ? `${attention} 项待处理`
        : '暂无运行中的任务'
  return {
    known: true,
    running,
    attention,
    label,
    tone: running + attention > 0 ? 'is-blocked' : 'is-ready',
  }
}

export function buildQuickStatuses(input: QuickStatusInput): Partial<Record<AgentId, QuickStatus>> {
  const rows = buildAccountRows({
    snapshot: input.snapshot ?? null,
    preview: input.preview ?? null,
    auth: input.auth ?? null,
    nowMs: input.nowMs,
  })
  const byAgent = new Map<AgentId, AccountRow>()
  for (const row of rows) byAgent.set(ACCOUNT_TO_AGENT[row.id], row)
  const result: Partial<Record<AgentId, QuickStatus>> = {}
  for (const manifest of input.manifests) {
    const status = presentAgentStatus(manifest)
    const row = byAgent.get(manifest.agentId)
    const evidence = row && describeConnection(row, {
      noProviderMode: null, ...input.accountHost,
      previewSnapshot: input.preview ?? null, manifests: input.manifests,
    }, input.auth ?? null, input.snapshot ?? null, input.nowMs)
    const shared = manifest.agentId === 'grok-build'
    const mac = input.accountHost?.macConnection
    const hostKey = previewHostFor(manifest.agentId)
    const warning = hostKey && input.accountHost?.noProviderMode === false &&
      !input.preview?.noProviderMode && !input.auth?.noProviderMode
      ? macConnectionWarning(input.preview?.agents?.[hostKey]) : null
    const historical = !!warning || evidence?.historical
    const macGate = mac && input.accountHost?.noProviderMode === false &&
      (hostKey ? input.preview?.agents?.[hostKey]?.safeToStart !== true
        : !input.accountHost?.codexRuntime?.connected && mac !== 'enabled')
    const local = warning ? [warning.label, warning.reason] : !macGate ? null
      : manifest.agentId !== 'codex' ? ['连接未开放', '可在「Agent 与账户」核对本机安装。']
      : mac === 'available' ? ['可连接', '已核验独立安装，连接后可登录并查看额度。']
      : mac === 'connecting' ? ['正在连接', '请在系统提示中确认。']
      : mac === 'unverified' ? ['待核验', '请在「Agent 与账户」选择本机 Codex，核验版本和签名。']
      : mac === 'missing' ? ['需要安装', '请在「Agent 与账户」查看安装指引。']
      : mac === 'rejected' ? ['需要修复', '未能核验安装，请在「Agent 与账户」查看修复指引。']
      : ['未连接', '请在「Agent 与账户」核对连接条件。']
    result[manifest.agentId] = {
      agentId: manifest.agentId,
      displayName: manifest.displayName,
      connectionLabel: local?.[0] ?? (shared ? evidence?.connection ?? '未知' : status.label),
      connectionTone: warning ? 'is-blocked' : local ? 'is-idle' : shared && status.tone === 'is-ready' ? 'is-idle' : status.tone,
      connectionReason: local?.[1] ?? (shared ? evidence?.reason ?? status.reason : status.reason),
      accountLabel: historical ? '未确认登录' : row?.login.label ?? '未接入',
      accountDetail: historical ? '上次记录无法证明当前连接的授权与计费。' : row ? accountDetail(row) : '暂未接入此 Agent。',
      accountTone: historical ? 'is-idle' : row?.login.tone ?? 'is-idle',
      billingLabel: historical ? '未知' : row?.billing.label ?? '未知',
      quotaLabel: historical ? '未知' : row?.quota.label ?? '未接入',
      quotaLines: historical ? [] : row?.lines ?? [],
      quotaTone: historical ? 'is-idle' : row?.quota.tone ?? 'is-idle',
      readAt: manifest.agentId === 'codex' ? input.snapshot?.readAt ?? null : null,
      tasks: taskStatus(manifest.agentId, input.sessions, input.pendingDecisions),
      modelCount: shared || warning ? 0 : manifest.models.length,
    }
  }
  return result
}
