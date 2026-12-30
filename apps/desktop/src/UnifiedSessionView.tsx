import type { ContextUsage } from './providers/contextUsage'
// Unified Agent session workbench (LIBRAVION-UX-001 4.2 #2).
//
// One rendering language for every Agent. Only the avatar badge differs.
// The inline boundary states follow the section 7 mapping table exactly:
//   - streaming output with a stop control
//   - an amber "outcome not confirmed" bar that never resends
//   - a red card for a local process that exited unexpectedly, which must
//     never be described as paused or resumable.

import { useConversationFind } from './ConversationFind'
import { useMessageInput } from './useMessageInput'
import { ComposerShortcutHint } from './ComposerShortcutHint'
import { ExecutionVisibilityPanel } from './ExecutionVisibilityPanel'
import { conversationText } from './conversationText'
import type { ConversationExecution } from './workbenchActivity'
import './composer.css'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowUp, Check, Copy, Square, XOctagon } from 'lucide-react'
import { copyToClipboard } from './clipboard'
import { AgentBadge, AgentBadgeMark, AgentPicker } from './AgentPicker'
import { Markdown } from './Markdown'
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
  contextUsage?: ContextUsage | null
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
  projectRecords?: ReactNode
  unknownOutcome?: { detail: string } | null
  onCheckStatus?: () => void
  processExit?: { exitCode: number | null } | null
  onReconnect?: () => void
  onOpenDiagnostics?: () => void
  disabled?: boolean
  selectionDisabled?: boolean
  lockedNotice?: string
  /** Stable identity of the session being read, so the reading position can
      be remembered for it. Only an identity: never a title or a message. */
  sessionKey?: string
  /** A blocked host operation, in fixed user copy. */
  notice?: string
}

// The identity of the agent that wrote the message. The capability manifest
// is rebuilt on every render, so the message row reads these fields instead
// of the manifest object.
export type MessageBadge = {
  agentId: AgentId
  badgeCode: string
  displayName: string
  blocked: boolean
}

const messageLabels: Record<UnifiedMessage['state'], string> = {
  normal: '', not_sent: '未发送', unknown: '结果未知 · 待核对', reconciled: '已核对 · 结果仍未知',
  failed: '执行失败', interrupted: '已中断', cancelled: 'Agent 回报已取消',
  empty: '空回复', refused: 'Agent 拒绝', truncated: '回复已截断', incomplete: '回复不完整',
  tool_denied: '工具请求未获授权',
}

function turnAnnouncement(
  previousId: string | undefined, last: UnifiedMessage | undefined, stage: ConversationExecution['stage'] | undefined,
  unknown: boolean, exited: boolean,
) {
  if (exited) return 'Agent 已退出，请核对记录'
  if (unknown || stage === 'unknown' || stage === 'reconciling') return messageLabels.unknown
  if (stage === 'cancelled') return messageLabels.cancelled
  if (stage === 'failed') return messageLabels.failed
  if (stage === 'notSent') return messageLabels.not_sent
  if (stage === 'incomplete') return messageLabels.incomplete
  if (stage === 'reconciled') return messageLabels.reconciled
  if (stage && stage !== 'completed') return '等待确认结果'
  if (last && last.id !== previousId) {
    if (messageLabels[last.state]) return messageLabels[last.state]
    if (last.role === 'assistant' && conversationText(last.text).trim()) return '已收到回复'
  }
  return '回复已结束，结果待核对'
}

// A message only changes when its own text changes. Keeping it out of the
// thread render means a streamed answer no longer re-renders every earlier
// message of the conversation.
// What a reader takes away: the prose as it reads, and a formula as its
// source. LaTeX is laid out as one span per glyph, so reading the laid out
// text gives a line per symbol — not something anybody can paste.
export type AnswerSegment =
  | { kind: 'text'; value: string }
  | { kind: 'formula'; tex: string; display: boolean }

