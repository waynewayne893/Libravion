// Unified Agent session workbench (LIBRAVION-UX-001 4.2 #2).
//
// One rendering language for every Agent. Only the avatar badge differs.
// The inline boundary states follow the section 7 mapping table exactly:
//   - streaming output with a stop control
//   - an amber "outcome not confirmed" bar that never resends
//   - a red card for a local process that exited unexpectedly, which must
//     never be described as paused or resumable.

import { useEffect, useRef, type ReactNode } from 'react'
import { AlertTriangle, ArrowUp, Info, Square, XOctagon } from 'lucide-react'
import { AgentBadge, AgentPicker } from './AgentPicker'
import type { AgentCapabilityManifest, AgentId } from './agentCapability'
import type { UnifiedMessage } from './unifiedSession'

export type UnifiedSessionViewProps = {
  manifest: AgentCapabilityManifest
  title: string
  messages: readonly UnifiedMessage[]
  modelId: string
  thinking: string
  onModelChange: (modelId: string) => void
  onThinkingChange: (value: string) => void
  agentId: AgentId
  draft: string
  onDraftChange: (value: string) => void
  onSend: () => void
  canSend: boolean
  sendHint: string
  streamingText?: string | null
  /** True while the Agent is producing an answer. */
  streaming?: boolean
  stopReady?: boolean
  /** True once a cancel request was registered. It is not a stop proof. */
  cancelPending?: boolean
  onStop?: () => void
  /** Agent specific recovery actions (connect, resume, read-only reconcile). */
  actions?: ReactNode
  composerContext?: ReactNode
  unknownOutcome?: { detail: string } | null
  onCheckStatus?: () => void
  processExit?: { exitCode: number | null } | null
  onReconnect?: () => void
  onOpenDiagnostics?: () => void
  disabled?: boolean
  lockedNotice?: string
  /** A blocked host operation, in fixed user copy. */
  notice?: string
}

