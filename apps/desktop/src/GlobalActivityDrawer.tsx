import { AgentLogo } from './AgentLogo'
// Global cross-vendor Agent activity drawer (LIBRAVION-UX-001 §4.2 #5 / Wave A FE-05).
//
// Five ordered sections with zero added polling:
//   1. 待我确认  2. 进行中  3. 连接与额度异常  4. 最近已完成成果  5. 本机资源摘要

import { WorkflowSafety } from './workflow/Safety'
import { Activity, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AGENT_DISPLAY_NAMES, type AgentCapabilityManifest, type AgentId } from './agentCapability'
import { activityStageIsActive } from './stateContract'
import type { ActivityStage, UnifiedSession } from './unifiedSession'
import {
  partitionActivityDrawer,
  resolvePendingTarget,
  type ActivityNavigationTarget,
  type ActivityTask,
} from './globalActivityModel'
import type { WorkbenchActivity } from './workbenchActivity'

const ACTIVITY_STAGES: Record<ActivityStage, string> = {
  submitting: '正在提交，等待回执', checking: '正在核查连接与会话',
  registered: '请求已登记', replying: '正在处理', saving: '已收到回执，正在保存',
  cancelled: '原生轮次已取消', cancelling: '取消请求已登记，等待确认', completed: '已完成', incomplete: '已结束，回复不完整',
  failed: '失败或中断', notSent: '未发出', unknown: '结果待确认',
  reconciling: '正在只读核对', reconciled: '核对完成',
}

function activityLabel(session: UnifiedSession, now: number, task?: ActivityTask): string {
  if (task?.status === 'UNKNOWN' && session.activity?.stage !== 'submitting') return '状态未知，需核对'
  if (task?.status === 'WAITING_APPROVAL') return '等待审批'
  if (task?.status === 'STOPPING') return ACTIVITY_STAGES.cancelling
  if (task?.status === 'STOPPED') return ACTIVITY_STAGES.cancelled
  if (task?.stage && task.stage !== session.activity?.stage) return ACTIVITY_STAGES[task.stage]
  const observation = session.activity
  if (!observation) return '等待可核对回执'
  const { startedAt, finishedAt, stage } = observation
  const terminal = !activityStageIsActive(stage)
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
  sessions: readonly UnifiedSession[]
  projects: readonly { id: number; name: string }[]
  manifests?: readonly AgentCapabilityManifest[]
  composerBlock?: ((agent: AgentId) => string) | undefined
  workbench: WorkbenchActivity
  running: readonly UnifiedSession[]
  pending: readonly PendingDecision[]
  recent: readonly UnifiedSession[]
  onOpenSession: (session: UnifiedSession) => void
  onStopSession: (session: UnifiedSession) => void
  onOpenInbox: () => void
  onOpenAgentSettings?: ((agentId: AgentId) => void) | undefined
  onNavigateTarget?: ((target: ActivityNavigationTarget) => void) | undefined
}

