// Agent & Account Center: one compact card per Agent inside the existing
// "Agent 与账户" settings tab. Opening the tab never contacts a vendor or
// starts a login flow. Every read, auth probe, official browser sign-in,
// cancel and reconnect happens only on an explicit user click.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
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
  agentReadiness,
  type RuntimeEvidence,
  authAgentKeyFor,
  buildAccountRows,
  codexFailureDetail,
  mergeCodexSnapshot,
  parseAgentAuthSnapshot,
  parseCodexSnapshot,
  type AccountAgentId,
  type AccountRow,
  type PartView,
} from './agentAccountModel'
import type { PreviewSnapshot } from './nativePreviewModel'
import './agentAccount.css'

export const READ_CODEX_LABEL = '读取 Codex 账号与额度'
export const PROBE_AUTH_LABEL = '刷新状态'
export const START_GOOGLE_LOGIN_LABEL = '使用 Google 登录'
export const START_LOGIN_LABEL = '使用官方账号登录'
export const CANCEL_LOGIN_LABEL = '取消登录'
export const RECONNECT_LABEL = '重新连接运行时'
export const NO_PROVIDER_REASON = '当前为离线验收模式：不读取账号与额度。'
const COPY_COMMAND_LABEL = '复制官方登录命令'
const COPY_INSTALL_LABEL = '复制 CLI 安装命令'
const UNREADABLE_ANSWER = '未取得可识别的账号与额度结果，显示未更新。'
const INTERRUPTED_READ = '账号读取未完成，显示未更新。'