export function answerSegments(node: Node): AnswerSegment[] {
  const out: AnswerSegment[] = []
  const walk = (current: Node) => {
    if (current.nodeType === 3) {
      const value = current.textContent || ''
      if (value) out.push({ kind: 'text', value })
      return
    }
    if (!(current instanceof Element)) return
    if (current.classList.contains('katex')) {
      const source = current.querySelector('annotation[encoding="application/x-tex"]')
      out.push({
        kind: 'formula',
        tex: (source?.textContent || '').trim(),
        display: current.classList.contains('katex-display'),
      })
      return
    }
    for (const child of Array.from(current.childNodes)) walk(child)
  }
  for (const child of Array.from(node.childNodes)) walk(child)
  return out
}

export function answerText(segments: AnswerSegment[]): string {
  return segments
    .map(segment => {
      if (segment.kind === 'text') return segment.value
      const tex = segment.tex ? '$' + segment.tex + '$' : ''
      // A formula that stood on its own line keeps its own lines.
      return segment.display ? '\n\n' + tex + '\n\n' : tex
    })
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const Message = memo(function Message({
  message,
  badge,
  match,
}: {
  match: React.RefObject<HTMLElement | null> | null
  message: UnifiedMessage
  badge: MessageBadge
}) {
  const text = message.role === 'user' ? message.text : conversationText(message.text)
  const body = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current) }, [])
  if (!text.trim()) return null
  const className = 'alpha2-message is-' + message.role + (message.state === 'not_sent' ? ' is-not-sent' : '')
  return (
    <article className={className} ref={match} aria-current={match ? 'true' : undefined}>
      {message.role === 'user' ? (
        <>
          <div className="alpha2-bubble">{message.text}</div>
          {message.state !== 'normal' && <span className="alpha2-message-tag">{messageLabels[message.state]}</span>}
        </>
      ) : (
        <>
          <div className="alpha2-message-head">
            <AgentBadgeMark
              agentId={badge.agentId}
              badgeCode={badge.badgeCode}
              blocked={badge.blocked}
              size="lg"
            />
            <strong>{badge.displayName}</strong>
            {message.state === 'not_sent' && (
              <span className="alpha2-message-tag">未发送</span>
            )}
            {/* An answer is worth keeping: the reader takes it to their notes,
                their paper or their next message. The prose is copied as it
                reads; a formula is copied as its source, because the laid out
                glyphs cannot be pasted into anything. */}
            <button
              tabIndex={0}
              type="button"
              className="lr-md-copy alpha2-message-copy"
              aria-label={copied ? '已复制这条回复' : '复制这条回复'}
              onClick={async () => {
                const seen = body.current ? answerText(answerSegments(body.current)) : text
                const ok = await copyToClipboard(seen)
                if (!ok) return
                setCopied(true)
                if (copiedTimer.current) clearTimeout(copiedTimer.current)
                copiedTimer.current = setTimeout(() => setCopied(false), 1600)
              }}
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            </button>
          </div>
          <div ref={body} className="alpha2-message-body is-markdown"><Markdown value={text} /></div>
          {message.contextUsage && <ContextMeter usage={message.contextUsage} />}
        </>
      )}
    </article>
  )
})

function ContextMeter({ usage }: { usage: ContextUsage }) {
  return <small className="message-context" title="Agent 返回的本轮上下文占用，与订阅额度分开计算">
    上下文 <bdi>{usage.used.toLocaleString('zh-CN')} / {usage.size.toLocaleString('zh-CN')}</bdi> tokens
  </small>
}

// The two engines disagree about the arrow keys. Chromium scrolls a focused
// scroll container, WebKit does not: there the arrow keys scroll the document
// and the pane itself stays where it is (measured in WKWebView, see
// docs/delivery/evidence/meridian-visual/session-keyboard-webkit.json). So the
// pane scrolls itself, and the engine default is replaced wherever the pane
// is the focused element. A key event from a child control is left alone.
const KEYBOARD_SCROLL_STEP = 120

