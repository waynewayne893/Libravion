// Unified Agent session workbench (LIBRAVION-UX-001 4.2 #2).
//
// One rendering language for every Agent. Only the avatar badge differs.
// The inline boundary states follow the section 7 mapping table exactly:
//   - streaming output with a stop control
//   - an amber "outcome not confirmed" bar that never resends
//   - a red card for a local process that exited unexpectedly, which must
//     never be described as paused or resumable.

import { useMessageInput } from './useMessageInput'
import { ComposerShortcutHint } from './ComposerShortcutHint'
import { ExecutionVisibilityPanel } from './ExecutionVisibilityPanel'
import { conversationText } from './conversationText'
import type { ConversationExecution } from './workbenchActivity'
import './composer.css'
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
  onSend: () => void | Promise<void>
  canSend: boolean
  sendHint: string
  streamingText?: string | null
  execution?: ConversationExecution | null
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
  selectionDisabled?: boolean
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
  execution,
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
  selectionDisabled = false,
  lockedNotice,
  notice,
}: UnifiedSessionViewProps) {
  const { field, submit, shortcutHint, canSubmit } = useMessageInput(
    draft, onDraftChange, canSend && !streaming, onSend, disabled,
  )
  const end = useRef<HTMLDivElement>(null)

  const follow = useRef(true)
  const lastMessage = messages.at(-1)
  const answer = streamingText ? conversationText(streamingText, streaming) : ''
  useEffect(() => {
    if (!follow.current) return
    const anchor = end.current as { scrollIntoView?: (arg: unknown) => void } | null
    if (anchor && typeof anchor.scrollIntoView === 'function') {
      anchor.scrollIntoView({ block: 'end' })
    }
  }, [lastMessage?.id, lastMessage?.text, streamingText, execution?.request, execution?.stage])

  const messageClass = (message: UnifiedMessage) =>
    'alpha2-message is-' + message.role + (message.state === 'not_sent' ? ' is-not-sent' : '')

  return (
    <div className="alpha2-session" aria-label={title}>
      <div className="alpha2-stream" onScroll={({ currentTarget }) => {
        follow.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 64
      }}>
        <div className="alpha2-stream-inner">
          {messages.length === 0 && !streaming && !execution && (
            <p className="alpha2-stream-empty">这段会话还没有消息。</p>
          )}
          {messages.map(message => {
            if (message.role === 'system') return null
            const text = message.role === 'user' ? message.text : conversationText(message.text)
            if (!text.trim()) return null
            return (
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
                    <div className="alpha2-message-body">{text}</div>
                  </>
                )}
              </article>
            )
          })}

          {execution && <ExecutionVisibilityPanel key={execution.request} input={execution.input} conversation={execution} />}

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
                  已发出的任务<strong>无法自动续跑</strong>。请先核对结果，再决定是否重新连接。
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

          {answer.trim() && (
            <article className="alpha2-message is-assistant is-streaming">
              <div className="alpha2-message-head">
                <AgentBadge manifest={manifest} size="lg" />
                <strong>{manifest.displayName}</strong>
                <span className="alpha2-running-note">
                  <span className="status-dot is-running" aria-hidden="true" />
                  {streaming ? '正在回复…' : '已收到回复'}
                </span>
              </div>
              <div className="alpha2-message-body">{answer}</div>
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
            {...field}
            placeholder={'继续向 ' + manifest.displayName + ' 提问…'}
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
              disabled={disabled || selectionDisabled || streaming || !!unknownOutcome || !!lockedNotice}
              idPrefix="session"
              lockAgent
            />
            <span className="alpha2-controlbar-spacer" />
            <div className="alpha2-controlbar-tail">
              <span
                className="alpha2-scope-note"
                title="纯文本对话；不会修改本地文件或自动执行任务"
              >
                <Info size={12} />
                对话模式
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
                  disabled={!canSubmit}
                  onClick={submit}
                >
                  发送
                  <ArrowUp size={14} />
                </button>
              )}
            </div>
          </div>
          <ComposerShortcutHint {...shortcutHint} notice={lockedNotice ? '' : sendHint} />
          {composerContext}
          {lockedNotice && <p className="alpha2-compose-hint is-warning">{lockedNotice}</p>}
          {notice && <p role="status" className="alpha2-compose-hint is-warning">{notice}</p>}
          {actions && <div className="alpha2-session-actions">{actions}</div>}
        </div>
      </div>
    </div>
  )
}
