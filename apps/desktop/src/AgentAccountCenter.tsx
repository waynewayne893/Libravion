// Agent & Account Center: one card per Agent inside the existing
// "Agent 与账户" settings tab. Nothing here signs in, switches a billing
// source or starts a provider. The only live action is a read, and it happens
// on an explicit click: opening the tab never contacts a vendor.

import { useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { copyToClipboard } from './clipboard'
import { commitCodexSnapshot, peekCodexSnapshot, subscribeCodexSnapshot } from './agentAccountStore'
import {
  ACCOUNT_CENTER_NOTICE,
  buildAccountRows,
  codexFailureDetail,
  mergeCodexSnapshot,
  parseCodexSnapshot,
  type AccountRow,
  type PartView,
} from './agentAccountModel'
import type { PreviewSnapshot } from './nativePreviewModel'
import './agentAccount.css'

export const READ_CODEX_LABEL = '读取 Codex 账号与额度'
export const NO_PROVIDER_REASON = '无 Provider GUI 测试模式：不读取账号与额度。'
const COPY_COMMAND_LABEL = '复制官方登录命令'
const UNREADABLE_ANSWER = '未取得可识别的账号与额度结果，显示未更新。'
const INTERRUPTED_READ = '账号读取未完成，显示未更新。'

export type AgentAccountCenterProps = {
  previewSnapshot: PreviewSnapshot | null
  /** True when the host runs the unified no-provider GUI test switch. */
  noProviderMode: boolean | null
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

export function AgentAccountCenter({ previewSnapshot, noProviderMode }: AgentAccountCenterProps) {
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState('')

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

  async function copyCommand(row: AccountRow) {
    if (!row.loginCommand) return
    const ok = await copyToClipboard(row.loginCommand)
    setNotice(
      ok
        ? `已复制「${row.loginCommand}」。请在你自己的终端里运行；Libravion 不会替你登录。`
        : '当前宿主不允许访问剪贴板，请手动复制登录命令。',
    )
  }

  const rows = buildAccountRows({ snapshot, preview: previewSnapshot, nowMs: Date.now() })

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
        {rows.map(row => (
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
                  disabled={reading || noProviderMode === true}
                  title={noProviderMode === true ? NO_PROVIDER_REASON : undefined}
                  onClick={() => void readCodex()}
                >
                  {reading ? '正在读取…' : READ_CODEX_LABEL}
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
            {row.id === 'codex' && noProviderMode === true && (
              <p className="alpha2-settings-note">{NO_PROVIDER_REASON}</p>
            )}
            <p className="alpha2-settings-note">{row.vendor}</p>
          </article>
        ))}
      </div>
    </section>
  )
}
