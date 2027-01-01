import { previewLinkProblem } from './accountReconnect.ts'
import { grokRuntimeVerified } from './productAgents.ts'
import type { AgentCapabilityManifest } from './agentCapability'
import { PREVIEW_STORAGE_NOTICE, type PreviewSnapshot } from './nativePreviewModel.ts'
import { AGENT_STATUS_WORDS as STATUS } from './agentStatusWords.ts'
import {
  agentReadiness, authAgentKeyFor, codexUsageLines, GROK_IDENTITY_UNKNOWN, formatStamp, isStale,
  type AccountRow, type AgentAuthSnapshot, type CodexAccountSnapshot, type RuntimeEvidence,
} from './agentAccountModel.ts'

export type AccountHost = {
  activeProjectId?: number | null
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

const observedLabel = (observed: unknown, yes: string, no: string) =>
  observed === true ? yes : observed === false ? no : '未知'

// Read-only presentation. The existing host remains the sole authority for
// starting a process, admitting a chat, reading an account or handling OAuth.
export function describeConnection(row: AccountRow, host: AccountHost, auth: AgentAuthSnapshot | null,
  snapshot: CodexAccountSnapshot | null, nowMs: number) {
  const offline = hostUnavailable(host, auth)
  if (row.id === 'grok-build') {
    const preview = host.previewSnapshot
    const state = preview?.agents?.['cursor-agent']
    const cli = !offline && (state?.install?.available === true || state?.install?.grokBuildDetected === true)
    const verified = !offline && !preview?.closed && !preview?.storeError && grokRuntimeVerified(state)
    const problem = previewLinkProblem(state)
    const handshake = verified && state?.connected && !state.connecting && state.blocked === false && !problem
    return {
      installation: cli ? '已发现 CLI' : !offline && state?.install?.ideDetected ? '已安装编辑器' : '未知',
      discovered: cli ? '可发现' : '未知',
      connection: handshake ? STATUS.handshakeOnly : verified && state?.connecting ? STATUS.connecting : '未知',
      authorization: '未知', run: '受限',
      reason: preview?.storeError ? PREVIEW_STORAGE_NOTICE : offline ? null : problem ?? (handshake ? GROK_IDENTITY_UNKNOWN : '尚未核实旧版运行时与登录身份。'),
      historical: auth?.agents['cursor-agent']?.auth?.status === 'signedIn',
      sourceLabel: '本机安装与协议核对', hasUsage: false, refreshOnly: true,
      discoveryNote: cli ? '已发现命令行工具。安装记录不代表账户授权。' : null, models: [] as string[],
      lockProbe: true, lockRead: true, lockAuth: true, lockConnection: true,
    }
  }
  const key = row.id
  const previewKey = key === 'deepseek-harness' ? 'dsh' : key
  const manifest = host.manifests?.find(item => item.agentId === key)
  const preview = host.previewSnapshot
  const codex = key === 'codex'
  const state = previewKey === 'codex' ? undefined : preview?.agents?.[previewKey]
  const runtime = host.codexRuntime
  const install = state?.install
  const probe = install?.probe as { installed?: boolean } | undefined
  const available = codex ? host.codexDiscovered : install?.available
  const installation = offline ? '未知'
    : key === 'deepseek-harness' && probe?.installed === true ? '已安装'
    : key === 'minimax-code' && typeof install?.version === 'string' && install.version.trim() ? '已安装'
    : available ? '已发现 CLI' : '未知'
  // Offline mode suppresses the login and connection, not local inventory.
  const discovered = observedLabel(available, '可发现', '未发现')
  const connected = codex ? runtime?.connected : state?.connected
  const problem = previewLinkProblem(state)
  const stale = !codex && (preview?.closed || Boolean(preview?.storeError) || !!problem || state?.blocked && connected)
  const connection = offline ? '未知' : state?.connecting ? STATUS.connecting
    : stale ? '未知' : observedLabel(connected, STATUS.connected, STATUS.disconnected)
  const readiness = agentReadiness(row.id, runtime, snapshot, auth, preview, nowMs, host.activeProjectId)
  const entry = auth?.agents[authAgentKeyFor(row.id)]
  const isolation = install?.isolation as { safe?: boolean } | undefined
  const loginRequired = connected && !stale && (state?.loginAtConnect === false || state?.authState === 'needsLogin')
  const verified = !offline && !stale && !loginRequired && readiness.auth === 'authorized' && row.login.state === 'signed_in'
  const activeSession = !codex && connected === true && preview?.sessions.some(session =>
    session.agent === previewKey && session.open)
  const pending = preview?.sessions.some(session => session.agent === previewKey &&
    (session.locked || session.history.some(turn => turn.state === 'pending' || turn.state === 'unknown')))
  const busy = codex ? host.codexBusy : host.previewBusy || state?.connecting || pending
  const hostBlocked = codex ? runtime?.blocked || available === false || manifest?.availability === 'blocked_by_gate' :
    stale || state?.blocked || state?.safeToStart === false ||
    (key === 'antigravity' && isolation?.safe !== true)
  const missing = codex ? !runtime || available == null : !state || available == null
  const restricted = offline || hostBlocked || Boolean(state?.sendBlockedReason) ||
    readiness.runtime === 'blocked' || manifest?.availability === 'blocked_by_gate'
  // The previous runtime can still say needsLogin after a successful official
  // login. The host needs a user-requested reconnect to verify the new catalog.
  // Never treat this transition as permission to chat or start another login.
  const verifyLogin = state?.authState === 'needsLogin' && state.blocked === false && state.safeToStart === true &&
    !hostBlocked && !offline && available === true && entry?.flow.state === 'succeeded' &&
    !isStale(entry.flow.finishedAt, nowMs) && (
      (key === 'antigravity' && entry.auth.reason === 'loginCompletedReconnectToVerify' && entry.auth.status === 'unconfirmed') ||
      (entry.auth.status === 'signedIn' && !isStale(entry.auth.checkedAt, nowMs) &&
        key === 'minimax-code' && entry.auth.billingSource === 'subscription'))
  const authorization = offline || stale ? '未知' : row.loginWaiting ? '核对中'
    : verifyLogin ? '待核对' : loginRequired || readiness.auth === 'signedOut' ? '未授权'
    : verified ? '已授权' : '未知'
  const runnable = !restricted && !busy && verified && readiness.chat === 'preflightPassed' &&
    available === true && manifest?.availability === 'ready' && manifest.capabilities.plainTextChat &&
    manifest.models.length > 0
  const run = offline ? '受限' : missing ? '未知'
    : restricted ? '受限' : busy ? '忙碌' : runnable ? '可运行' :
    connected === false || readiness.auth === 'signedOut' || readiness.quota === 'exhausted'
      ? STATUS.unavailable : '未知'
  const locked = Boolean(offline || busy || row.loginWaiting || hostBlocked || missing || available !== true ||
    (codex ? runtime?.blocked !== false : state?.safeToStart !== true || state.blocked !== false))
  // Only project our exact native refusal. Never display provider errors
  // (which can include local paths) or use an error to enable an action.
  const needsProgram = !codex && !locked && !restricted && connected === false && !state?.macLifecycle &&
    (state?.lastError === '本机程序尚未确认或已变更，请在「Agent 与账户」手动重新连接。' ||
      (entry?.auth.status === 'blocked' && entry.auth.reason === 'programUnconfirmed'))
  const programAction = key === 'minimax-code' ? '在「更多操作」中点「重新连接运行时」' : '点「重新连接运行时」'
  const reason = !codex && preview?.storeError ? PREVIEW_STORAGE_NOTICE
    : offline ? null
    : !codex && !state ? '尚未取得本机检测结果。'
    : problem ? problem
    : available === false ? '本机未发现可用入口。请打开官方安装说明，安装完成后重新检测。'
    : missing ? '入口尚未确认，请重新核对。'
    : pending ? '有未结束或结果未知的会话，请先核对结果。'
    : busy ? '正在处理任务，请稍后再操作。'
    : needsProgram ? `本机程序首次使用或已更新。请${programAction}，在系统窗口核对程序位置和指纹。`
    : activeSession && verifyLogin ? '当前连接仍有打开的会话，请先结束会话再核对新登录。'
    : verifyLogin ? '登录流程已结束。请手动重新连接，核对授权和可用模型。'
    : loginRequired ? '当前连接要求厂商登录。请完成官方登录，再核对账户和模型。'
    : connected && key === 'deepseek-harness' && state?.catalog?.models?.length === 0
      ? '当前目录没有可核验的账户版 V4.1 Flash。请核对 DeepSeek Harness 登录与版本，不会切换到其他模型或 API。'
    : connected && state?.sendBlockedReason ? '已建立连接，订阅计费尚未核实。不会切换到按量计费。'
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
  const historical = !verified && (row.login.state === 'signed_in' ||
    (row.login.state === 'signed_out' && authorization !== '未授权') ||
    (row.billing.state !== 'unknown' && (key !== 'deepseek-harness' || offline)))
  const observed = readiness.evidenceAt
  const checked = observed && !isStale(observed, nowMs) ? formatStamp(observed * 1000) : null
  const source = codex ? 'Codex 官方账号、额度与用量接口'
    : key === 'deepseek-harness' ? '已打开会话的模型目录'
    : key === 'antigravity' ? '本机隔离连接与官方授权结果'
    : '本机连接与官方登录状态'
  const sourceLabel = [source, checked, historical ? '仅供参考，请重新核对' : null].filter(Boolean).join(' · ')
  const lockProbe = Boolean(offline || busy || row.loginWaiting || preview?.closed || state?.blocked || preview?.storeError)
  return {
    installation, discovered, connection, authorization, run, reason, historical, sourceLabel,
    hasUsage: codex && codexUsageLines(snapshot).length > 0,
    refreshOnly: available !== true || state?.safeToStart !== true,
    discoveryNote: !offline && !stale && connected && state?.hello?.protocolVersion === 1
      ? ['已完成 ACP 1 握手', state.hello.sessionList && (state.hello.sessionResume || state.hello.loadSession)
          ? '可核对原生会话' : '未确认原生会话恢复'].join(' · ') : null,
    models: connected && !loginRequired && !restricted && readiness.models === 'available' ? manifest?.models.map(model => model.label) ?? [] : [],
    lockProbe,
    lockRead: Boolean(busy || row.loginWaiting || hostBlocked || runtime?.connected === false),
    lockAuth: locked || verifyLogin,
    lockConnection: locked || !!activeSession || (restricted && !verifyLogin) || (codex && connected !== false),
  }
}
