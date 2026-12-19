// Global cross-vendor Agent activity drawer (LIBRAVION-UX-001 §4.2 #5).
//
// The Alpha.1 right panel was a single-vendor process monitor. It is replaced
// here by a global view across every connected Agent: what is running, what
// waits for a human, and what recently finished or was interrupted.
// The footer keeps the honest "no server initially" statement.

import { Activity, Info, X } from 'lucide-react'
import type { AgentId } from './agentCapability'
import type { UnifiedSession } from './unifiedSession'

export type PendingDecision = {
  id: string
  typeLabel: string
  risk: string
  title: string
  source: string
  agentId: AgentId
}

export type GlobalActivityDrawerProps = {
  open: boolean
  onClose: () => void
  running: readonly UnifiedSession[]
  pending: readonly PendingDecision[]
  recent: readonly UnifiedSession[]
  onOpenSession: (session: UnifiedSession) => void
  onStopSession: (session: UnifiedSession) => void
  onOpenInbox: () => void
}

export function GlobalActivityDrawer({
  open,
  onClose,
  running,
  pending,
  recent,
  onOpenSession,
  onStopSession,
  onOpenInbox,
}: GlobalActivityDrawerProps) {
  if (!open) return null
  return (
    <aside className="alpha2-drawer" aria-label="全局 Agent 活动">
      <div className="alpha2-drawer-head">
        <div className="alpha2-drawer-title">
          <Activity size={15} />
          <strong>全局 Agent 活动</strong>
        </div>
        <button type="button" className="icon" aria-label="收起活动抽屉" onClick={onClose}>
          <X />
        </button>
      </div>

      <div className="alpha2-drawer-body">
        <section>
          <h3 className="alpha2-drawer-label">运行中 · {running.length}</h3>
          {running.length === 0 && <p className="alpha2-drawer-empty">当前没有后台运行的 Agent。</p>}
          {running.map(session => (
            <div key={session.key} className="alpha2-activity-card">
              <div className="alpha2-activity-card-head">
                <span
                  className={`agent-badge agent-badge-sm agent-badge-${session.agentId}`}
                  aria-hidden="true"
                >
                  {session.agentId === 'codex' ? 'CX' : 'DS'}
                </span>
                <span className="alpha2-activity-title">{session.title}</span>
                <span className="status-dot is-running" aria-hidden="true" />
              </div>
              <div className="alpha2-activity-card-foot">
                <span>
                  {session.agentId === 'codex' ? 'Codex' : 'DeepSeek Harness'} · 本地执行中
                </span>
                <span className="alpha2-activity-actions">
                  <button
                    type="button"
                    className="control-link"
                    onClick={() => onOpenSession(session)}
                  >
                    打开
                  </button>
                  {session.stopToken && (
                    <button
                      type="button"
                      className="control-link"
                      onClick={() => onStopSession(session)}
                    >
                      停止
                    </button>
                  )}
                </span>
              </div>
            </div>
          ))}
        </section>

        <section>
          <h3 className="alpha2-drawer-label">需要你处理 · {pending.length}</h3>
          {pending.length === 0 && <p className="alpha2-drawer-empty">暂无待你决策的事项。</p>}
          {pending.map(item => (
            <div key={item.id} className="alpha2-activity-card">
              <div className="alpha2-activity-card-head">
                <span className="alpha2-risk-badge">{item.typeLabel}</span>
                <span className="alpha2-activity-risk">{item.risk}</span>
              </div>
              <strong className="alpha2-activity-title">{item.title}</strong>
              <small>{item.source}</small>
              <div className="alpha2-activity-card-foot">
                <button type="button" className="control-link" onClick={onOpenInbox}>
                  前往收件箱处理
                </button>
              </div>
            </div>
          ))}
        </section>

        <section>
          <h3 className="alpha2-drawer-label">最近完成与已中断</h3>
          {recent.length === 0 && <p className="alpha2-drawer-empty">还没有已结束的会话。</p>}
          {recent.map(session => (
            <button
              key={session.key}
              type="button"
              className="alpha2-recent-row"
              onClick={() => onOpenSession(session)}
            >
              <span
                className={`agent-badge agent-badge-sm agent-badge-${session.agentId}`}
                aria-hidden="true"
              >
                {session.agentId === 'codex' ? 'CX' : 'DS'}
              </span>
              <span className="alpha2-activity-title">{session.title}</span>
              <span
                className={`status-dot ${session.status === 'error' ? 'is-danger' : 'is-idle'}`}
                aria-hidden="true"
              />
            </button>
          ))}
        </section>
      </div>

      <p className="alpha2-drawer-foot">
        <Info size={13} />
        <span>关闭桌面端后，本地运行的 Agent 进程会随之终止；云端任务状态以 GitHub 为准。</span>
      </p>
    </aside>
  )
}