export function GlobalActivityDrawer({
  open,
  onClose,
  sessions = [],
  projects = [],
  manifests,
  composerBlock,
  workbench,
  running,
  pending,
  recent,
  onOpenSession,
  onStopSession,
  onOpenInbox,
  onOpenAgentSettings,
  onNavigateTarget,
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
  const projectNames = new Map(projects.map(project => [project.id, project.name]))
  const projectName = (item: UnifiedSession) => item.projectId === null
    ? '普通会话' : projectNames.get(item.projectId) ?? '所属项目未知'
  const taskFor = (item: UnifiedSession) => workbench?.bySession.get(item.key)
  const describe = (item: UnifiedSession) => activityLabel(item, now, taskFor(item))
  const { anomalies, completedRecent, resourceSummary } = partitionActivityDrawer({
    manifests,
    sessions,
    running,
    pending,
    recent,
    projects,
    workbench,
    composerBlock,
  })
  const navigate = (target: ActivityNavigationTarget) => {
    if (onNavigateTarget) {
      onNavigateTarget(target)
      return
    }
    if (target.kind === 'session') onOpenSession(target.session)
    else if (target.kind === 'agent') onOpenAgentSettings?.(target.agentId)
    else if (target.kind === 'inbox') onOpenInbox()
  }

  return (
    <aside className="alpha2-drawer" aria-label="全局 Agent 活动">
      <div className="alpha2-drawer-head">
        <div className="alpha2-drawer-title">
          <Activity size={15} />
          <strong>全局活动中心</strong>
        </div>
        <button tabIndex={0} type="button" className="icon" aria-label="收起活动抽屉" onClick={onClose}>
          <X />
        </button>
      </div>

      {/* The activity list scrolls on its own. It takes the focus so the
          keyboard can read it, in every engine. */}
      <div className="alpha2-drawer-body" tabIndex={0} role="group" aria-label="活动记录">
        <WorkflowSafety />

        <section aria-label="待我确认">
          <h3 className="alpha2-drawer-label">待我确认 · {pending.length}</h3>
          {pending.length === 0 && <p className="alpha2-drawer-empty">暂无待你决策的事项。</p>}
          {pending.map(item => {
            const target = resolvePendingTarget(item, sessions)
            const owner = target.kind === 'session' ? target.session : null
            return (
              <div key={item.id} className="alpha2-activity-card">
                <div className="alpha2-activity-card-head">
                  <span className="alpha2-risk-badge">{item.typeLabel}</span>
                  <span className="alpha2-activity-risk">{item.risk}</span>
                </div>
                <strong className="alpha2-activity-title">{item.title}</strong>
                <small>{owner ? projectName(owner) + ' · ' + AGENT_DISPLAY_NAMES[owner.agentId] : item.source}</small>
                <div className="alpha2-activity-card-foot">
                  {owner && (
                    <button tabIndex={0} type="button" className="control-link" onClick={() => navigate(target)}>
                      直达确认
                    </button>
                  )}
                  <button tabIndex={0} type="button" className="control-link" onClick={onOpenInbox}>
                    前往收件箱处理
                  </button>
                </div>
              </div>
            )
          })}
        </section>

        <section aria-label="进行中">
          <h3 className="alpha2-drawer-label">进行中 · {running.length}</h3>
          {running.length === 0 && <p className="alpha2-drawer-empty">尚未观察到运行中的任务。</p>}
          {running.map(session => (
            <div key={taskFor(session)?.id ?? session.key} className="alpha2-activity-card" data-state={taskFor(session)?.status}>
              <div className="alpha2-activity-card-head">
                <span
                  className={`agent-badge agent-badge-sm agent-badge-${session.agentId}`}
                  aria-hidden="true"
                >
                  <AgentLogo id={session.agentId} />
                </span>
                <span className="alpha2-activity-title">{session.title}</span>
                <span className="status-dot is-running" aria-hidden="true" />
              </div>
              <small>{projectName(session)}</small>
              <div className="alpha2-activity-card-foot">
                <span>
                  {AGENT_DISPLAY_NAMES[session.agentId]} · {describe(session)}
                </span>
                <span className="alpha2-activity-actions">
                  <button tabIndex={0}
                    type="button"
                    className="control-link"
                    onClick={() => navigate({ kind: 'session', session, projectId: session.projectId })}
                  >
                    打开
                  </button>
                  {workbench?.canStop(session) && (
                    <button tabIndex={0}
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

        <section aria-label="连接与额度异常">
          <h3 className="alpha2-drawer-label">连接与额度异常 · {anomalies.length}</h3>
          {anomalies.length === 0 && <p className="alpha2-drawer-empty">当前未观察到连接、额度或任务异常。</p>}
          {anomalies.map(item => (
            <div key={item.id} className="alpha2-activity-card alpha2-anomaly-card" data-kind={item.kind}>
              <div className="alpha2-activity-card-head">
                <AlertTriangle size={14} aria-hidden="true" />
                <strong className="alpha2-activity-title">{item.title}</strong>
              </div>
              <small>{item.kind === 'session_error' || item.kind === 'session_unknown'
                ? projectName(item.session) + ' · ' + item.detail
                : item.detail}</small>
              <div className="alpha2-activity-card-foot">
                <span>{AGENT_DISPLAY_NAMES[item.agentId]}</span>
                <button
                  tabIndex={0}
                  type="button"
                  className="control-link"
                  onClick={() => {
                    if (item.kind === 'session_error' || item.kind === 'session_unknown') {
                      navigate({ kind: 'session', session: item.session, projectId: item.projectId })
                    } else {
                      navigate({ kind: 'agent', agentId: item.agentId })
                    }
                  }}
                >
                  {item.kind === 'agent_blocked' || item.kind === 'agent_quota' ? '前往处理' : '前往定位'}
                </button>
              </div>
            </div>
          ))}
        </section>

        <section aria-label="最近已完成成果">
          <h3 className="alpha2-drawer-label">最近已完成成果 · {completedRecent.length}</h3>
          {completedRecent.length === 0 && <p className="alpha2-drawer-empty">还没有已完成的成果记录。</p>}
          {completedRecent.map(session => (
            <button tabIndex={0}
              key={taskFor(session)?.id ?? session.key}
              data-state={taskFor(session)?.status}
              type="button"
              className="alpha2-recent-row"
              onClick={() => navigate({ kind: 'session', session, projectId: session.projectId })}
            >
              <span
                className={`agent-badge agent-badge-sm agent-badge-${session.agentId}`}
                aria-hidden="true"
              >
                <AgentLogo id={session.agentId} />
              </span>
              <span className="alpha2-activity-title">
                {session.title} · {AGENT_DISPLAY_NAMES[session.agentId]} · {describe(session)}
                <small>{projectName(session)}</small>
              </span>
              <CheckCircle2 size={14} aria-hidden="true" />
            </button>
          ))}
        </section>

        <section aria-label="本机资源摘要">
          <h3 className="alpha2-drawer-label">本机资源摘要</h3>
          <div className="alpha2-resource-grid">
            <div className="alpha2-resource-tile">
              <small>已连接 Agent</small>
              <strong>{resourceSummary.connectedAgents} / {resourceSummary.totalAgents}</strong>
            </div>
            <div className="alpha2-resource-tile">
              <small>运行中任务</small>
              <strong>{resourceSummary.runningTasks}</strong>
            </div>
            <div className="alpha2-resource-tile">
              <small>本地项目</small>
              <strong>{resourceSummary.projectCount}</strong>
            </div>
            <div className="alpha2-resource-tile">
              <small>已观察会话</small>
              <strong>{resourceSummary.sessionCount}</strong>
            </div>
          </div>
          <p className="alpha2-resource-note">按需读取，无后台高频轮询。</p>
        </section>
      </div>

      <p className="alpha2-drawer-foot">
        <Info size={13} />
        <span>仅显示本机已观察到的任务。切换会话不会停止任务，退出应用前请核对运行状态。</span>
      </p>
    </aside>
  )
}
