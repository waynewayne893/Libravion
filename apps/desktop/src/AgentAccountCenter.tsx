// Agent & Account Center: one card per Agent inside the existing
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
export const RECONNECT_LABEL = '重新连接'
export const NO_PROVIDER_REASON = '无 Provider GUI 测试模式：不读取账号与额度。'
const COPY_COMMAND_LABEL = '复制官方登录命令'
const COPY_INSTALL_LABEL = '复制 CLI 安装命令'
const UNREADABLE_ANSWER = '未取得可识别的账号与额度结果，显示未更新。'
const INTERRUPTED_READ = '账号读取未完成，显示未更新。'

export type AgentAccountCenterProps = {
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

export function AgentAccountCenter({
  previewSnapshot,
  noProviderMode,
  onReconnectAgent,
  onAfterAuthProbe,
}: AgentAccountCenterProps) {
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const authSnapshot = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const [reading, setReading] = useState(false)
  const [busyAuth, setBusyAuth] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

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
        if (parsed) commitAgentAuth(parsed)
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
      if (op === 'probe') {
        onAfterAuthProbe?.()
      } else if (op === 'startLogin') {
        setNotice(`已启动 ${displayName} 官方登录流程，请在系统浏览器中完成授权。`)
      } else if (op === 'cancelLogin') {
        const flowState = parsed.agents[key]?.flow.state
        setNotice(
          flowState === 'cancelling'
            ? '已发送取消指令，正在等待登录进程退出确认；可再次点击取消重试。'
            : `已取消 ${displayName} 的登录流程。`,
        )
      }
    } catch {
      setNotice(op === 'startLogin' ? `无法启动 ${displayName} 官方登录流程。` : INTERRUPTED_READ)
    } finally {
      setBusyAuth(null)
    }
  }

  async function copyCommand(row: AccountRow) {
    if (!row.loginCommand) return
    const ok = await copyToClipboard(row.loginCommand)
    setNotice(
      ok
        ? `已复制「${row.loginCommand}」。请在你自己的终端里运行；Libravion 不会替你登录。`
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
        <h3>账号、计费来源与额度</h3>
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
                  {row.integrated ? '运行时已接入' : '运行时未接入'}
                </span>
              </div>
              <dl className="agent-account-facts">
                <Fact title="账号授权" view={row.login} />
                <Fact title="计费来源" view={row.billing} />
                <Fact title="额度与用量" view={row.quota} />
              </dl>
              {row.lines.length > 0 && (
                <ul className="agent-account-lines">
                  {row.lines.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              )}
              <div className="agent-account-actions">
                {row.id === 'codex' && (
                  <button
                    type="button"
                    id="agent-account-read-codex"
                    className="control-chip"
                    aria-label={READ_CODEX_LABEL}
                    disabled={reading || disabledOffline}
                    title={disabledOffline ? NO_PROVIDER_REASON : undefined}
                    onClick={() => void readCodex()}
                  >
                    {reading ? '正在读取…' : READ_CODEX_LABEL}
                  </button>
                )}
                {row.canProbe && (
                  <button
                    type="button"
                    id={`agent-account-probe-${authKey}`}
                    className="control-chip"
                    aria-label={`${PROBE_AUTH_LABEL}（${row.displayName}）`}
                    disabled={busyAuth !== null || disabledOffline}
                    title={disabledOffline ? NO_PROVIDER_REASON : undefined}
                    onClick={() => void callAuth('probe', row.id, row.displayName)}
                  >
                    {busyAuth === `probe:${authKey}` ? '正在核查…' : PROBE_AUTH_LABEL}
                  </button>
                )}
                {row.canLogin && !row.loginWaiting && (
                  <button
                    type="button"
                    id={`agent-account-login-${authKey}`}
                    className="control-chip"
                    aria-label={`${row.id === 'antigravity' ? START_GOOGLE_LOGIN_LABEL : START_LOGIN_LABEL}（${row.displayName}）`}
                    disabled={busyAuth !== null || disabledOffline}
                    title={disabledOffline ? NO_PROVIDER_REASON : undefined}
                    onClick={() => void callAuth('startLogin', row.id, row.displayName)}
                  >
                    {row.id === 'antigravity' ? START_GOOGLE_LOGIN_LABEL : START_LOGIN_LABEL}
                  </button>
                )}
                {row.loginWaiting && (
                  <button
                    type="button"
                    id={`agent-account-cancel-${authKey}`}
                    className="control-chip is-blocked"
                    aria-label={`${CANCEL_LOGIN_LABEL}（${row.displayName}）`}
                    disabled={busyAuth !== null}
                    onClick={() => void callAuth('cancelLogin', row.id, row.displayName)}
                  >
                    {CANCEL_LOGIN_LABEL}
                  </button>
                )}
                {row.canReconnect && onReconnectAgent && (
                  <button
                    type="button"
                    id={`agent-account-reconnect-${authKey}`}
                    className="control-link"
                    aria-label={`${RECONNECT_LABEL}（${row.displayName}）`}
                    disabled={disabledOffline}
                    onClick={() => onReconnectAgent(row.id)}
                  >
                    {RECONNECT_LABEL}
                  </button>
                )}
                {row.installCommand && (
                  <button
                    type="button"
                    id={`agent-account-install-${authKey}`}
                    className="control-chip"
                    aria-label={`${COPY_INSTALL_LABEL}（${row.displayName}）`}
                    onClick={() => void copyInstallCommand(row)}
                  >
                    {COPY_INSTALL_LABEL}
                  </button>
                )}
                {row.loginCommand && (
                  <button
                    type="button"
                    className="control-link"
                    aria-label={`${COPY_COMMAND_LABEL}（${row.displayName}）`}
                    onClick={() => void copyCommand(row)}
                  >
                    {COPY_COMMAND_LABEL}
                  </button>
                )}
              </div>
              {row.id === 'codex' && disabledOffline && (
                <p className="alpha2-settings-note">{NO_PROVIDER_REASON}</p>
              )}
              <p className="alpha2-settings-note">{row.vendor}</p>
            </article>
          )
        })}
      </div>
    </section>
  )
}