export type AgentAccountCenterProps = {
  codexRuntime?: RuntimeEvidence
  previewSnapshot: PreviewSnapshot | null
  /** True when the host runs the unified no-provider GUI test switch. */
  noProviderMode: boolean | null
  /** Optional host reconnect callback invoked only on explicit user click or post-login verification. */
  onReconnectAgent?: (agent: AccountAgentId) => void
  /** Optional preview snapshot refresh invoked after an explicit auth probe. */
  onAfterAuthProbe?: () => void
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

export function AgentAccountCenter({
  previewSnapshot,
  codexRuntime,
  noProviderMode,
  onReconnectAgent,
  onAfterAuthProbe,
}: AgentAccountCenterProps) {
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const authSnapshot = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const [reading, setReading] = useState(false)
  const [busyAuth, setBusyAuth] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const prevAgyFlowRef = useRef<string | null>(null)
  const agyAutoReconnectFiredRef = useRef<string | null>(null)
  const prevCursorFlowRef = useRef<string | null>(null)
  const cursorAutoReconnectFiredRef = useRef<string | null>(null)
  useEffect(() => {
    const agyEntry = authSnapshot?.agents?.antigravity
    const agyState = agyEntry?.flow.state ?? null
    const agyFinishedAt = agyEntry?.flow.finishedAt ?? null
    const prevAgy = prevAgyFlowRef.current
    prevAgyFlowRef.current = agyState
    if (prevAgy === 'waiting' && agyState === 'succeeded' && onReconnectAgent && noProviderMode !== true) {
      const token = `${agyFinishedAt ?? 'done'}`
      if (agyAutoReconnectFiredRef.current !== token) {
        agyAutoReconnectFiredRef.current = token
        onReconnectAgent('antigravity')
      }
    }
    const cursorEntry = authSnapshot?.agents?.['cursor-agent']
    const cursorState = cursorEntry?.flow.state ?? null
    const cursorFinishedAt = cursorEntry?.flow.finishedAt ?? null
    const prevCursor = prevCursorFlowRef.current
    prevCursorFlowRef.current = cursorState
    if (prevCursor === 'waiting' && cursorState === 'succeeded' && onReconnectAgent && noProviderMode !== true) {
      const token = `${cursorFinishedAt ?? 'done'}`
      if (cursorAutoReconnectFiredRef.current !== token) {
        cursorAutoReconnectFiredRef.current = token
        onReconnectAgent('cursor')
      }
    }
  }, [authSnapshot, onReconnectAgent, noProviderMode])

  // Poll auth status ONLY while a user-initiated official login flow is waiting or confirming exit.
  const anyWaiting = Boolean(
    authSnapshot &&
      Object.values(authSnapshot.agents).some(
        entry => entry.flow.state === 'waiting' || entry.flow.state === 'cancelling',
      ),
  )
  useEffect(() => {
    if (!anyWaiting || noProviderMode === true) return
    let stopped = false
    const timer = setInterval(async () => {
      try {
        const answer: unknown = await invoke('agent_auth_request', { request: { op: 'status' } })
        if (stopped) return
        const parsed = parseAgentAuthSnapshot(answer)
        if (parsed) {
          const previous = peekAgentAuth()?.agents.codex?.flow.state
          commitAgentAuth(parsed)
          if (peekAgentAuth() !== parsed) return
          if (previous === 'waiting' || previous === 'cancelling') {
            const state = parsed.agents.codex?.flow.state
            if (state === 'succeeded') setNotice('已核对 ChatGPT 账户，请重新连接以刷新模型目录。')
            else if (state !== 'waiting' && state !== 'cancelling') setNotice('')
          }
        }
      } catch {
        // Keep last visible state; user can retry or cancel explicitly.
      }
    }, 1500)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [anyWaiting, noProviderMode])

  async function readCodex() {
    if (reading || noProviderMode === true) return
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
    if (busyAuth || noProviderMode === true) return
    const key = authAgentKeyFor(agentId)
    setBusyAuth(`${op}:${key}`)
    setNotice('')
    try {
      const answer: unknown = await invoke('agent_auth_request', { request: { op, agent: key } })
      const parsed = parseAgentAuthSnapshot(answer)
      if (!parsed) {
        setNotice(UNREADABLE_ANSWER)
        return
      }
      commitAgentAuth(parsed)
      if (peekAgentAuth() !== parsed) return
      if (op === 'probe') {
        onAfterAuthProbe?.()
      } else if (op === 'startLogin' && agentId === 'codex') {
        const state = parsed.agents.codex?.flow.state
        setNotice(state === 'waiting' ? '正在请求 Codex 官方浏览器登录。'
          : state === 'succeeded' ? '已核对 ChatGPT 账户，请重新连接以刷新模型目录。' : '')
      } else if (op === 'startLogin') {
        setNotice(`已启动 ${displayName} 登录流程，请在系统浏览器中完成授权。`)
      } else if (op === 'cancelLogin') {
        const flowState = parsed.agents[key]?.flow.state
        setNotice(
          flowState === 'cancelling'
            ? '已发送取消指令，正在等待登录进程退出确认；可再次点击取消重试。'
            : `已取消 ${displayName} 的登录流程。`,
        )
      }
    } catch {
      setNotice(op === 'startLogin' ? `无法启动 ${displayName} 登录流程。` : INTERRUPTED_READ)
    } finally {
      setBusyAuth(null)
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
    nowMs: Date.now(),
  })

  return (
    <section className="alpha2-settings-section agent-account" aria-label="账号、计费来源与额度">
      <div>
        <h3>账号与账户</h3>
        <p className="alpha2-settings-note">{ACCOUNT_CENTER_NOTICE}</p>
      </div>
      {notice && (
        <p className="alpha2-block-reason" role="status">
          {notice}
        </p>
      )}
      <div className="agent-account-list">
        {rows.map(row => {
          const authKey = authAgentKeyFor(row.id)
          const disabledOffline = noProviderMode === true
          const readiness = agentReadiness(row.id, codexRuntime, snapshot, authSnapshot, previewSnapshot, Date.now())
          const busy = busyAuth !== null || disabledOffline
          const actions: {
            key: string
            id?: string
            label: string
            ariaLabel: string
            className: string
            disabled: boolean
            title?: string | undefined
            onClick: () => void
          }[] = []
          if (row.id === 'codex') {
            actions.push({
              key: 'read',
              id: 'agent-account-read-codex',
              label: reading ? '正在读取…' : READ_CODEX_LABEL,
              ariaLabel: READ_CODEX_LABEL,
              className: 'control-chip',
              disabled: reading || disabledOffline,
              title: disabledOffline ? NO_PROVIDER_REASON : undefined,
              onClick: () => void readCodex(),
            })
          }
          if (row.canProbe) {
            actions.push({
              key: 'probe',
              id: `agent-account-probe-${authKey}`,
              label: busyAuth === `probe:${authKey}` ? '正在核查…' : PROBE_AUTH_LABEL,
              ariaLabel: `${PROBE_AUTH_LABEL}（${row.displayName}）`,
              className: 'control-chip',
              disabled: busy,
              title: disabledOffline ? NO_PROVIDER_REASON : undefined,
              onClick: () => void callAuth('probe', row.id, row.displayName),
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
              disabled: busy,
              title: disabledOffline ? NO_PROVIDER_REASON : undefined,
              onClick: () => void callAuth('startLogin', row.id, row.displayName),
            })
          }
          if (row.loginWaiting) {
            actions.push({
              key: 'cancel',
              id: `agent-account-cancel-${authKey}`,
              label: CANCEL_LOGIN_LABEL,
              ariaLabel: `${CANCEL_LOGIN_LABEL}（${row.displayName}）`,
              className: 'control-chip is-blocked',
              disabled: busyAuth !== null,
              onClick: () => void callAuth('cancelLogin', row.id, row.displayName),
            })
          }
          if (row.canReconnect && onReconnectAgent) {
            actions.push({
              key: 'reconnect',
              id: `agent-account-reconnect-${authKey}`,
              label: RECONNECT_LABEL,
              ariaLabel: `${RECONNECT_LABEL}（${row.displayName}）`,
              className: 'control-chip',
              disabled: disabledOffline,
              onClick: () => onReconnectAgent(row.id),
            })
          }
          if (row.installCommand) {
            actions.push({
              key: 'install',
              id: `agent-account-install-${authKey}`,
              label: COPY_INSTALL_LABEL,
              ariaLabel: `${COPY_INSTALL_LABEL}（${row.displayName}）`,
              className: 'control-chip',
              disabled: false,
              onClick: () => void copyInstallCommand(row),
            })
          }
          if (row.loginCommand) {
            actions.push({
              key: 'copy',
              label: COPY_COMMAND_LABEL,
              ariaLabel: `${COPY_COMMAND_LABEL}（${row.displayName}）`,
              className: 'control-link',
              disabled: false,
              onClick: () => void copyCommand(row),
            })
          }
          const primaryKey = row.loginWaiting
            ? 'cancel'
            : row.id === 'codex'
              ? 'read'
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
                <span className={'control-chip ' + (row.integrated ? 'is-static' : 'is-idle')}>
                  {row.integrated ? '已接入' : '未接入'}
                </span>
              </div>
              <div className="agent-account-summary">
                <div className="agent-account-status">
                  <span className={'control-chip ' + row.login.tone}>{row.login.label}</span>
                  <span className="agent-account-detail">{accountSummaryDetail(row)}</span>
                </div>
                <p className="agent-account-meta">
                  计费：{row.billing.label} · 额度：{row.quota.label}
                  {readiness.reasons.length > 0 ? ` · ${readiness.reasons.join(' · ')}` : ''}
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
                    onClick={primary.onClick}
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
                      onClick={action.onClick}
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
              {row.id === 'codex' && disabledOffline && (
                <p className="alpha2-settings-note">{NO_PROVIDER_REASON}</p>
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
