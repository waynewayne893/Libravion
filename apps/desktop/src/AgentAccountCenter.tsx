import { NativeInstallGuide } from './NativeInstallGuide'
import { AgentLogo } from './AgentLogo'
import { grokRuntimeVerified } from './productAgents.ts'
import { macClientFacts, previewKeyFor, type ProjectHistory } from './macClientFacts'
import { AGENT_STATUS_WORDS as STATUS, isReadyStatusWord } from './agentStatusWords'
import { macProgramChange, macRecovery } from './macRuntimeRecovery'
// Agent & Account Center: one compact card per Agent inside the existing
// "Agent 与账户" settings tab. Opening the tab never contacts a vendor or
// starts a login flow. Every read, auth probe, official browser sign-in,
// cancel and reconnect happens only on an explicit user click.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { peekAgentFocus, subscribeAgentFocus } from './agentFocusStore'
import { productAgentIds } from './productAgents.ts'
import { invoke } from '@tauri-apps/api/core'
import { provider } from './providers/driver'
import { copyToClipboard } from './clipboard'
import {
  accountGeneration,
  commitAgentAuth,
  commitCodexSnapshot,
  peekAgentAuth,
  peekCodexSnapshot,
  subscribeAgentAuth,
  subscribeCodexSnapshot,
} from './agentAccountStore'
import {
  ACCOUNT_CENTER_NOTICE,
  authAgentKeyFor,
  buildAccountRows,
  codexFailureDetail,
  codexLoginFailure,
  codexOrdinaryQuota,
  mergeCodexSnapshot,
  parseAgentAuthSnapshot,
  parseCodexSnapshot,
  type AccountAgentId,
  type AccountRow,
  type AgentAuthSnapshot,
  type PartView,
} from './agentAccountModel'
import type { PreviewSnapshot } from './nativePreviewModel'
import { describeConnection, hostUnavailable, type AccountHost } from './accountConnection'
import type { LoginRefresh } from './accounts/useLoginRefresh'
import { confirmedPreviewDisconnect, type ReconnectResult } from './accountReconnect'
import { GoogleAccount, unsupportedNativeHost } from './GoogleAccount'
import type { GoogleIdentityControls } from './googleIdentity'
import { MacEnvironment, chooseMacCli, installationLabel, revealCodexInstaller, useMacEnvironment, type MacInspection } from './MacEnvironment'
import { onboardingActionLabel, parseAgentOnboardingSnapshot, type AgentOnboardingItem } from './agentOnboarding'
import type { MacActivation } from './MacConnection'
import './agentAccount.css'

export const READ_CODEX_LABEL = '读取 Codex 账号与额度'
export const PROBE_AUTH_LABEL = '刷新状态'
export const START_GOOGLE_LOGIN_LABEL = '使用 Google 登录'
export const START_LOGIN_LABEL = '使用官方账号登录'
export const CANCEL_LOGIN_LABEL = '取消登录'
export const RECONNECT_LABEL = '重新连接运行时'
export const NO_PROVIDER_REASON = '当前为离线模式，已暂停登录、连接和账号读取。'
const COPY_COMMAND_LABEL = '复制官方登录命令'
const COPY_INSTALL_LABEL = '复制 CLI 安装命令'
const UNREADABLE_ANSWER = '未取得可识别的账号与额度结果，显示未更新。'
const INTERRUPTED_READ = '账号读取未完成，显示未更新。'

function codexLoginResult(result: AgentAuthSnapshot) {
  const read = result.codexReadback
  return read?.connection === 'connected' && read.account.type === 'chatgpt' &&
    read.account.status === 'signedIn' && !read.account.failure
    ? '已核对 ChatGPT 账户，请重新连接以刷新模型目录。'
    : '登录流程已结束，请重新连接后核对当前账户。'
}

export type AgentAccountCenterProps = AccountHost & {
  loginRefresh?: LoginRefresh
  onCliBound?: () => void
  macHost?: boolean
  projectHistory?: ProjectHistory | undefined
  macEnvironment?: MacInspection
  macActivation?: MacActivation
  macB1Chat?: boolean
  googleIdentity?: GoogleIdentityControls
  /** Host callback invoked only when the user elects to reconnect. */
  onReconnectAgent?: (agent: AccountAgentId, signal: AbortSignal) => Promise<ReconnectResult>
  onDisconnectAgent?: (agent: AccountAgentId, signal: AbortSignal) => Promise<boolean>
  /** Optional preview snapshot refresh invoked after an explicit auth probe. */
  onAfterAuthProbe?: () => Promise<void>
  /** Read-only Windows program discovery. Never runs the provider. */
  onCodexInstallDetected?: (signal: AbortSignal, candidate: boolean) => Promise<void>
}

function Fact({ title, view }: { title: string; view: PartView }) {
  return (
    <>
      <dt>{title}</dt>
      <dd>
        <span className={'control-chip ' + view.tone}>{view.label}</span>
        <span className="agent-account-detail">{view.detail}</span>
      </dd>
    </>
  )
}

export function accountSummaryDetail(row: AccountRow): string {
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
    case 'unconfirmed':
      return row.login.detail
    case 'not_integrated':
      return '暂未接入此 Agent，请在对应应用中登录。'
    case 'blocked':
      return '当前无法确认登录状态。'
    default:
      return '尚未确认登录状态。'
  }
}

const MAC_RESULT_UNKNOWN = '未确认操作结果。请核对当前连接和退出状态。'
type MacOperation = 'refreshExit' | 'reconcileExit' | 'inspectClient' | 'enableRuntime' | 'disableRuntime' | 'connectPreview' | 'disconnectPreview' | 'copyCursorLogin' | 'copyMinimaxLogin' | 'activate' | 'read' | 'login' | 'cancel' | 'reconnect' | 'disconnect' | 'select' | 'autoBind' | 'installer'
type MacTask = { agent: AccountAgentId; operation: MacOperation }

