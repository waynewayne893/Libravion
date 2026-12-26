// Agent & Account Center: one compact card per Agent inside the existing
// "Agent 与账户" settings tab. Opening the tab never contacts a vendor or
// starts a login flow. Every read, auth probe, official browser sign-in,
// cancel and reconnect happens only on an explicit user click.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { copyToClipboard } from './clipboard'
import {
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
import type { ReconnectResult } from './accountReconnect'
import { GoogleAccount, unsupportedNativeHost } from './GoogleAccount'
import type { GoogleIdentityControls } from './googleIdentity'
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
  macB1Chat?: boolean
  googleIdentity?: GoogleIdentityControls
  /** Host callback invoked only when the user elects to reconnect. */
  onReconnectAgent?: (agent: AccountAgentId, signal: AbortSignal) => Promise<ReconnectResult>
  /** Optional preview snapshot refresh invoked after an explicit auth probe. */
  onAfterAuthProbe?: () => Promise<void>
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

export function AgentAccountCenter(props: AgentAccountCenterProps) {
  const { previewSnapshot, googleIdentity, onReconnectAgent, onAfterAuthProbe } = props
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const authSnapshot = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const [reading, setReading] = useState(false)
  const [reconnecting, setReconnecting] = useState<AccountAgentId | null>(null)
  const reconnect = useRef<AbortController | null>(null)
  const [busyAuth, setBusyAuth] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const offline = hostUnavailable(props, authSnapshot)
  const unsupportedHost = unsupportedNativeHost()
  const b1 = props.macB1Chat === true && props.codexDiscovered === true
  const unsupported = unsupportedHost && !b1
  useLayoutEffect(() => () => { reconnect.current?.abort() }, [offline, unsupported])
  const [nowMs, setNowMs] = useState(Date.now)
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
  const anyWaiting = Boolean(
    authSnapshot &&
      Object.values(authSnapshot.agents).some(
        entry => entry.flow.state === 'waiting' || entry.flow.state === 'cancelling',
      ),
  )
  useEffect(() => {
    if (!anyWaiting || offline || unsupported) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const answer: unknown = await invoke('agent_auth_request', { request: { op: 'status' } })
        if (stopped) return
        const parsed = parseAgentAuthSnapshot(answer)
        if (parsed) {
          const previous = peekAgentAuth()?.agents
          const pending = Object.entries(previous ?? {}).filter(([, entry]) =>
            entry.flow.state === 'waiting' || entry.flow.state === 'cancelling')
          if (pending.some(([id]) => !parsed.agents[id])) {
            setNotice('未能核对正在登录的账号，请稍后再试。')
            return
          }
          commitAgentAuth(parsed)
          if (peekAgentAuth() !== parsed) return
          for (const [id] of pending) {
            const state = parsed.agents[id]?.flow.state
            if (state === 'waiting' || state === 'cancelling') continue
            setNotice(state !== 'succeeded' ? '' : id === 'codex' ? codexLoginResult(parsed)
              : '登录流程已结束，请核对授权状态后再连接。')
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
  }, [anyWaiting, offline, unsupported])

  async function readCodex() {
    if (reading || offline) return
    setReading(true)
    setNotice('')
    try {
      const answer: unknown = await invoke('agent_account_request', { request: { op: 'read' } })
      const next = parseCodexSnapshot(answer)
      if (!next) {
        setNotice(UNREADABLE_ANSWER)
        return
      }
      const kept = mergeCodexSnapshot(peekCodexSnapshot(), next)
      commitCodexSnapshot(kept)
      // An idle answer explains itself; the previous read stays on screen.
      setNotice(kept === next ? '' : `${codexFailureDetail(next.account.failure)}；下方保留的是上次读取的结果。`)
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
    const key = authAgentKeyFor(agentId)
    setBusyAuth(`${op}:${key}`)
    setNotice('')
    try {
      const answer: unknown = await invoke('agent_auth_request', { request: { op, agent: key } })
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
        const state = parsed.agents.codex?.flow.state
        setNotice(state === 'waiting' ? '正在请求 Codex 官方浏览器登录。'
          : state === 'succeeded' ? codexLoginResult(parsed) : '')
      } else if (op === 'startLogin') {
        const state = parsed.agents[key]?.flow.state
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
    if (!onReconnectAgent || reconnect.current) return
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
      else if (result === 'busy') setNotice('已有连接操作正在进行，请稍后再试。')
      else if (result !== 'connected') setNotice('未能确认新连接，请核对运行状态。')
    } finally {
      clearTimeout(timer)
      reconnect.current = null
      setReconnecting(null)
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

  return (
    <section className="alpha2-settings-section agent-account" aria-label="账号、计费来源与额度">
      <div className="alpha2-card agent-main-account">
        <GoogleAccount controls={googleIdentity} disabled={offline} />
      </div>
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
          const disabledReason = offline ? NO_PROVIDER_REASON : unsupported ? '此版本在当前系统上不支持原生连接。' : status.reason ?? undefined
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
            actions.push({
              key: 'reconnect',
              id: `agent-account-reconnect-${authKey}`,
              label: reconnecting === row.id ? '正在核对连接…' : RECONNECT_LABEL,
              ariaLabel: `${RECONNECT_LABEL}（${row.displayName}）`,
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
              : row.canProbe
                ? 'probe'
                : row.canLogin && row.login.state === 'signed_out'
                  ? 'login'
                  : row.canReconnect && onReconnectAgent
                    ? 'reconnect'
                    : actions[0]?.key
          const primary = actions.find(action => action.key === primaryKey)
          const secondary = actions.filter(action => action !== primary)
          const isExpanded = expanded[row.id] === true
          return (
            <article
              key={row.id}
              className="alpha2-card agent-account-card"
              aria-label={`${row.displayName} 账号、计费来源与额度`}
            >
              <div className="alpha2-card-row">
                <div className="alpha2-agent-card-head">
                  <span className="agent-badge agent-badge-sm agent-account-badge" aria-hidden="true">
                    {row.badge}
                  </span>
                  <strong>{row.displayName}</strong>
                </div>
                <span className={'control-chip ' + (!unsupported && status.run === '可运行' ? 'is-ready' : 'is-idle')}>
                  {unsupported ? '当前系统不支持' : status.run === '未知' ? '能否运行未知' : status.run}
                </span>
              </div>
              <div className="agent-account-summary">
                {status.cursor && <p className="agent-account-meta">{status.cursor}</p>}
                <dl className="agent-connection-facts">
                  <div><dt>安装</dt><dd>{status.installation}</dd></div>
                  <div><dt>入口</dt><dd>{status.discovered}</dd></div>
                  <div><dt>连接</dt><dd>{status.connection}</dd></div>
                  <div><dt>授权</dt><dd>{status.authorization}</dd></div>
                </dl>
                {isolatedCodex && !offline && status.authorization !== '已授权' && (
                  <p className="agent-account-meta">使用此处的官方账号登录，再重新连接。隔离聊天不会使用终端的登录信息。</p>
                )}
                {status.reason && !unsupported && <p className="agent-account-meta">{status.reason}</p>}
                <div className="agent-account-status">
                  <span className={'control-chip ' + (status.historical ? 'is-idle' : row.login.tone)}>
                    {status.historical && '上次记录 · '}{row.login.label}
                  </span>
                  <span className="agent-account-detail">
                    {status.historical && row.id === 'cursor' ? '请刷新当前命令行工具的授权状态。' : accountSummaryDetail(row)}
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
                {primary && (
                  <button
                    type="button"
                    id={primary.id}
                    className={primary.className}
                    aria-label={primary.ariaLabel}
                    disabled={primary.disabled}
                    title={primary.title}
                    onClick={() => void perform(primary)}
                  >
                    {primary.label}
                  </button>
                )}
                {secondary.length > 0 && (
                  <button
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
                    <button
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
export function AgentAccountDiagnostics({ previewSnapshot }: { previewSnapshot: PreviewSnapshot | null }) {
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
        <p className="alpha2-settings-note">仅开发者诊断显示：厂商文档、原始状态说明与官方命令。</p>
      </div>
      {rows.map(row => (
        <details key={row.id} className="agent-account-diagnostic" open={row.id === 'codex'}>
          <summary>{row.displayName}</summary>
          <dl className="agent-account-facts">
            <Fact title="账号状态（原始说明）" view={row.login} />
            <Fact title="计费来源（原始说明）" view={row.billing} />
            <Fact title="额度（原始说明）" view={row.quota} />
          </dl>
          {row.loginCommand && <p className="alpha2-settings-note">官方登录命令：{row.loginCommand}</p>}
          <p className="alpha2-settings-note">{row.loginNote}</p>
          <p className="alpha2-settings-note">{row.vendor}</p>
        </details>
      ))}
    </section>
  )
}
