import type { AgentCapabilityManifest } from './agentCapability'
import type { PreviewSnapshot } from './nativePreviewModel'
import {
  agentReadiness, authAgentKeyFor, codexUsageLines, formatStamp, isStale,
  type AccountRow, type AgentAuthSnapshot, type CodexAccountSnapshot, type RuntimeEvidence,
} from './agentAccountModel.ts'

export type AccountHost = {
  previewSnapshot: PreviewSnapshot | null
  noProviderMode: boolean | null
  manifests?: readonly AgentCapabilityManifest[]
  codexRuntime?: RuntimeEvidence
  codexDiscovered?: boolean | undefined
  codexBusy?: boolean
  previewBusy?: boolean
}

export function hostUnavailable(host: AccountHost, auth: AgentAuthSnapshot | null) {
  return host.noProviderMode !== false || auth?.noProviderMode === true || host.previewSnapshot?.noProviderMode === true
}

// A shared adapter reports one selected executable. An editor installation
// proves neither CLI availability nor either product's authorization.
function cursorEntry(install?: Record<string, unknown>) {
  if (install?.available !== true) return 'Cursor、Grok Build 共用一个入口，独立命令行工具尚未确认。'
  switch (install.cliKind) {
    case 'cursor-agent': return '当前入口为 Cursor。Grok Build 未单独连接。'
    case 'grok': return '当前入口为 Grok Build。Cursor 未单独连接。'
    default: return 'Cursor、Grok Build 共用一个入口，类型未知。'
  }
}

const observedLabel = (observed: unknown, yes: string, no: string) =>
  observed === true ? yes : observed === false ? no : '未知'

