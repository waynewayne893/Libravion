// Global cross-vendor Agent activity drawer (LIBRAVION-UX-001 §4.2 #5).
//
// The Alpha.1 right panel was a single-vendor process monitor. It is replaced
// here by a global view across every connected Agent: what is running, what
// waits for a human, and what recently finished or was interrupted.
// The footer keeps the honest "no server initially" statement.

import { Activity, Info, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AGENT_BADGE_CODES, AGENT_DISPLAY_NAMES, type AgentId } from './agentCapability'
import type { ActivityStage, UnifiedSession } from './unifiedSession'
const ACTIVITY_STAGES: Record<ActivityStage, string> = {
  submitting: '正在提交，等待回执', checking: '正在核查连接与会话',
  registered: '请求已登记', replying: '正在处理', saving: '已收到回执，正在保存',
  cancelled: '原生轮次已取消', cancelling: '取消请求已登记，等待确认', completed: '已完成', incomplete: '已结束，回复不完整',
  failed: '失败或中断', notSent: '未发出', unknown: '结果待确认',
  reconciling: '正在只读核对', reconciled: '核对完成',
}

function activityLabel(session: UnifiedSession, now: number): string {
  const observation = session.activity
  if (!observation) return '等待可核对回执'
  const { startedAt, finishedAt, stage } = observation
  const terminal = ['completed', 'cancelled', 'incomplete', 'failed', 'notSent', 'unknown', 'reconciled'].includes(stage)
  const end = finishedAt ?? (terminal ? null : now)
  return ACTIVITY_STAGES[stage] + (startedAt !== null && end !== null
    ? ' · ' + Math.max(0, Math.floor((end - startedAt) / 1000)) + ' 秒' : '')
}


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
  const [now, setNow] = useState(Date.now)
  const hasLiveClock = running.some(session => session.activity?.startedAt != null)
  useEffect(() => {
    if (!open || !hasLiveClock) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open, hasLiveClock])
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
                  {AGENT_BADGE_CODES[session.agentId]}
                </span>
                <span className="alpha2-activity-title">{session.title}</span>
                <span className="status-dot is-running" aria-hidden="true" />
              </div>
              <div className="alpha2-activity-card-foot">
                <span>
                  {AGENT_DISPLAY_NAMES[session.agentId]} · {activityLabel(session, now)}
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
          <h3 className="alpha2-drawer-label">最近可核对的活动</h3>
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
                {AGENT_BADGE_CODES[session.agentId]}
              </span>
              <span className="alpha2-activity-title">{session.title} · {AGENT_DISPLAY_NAMES[session.agentId]} · {activityLabel(session, now)}</span>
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
