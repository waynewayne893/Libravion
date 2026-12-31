import { useState } from 'react'
import { Activity, X } from 'lucide-react'
import { PROCESS_IDENTITY_LABEL, PROCESS_UNKNOWN_RECHECK, PROCESS_UNKNOWN_TITLE } from './userCopy'
import { AGENT_STATUS_WORDS } from './agentStatusWords.ts'
import {
  profileLabel,
  type ExecutionProfileId,
  type HarnessCapabilityState,
  type WorkspaceBindingDraft,
} from './harness'
import {
  ApprovalSection,
  EngineeringActivitySection,
  StopLifecycleCard,
} from './HarnessPanels'
import { effortPlaceholder, type ModelSpec } from './models'
import {
  closeReasonLabel,
  connectionPhaseLabel,
  connectionPhaseTone,
  emptyTurnActivity,
  filterEventsForSession,
  formatClock,
  formatElapsed,
  isConnectedPhase,
  resolveThreadContinuity,
  shortId,
  turnStatusLabel,
  type EventScopeFilter,
  type ProcessIdentity,
  type RecordedEvent,
  type RuntimeActivityState,
  type SavedTurnSummary,
} from './runtime'

type ActivityPanelProps = {
  state: RuntimeActivityState
  capabilityState: HarnessCapabilityState
  selectedProfile: ExecutionProfileId
  workspaceBinding: WorkspaceBindingDraft | undefined
  sessionId: number | undefined
  sessionName: string | undefined
  turns: readonly SavedTurnSummary[]
  model: string
  currentModel: ModelSpec | undefined
  effort: string
  busy: string
  nowMs: number
  canCancel: boolean
  cancelPending: boolean
  onCancelTurn: () => void
  onDisconnect: () => void
  onClose?: () => void
}

function processSummary(state: RuntimeActivityState): string {
  const { process } = state
  if (process.state === 'running') {
    const pidText = process.pid ? `运行中 · PID ${process.pid}` : '运行中'
    return process.contained ? `${pidText} · Job 受控` : pidText
  }
  if (process.state === 'exited') {
    const pidPart = process.pid ? `PID ${process.pid} · ` : ''
    const codePart = process.exitCode === null ? '退出码未知' : `code=${process.exitCode}`
    const forcedPart = process.forced ? ' · 强制' : ''
    const treePart = process.treeConfirmed === true ? ' · treeConfirmed' : ''
    return `已退出 · ${pidPart}${codePart}${forcedPart}${treePart}`
  }
  if (process.state === 'unknown') {
    return process.pid ? `退出未确认 · PID ${process.pid}` : '退出未确认'
  }
  return '未启动'
}

function identitySummary(identity: ProcessIdentity | null): string {
  if (!identity) return '未采集'
  const ridText = identity.rid !== null ? ` (RID 0x${identity.rid.toString(16)})` : ''
  const elevText = identity.elevated ? 'elevated=true' : 'elevated=false'
  return `PID ${identity.pid} · IL=${identity.integrity}${ridText} · ${elevText}`
}

function eventMeta(ev: RecordedEvent): string[] {
  const parts: string[] = [`rt#${ev.runtimeOrder}`]
  if (ev.sessionId !== null) {
    parts.push(`会话 #${ev.sessionId}`)
  }
  if (ev.threadId) parts.push(`thread ${shortId(ev.threadId)}`)
  if (ev.turnId) parts.push(`turn ${shortId(ev.turnId)}`)
  if (ev.data?.pid !== undefined) parts.push(`pid=${ev.data.pid}`)
  if (ev.data?.contained !== undefined) parts.push(`contained=${String(ev.data.contained)}`)
  if (ev.data?.treeConfirmed !== undefined) parts.push(`treeConfirmed=${String(ev.data.treeConfirmed)}`)
  if (ev.data?.code !== undefined) parts.push(`code=${ev.data.code === null ? 'null' : ev.data.code}`)
  if (ev.data?.forced) parts.push('forced')
  if (ev.data?.reason) parts.push(closeReasonLabel(ev.data.reason))
  if (ev.data?.status) parts.push(`status=${ev.data.status}`)
  if (ev.data?.itemType) parts.push(ev.data.itemType)
  if (ev.data?.action) parts.push(`action=${ev.data.action}`)
  if (ev.data?.decision) parts.push(`decision=${ev.data.decision}`)
  if (ev.data?.requestSeq !== undefined) parts.push(`reqSeq=#${ev.data.requestSeq}`)
  if (ev.data?.kind) parts.push(`kind=${ev.data.kind}`)
  if (ev.data?.changeCount !== undefined && ev.data.changeCount !== null) {
    parts.push(`changes=${ev.data.changeCount}`)
  }
  if (ev.data?.testStatus) parts.push(`testStatus=${ev.data.testStatus}`)
  if (ev.data?.authorized !== undefined) parts.push(`authorized=${String(ev.data.authorized)}`)
  if (ev.data?.bytes !== undefined) parts.push(`bytes=${ev.data.bytes}`)
  if (ev.data?.sha256) parts.push(`sha256=${shortId(ev.data.sha256, 10)}`)
  if (ev.data?.source) parts.push(`source=${ev.data.source}`)
  if (ev.gap) parts.push('序号跳号')
  return parts
}