// Read-only presentation. The existing host remains the sole authority for
// starting a process, admitting a chat, reading an account or handling OAuth.
export function describeConnection(row: AccountRow, host: AccountHost, auth: AgentAuthSnapshot | null,
  snapshot: CodexAccountSnapshot | null, nowMs: number) {
  const key = row.id === 'cursor' ? 'cursor-agent' : row.id
  const previewKey = key === 'deepseek-harness' ? 'dsh' : key
  const manifest = host.manifests?.find(item => item.agentId === key)
  const preview = host.previewSnapshot
  const codex = key === 'codex'
  const state = previewKey === 'codex' ? undefined : preview?.agents?.[previewKey]
  const runtime = host.codexRuntime
  const install = state?.install
  const probe = install?.probe as { installed?: boolean } | undefined
  const installation = key === 'deepseek-harness' && probe?.installed === true ? '已安装'
    : key === 'cursor-agent' && install?.ideDetected === true ? '已安装编辑器'
    : key === 'minimax-code' && typeof install?.version === 'string' && install.version.trim() ? '已安装'
    : '未知'
  const available = codex ? host.codexDiscovered : install?.available
  const discovered = observedLabel(available, '可发现', '未发现')
  const connected = codex ? runtime?.connected : state?.connected
  const connection = state?.connecting ? '正在连接' : observedLabel(connected, '已连接', '未连接')
  const readiness = agentReadiness(row.id, runtime, snapshot, auth, preview, nowMs)
  const entry = auth?.agents[authAgentKeyFor(row.id)]
  const knownCli = key !== 'cursor-agent' || install?.cliKind === 'grok' || install?.cliKind === 'cursor-agent'
  const cliMismatch = key === 'cursor-agent' && entry?.auth.status === 'signedIn' &&
    entry.auth.accountLabel !== (install?.cliKind === 'grok' ? 'Grok Build CLI' : 'Cursor Agent CLI')
  const verified = readiness.auth === 'authorized' && !cliMismatch && knownCli && row.login.state === 'signed_in' &&
    (key !== 'cursor-agent' || (available === true && entry?.auth.status === 'signedIn' &&
      !isStale(entry.auth.checkedAt, nowMs)))
  const isolation = install?.isolation as { safe?: boolean } | undefined
  const offline = hostUnavailable(host, auth)
  const pending = preview?.sessions.some(session => session.agent === previewKey &&
    (session.locked || session.history.some(turn => turn.state === 'pending' || turn.state === 'unknown')))
  const busy = codex ? host.codexBusy : host.previewBusy || state?.connecting || pending
  const hostBlocked = codex ? runtime?.blocked || available === false || manifest?.availability === 'blocked_by_gate' :
    preview?.closed || Boolean(preview?.storeError) || state?.blocked || state?.safeToStart === false ||
    (key === 'antigravity' && isolation?.safe !== true)
  const missing = codex ? !runtime || available == null : !state || available == null || (available === true && !knownCli)
  const restricted = offline || hostBlocked || manifest?.availability === 'blocked_by_gate'
  // The previous runtime can still say needsLogin after a successful official
  // login. The host needs a user-requested reconnect to verify the new catalog.
  // Never treat this transition as permission to chat or start another login.
  const verifyLogin = state?.authState === 'needsLogin' && state.blocked === false && state.safeToStart === true &&
    !hostBlocked && !offline && available === true && entry?.flow.state === 'succeeded' &&
    !isStale(entry.flow.finishedAt, nowMs) && (
      (key === 'antigravity' && entry.auth.reason === 'loginCompletedReconnectToVerify' && entry.auth.status === 'unconfirmed') ||
      (entry.auth.status === 'signedIn' && !isStale(entry.auth.checkedAt, nowMs) &&
        ((key === 'minimax-code' && entry.auth.billingSource === 'subscription') ||
          (key === 'cursor-agent' && knownCli && !cliMismatch))))
  const authorization = row.loginWaiting ? '核对中' : verifyLogin ? '待核对' : readiness.auth === 'signedOut' ? '未授权'
    : verified ? '已授权' : '未知'
  const runnable = !restricted && !busy && verified && readiness.chat === 'preflightPassed' &&
    available === true && manifest?.availability === 'ready' && manifest.capabilities.plainTextChat &&
    manifest.models.length > 0
  const run = offline ? '受限' : missing ? '未知' : restricted ? '受限' : busy ? '忙碌' : runnable ? '可运行' :
    connected === false || readiness.auth === 'signedOut' || readiness.quota === 'exhausted' ? '暂不可用' : '未知'
  const reason = offline ? null
    : !codex && !state ? '尚未取得本机检测结果。'
    : available === false ? '本机未发现可用入口，请检查安装和运行环境。'
    : missing ? '入口尚未确认，请重新核对。'
    : pending ? '有未结束或结果未知的会话，请先核对结果。'
    : cliMismatch ? '命令行工具与上次授权记录不一致，请刷新状态。'
    : busy ? '正在处理任务，请稍后再操作。'
    : verifyLogin ? '登录流程已结束。请手动重新连接，核对授权和可用模型。'
    : manifest?.blockReasonUserCopy ?? (state?.lastError && !connected ? '上次连接未成功，请重新核对登录和连接状态。'
      : readiness.quota === 'exhausted' ? '当前普通额度已用尽。'
      : hostBlocked || (!codex && state?.safeToStart !== true) ? '本机尚不满足安全连接条件。'
      : key === 'deepseek-harness' ? '请在 DeepSeek Harness 应用内登录。此通道不支持核对当前授权。'
      : key === 'antigravity' ? '此处仅授权 Antigravity，与 Libravion 主账号分开。'
      : key === 'minimax-code' && (!verified || entry?.auth.billingSource !== 'subscription')
        ? '请刷新并核对订阅状态。此入口不使用按量付费密钥。'
      : codex && connected && snapshot?.account.type === 'apiKey' ? '此入口需要 ChatGPT 账号。'
      : codex && connected && !verified ? '请读取当前连接的账号与额度。'
      : null)
  const historical = row.login.state === 'signed_in' && !verified
  const observed = readiness.evidenceAt
  const checked = observed && !isStale(observed, nowMs) ? formatStamp(observed * 1000) : null
  const source = codex ? 'Codex 官方账号、额度与用量接口'
    : key === 'deepseek-harness' ? '已打开会话的模型目录'
    : key === 'antigravity' ? '本机隔离连接与官方授权结果'
    : '本机连接与官方登录状态'
  const sourceLabel = [source, checked, historical ? '仅供参考，请重新核对' : null].filter(Boolean).join(' · ')
  const lockProbe = Boolean(offline || busy || row.loginWaiting || preview?.closed || state?.blocked || preview?.storeError)
  const locked = Boolean(offline || busy || row.loginWaiting || hostBlocked || missing || available !== true ||
    (codex ? runtime?.blocked !== false : state?.safeToStart !== true || state.blocked !== false))
  return {
    installation, discovered, connection, authorization, run, reason, historical, sourceLabel,
    hasUsage: codex && codexUsageLines(snapshot).length > 0,
    refreshOnly: available !== true || state?.safeToStart !== true || !knownCli,
    cursor: key === 'cursor-agent' ? cursorEntry(install) : null,
    models: connected && !restricted ? manifest?.models.map(model => model.label) ?? [] : [],
    lockProbe,
    lockRead: Boolean(busy || row.loginWaiting || hostBlocked || runtime?.connected === false),
    lockAuth: locked || verifyLogin,
    lockConnection: locked || (restricted && !verifyLogin) || (codex && connected !== false),
  }
}