function MacAgentCard({ row, status, host, local, admitted, offline, task, waiting, account, notice, onOperation }: {
  row: AccountRow
  status: ReturnType<typeof describeConnection>
  host: AgentAccountCenterProps
  local: MacInspection
  admitted: boolean
  offline: boolean
  task: MacTask | null
  waiting: boolean
  account: ReturnType<typeof peekCodexSnapshot>
  notice: string
  onOperation: (operation: MacOperation, agent: AccountAgentId) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [confirmEpoch, setConfirmEpoch] = useState<number | null>(null)
  const latest = useRef<symbol | null>(null)
  const token = Symbol()
  useLayoutEffect(() => {
    latest.current = token
    return () => { latest.current = null }
  })
  const codex = row.id === 'codex'
  const runtime = host.codexRuntime
  const activation = host.macActivation
  const report = local.report
  const previewKey = previewKeyFor(row.id)
  const previewState = previewKey ? host.previewSnapshot?.agents?.[previewKey] : undefined
  const recovery = macRecovery(previewState)
  const lifecycle = previewState?.macLifecycle
  const isolatedLogin = row.id === 'minimax-code' && lifecycle?.authorized && lifecycle.profile === 'isolated'
  const failed = lifecycle?.phase === 'failed'
  const macPreviewEnabled = !codex && (row.id === 'grok-build' ? grokRuntimeVerified(previewState) : previewState?.safeToStart === true)
  const macPreviewConnected = macPreviewEnabled && previewState?.connected === true && previewState?.blocked !== true
  const loginChallenge = macPreviewConnected && previewState?.authState === 'needsLogin' && row.id !== 'deepseek-harness'
  const missingFlash = macPreviewConnected && row.id === 'deepseek-harness' &&
    previewState?.catalog?.models?.length === 0
  const agy = row.id === 'antigravity' && report?.personal && report.antigravity !== undefined &&
    report.antigravity !== 'unavailable'
  const program = !codex && report?.personal && !offline && !recovery
    ? macProgramChange(previewState, agy ? report.agyVerifiedVersion : null) : null
  const needBinding = agy && report.antigravity !== 'bound'
  const canRenew = program?.renew && !needBinding
  const connected = codex && admitted && runtime?.connected === true
  const changed = connected && runtime?.epoch === null
  const current = connected && account?.catalogEpoch != null && account.catalogEpoch === runtime?.epoch &&
    account.connection === 'connected'
  const verified = current && status.authorization === '已授权' && account.account.type === 'chatgpt'
  const needsLogin = current && status.authorization === '未授权'
  const wrongType = current && account.account.type === 'apiKey'
  const exhausted = verified && codexOrdinaryQuota(account, Date.now()) === false
  const userBusy = Boolean(host.codexBusy || host.previewBusy)
  const locked = Boolean(offline || task || activation?.pending || report?.offline)
  const canUse = codex && admitted && report?.package === 'verified' && report.permitted === true &&
    report.enabled === true
  const canSwitch = connected && canUse && !status.lockAuth && !waiting && !locked &&
    !!runtime?.epoch && (verified || wrongType)
  const confirming = canSwitch && confirmEpoch !== null && confirmEpoch === runtime?.epoch
  useLayoutEffect(() => {
    if (!canSwitch || runtime?.epoch !== confirmEpoch) setConfirmEpoch(null)
  }, [canSwitch, confirmEpoch, runtime?.epoch])

  const localStatus = installationLabel(report, row.id)
  const checking = report === undefined && !offline
  const needsInstall = codex && !connected && (report?.package === 'missing' || report?.package === 'rejected')
  const canReveal = needsInstall && report.personal && report.installerBound === true && !report.standalone && !report.selected
  const active = task?.agent === row.id ? task.operation : null
  const autoBind = !recovery && !connected && report?.personal === true && !report.offline &&
    (codex ? report.standalone === true && report.permitted === true && report.package !== 'verified' && !report.selected
      : agy && report.agyCandidate === true && !previewState?.connected && !previewState?.connecting &&
        (report.antigravity === 'unbound' || report.antigravity === 'changed'))
  const state = offline || report?.offline ? '已暂停'
    : active === 'autoBind' ? '核验已有程序中'
    : active === 'select' ? '选择文件中'
    : active === 'installer' ? '校验安装包中'
    : active === 'inspectClient' ? STATUS.checking
    : active === 'enableRuntime' ? '授权中'
    : active === 'connectPreview' ? STATUS.connecting
    : active === 'reconnect' && !codex ? '正在核对登录'
    : active === 'disconnectPreview' ? '正在断开'
    : active === 'refreshExit' || active === 'reconcileExit' ? STATUS.checking
    : active === 'disableRuntime' ? '正在停用'
    : recovery ? recovery.label
    : program && needBinding ? '需要重新核验程序'
    : program ? program.label
    : failed ? '连接失败'
    : previewKey && report?.personal && !previewState ? STATUS.pending
    : !codex ? checking ? STATUS.checking : report === null ? '连接异常'
      : macPreviewConnected && previewState?.authState === 'needsLogin' ? STATUS.needsLogin
      : missingFlash ? STATUS.handshakeOnly
      : macPreviewConnected && row.id !== 'grok-build' && previewState?.loginAtConnect === true &&
        previewState.sendBlockedReason ? '已登录 · ' + STATUS.sendingLimited
      : macPreviewConnected ? row.id === 'grok-build' || previewState?.sendBlockedReason
        ? STATUS.handshakeOnly
        : previewState?.authState === 'verified' ? STATUS.chatReady : STATUS.connected
      : macPreviewEnabled ? STATUS.connectable
      : lifecycle?.authorized ? STATUS.connectedPending : STATUS.unavailable
    : row.loginWaiting ? '等待登录'
    : active === 'disconnect' ? '正在断开'
    : active === 'read' ? '正在读取'
    : active === 'reconnect' || activation?.pending ? STATUS.connecting
    : checking ? STATUS.checking
    : report === null ? '检查失败'
    : !report?.permitted ? STATUS.unavailable
    : report.package === 'missing' && report.standalone ? STATUS.pending
    : report.package === 'missing' ? STATUS.needsInstall
    : report.package === 'rejected' ? STATUS.needsRepair
    : !admitted ? activation?.available && !activation.disabled ? STATUS.connectable : STATUS.disconnected
    : !connected ? STATUS.disconnected
    : userBusy ? '使用中'
    : changed ? STATUS.connectedPending
    : exhausted ? STATUS.quotaLimited
    : verified && status.run === '可运行' ? STATUS.chatReady
    : wrongType ? '需要 ChatGPT 账号'
    : needsLogin ? STATUS.needsLogin
    : verified ? '已授权'
    : STATUS.connectedPending
  const message = offline || report?.offline ? ''
    : recovery ? recovery.detail
    : program && needBinding ? program.detail + '请先核验并保存本机程序，再确认运行授权。'
    : program ? program.detail
    : failed ? macPreviewEnabled ? '退出已核对。再次连接需要你手动操作。' : '请核对运行授权和程序版本。'
    : checking ? ''
    : loginChallenge && needBinding ? '请先断开连接，重新核验本机程序，再核对厂商登录。'
    : loginChallenge ? '厂商要求登录。断开连接后，点「' +
      (isolatedLogin ? '登录隔离账户…' : '登录原生 CLI…') + '」。完成后重新连接，核对登录和模型。'
    : macPreviewConnected && previewState?.authState === 'needsLogin'
      ? '请在 DeepSeek Harness 中核对账户。隔离会话不会读取个人登录。'
    : missingFlash ? '本次目录未确认账户版 V4.1 Flash。请核对 DeepSeek Harness 账户和版本。' +
      (previewState?.sendBlockedReason ? '订阅计费尚未核实，按量付费未获授权。' : '不会切换到其他模型或 API。')
    : macPreviewConnected && previewState?.sendBlockedReason
      ? '订阅计费尚未核实，按量付费未获授权。当前连接不能发送消息。'
    : agy ? report.antigravity === 'bound'
      ? '可向官方服务核对模型与额度。未确认订阅范围前，不能发送消息。'
      : report.antigravity === 'changed'
      ? '原程序已变更或无法核验。请重新选择官方版本，连接仍受限。'
      : '可核验官方 ARM64 版 1.6.2 至 1.6.6 的 ~/.local/bin/agy。仅保存选择，不会登录或连接。'
    : row.id === 'deepseek-harness' ? '在离线临时目录验证新建、关闭和恢复会话，不会使用个人项目。'
    : row.id === 'minimax-code' ? '核对 MiniMax Code 的会话协议。不会迁移个人配置或访问自定义服务。'
    : row.id === 'grok-build' ? '仅核对旧版 cursor-agent 协议。登录与计费由该命令行工具的账户负责，暂不可发送或恢复。'
    : !codex ? '请先核对官方客户端。'
    : row.loginWaiting ? '请在系统浏览器完成授权，也可以取消登录。'
    : report === null ? '检查失败后仍可手动选择本机命令行工具。'
    : !report?.permitted ? '本次运行不允许连接。'
    : report.package === 'rejected' ? '独立包校验失败。请重新选择可信版本。'
    : report.package === 'missing' && report.standalone ? '发现本机 Codex 目录。可直接核验并复用，或选择 bin/codex 核验版本和签名。'
    : report.package === 'missing' ? '连接需要经核验的 Codex 0.179.0 独立包。'
    : !admitted ? activation?.blocker || (activation?.available
      ? '已核验独立版 0.179.0。连接后可使用官方账号登录。'
      : '请重新检查安装和当前连接权限。')
    : !connected ? status.lockConnection ? status.reason || '请先核对当前任务状态。'
      : '重新连接后将核对账号和额度，不会自动发送消息。'
    : userBusy ? '当前操作结束后可管理连接。'
    : changed ? '重新连接后会核对账号、模型和额度，不会自动发送消息。'
    : status.lockRead ? '请先核对活动中的任务和连接状态。'
    : needsLogin ? '请使用 ChatGPT 账号完成官方登录。'
    : wrongType ? '此连接仅使用 ChatGPT 订阅，请切换账号。'
    : verified ? [account.account.emailMasked, account.account.planType, exhausted ? '请查看额度详情' :
        status.run === '可运行' ? '已授权' : '请核对模型与额度'].filter(Boolean).join(' · ')
    : current && account.account.failure ? codexFailureDetail(account.account.failure)
    : '读取当前连接的账号与额度，确认是否可用。'

  const action = (operation: MacOperation, label: string, blocked = false, main = false) => {
    const disabled = locked || blocked || (waiting && operation !== 'cancel')
    return (
      <button tabIndex={0} type="button" id={`agent-account-${operation}-${row.id}`}
        className={main ? codex ? 'primary' : 'control-chip' : 'control-link'}
        aria-label={`${label}（${row.displayName}）`} disabled={disabled}
        title={disabled ? message || '请等待当前操作结束。' : undefined}
        onClick={() => { if (!disabled && latest.current === token) onOperation(operation, row.id) }}>
        {label}
      </button>
    )
  }
  const select = (main = false) => action('select', codex || agy ? '选择本机 CLI…' : '核对文件类型…',
    userBusy || checking || connected, main)
  const change = (main = false) => <button tabIndex={0} type="button"
    className={main ? 'primary' : 'control-link'} disabled={!canSwitch}
    onClick={() => { if (canSwitch && latest.current === token) setConfirmEpoch(runtime?.epoch ?? null) }}>切换账号</button>
  const primary = offline || report?.offline ? null
    : recovery ? recovery.disconnect
      ? action('disconnectPreview', recovery.disconnect, userBusy, true)
      : recovery.record ? action('reconcileExit', recovery.record.label, userBusy, true)
      : action('refreshExit', '刷新连接状态', userBusy, true)
    : autoBind ? action('autoBind', agy && report.antigravity === 'changed' ? '重新核验本机程序…' : '核验并复用已有 CLI', userBusy || checking, true)
    : loginChallenge ? action('disconnectPreview', '断开连接', userBusy || checking, true)
    : needBinding ? select(true)
    : canRenew ? action('enableRuntime', '重新核验并授权…', userBusy || checking, true)
    : program ? action('refreshExit', '重新检测程序', userBusy || checking, true)
    : !codex ? !report?.personal ? null
      : action('inspectClient', agy ? '读取模型与额度' : row.id === 'deepseek-harness' ? '验证隔离会话'
        : row.id === 'grok-build' ? '核对登录状态' : '核对会话协议', userBusy || checking, true)
    : row.loginWaiting ? action('cancel', CANCEL_LOGIN_LABEL, false, true)
    : canReveal ? action('installer', '在 Finder 中显示安装包', userBusy, true)
    : needsInstall || report === null ? select(true)
    : activation?.available ? action('activate', activation.pending ? '正在确认连接…' : '连接 Codex', activation.disabled, true)
    : !admitted ? null
    : !connected ? host.onReconnectAgent && action('reconnect', '重新连接并核对账号与额度', !canUse || status.lockConnection, true)
    : changed ? host.onReconnectAgent && action('reconnect', '重新核对连接', !canUse || status.lockRead || userBusy, true)
    : needsLogin ? action('login', START_LOGIN_LABEL, !canUse || status.lockAuth, true)
    : wrongType ? change(true)
    : exhausted || (verified && status.run === '可运行') ? (
      <button tabIndex={0} type="button" className="primary"
        onClick={() => window.dispatchEvent(new CustomEvent('libravion:open-quota', { detail: row.id }))}>查看额度</button>
    ) : action('read', active === 'read' ? '正在读取…' : READ_CODEX_LABEL, !canUse || status.lockRead, true)

  return (
    <article className="alpha2-card agent-account-card mac-agent-card" aria-label={`${row.displayName} 连接管理`}>
      <div className="agent-account-head">
        <div className="alpha2-agent-card-head">
          <span className="agent-badge agent-badge-sm agent-account-badge" aria-hidden="true"><AgentLogo id={row.id} /></span>
          <strong>{row.displayName}</strong>
        </div>
        <span className={'agent-account-state' + (isReadyStatusWord(state) ? ' ready' : '')}>{state}</span>
      </div>
      {!codex && !offline && !checking && <p className="agent-account-meta">安装 · {localStatus}</p>}
      {!offline && !program && (failed || recovery) && lifecycle?.failure &&
        <p role="status" className="agent-account-notice">{lifecycle.failure}</p>}
      {message && <p className="agent-account-meta">{message}</p>}
      {codex && host.loginRefresh && needsLogin && <p className="agent-account-meta">登录后将自动重新连接，刷新模型和额度。</p>}
      {notice && (program || !recovery && !failed || notice === MAC_RESULT_UNKNOWN && !lifecycle?.failure) &&
        <p role="status" className="agent-account-notice">{notice}</p>}
      {codex && activation?.notice && !offline && <p role="status" className="agent-account-notice">{activation.notice}</p>}
      {!offline && report?.personal && !report.offline && !checking && !recovery && !failed &&
        <details className="mac-package-guide">
          <summary aria-label={`${row.displayName} 能力与限制`}>能力与限制</summary>
          <dl className="agent-connection-facts">
            {macClientFacts(row.id, status, host, canUse, localStatus).map(([label, value]) =>
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <p>本机运行许可与厂商登录分开核对。交接只发送你在本项目确认的内容，不会继承权限或重试旧请求。</p>
        </details>}
      {needsInstall && <details className="mac-package-guide">
        <summary>{report?.package === 'rejected' ? '修复安装' : '安装指引'}</summary>
        <p>已有官方独立版时，点「选择本机 CLI…」核验 bin/codex。通过核验后无需重装。</p>
        {report?.installerBound ? <p>如需安装，在 Libravion 安装映像的 Codex 文件夹中打开 Libravion-Codex-0.179.0-arm64.pkg。
          仅在确认来源后通过系统安装器安装。若系统拦截，请停止安装。完成后点「重新检查」。</p>
          : <p>此安装映像仅含 Libravion，不附带 Codex 安装包。若没有已核验的官方独立版，请使用
            官方发行渠道，
            当前连接仅支持经审核的 0.179.0。不要用桌面内嵌程序、非官方包或替换认证文件。</p>}
        <p>此独立包用于核对版本、签名和安装位置。不会导入其他客户端的凭据。</p>
      </details>}
      {!recovery && !codex && !offline && report?.personal && isolatedLogin &&
        <p className="agent-account-meta">运行时与登录入口使用同一隔离配置 libravion-iso。个人终端使用默认配置。</p>}
      {!offline && report?.personal && !report.offline && !recovery && !program && !needBinding && !connected &&
        !previewState?.connected && !previewState?.connecting && row.id !== 'deepseek-harness' &&
        <button tabIndex={0} type="button" className="control-chip" disabled={locked || userBusy || waiting}
          onClick={() => window.dispatchEvent(new CustomEvent('libravion:login-cli', { detail: isolatedLogin ? { agent: row.id, isolatedLogin: true } : row.id }))}>
          {isolatedLogin ? '登录隔离账户…' : '登录原生 CLI…'}
        </button>}
      {(primary || (codex && !offline)) && <div className="agent-account-actions">
        {primary}
        {recovery && (recovery.disconnect || recovery.record) && action('refreshExit', '刷新连接状态', userBusy)}
        {!recovery && <>
          {autoBind && select()}
          {!codex && !offline && report?.personal && row.id === 'grok-build' && action('copyCursorLogin', '复制登录命令', userBusy || checking)}
          {!codex && !offline && report?.personal && row.id === 'minimax-code' && lifecycle?.profile !== 'personal' && action('copyMinimaxLogin', '复制隔离登录命令', userBusy || checking)}
          {!codex && !offline && report?.personal && previewState && !program && !macPreviewEnabled && !previewState.connected && !previewState.connecting && !needBinding &&
            action('enableRuntime', '授权启用本机运行', userBusy || checking)}
          {!codex && !offline && report?.personal && macPreviewEnabled && !needBinding && !previewState?.connected &&
            action('connectPreview', failed ? '重新连接运行时' : '连接运行时', userBusy || checking || previewState?.connecting === true, true)}
          {macPreviewConnected && lifecycle?.authorized && report?.personal && previewState?.authState === 'needsLogin' && host.onReconnectAgent &&
            row.id !== 'grok-build' && host.previewSnapshot?.sessions.every(s => s.agent !== previewKey || (!s.open && !s.locked)) &&
            action('reconnect', '重新连接并核对登录', userBusy || checking)}
          {!codex && !offline && report?.personal && previewState?.connected && !loginChallenge &&
            action('disconnectPreview', '断开连接', userBusy || checking)}
          {!codex && !offline && report?.personal && (previewState?.safeToStart || lifecycle?.authorized) &&
            action('disableRuntime', '停用运行', userBusy || checking)}
        </>}
        {codex && !offline && <button tabIndex={0} type="button" className="control-link"
          aria-label={`${expanded ? '收起操作' : '更多操作'}（${row.displayName}）`} aria-expanded={expanded}
          onClick={() => { setExpanded(!expanded); setConfirmEpoch(null) }}>{expanded ? '收起操作' : '更多操作'}</button>}
      </div>}
      {expanded && codex && !offline && <div className="agent-account-summary">
        <div className="agent-account-more">
          {connected && !row.loginWaiting && <>
            {verified && !wrongType && change()}
            {!needsLogin && !verified && !wrongType && action('login', START_LOGIN_LABEL, !canUse || status.lockAuth)}
            {(needsLogin || wrongType || exhausted || (verified && status.run === '可运行')) &&
              action('read', '重新读取账号与额度', !canUse || status.lockRead)}
            {host.onDisconnectAgent && action('disconnect', '断开连接', userBusy || runtime?.blocked !== false)}
          </>}
          {!connected && !autoBind && (!needsInstall || canReveal) && report !== null && select()}
        </div>
        <dl className="agent-connection-facts">
          <div><dt>安装</dt><dd>{localStatus}</dd></div>
          <div><dt>连接</dt><dd>{admitted ? status.connection : '未启用'}</dd></div>
          <div><dt>授权</dt><dd>{admitted ? status.authorization : '未核对'}</dd></div>
        </dl>
        {status.models.length > 0 && verified &&
          <p className="agent-account-meta">可选模型 · {status.models.join(' / ')}</p>}
        <p className="agent-account-meta">独立连接只复用此前在 Libravion 内完成的官方授权。
          断开会保留本地记录与登录，不会退出官方账号。</p>
      </div>}
      {confirming && <div className="agent-account-more" role="group" aria-label="确认切换 Codex 账号">
        <p className="agent-account-meta">将在系统浏览器重新登录。{host.loginRefresh ? '完成后将重新连接，刷新模型和额度。' : '授权成功后，需重新连接并重新核对账号与额度。'}</p>
        <button tabIndex={0} type="button" className="control-link" onClick={() => setConfirmEpoch(null)}>取消</button>
        {action('login', '继续官方登录', !canSwitch, true)}
      </div>}
    </article>
  )
}

export function AgentAccountCenter(props: AgentAccountCenterProps) {
  const { previewSnapshot, googleIdentity, onReconnectAgent, onAfterAuthProbe } = props
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const authSnapshot = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const [reading, setReading] = useState(false)
  const [reconnecting, setReconnecting] = useState<AccountAgentId | null>(null)
  const reconnect = useRef<AbortController | null>(null)
  const [busyAuth, setBusyAuth] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [macTask, setMacTask] = useState<MacTask | null>(null)
  const [noticeAgent, setNoticeAgent] = useState<AccountAgentId>('codex')
  // "查看原因" is pressed on one agent; the note belongs to that agent.
  const focus = useSyncExternalStore(subscribeAgentFocus, peekAgentFocus)
  useEffect(() => {
    const id = focus?.agentId
    if (id && (productAgentIds as readonly string[]).includes(id)) {
      setNoticeAgent(id as AccountAgentId)
    }
  }, [focus?.nonce])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [onboarding, setOnboarding] = useState<AgentOnboardingItem[]>([])

  const offline = hostUnavailable(props, authSnapshot) || props.macEnvironment?.report?.offline === true
  const mac = props.macHost === true
  const fallback = useMacEnvironment(mac && !props.macEnvironment, offline)
  const local = props.macEnvironment ?? fallback
  async function refreshOnboardingStatus() {
    if (!mac || offline) { setOnboarding([]); return }
    try {
      const raw = await invoke<unknown>('agent_onboarding_status')
      setOnboarding(parseAgentOnboardingSnapshot(raw))
    } catch {
      setOnboarding([])
    }
  }
  const unsupportedHost = mac || unsupportedNativeHost()
  const b1 = props.macB1Chat === true && props.codexDiscovered === true
  const unsupported = unsupportedHost && !b1
  useLayoutEffect(() => () => { reconnect.current?.abort() }, [offline, unsupported, mac, b1])
  const [nowMs, setNowMs] = useState(Date.now)
  const permissionGeneration = useRef(0)
  useLayoutEffect(() => {
    permissionGeneration.current++
    return () => { permissionGeneration.current++ }
  }, [mac, offline, b1])
  useEffect(() => {
    if (!snapshot && !authSnapshot) return
    setNowMs(Date.now())
    const timer = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [snapshot, authSnapshot])

  // A detached click handler must not reconnect after the host switches to
  // offline mode, a task starts, or a different login takes ownership.
  const activeRender = useRef<symbol | null>(null)
  const refreshAfterProbe = useRef<typeof onAfterAuthProbe>(undefined)
  const render = Symbol()
  const inFlight = useRef(false)
  useLayoutEffect(() => {
    activeRender.current = render
    refreshAfterProbe.current = offline || unsupportedHost || props.previewBusy ? undefined : onAfterAuthProbe
    return () => {
      activeRender.current = null
      refreshAfterProbe.current = undefined
    }
  })

  // Poll auth status ONLY while a user-initiated official login flow is waiting or confirming exit.
  const anyWaiting = Object.entries(authSnapshot?.agents ?? {}).some(([key, entry]) =>
    key !== 'cursor-agent' && key !== 'grok-build' && (!mac || key === 'codex') &&
      (entry.flow.state === 'waiting' || entry.flow.state === 'cancelling'))
  useEffect(() => {
    if (!anyWaiting || offline || unsupported || props.loginRefresh?.active) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const answer: unknown = await provider.authStatus()
        if (stopped) return
        const parsed = parseAgentAuthSnapshot(answer)
        if (parsed) {
          const previous = peekAgentAuth()?.agents
          const pending = Object.entries(previous ?? {}).filter(([key, entry]) =>
            key !== 'cursor-agent' && key !== 'grok-build' && (!mac || key === 'codex') &&
            (entry.flow.state === 'waiting' || entry.flow.state === 'cancelling'))
          if (pending.some(([id]) => !parsed.agents[id])) {
            setNotice('未能核对正在登录的账号，请稍后再试。')
            return
          }
          commitAgentAuth(parsed)
          if (peekAgentAuth() !== parsed || parsed.noProviderMode) return
          const completed = pending.some(([id, entry]) => id !== 'codex' &&
            entry.flow.state === 'waiting' && parsed.agents[id]?.flow.state === 'succeeded')
          if (completed) {
            // Refresh display evidence only. Closing a previous runtime or
            // starting an account-bound catalog still takes an explicit action.
            await refreshAfterProbe.current?.().catch(() => {})
            if (stopped || peekAgentAuth() !== parsed) return
          }
          for (const [id] of pending) {
            const state = parsed.agents[id]?.flow.state
            if (state === 'waiting' || state === 'cancelling') continue
            if (id === 'codex') setNotice(state === 'succeeded' ? codexLoginResult(parsed) : codexLoginFailure(parsed))
            else setNotice(state === 'succeeded' ? '登录流程已结束，请核对授权状态后再连接。' : '')
          }
        }
      } catch {
        if (!stopped) setNotice('暂时无法核对登录状态。可以等候更新或取消登录。')
      } finally {
        if (!stopped) timer = setTimeout(poll, 1500)
      }
    }
    timer = setTimeout(poll, 1500)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [anyWaiting, offline, unsupported, mac, props.loginRefresh?.active])

  const connection = useRef(props.codexRuntime)
  useLayoutEffect(() => { connection.current = props.codexRuntime }, [props.codexRuntime])
  async function readCodex(afterReconnect = false) {
    if (reading || offline) return
    setReading(true)
    const generation = permissionGeneration.current
    const epoch = connection.current?.epoch
    const accountAtStart = accountGeneration()
    const before = peekCodexSnapshot()
    const started = Math.floor(Date.now() / 1000)
    setNotice('')
    try {
      const answer: unknown = await provider.codex.account()
      if (generation !== permissionGeneration.current || accountAtStart !== accountGeneration()) return
      const next = parseCodexSnapshot(answer)
      if (!next) {
        setNotice(UNREADABLE_ANSWER)
        return
      }
      if (mac && next.connection === 'connected' &&
          (!next.catalogEpoch || !next.readAt || next.readAt < started || next.readAt * 1000 > Date.now() ||
            peekCodexSnapshot() !== before ||
            (!afterReconnect && (connection.current?.epoch !== epoch || epoch !== next.catalogEpoch ||
              !connection.current?.connected)))) {
        setNotice('账号或连接已变化，请重新读取。')
        return
      }
      const kept = mergeCodexSnapshot(peekCodexSnapshot(), next)
      commitCodexSnapshot(kept)
      // An idle answer explains itself; the previous read stays on screen.
      setNotice(kept === next ? '' : mac ? `${codexFailureDetail(next.account.failure)}。请重新读取。`
        : `${codexFailureDetail(next.account.failure)}；下方保留的是上次读取的结果。`)
    } catch {
      setNotice(INTERRUPTED_READ)
    } finally {
      setReading(false)
    }
  }

  async function callAuth(
    op: 'probe' | 'startLogin' | 'cancelLogin',
    agentId: AccountAgentId,
    displayName: string,
  ) {
    if (busyAuth || offline) return
    if (agentId === 'grok-build' || (mac && (!b1 || agentId !== 'codex'))) return
    const key = authAgentKeyFor(agentId)
    const generation = permissionGeneration.current
    setBusyAuth(`${op}:${key}`)
    setNotice('')
    try {
      const answer: unknown = await provider.authenticate(agentId, op)
      if (generation !== permissionGeneration.current) return
      const parsed = parseAgentAuthSnapshot(answer)
      if (!parsed || !parsed.agents[key]) {
        setNotice('未能核对该 Agent 的授权状态。')
        return
      }
      commitAgentAuth(parsed)
      if (peekAgentAuth() !== parsed || parsed.noProviderMode) return
      if (op === 'probe') {
        await refreshAfterProbe.current?.()
      } else if (op === 'startLogin' && agentId === 'codex') {
        if (mac && props.loginRefresh?.accept(parsed)) {
          setNotice('')
          return
        }
        const state = parsed.agents.codex?.flow.state
        setNotice(state === 'waiting' ? '正在请求 Codex 官方浏览器登录。'
          : state === 'succeeded' ? codexLoginResult(parsed) : codexLoginFailure(parsed))
      } else if (op === 'startLogin') {
        const state = parsed.agents[key]?.flow.state
        if (state === 'succeeded') {
          await refreshAfterProbe.current?.().catch(() => {})
          if (generation !== permissionGeneration.current || peekAgentAuth() !== parsed) return
        }
        setNotice(state === 'waiting' ? `请在系统浏览器中完成 ${displayName} 授权。`
          : state === 'succeeded' ? '登录流程已结束，请核对授权状态后再连接。'
          : '当前未确认登录成功，请核对下方状态。')
      } else if (op === 'cancelLogin') {
        const flowState = parsed.agents[key]?.flow.state
        setNotice(
          flowState === 'cancelling'
            ? '已发送取消指令，正在等待登录进程退出确认；可再次点击取消重试。'
            : flowState === 'cancelled' ? `已取消 ${displayName} 的登录流程。` : '取消结果未确认，请核对登录状态。',
        )
      }
    } catch {
      setNotice(op === 'startLogin' ? `无法启动 ${displayName} 登录流程。`
        : op === 'cancelLogin' ? '取消结果未确认，请核对登录状态。' : '授权状态未更新，请稍后重试。')
    } finally {
      setBusyAuth(null)
    }
  }

  async function reconnectAgent(agent: AccountAgentId) {
    if (!onReconnectAgent || reconnect.current || agent === 'grok-build') return
    const attempt = new AbortController()
    reconnect.current = attempt
    setReconnecting(agent)
    setNotice('')
    // A timeout cancels permission to continue, not the native operation.
    // Hold the lock until the host actually settles its outstanding request.
    const timer = setTimeout(() => {
      attempt.abort()
      setNotice('连接操作超时，状态尚未确认。请等待宿主返回后核对，不会自动重试。')
    }, 15_000)
    attempt.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    try {
      const result = await onReconnectAgent(agent, attempt.signal)
      if (attempt.signal.aborted) return
      if (result === 'disconnectUnknown') setNotice('无法确认原连接已断开，已停止重连。请先核对运行状态。')
      else if (result === 'busy') setNotice('请先结束该 Agent 的活动会话或等待当前连接操作完成。')
      else if (result !== 'connected') setNotice('未能确认新连接，请核对运行状态。')
      else if (mac && b1 && agent === 'codex') {
        // Only this expressly labelled user action includes an account read.
        // Login closes the previous catalog; never reuse its receipt.
        clearTimeout(timer)
        await readCodex(true)
      }
    } finally {
      clearTimeout(timer)
      reconnect.current = null
      setReconnecting(null)
    }
  }

  async function performMacOperation(operation: MacOperation, agent: AccountAgentId) {
    const key = previewKeyFor(agent)
    const macPreviewOp = operation === 'refreshExit' || operation === 'reconcileExit' ||
      operation === 'inspectClient' || operation === 'enableRuntime' ||
      (operation === 'reconnect' && key && props.previewSnapshot?.agents?.[key]?.authState === 'needsLogin') ||
      operation === 'disableRuntime' || operation === 'connectPreview' ||
      operation === 'disconnectPreview' || operation === 'copyCursorLogin' || operation === 'copyMinimaxLogin'
    if (!mac || offline || inFlight.current || activeRender.current !== render ||
      (agent !== 'codex' && !macPreviewOp && operation !== 'select' && !(agent === 'antigravity' && operation === 'autoBind')) ||
      (!b1 && !macPreviewOp && operation !== 'activate' && operation !== 'select' && operation !== 'autoBind' && operation !== 'installer')) return
    const recovery = key ? macRecovery(props.previewSnapshot?.agents?.[key]) : null
    if (recovery && operation !== 'refreshExit' &&
      !(operation === 'disconnectPreview' && recovery.disconnect) &&
      !(operation === 'reconcileExit' && recovery.record)) return
    inFlight.current = true
    setNotice('')
    setNoticeAgent(agent)
    if (agent === 'codex') props.loginRefresh?.clear()
    setMacTask({ operation, agent })
    const generation = permissionGeneration.current
    try {
      switch (operation) {
        case 'inspectClient': {
          const result = await invoke<string>('check_client', { agent }).catch((err: unknown) =>
            typeof err === 'string' && err.length <= 80 && !/[a-z0-9]{16}|@|[/\\]/i.test(err) ? err : '客户端核对失败，请检查版本与授权。')
          if (generation === permissionGeneration.current) setNotice(result)
          break
        }
        case 'copyCursorLogin': {
          const ok = await copyToClipboard('cursor-agent login')
          if (generation === permissionGeneration.current) {
            setNotice(ok ? '已复制 cursor-agent login，请在终端完成官方登录后点击「核对登录状态」。' : '当前宿主不允许访问剪贴板，请在终端手动运行 cursor-agent login。')
          }
          break
        }
        case 'copyMinimaxLogin': {
          const ok = await copyToClipboard('mcode --profile libravion-iso login')
          if (generation === permissionGeneration.current) {
            setNotice(ok ? '已复制 mcode --profile libravion-iso login，请在终端完成隔离登录后重新连接。' : '当前宿主不允许访问剪贴板，请在终端手动运行 mcode --profile libravion-iso login。')
          }
          break
        }
        case 'enableRuntime': {
          const previewKey = previewKeyFor(agent)
          if (!previewKey) break
          const prior = props.previewSnapshot?.agents[previewKey]?.macLifecycle
          const personalProfile = agent === 'antigravity' && !(prior?.authorized && prior.profile === 'isolated')
          if (prior?.authorized && prior.profile !== (personalProfile ? 'personal' : 'isolated')) {
            setNotice('运行授权的配置范围已变化。请核对原授权并先停用，再选择新授权。')
            break
          }
          await invoke('enable_mac_agent_runtime', { agent: previewKey, personalProfile })
          await props.onAfterAuthProbe?.()
          if (generation === permissionGeneration.current) {
            setNotice(prior?.authorized ? '已更新原配置的运行授权。请连接运行时，重新读取账户和模型。'
              : agent === 'antigravity'
              ? '已授权启用 Antigravity 本机 ACP（实时拦截 0%/受限分组，工具默认拒绝）。'
              : agent === 'minimax-code'
              ? '已授权启用 MiniMax Code 隔离 ACP（--profile libravion-iso，不动 ~/.minimax）。'
              : agent === 'deepseek-harness'
              ? '已授权启用 DeepSeek Harness 隔离 ACP（未动个人 ~/.dsh）。'
              : '已授权启用 Grok Build 旧版命令行协议（须先完成官方 cursor-agent login）。')
          }
          break
        }
        case 'refreshExit':
          if (!recovery) local.refresh()
          await props.onAfterAuthProbe?.()
          break
        case 'reconcileExit': {
          if (!key || !recovery?.record) break
          await provider.acp({ op: 'reconcileExit', agent: key, ticket: recovery.record.ticket }, () => {})
          await props.onAfterAuthProbe?.()
          break
        }
        case 'connectPreview': {
          const previewKey = previewKeyFor(agent)
          if (!previewKey) break
          const connected = await provider.acp<PreviewSnapshot>({ op: 'connect', agent: previewKey }, () => {})
          await props.onAfterAuthProbe?.()
          if (generation === permissionGeneration.current) {
            const state = connected?.agents?.[previewKey]
            if (connected?.closed || connected?.storeError || connected?.noProviderMode || state?.connected !== true ||
                state.connecting || state.blocked !== false || (agent === 'grok-build' && !grokRuntimeVerified(state))) {
              setNotice('尚未核实当前连接，请刷新状态并检查授权。')
              break
            }
            setNotice(state.sendBlockedReason ? '' : agent === 'antigravity'
              ? '已连接 Antigravity。发送前仍会核对模型和可用额度。'
              : '协议握手已完成。账户和计费尚未核实，暂不可发送。')
          }
          break
        }
        case 'disconnectPreview': {
          const previewKey = previewKeyFor(agent)
          if (!previewKey) break
          const result = await provider.acp({ op: 'disconnect', agent: previewKey }, () => {})
          await props.onAfterAuthProbe?.()
          if (generation === permissionGeneration.current) {
            setNotice(confirmedPreviewDisconnect(result, previewKey)
              ? '已断开该本机运行时连接。' : MAC_RESULT_UNKNOWN)
          }
          break
        }
        case 'disableRuntime': {
          const previewKey = previewKeyFor(agent)
          if (!previewKey) break
          if (props.previewSnapshot?.agents?.[previewKey]?.connected) {
            await provider.acp({ op: 'disconnect', agent: previewKey }, () => {})
          }
          await invoke('disable_mac_agent_runtime', { agent: previewKey })
          await props.onAfterAuthProbe?.()
          if (generation === permissionGeneration.current) {
            setNotice('已停用该本机 Agent 运行授权。')
          }
          break
        }
        case 'installer': {
          const result = await revealCodexInstaller()
          if (generation === permissionGeneration.current) setNotice(result)
          break
        }
        case 'autoBind':
        case 'select': {
          const result = await chooseMacCli(agent, operation === 'autoBind')
          // A native binding persists even if the account tab has closed.
          // Retire the desktop's earlier consent first, without reopening it.
          if (result.bound && agent === 'codex') props.onCliBound?.()
          const current = generation === permissionGeneration.current
          if (result.checked && (current || (result.bound && props.macEnvironment))) local.refresh()
          if (current && result.bound && agent === 'antigravity') {
            await props.onAfterAuthProbe?.()
          }
          if (generation === permissionGeneration.current) setNotice(result.message)
          break
        }
        case 'activate': await props.macActivation?.enable(); break
        case 'read': await readCodex(); break
        case 'login':
          // A replacement login invalidates the old account projection. Only
          // the official callback and a fresh connection can restore it.
          commitCodexSnapshot(null)
          await callAuth('startLogin', 'codex', 'Codex')
          break
        case 'cancel': await callAuth('cancelLogin', 'codex', 'Codex'); break
        case 'reconnect': await reconnectAgent(agent); break
        case 'disconnect': {
          if (reconnect.current || !props.onDisconnectAgent) return
          const attempt = new AbortController()
          reconnect.current = attempt
          try {
            const stopped = await props.onDisconnectAgent('codex', attempt.signal)
            if (attempt.signal.aborted) return
            if (stopped === true) {
              commitCodexSnapshot(null)
              setNotice('已断开连接。下次可重新连接并核对账号。')
            } else setNotice('断开结果未确认，请先核对活动状态。')
          } finally {
            reconnect.current = null
          }
          break
        }
      }
    } catch (err: unknown) {
      // A rejected IPC call cannot establish exit. Re-read the owner even
      // when the connect request never returned a snapshot to this card.
      if (generation !== permissionGeneration.current) return
      if (key && ['connectPreview', 'disconnectPreview', 'enableRuntime', 'disableRuntime', 'reconcileExit'].includes(operation)) {
        try { await props.onAfterAuthProbe?.() } catch { /* leave the current owner visible */ }
        if (generation !== permissionGeneration.current) return
        setNotice(operation === 'enableRuntime' && err === '用户已取消操作'
          ? '已取消授权，原记录保持不变。' : MAC_RESULT_UNKNOWN)
      } else if (typeof err === 'string' && err.length > 0 && err.length <= 96 && !/[a-z0-9]{16}|@|[/\\]/i.test(err)) {
        setNotice(err)
      } else {
        setNotice('操作未完成，请核对当前连接。')
      }
    } finally {
      inFlight.current = false
      setMacTask(null)
    }
  }

  async function copyCommand(row: AccountRow) {
    if (!row.loginCommand) return
    const ok = await copyToClipboard(row.loginCommand)
    setNotice(
      ok
        ? '已复制登录命令。请在你自己的终端里运行；Libravion 不会替你登录。'
        : '当前宿主不允许访问剪贴板，请手动复制登录命令。',
    )
  }

  async function copyInstallCommand(row: AccountRow) {
    if (!row.installCommand) return
    const ok = await copyToClipboard(row.installCommand)
    setNotice(
      ok
        ? `已复制「${row.installCommand}」。请在 PowerShell 运行安装后，回到此处点击「刷新状态」。`
        : '当前宿主不允许访问剪贴板，请手动复制安装命令。',
    )
  }

  const rows = buildAccountRows({
    snapshot,
    preview: previewSnapshot,
    auth: authSnapshot,
    nowMs,
  })

  const installation = !offline && (mac ? local.report?.personal !== false : !unsupportedHost) &&
    <NativeInstallGuide mac={mac}
      onCodexInstallDetected={!mac && props.codexRuntime?.connected === false && !props.codexRuntime.hasModels
        ? props.onCodexInstallDetected : undefined}
      busy={!!macTask || anyWaiting || busyAuth !== null || reading || !!reconnecting ||
        !!props.previewBusy || !!props.codexBusy || !!props.macActivation?.pending}
      onDetected={async () => {
        if (mac) local.refresh()
        await onAfterAuthProbe?.()
      }} />
  if (mac) {
    return (
      <section className="alpha2-settings-section agent-account mac-agent-account" aria-label="Agent 连接管理">
        {!offline && <MacEnvironment {...local} activation={props.macActivation} busy={!!macTask} />}
        {!offline && (
          <div className="alpha2-card" role="region" aria-label="本机 Agent 接入四态总览">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: onboarding.length > 0 ? 8 : 0 }}>
              <small>本机 Agent 接入四态（安装 / 登录 / 协议 / 连接）</small>
              <button tabIndex={0} type="button" className="control-button" disabled={!!macTask} onClick={() => { void refreshOnboardingStatus() }}>
                {onboarding.length > 0 ? '刷新四态' : '检测接入四态'}
              </button>
            </div>
            {onboarding.length > 0 && (
              <div className="alpha2-diag-grid">
                {onboarding.map(item => (
                  <div key={item.agent} className="alpha2-diag-box">
                    <small>{item.agent}{item.version ? ' · v' + item.version : ''}</small>
                    <span>{onboardingActionLabel(item.nextAction)}</span>
                    <span className="agent-account-detail">
                      安装:{item.installed ? '已安装' : '未安装'} · 登录:{item.authenticated === true ? '已登录' : item.authenticated === false ? '未登录' : STATUS.pending} · 协议:{item.protocolCompatible === true ? '兼容' : item.protocolCompatible === false ? '不兼容' : STATUS.pending} · 连接:{item.connected ? STATUS.connected : STATUS.disconnected}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {installation}
        {offline && <p className="alpha2-settings-note" role="status">
          {props.noProviderMode === null ? '正在确认本机权限，连接与登录暂不可用。' : NO_PROVIDER_REASON}
        </p>}
        <div className="agent-account-list">
          {rows.map(row => <MacAgentCard key={row.id} row={row} host={props} local={local} admitted={b1}
            offline={offline} task={macTask} waiting={anyWaiting} account={snapshot}
            notice={offline ? '' : row.id === 'codex' && props.loginRefresh?.notice || (row.id === noticeAgent ? notice : '')}
            status={describeConnection(row, props, authSnapshot, snapshot, nowMs)}
            onOperation={(operation, agent) => { void performMacOperation(operation, agent) }} />)}
        </div>
      </section>
    )
  }

  const mainAccount = (
    <div className="alpha2-card agent-main-account">
      <GoogleAccount controls={googleIdentity} disabled={offline} />
    </div>
  )
  return (
    <section className="alpha2-settings-section agent-account" aria-label="账号、计费来源与额度">
      {googleIdentity?.view?.status !== 'not_configured' && mainAccount}
      {installation}
      <div>
        <h3>Agent 连接与资源</h3>
        <p className="alpha2-settings-note">{ACCOUNT_CENTER_NOTICE}</p>
      </div>
      {offline && <p className="alpha2-settings-note" role="status">
        {props.noProviderMode === null ? '正在确认本机权限，连接与登录暂不可用。' : NO_PROVIDER_REASON}
      </p>}
      {notice && (
        <p className="alpha2-block-reason" role="status">
          {notice}
        </p>
      )}
      <div className="agent-account-list">
        {rows.map(row => {
          const isolatedCodex = b1 && row.id === 'codex'
          const unsupported = unsupportedHost && !isolatedCodex
          const authKey = authAgentKeyFor(row.id)
          const status = describeConnection(row, props, authSnapshot, snapshot, nowMs)
          const busy = busyAuth !== null || reading || reconnecting !== null || offline || unsupported
          const disabledReason = offline ? NO_PROVIDER_REASON
            : unsupported ? '此版本在当前系统上不支持原生连接。' : status.reason ?? undefined
          const actions: {
            key: string
            id?: string
            label: string
            ariaLabel: string
            className: string
            disabled: boolean
            title?: string | undefined
            onClick: () => void | Promise<void>
          }[] = []
          if (row.id === 'codex') {
            actions.push({
              key: 'read',
              id: 'agent-account-read-codex',
              label: reading ? '正在读取…' : READ_CODEX_LABEL,
              ariaLabel: READ_CODEX_LABEL,
              className: 'control-chip',
              disabled: busy || status.lockRead,
              title: disabledReason,
              onClick: readCodex,
            })
          }
          if (row.id === 'grok-build') {
            actions.push({
              key: 'refresh',
              id: 'agent-account-refresh-grok-build',
              label: '重新检查安装',
              ariaLabel: '重新检查安装（Grok Build）',
              className: 'control-chip',
              disabled: busy || !onAfterAuthProbe || !!props.previewBusy || !!props.previewSnapshot?.closed,
              title: disabledReason,
              onClick: () => refreshAfterProbe.current?.(),
            })
          }
          if (row.canProbe) {
            actions.push({
              key: 'probe',
              id: `agent-account-probe-${authKey}`,
              label: busyAuth === `probe:${authKey}` ? '正在核查…' : PROBE_AUTH_LABEL,
              ariaLabel: `${PROBE_AUTH_LABEL}（${row.displayName}）`,
              className: 'control-chip',
              disabled: busy || status.lockProbe || (status.refreshOnly && !onAfterAuthProbe),
              title: disabledReason,
              onClick: () => status.refreshOnly ? refreshAfterProbe.current?.() : callAuth('probe', row.id, row.displayName),
            })
          }
          if (row.canLogin && !row.loginWaiting) {
            const loginLabel = row.id === 'antigravity' ? START_GOOGLE_LOGIN_LABEL : START_LOGIN_LABEL
            actions.push({
              key: 'login',
              id: `agent-account-login-${authKey}`,
              label: loginLabel,
              ariaLabel: `${loginLabel}（${row.displayName}）`,
              className: 'control-chip',
              disabled: busy || status.lockAuth,
              title: disabledReason,
              onClick: () => callAuth('startLogin', row.id, row.displayName),
            })
          }
          if (row.loginWaiting) {
            actions.push({
              key: 'cancel',
              id: `agent-account-cancel-${authKey}`,
              label: CANCEL_LOGIN_LABEL,
              ariaLabel: `${CANCEL_LOGIN_LABEL}（${row.displayName}）`,
              className: 'control-chip is-blocked',
              disabled: busy,
              onClick: () => callAuth('cancelLogin', row.id, row.displayName),
            })
          }
          if (row.canReconnect && onReconnectAgent) {
            const reconnectLabel = RECONNECT_LABEL
            actions.push({
              key: 'reconnect',
              id: `agent-account-reconnect-${authKey}`,
              label: reconnecting === row.id ? '正在核对连接…' : reconnectLabel,
              ariaLabel: `${reconnectLabel}（${row.displayName}）`,
              className: 'control-chip',
              disabled: busy || status.lockConnection,
              title: disabledReason,
              onClick: () => reconnectAgent(row.id),
            })
          }
          if (row.installCommand) {
            const windows = /^Win/.test(globalThis.navigator?.platform ?? '')
            actions.push({
              key: 'install',
              id: `agent-account-install-${authKey}`,
              label: COPY_INSTALL_LABEL,
              ariaLabel: `${COPY_INSTALL_LABEL}（${row.displayName}）`,
              className: 'control-chip',
              disabled: !windows,
              title: windows ? undefined : '安装命令仅适用于 Windows。',
              onClick: () => copyInstallCommand(row),
            })
          }
          if (row.loginCommand && !isolatedCodex) {
            actions.push({
              key: 'copy',
              label: COPY_COMMAND_LABEL,
              ariaLabel: `${COPY_COMMAND_LABEL}（${row.displayName}）`,
              className: 'control-link',
              disabled: false,
              onClick: () => copyCommand(row),
            })
          }
          const perform = async (action: typeof actions[number]) => {
            if (activeRender.current !== render || action.disabled || inFlight.current) return
            inFlight.current = true
            try {
              await action.onClick()
            } catch {
              setNotice('操作未完成，请核对当前连接。')
            } finally {
              inFlight.current = false
            }
          }
          const primaryKey = row.loginWaiting
            ? 'cancel'
            : row.id === 'codex'
              ? isolatedCodex && status.authorization === '未授权' && props.codexRuntime?.connected
                ? 'login' : props.codexRuntime?.connected === false && onReconnectAgent ? 'reconnect' : 'read'
              : row.id === 'grok-build' ? 'refresh'
              : row.canProbe
                ? 'probe'
                : row.canLogin && row.login.state === 'signed_out'
                  ? 'login'
                  : row.canReconnect && onReconnectAgent
                    ? 'reconnect'
                    : actions[0]?.key
          const primary = actions.find(action => action.key === primaryKey)
          const visible = [primary]
            .filter((a): a is typeof actions[number] => !!a)
          const secondary = actions.filter(action => !visible.includes(action))
          const isExpanded = expanded[row.id] === true
          const runLabel = unsupported ? '当前系统不支持' : status.run === '未知' ? '能否运行未知' : status.run
          return (
            <article key={row.id}
              className="alpha2-card agent-account-card"
              aria-label={`${row.displayName} 账号、计费来源与额度`}
            >
              <div className="alpha2-card-row">
                <div className="alpha2-agent-card-head">
                  <span className="agent-badge agent-badge-sm agent-account-badge" aria-hidden="true">
                    <AgentLogo id={row.id} />
                  </span>
                  <strong>{row.displayName}</strong>
                </div>
                <span className={'control-chip ' + (!unsupported && status.run === '可运行' ? 'is-ready' : 'is-idle')}>
                  {runLabel}
                </span>
              </div>
              <div className="agent-account-summary">
                {status.discoveryNote && <p className="agent-account-meta">{status.discoveryNote}</p>}
                <dl className="agent-connection-facts">
                  <div><dt>安装</dt><dd>{status.installation}</dd></div>
                  <div><dt>入口</dt><dd>{status.discovered}</dd></div>
                  <div><dt>连接</dt><dd>{status.connection}</dd></div>
                  <div><dt>授权</dt><dd>{status.authorization}</dd></div>
                </dl>
                {isolatedCodex && !offline && status.authorization !== '已授权' && (
                  <p className="agent-account-meta">{row.loginWaiting ? '请在系统浏览器完成授权，也可在此取消。'
                    : !props.codexRuntime?.connected ? '请先连接，再核对当前账号。不会自动发送之前的消息。'
                    : status.authorization === '未授权' ? '尚未登录。请使用官方账号登录，完成后确认重新连接。'
                    : '读取当前账号或使用官方账号登录。Libravion 不会导入终端的登录信息。'}</p>
                )}
                {status.reason && !unsupported && <p className="agent-account-meta">{status.reason}</p>}
                <div className="agent-account-status">
                  <span className={'control-chip ' + (status.historical ? 'is-idle' : row.login.tone)}>
                    {status.historical && '上次记录 · '}{row.login.label}
                  </span>
                  <span className="agent-account-detail">
                    {status.historical && row.id === 'grok-build' ? '请刷新当前命令行工具的授权状态。' : accountSummaryDetail(row)}
                  </span>
                </div>
                <p className="agent-account-meta">
                  {status.historical && '历史记录 · '}计费 {row.billing.label} · 额度 {row.quota.label}
                  {' · '}{status.hasUsage ? '已提供用量' : '用量未知'}
                </p>
                <p className="agent-account-meta">
                  来源 · {status.sourceLabel}
                </p>
                {row.lines.length > 0 && (
                  <ul className="agent-account-lines">
                    {row.lines.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="agent-account-actions">
                {visible.map(action => (
                  <button tabIndex={0}
                    key={action.key}
                    type="button"
                    id={action.id}
                    className={action.className}
                    aria-label={action.ariaLabel}
                    disabled={action.disabled}
                    title={action.title}
                    onClick={() => void perform(action)}
                  >
                    {action.label}
                  </button>
                ))}
                {secondary.length > 0 && (
                  <button tabIndex={0}
                    type="button"
                    className="control-link"
                    aria-label={`${isExpanded ? '收起操作' : '更多操作'}（${row.displayName}）`}
                    aria-expanded={isExpanded}
                    onClick={() => setExpanded(previous => ({ ...previous, [row.id]: !previous[row.id] }))}
                  >
                    {isExpanded ? '收起操作' : '更多操作'}
                  </button>
                )}
              </div>
              {isExpanded && secondary.length > 0 && (
                <div className="agent-account-more" aria-label={`${row.displayName} 更多操作`}>
                  {secondary.map(action => (
                    <button tabIndex={0}
                      key={action.key}
                      type="button"
                      id={action.id}
                      className={action.className}
                      aria-label={action.ariaLabel}
                      disabled={action.disabled}
                      title={action.title}
                      onClick={() => void perform(action)}
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
              {isExpanded && status.models.length > 0 && (
                <p className="agent-account-meta">连接报告的模型 · {status.models.join(' / ')}</p>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}

/**
 * Technical account documents and raw status details live only in the
 * developer diagnostics tab. The default account cards never render this.
 */
export function AgentAccountDiagnostics({ previewSnapshot, macHost }: {
  previewSnapshot: PreviewSnapshot | null
  macHost?: boolean
}) {
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const authSnapshot = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const rows = buildAccountRows({
    snapshot,
    preview: previewSnapshot,
    auth: authSnapshot,
    nowMs: Date.now(),
  })
  return (
    <section className="alpha2-settings-section agent-account-diagnostics" aria-label="Agent 账号诊断">
      <div>
        <h2>Agent 账号诊断</h2>
        <p className="alpha2-settings-note">{macHost ? '安装信息与账户授权分开核对。' : '仅开发者诊断显示：厂商文档、原始状态说明与官方命令。'}</p>
      </div>
      {rows.map(row => (
        <details key={row.id} className="agent-account-diagnostic" open={row.id === 'codex'}>
          <summary>{row.displayName}</summary>
          <dl className="agent-account-facts">
            <Fact title="账号状态（原始说明）" view={row.login} />
            <Fact title="计费来源（原始说明）" view={row.billing} />
            <Fact title="额度（原始说明）" view={row.quota} />
          </dl>
          {!macHost && row.loginCommand && <p className="alpha2-settings-note">官方登录命令：{row.loginCommand}</p>}
          <p className="alpha2-settings-note">{macHost && row.id !== 'codex'
            ? '此 Agent 的原生进程尚未准入。不会继承外部登录。' : row.loginNote}</p>
          <p className="alpha2-settings-note">{row.vendor}</p>
        </details>
      ))}
    </section>
  )
}