export function UnifiedSessionView({
  manifest,
  title,
  messages,
  modelId,
  thinking,
  onModelChange,
  onThinkingChange,
  agentId,
  draft,
  onDraftChange,
  onSend,
  canSend,
  sendHint,
  streamingText,
  streaming = false,
  stopReady = true,
  cancelPending = false,
  onStop,
  actions,
  composerContext,
  unknownOutcome,
  onCheckStatus,
  processExit,
  onReconnect,
  onOpenDiagnostics,
  disabled = false,
  lockedNotice,
  notice,
}: UnifiedSessionViewProps) {
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const anchor = end.current as { scrollIntoView?: (arg: unknown) => void } | null
    if (anchor && typeof anchor.scrollIntoView === 'function') {
      anchor.scrollIntoView({ block: 'end' })
    }
  }, [messages, streamingText])

  const messageClass = (message: UnifiedMessage) =>
    'alpha2-message is-' + message.role + (message.state === 'not_sent' ? ' is-not-sent' : '')

  return (
    <div className="alpha2-session" aria-label={title}>
      <div className="alpha2-stream">
        <div className="alpha2-stream-inner">
          {messages.length === 0 && (
            <p className="alpha2-stream-empty">这段会话还没有消息。</p>
          )}
          {messages.map(message => (
            <article key={message.id} className={messageClass(message)}>
              {message.role === 'user' ? (
                <div className="alpha2-bubble">{message.text}</div>
              ) : (
                <>
                  <div className="alpha2-message-head">
                    <AgentBadge manifest={manifest} size="lg" />
                    <strong>{manifest.displayName}</strong>
                    {message.state === 'not_sent' && (
                      <span className="alpha2-message-tag">未发送</span>
                    )}
                  </div>
                  <div className="alpha2-message-body">{message.text}</div>
                </>
              )}
            </article>
          ))}

          {unknownOutcome && (
            <div className="alpha2-inline alpha2-inline-warn" role="status">
              <AlertTriangle size={16} />
              <div>
                <strong>上一条指令的状态尚未确认</strong>
                <p>
                  为避免重复执行，系统不会自动重发上一条消息。你可以手动检查 Agent 连接状态后再决定后续操作。
                </p>
                {unknownOutcome.detail && <small>{unknownOutcome.detail}</small>}
              </div>
              {onCheckStatus && (
                <button type="button" className="control-chip" onClick={onCheckStatus}>
                  检查连接状态
                </button>
              )}
            </div>
          )}

          {processExit && (
            <div className="alpha2-inline alpha2-inline-error" role="alert">
              <XOctagon size={16} />
              <div>
                <strong>
                  本地 Agent 进程已意外退出
                  {processExit.exitCode === null ? '' : '（退出码 ' + processExit.exitCode + '）'}
                </strong>
                <p>
                  当前执行已中断，<strong>无法自动续跑</strong>。请重新连接 Agent 后发送新指令，或在开发者诊断中查看退出原因。
                </p>
              </div>
              <span className="alpha2-inline-actions">
                {onReconnect && (
                  <button type="button" className="primary control-chip" onClick={onReconnect}>
                    重新连接 {manifest.displayName}
                  </button>
                )}
                {onOpenDiagnostics && (
                  <button type="button" className="control-chip" onClick={onOpenDiagnostics}>
                    查看诊断
                  </button>
                )}
              </span>
            </div>
          )}

          {streamingText !== null && streamingText !== undefined && (
            <article className="alpha2-message is-assistant is-streaming">
              <div className="alpha2-message-head">
                <AgentBadge manifest={manifest} size="lg" />
                <strong>{manifest.displayName}</strong>
                <span className="alpha2-running-note">
                  <span className="status-dot is-running" aria-hidden="true" />
                  正在思考与生成…
                </span>
              </div>
              <div className="alpha2-message-body">{streamingText}</div>
            </article>
          )}

          <div ref={end} />
        </div>
      </div>

      <div className="alpha2-session-compose">
        <div className="alpha2-composer">
          <textarea
            className="alpha2-composer-input"
            aria-label="消息"
            value={draft}
            maxLength={10000}
            disabled={disabled}
            placeholder={'继续向 ' + manifest.displayName + ' 提问…'}
            onChange={event => onDraftChange(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey) return
              // While an IME composition is active, Enter confirms the candidate
              // word. It must never send the message.
              if (event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!canSend || disabled) return
              onSend()
            }}
          />
          <div className="alpha2-controlbar">
            <AgentPicker
              manifests={[manifest]}
              agentId={agentId}
              modelId={modelId}
              thinking={thinking}
              onAgentChange={() => {}}
              onModelChange={onModelChange}
              onThinkingChange={onThinkingChange}
              disabled={disabled}
              idPrefix="session"
              lockAgent
            />
            <span className="alpha2-controlbar-spacer" />
            <span
              className="alpha2-scope-note"
              title="支持纯文本对话；工程写入、自动派工与云端接力尚未正式准入"
            >
              <Info size={12} />
              对话模式（工程写入未准入）
            </span>
            {streaming && onStop ? (
              <button
                type="button"
                className="control-chip alpha2-stop"
                disabled={!stopReady || cancelPending}
                onClick={onStop}
              >
                <Square size={12} />
                {cancelPending ? '取消已登记，等待原生终态' : '停止'}
              </button>
            ) : (
              <button
                type="button"
                className="primary alpha2-send"
                disabled={!canSend || disabled}
                onClick={onSend}
              >
                发送
                <ArrowUp size={14} />
              </button>
            )}
          </div>
          {composerContext}
          {sendHint && <p className="alpha2-compose-hint">{sendHint}</p>}
          {lockedNotice && <p className="alpha2-compose-hint is-warning">{lockedNotice}</p>}
          {notice && <p className="alpha2-compose-hint is-warning">{notice}</p>}
          {actions && <div className="alpha2-session-actions">{actions}</div>}
        </div>
      </div>
    </div>
  )
}