export function scrollPaneWithKeyboard(event: {
  key: string
  shiftKey: boolean
  target: unknown
  currentTarget: {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
  }
  preventDefault: () => void
}): void {
  if (event.target !== event.currentTarget) return
  const pane = event.currentTarget
  const page = Math.max(1, pane.clientHeight)
  const step = event.shiftKey ? page : KEYBOARD_SCROLL_STEP
  let next: number | null = null
  if (event.key === 'ArrowDown') next = pane.scrollTop + step
  else if (event.key === 'ArrowUp') next = pane.scrollTop - step
  else if (event.key === 'PageDown') next = pane.scrollTop + page
  else if (event.key === 'PageUp') next = pane.scrollTop - page
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = pane.scrollHeight
  else return
  event.preventDefault()
  const limit = Math.max(0, pane.scrollHeight - pane.clientHeight)
  pane.scrollTop = Math.max(0, Math.min(next, limit))
}

// 读到哪里，下次回来还在那里。只记位置，不记内容：会话本身在本地库里，
// 这里只有一段距离和「当时是否在底部」。
export type ReadingPosition = { top: number; atBottom: boolean }

const readingPositions = new Map<string, ReadingPosition>()

export function rememberReadingPosition(key: string, top: number, atBottom: boolean) {
  if (!key) return
  readingPositions.set(key, { top, atBottom })
}

export function readingPosition(key: string): ReadingPosition | undefined {
  return key ? readingPositions.get(key) : undefined
}