export function ActivityPanel({
  state,
  capabilityState,
  selectedProfile,
  workspaceBinding,
  sessionId,
  sessionName,
  turns,
  model,
  currentModel,
  effort,
  busy,
  nowMs,
  canCancel,
  cancelPending,
  onCancelTurn,
  onDisconnect,
  onClose,
}: ActivityPanelProps) {
  const [scopeFilter, setScopeFilter] = useState<EventScopeFilter>('all')

  const connected = isConnectedPhase(state.phase)
  const continuity = resolveThreadContinuity(sessionId, turns, state)
  const sessionTurn = sessionId ? (state.sessionTurns[sessionId] ?? emptyTurnActivity()) : state.activeTurn
  const savedLatest = [...turns].reverse().find(t => t.state && t.state !== 'note')
  const runtimeEndMs = connected ? nowMs : state.disconnectedAt
  const turnEndMs = sessionTurn.finishedAt ?? (sessionTurn.startedAt !== null ? nowMs : null)
  const filteredEvents = filterEventsForSession(state.events, sessionId, scopeFilter)
  const orderedEvents = [...filteredEvents].reverse()

  const canDisconnect =
    !busy && (state.phase === 'ready' || state.phase === 'process_unknown')

  const effortText = currentModel
    ? currentModel.reasoningCapability === 'supported'
      ? (effort || '未选择')
      : effortPlaceholder(currentModel)
    : savedLatest?.requestedEffort
      ? `上次请求 ${savedLatest.requestedEffort}${savedLatest.effectiveEffort ? ` / 生效 ${savedLatest.effectiveEffort}` : ''}`
      : AGENT_STATUS_WORDS.unknown

  const nativeApprovalEnabled =
    capabilityState.status === 'ready' && capabilityState.capabilities.nativeApproval

  return (
    <aside className="activity-panel" aria-label="Agent Activity Panel">
      <div className="between activity-header">
        <div className="tags">
          <Activity />
          <h2>Agent 活动</h2>
          <span className={`badge ${connectionPhaseTone(state.phase)}`}>
            {connectionPhaseLabel(state.phase)}
          </span>
        </div>
        {onClose && (
          <button tabIndex={0} aria-label="收起 Agent 活动面板" className="icon" onClick={onClose}>
            <X />
          </button>
        )}
      </div>

      <div className="activity-grid">
        <div>
          <small>Execution Profile</small>
          <span title={profileLabel(selectedProfile)}>
            {profileLabel(selectedProfile)}
          </span>
        </div>
        <div>
          <small>工作区身份绑定</small>
          <span>
            {workspaceBinding?.repository
              ? `${workspaceBinding.repository} (声明)`
              : '未绑定工程工作区'}
          </span>
        </div>
        <div>
          <small>Runtime ID</small>
          <code title={state.runtimeId ?? undefined}>{shortId(state.runtimeId, 12)}</code>
        </div>
        <div>
          <small>运行时长</small>
          <code>{formatElapsed(state.connectedAt, runtimeEndMs)}</code>
        </div>
        <div>
          <small>进程状态</small>
          <span>{processSummary(state)}</span>
        </div>
        <div>
          <small>关闭 / 回收原因</small>
          <span>{closeReasonLabel(state.process.closeReason)}</span>
        </div>
        <div>
          <small>宿主完整性 / 提权</small>
          <code title={identitySummary(state.process.host)}>
            {identitySummary(state.process.host)}
          </code>
        </div>
        <div>
          <small>{PROCESS_IDENTITY_LABEL}</small>
          <code title={identitySummary(state.process.child)}>
            {identitySummary(state.process.child)}
          </code>
        </div>
        <div>
          <small>当前模型</small>
          <span title={model || savedLatest?.model || undefined}>
            {model || (savedLatest?.model ? `上次 ${savedLatest.model}` : AGENT_STATUS_WORDS.unknown)}
          </span>
        </div>
        <div>
          <small>思考强度</small>
          <span>{effortText}</span>
        </div>
        <div>
          <small>当前会话</small>
          <span>{sessionId ? `${sessionName ?? '会话'} (#${sessionId})` : '未选择会话'}</span>
        </div>
        <div>
          <small>线程接续状态</small>
          <span
            className={`badge ${continuity.status === 'native-resumed' ? 'teal' : continuity.status === 'native-started' ? 'blue' : 'neutral'}`}
            title={continuity.detail}
          >
            {continuity.label}
          </span>
        </div>
        <div>
          <small>原生线程 ID</small>
          <code title={continuity.threadId ?? undefined}>{shortId(continuity.threadId, 12)}</code>
        </div>
        <div>
          <small>Turn 状态 · 耗时</small>
          <span>
            {turnStatusLabel(sessionTurn.status)} · {formatElapsed(sessionTurn.startedAt, turnEndMs)}
            {sessionTurn.deltaCount > 0 ? ` (${sessionTurn.deltaCount} 块)` : ''}
          </span>
        </div>
        {sessionTurn.turnId && (
          <div>
            <small>当前 / 最近 Turn ID</small>
            <code title={sessionTurn.turnId}>{shortId(sessionTurn.turnId, 12)}</code>
          </div>
        )}
        {sessionTurn.requestId && (
          <div>
            <small>Request ID</small>
            <code title={sessionTurn.requestId}>{shortId(sessionTurn.requestId, 12)}</code>
          </div>
        )}
      </div>

      {canDisconnect && (
        <div className="activity-controls">
          <button tabIndex={0} className="outline" onClick={onDisconnect}>
            {state.phase === 'process_unknown' ? PROCESS_UNKNOWN_RECHECK : '主动断开 Codex'}
          </button>
        </div>
      )}

      {state.hasGap && (
        <div role="alert" className="activity-alert">
          检测到事件序号跳号，请核对并刷新工作区，切勿据此自动重发。
        </div>
      )}
      {state.phase === 'process_unknown' && (
        <div role="alert" className="activity-alert">
          {PROCESS_UNKNOWN_TITLE}。系统已禁止建立新连接；可以点「{PROCESS_UNKNOWN_RECHECK}」再查一次。
        </div>
      )}
      {state.lastError && state.phase !== 'process_unknown' && (
        <div role="alert" className="activity-alert">
          最近异常：{state.lastError}
        </div>
      )}

      <StopLifecycleCard
        stopState={state.stopState}
        process={state.process}
        turnStatus={sessionTurn.status}
        canCancel={canCancel}
        cancelPending={cancelPending}
        onCancelTurn={onCancelTurn}
      />

      <ApprovalSection
        approvals={state.approvals}
        nativeApprovalEnabled={nativeApprovalEnabled}
      />

      <EngineeringActivitySection activities={state.engineeringActivities} />

      <div className="between activity-toolbar">
        <strong>
          结构化事件流 · {orderedEvents.length}
          {state.droppedEventCount > 0 ? `（已淘汰旧事件 ${state.droppedEventCount}）` : ''}
        </strong>
        <div className="switch">
          <button tabIndex={0}
            type="button"
            aria-pressed={scopeFilter === 'all'}
            onClick={() => setScopeFilter('all')}
          >
            全部
          </button>
          <button tabIndex={0}
            type="button"
            aria-pressed={scopeFilter === 'session'}
            onClick={() => setScopeFilter('session')}
          >
            当前会话
          </button>
          <button tabIndex={0}
            type="button"
            aria-pressed={scopeFilter === 'unassociated'}
            onClick={() => setScopeFilter('unassociated')}
          >
            无会话关联
          </button>
        </div>
      </div>

      <div className="activity-events">
        {orderedEvents.length === 0 ? (
          <p className="activity-empty">
            {scopeFilter === 'session'
              ? '当前会话尚无直接关联事件；全局与未关联事件请在「全部」或「无会话关联」中查看。'
              : '尚无运行事件。连接 Codex 后将在此记录连接握手、线程核验与运行状态事件。'}
          </p>
        ) : (
          orderedEvents.map(ev => {
            const meta = eventMeta(ev)
            return (
              <div key={`${ev.runtimeId}:${ev.seq}`} className="activity-event">
                <div className="between">
                  <div className="tags">
                    <span className={`badge ${ev.tone}`}>{ev.label}</span>
                    {ev.sessionId === null && <span className="badge neutral">无会话关联</span>}
                    {ev.isUnknownKind && <span className="badge warning">未知 kind</span>}
                  </div>
                  <code>
                    #{ev.seq} · {formatClock(ev.receivedAt)}
                  </code>
                </div>
                <div className="activity-event-meta">
                  <code>{ev.kind}</code>
                  {meta.map((m, idx) => (
                    <small key={`${idx}-${m}`}>{m}</small>
                  ))}
                </div>
              </div>
            )
          })
        )}
      </div>

      <small className="activity-footnote">
        仅展示本地运行时与原生协议真实事件；不含原始报文、提示词、绝对文件路径或未返回的推理内容。
      </small>
    </aside>
  )
}
