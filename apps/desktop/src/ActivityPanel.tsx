import { useState } from 'react'
import { Activity, X } from 'lucide-react'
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
  type RecordedEvent,
  type RuntimeActivityState,
  type SavedTurnSummary,
} from './runtime'

type ActivityPanelProps = {
  state: RuntimeActivityState
  sessionId: number | undefined
  sessionName: string | undefined
  turns: readonly SavedTurnSummary[]
  model: string
  currentModel: ModelSpec | undefined
  effort: string
  busy: string
  nowMs: number
  onDisconnect: () => void
  onClose: () => void
}

function processSummary(state: RuntimeActivityState): string {
  const { process } = state
  if (process.state === 'running') {
    return process.pid ? `运行中 · PID ${process.pid}` : '运行中'
  }
  if (process.state === 'exited') {
    const pidPart = process.pid ? `PID ${process.pid} · ` : ''
    const codePart = process.exitCode === null ? '退出码未知' : `code=${process.exitCode}`
    const forcedPart = process.forced ? ' · 强制' : ''
    return `已退出 · ${pidPart}${codePart}${forcedPart}`
  }
  if (process.state === 'unknown') {
    return process.pid ? `退出未确认 · PID ${process.pid}` : '退出未确认'
  }
  return '未启动'
}

function eventMeta(ev: RecordedEvent): string[] {
  const parts: string[] = []
  if (ev.sessionId !== null) parts.push(`会话 #${ev.sessionId}`)
  if (ev.threadId) parts.push(`thread ${shortId(ev.threadId)}`)
  if (ev.turnId) parts.push(`turn ${shortId(ev.turnId)}`)
  if (ev.data?.pid !== undefined) parts.push(`pid=${ev.data.pid}`)
  if (ev.data?.code !== undefined) parts.push(`code=${ev.data.code === null ? 'null' : ev.data.code}`)
  if (ev.data?.forced) parts.push('forced')
  if (ev.data?.reason) parts.push(closeReasonLabel(ev.data.reason))
  if (ev.data?.status) parts.push(ev.data.status)
  if (ev.data?.itemType) parts.push(ev.data.itemType)
  if (ev.gap) parts.push('序号跳号')
  return parts
}

export function ActivityPanel({
  state,
  sessionId,
  sessionName,
  turns,
  model,
  currentModel,
  effort,
  busy,
  nowMs,
  onDisconnect,
  onClose,
}: ActivityPanelProps) {
  const [showAll, setShowAll] = useState(false)

  const connected = isConnectedPhase(state.phase)
  const continuity = resolveThreadContinuity(sessionId, turns, state)
  const sessionTurn = sessionId ? (state.sessionTurns[sessionId] ?? emptyTurnActivity()) : state.activeTurn
  const savedLatest = [...turns].reverse().find(t => t.state && t.state !== 'note')
  const runtimeEndMs = connected ? nowMs : state.disconnectedAt
  const turnEndMs = sessionTurn.finishedAt ?? (sessionTurn.startedAt !== null ? nowMs : null)
  const filteredEvents = filterEventsForSession(state.events, sessionId, showAll)
  const orderedEvents = [...filteredEvents].reverse()

  const canDisconnect =
    !busy && (state.phase === 'ready' || state.phase === 'process_unknown')

  const effortText = currentModel
    ? currentModel.reasoningCapability === 'supported'
      ? (effort || '未选择')
      : effortPlaceholder(currentModel)
    : savedLatest?.requestedEffort
      ? `上次请求 ${savedLatest.requestedEffort}${savedLatest.effectiveEffort ? ` / 生效 ${savedLatest.effectiveEffort}` : ''}`
      : '未连接'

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
        <button aria-label="收起 Agent 活动面板" className="icon" onClick={onClose}>
          <X />
        </button>
      </div>

      <div className="activity-grid">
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
          <small>当前模型</small>
          <span title={model || savedLatest?.model || undefined}>
            {model || (savedLatest?.model ? `上次 ${savedLatest.model}` : '未连接')}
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
          <button className="outline" onClick={onDisconnect}>
            {state.phase === 'process_unknown' ? '复核子进程退出' : '主动断开 Codex'}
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
          子进程退出状态未确认，后端已禁止建立新连接；可点击「复核子进程退出」再次检查。
        </div>
      )}
      {state.lastError && state.phase !== 'process_unknown' && (
        <div role="alert" className="activity-alert">
          最近异常：{state.lastError}
        </div>
      )}

      <div className="between activity-toolbar">
        <strong>结构化事件流 · {orderedEvents.length}</strong>
        <div className="switch">
          <button
            type="button"
            aria-pressed={!showAll}
            onClick={() => setShowAll(false)}
          >
            当前会话
          </button>
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => setShowAll(true)}
          >
            全部
          </button>
        </div>
      </div>

      <div className="activity-events">
        {orderedEvents.length === 0 ? (
          <p className="activity-empty">
            尚无运行事件。连接 Codex 后将在此记录连接握手、线程核验与运行状态事件。
          </p>
        ) : (
          orderedEvents.map(ev => {
            const meta = eventMeta(ev)
            return (
              <div key={`${ev.runtimeId}:${ev.seq}`} className="activity-event">
                <div className="between">
                  <span className={`badge ${ev.tone}`}>{ev.label}</span>
                  <code>
                    #{ev.seq} · {formatClock(ev.receivedAt)}
                  </code>
                </div>
                <div className="activity-event-meta">
                  <code>{ev.kind}</code>
                  {meta.map(m => (
                    <small key={m}>{m}</small>
                  ))}
                </div>
              </div>
            )
          })
        )}
      </div>

      <small className="activity-footnote">
        仅展示本地运行时与原生协议真实事件；不含原始报文、提示词或未返回的推理内容。
      </small>
    </aside>
  )
}