// 记住的那一处还在，就回到那里；当时就在底部，就留在底部 —— 正在接的对话
// 应当看见最新的那条。
export function restoredScrollTop(remembered: ReadingPosition | undefined, limit: number): number | null {
  if (!remembered || remembered.atBottom) return null
  return Math.max(0, Math.min(remembered.top, limit))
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
  contextUsage,
  execution,
  streaming = false,
  stopReady = true,
  cancelPending = false,
  onStop,
  actions,
  composerContext,
  projectRecords,
  unknownOutcome,
  onCheckStatus,
  processExit,
  onReconnect,
  onOpenDiagnostics,
  disabled = false,
  selectionDisabled = false,
  lockedNotice,
  notice,
  sessionKey = '',
}: UnifiedSessionViewProps) {
  const { field, submit, shortcutHint, canSubmit } = useMessageInput(
    draft, onDraftChange, canSend && !streaming, onSend, disabled,
  )
  // The badge reads only the manifest fields it actually shows. A rebuilt
  // manifest must not invalidate the memoized message rows.
  const badge = useMemo<MessageBadge>(() => ({
    agentId: manifest.agentId,
    badgeCode: manifest.badgeCode,
    displayName: manifest.displayName,
    blocked: manifest.availability === 'blocked_by_gate',
  }), [manifest.agentId, manifest.badgeCode, manifest.displayName, manifest.availability])
  const end = useRef<HTMLDivElement>(null)
  const stream = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const [liveStatus, setLiveStatus] = useState('')
  const streamingRef = useRef<{ previousId: string | undefined } | null>(null)
  const lastMessage = messages.at(-1)
  const stage = execution?.stage
  // The answer itself is never announced: the whole reply would be read out
  // on every chunk. Only the turn changes are.
  useEffect(() => {
    if (streaming) {
      streamingRef.current ??= { previousId: lastMessage?.id }
      setLiveStatus(cancelPending ? '已申请取消，等待确认' : '正在回复…')
      return
    }
    if (streamingRef.current) {
      setLiveStatus(turnAnnouncement(streamingRef.current.previousId, lastMessage, stage, !!unknownOutcome, !!processExit))
      streamingRef.current = null
    }
  }, [streaming, lastMessage, stage, unknownOutcome, processExit, cancelPending])

  const follow = useRef(true)
  // 历史到位之后，把读到的位置放回去。这个效果必须排在下面的「滚到最新」
  // 之前，否则它会先把视图推到底部。
  useLayoutEffect(() => {
    const pane = stream.current
    if (!pane || restored.current) return
    if (!messages.length) return
    restored.current = true
    const limit = Math.max(0, pane.scrollHeight - pane.clientHeight)
    const top = restoredScrollTop(readingPosition(sessionKey), limit)
    if (top !== null) {
      pane.scrollTop = top
      follow.current = false
    }
  }, [sessionKey, messages.length])
  const match = useRef<HTMLElement>(null)
  const find = useConversationFind(messages, () => {
    follow.current = true
    end.current?.scrollIntoView?.({ block: 'end' })
  })
  useEffect(() => {
    if (find.selected === undefined) return
    follow.current = false
    match.current?.scrollIntoView?.({ block: 'start' })
  }, [find.selected])
  const answer = streamingText ? conversationText(streamingText, streaming) : ''
  useEffect(() => {
    if (find.open || !follow.current) return
    const anchor = end.current as { scrollIntoView?: (arg: unknown) => void } | null
    if (anchor && typeof anchor.scrollIntoView === 'function') {
      anchor.scrollIntoView({ block: 'end' })
    }
  }, [find.open, lastMessage?.id, lastMessage?.text, streamingText, execution?.request, execution?.stage])

  return (
    <div className="alpha2-session" aria-label={title} onKeyDown={find.keyDown}>
      <p className="sr-only" role="status" aria-live="polite">{liveStatus}</p>
      {find.bar}
      {/* The conversation is the reading surface, and it is a scroll
          container of its own. Whether such a container can take the focus is
          an engine decision, so it is decided here: the keyboard can reach
          the transcript and scroll it, in every engine. It is not a live
          region: an answer is never read out. */}
      <div
        ref={stream}
        className="alpha2-stream"
        tabIndex={0}
        role="region"
        aria-label="会话记录"
        onScroll={({ currentTarget }) => {
          const atBottom = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 64
          follow.current = atBottom
          rememberReadingPosition(sessionKey, currentTarget.scrollTop, atBottom)
        }}
        onKeyDown={scrollPaneWithKeyboard}
      >
        <div className="alpha2-stream-inner">
          {messages.length === 0 && !streaming && !execution && (
            <p className="alpha2-stream-empty">这段会话还没有消息。</p>
          )}
          {messages.map((message, index) => {
            if (message.role === 'system') return null
            return <Message key={message.id} message={message} badge={badge}
              match={index === find.selected ? match : null} />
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
                <button tabIndex={0} type="button" className="control-chip" onClick={onCheckStatus}>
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
                  <button tabIndex={0} type="button" className="primary control-chip" onClick={onReconnect}>
                    重新连接 {manifest.displayName}
                  </button>
                )}
                {onOpenDiagnostics && (
                  <button tabIndex={0} type="button" className="control-chip" onClick={onOpenDiagnostics}>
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
                  {streaming && <span className="status-dot is-running" aria-hidden="true" />}
                  {streaming ? '正在回复…' : '已接收的片段 · 请核对结果'}
                </span>
              </div>
              <div className="alpha2-message-body is-markdown"><Markdown value={answer} /></div>
            </article>
          )}

          {streaming && contextUsage && <ContextMeter usage={contextUsage} />}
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
            {projectRecords}
            {find.button}
            <span className="alpha2-controlbar-spacer" />
            <div className="alpha2-controlbar-tail">
              {streaming && onStop ? (
                <button tabIndex={0}
                  type="button"
                  className="control-chip alpha2-stop"
                  disabled={!stopReady || cancelPending}
                  onClick={onStop}
                >
                  <Square size={12} />
                  {cancelPending ? '取消已登记，等待原生终态' : '停止'}
                </button>
              ) : (
                <button tabIndex={0}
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
          {actions && (
            <div className="alpha2-session-actions" role="group" aria-label="会话状态操作">
              {actions}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
