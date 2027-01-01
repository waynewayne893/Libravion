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
import { useStreamDisplay } from './useStreamDisplay'
import { followOnFrame, tailMovedUp, useTranscriptWindow } from './useTranscriptWindow'
import { useHistoryPages, type HistoryPages } from './useHistoryPages'
import { measureLocal, sessionMounted, watchFrames } from './performanceMetrics'
import type { ConversationExecution } from './workbenchActivity'
import './composer.css'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowUp, Check, Copy, Square, XOctagon } from 'lucide-react'
import { copyToClipboard } from './clipboard'
import { AgentBadge, AgentBadgeMark, AgentPicker } from './AgentPicker'
import { Markdown, StreamingMarkdown } from './Markdown'
import type { AgentCapabilityManifest, AgentId } from './agentCapability'
import type { UnifiedMessage } from './unifiedSession'
import {
  flushReadingPosition,
  measureReadingAnchor,
  readingPosition,
  rememberReadingPosition,
  scrollTopForAnchor,
  type MessageRow,
} from './readingPosition'

export type UnifiedSessionViewProps = HistoryPages & {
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
    <article className={className} ref={match} aria-current={match ? 'true' : undefined}
      data-message-id={message.id}>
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

// 读到哪里，下次回来还在那里。位置记的是一条消息，不是一段距离：更早的
// 历史从上面加载进来时，距离会把读者推走，锚在消息上的位置不会。消息 id
// 来自本地库的回合账本，重启之后还是同一条，所以这个位置也能跨启动留下。
export type { ReadingPosition } from './readingPosition'

function paneAnchor(pane: HTMLElement) {
  const rows = pane.querySelectorAll<HTMLElement>('[data-message-id]:not([data-message-id=""])')
  return measureReadingAnchor(rows.length, pane.getBoundingClientRect().top,
    i => rows[i]!.getBoundingClientRect().top, i => rows[i]!.getAttribute('data-message-id')!)
}

// Restoration looks up a specific id and needs its content-relative offset.
function messageRows(pane: HTMLElement, anchorId: string): MessageRow[] {
  for (const element of pane.querySelectorAll<HTMLElement>('[data-message-id]')) {
    const id = element.getAttribute('data-message-id')
    if (!id || id !== anchorId) continue
    const origin = pane.getBoundingClientRect().top - pane.scrollTop
    return [{ id, top: element.getBoundingClientRect().top - origin }]
  }
  return []
}

// Coalesce the display before walking the row list and composer. A correction,
// change of identity, cancellation or terminal state still publishes immediately.
export function UnifiedSessionView({ streamingText, ...props }: UnifiedSessionViewProps) {
  const stage = props.execution?.stage
  const visible = streamingText ? conversationText(streamingText, !!props.streaming) : ''
  const answer = useStreamDisplay(visible, !!props.streaming && !props.cancelPending &&
    (!stage || stage === 'replying' || stage === 'registered'), props.sessionKey ?? '', props.execution?.request ?? null)
  return <SessionSurface {...props} answer={answer} />
}

const SessionSurface = memo(function SessionSurface({
  manifest,
  title,
  messages,
  answer,
  contextUsage,
  execution,
  streaming = false,
  cancelPending = false,
  unknownOutcome = null,
  onCheckStatus,
  processExit,
  onReconnect,
  onOpenDiagnostics,
  sessionKey = '',
  ...controls
}: Omit<UnifiedSessionViewProps, 'streamingText'> & { answer: string }) {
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
  const exitNotice = useRef<HTMLDivElement>(null)
  const restoredKey = useRef('')
  const firstMessageId = useRef<string | undefined>(undefined)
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
  const followedTop = useRef<number | null>(null)
  const find = useConversationFind(messages, () => history.edge(true))
  const view = useTranscriptWindow(messages, sessionKey, find.selected, stream, follow)
  const history = useHistoryPages(sessionKey, messages, find.open, controls, view)
  // 历史到位之后，把读到的那条消息放回去。这个效果必须排在下面的「滚到最新」
  // 之前，否则它会先把视图推到底部。
  useLayoutEffect(() => {
    const pane = stream.current
    if (!pane) return
    if (!messages.length) return
    // 一个会话只放回一次。流式回复会让消息一条条进来，每一次都放回旧
    // 位置的话，读者会被钉在原地，看不到正在发生的事。
    if (restoredKey.current === sessionKey || history.restoring) return
    restoredKey.current = sessionKey
    const position = readingPosition(sessionKey)
    if (!position || position.atBottom) return
    const limit = Math.max(0, pane.scrollHeight - pane.clientHeight)
    const top = scrollTopForAnchor(position, messageRows(pane, position.anchorId), limit)
    if (top === null) return
    pane.scrollTop = top
    follow.current = false
    // 字体、代码高亮和图片都会让上面的内容变高。位置锚在消息上，消息还在，
    // 所以再放一次，读者仍在同一条消息上。
    const applied = top
    requestAnimationFrame(() => {
      const current = stream.current
      if (!current) return
      // 读者自己滚过了，就不再替他摆位置。
      if (Math.abs(current.scrollTop - applied) > 1) return
      const room = Math.max(0, current.scrollHeight - current.clientHeight)
      const again = scrollTopForAnchor(position, messageRows(current, position.anchorId), room)
      if (again !== null) current.scrollTop = again
    })
  }, [sessionKey, messages.length, history.restoring])

  // 更早的历史从上面加载进来时，第一条消息变了。读者不在底部，就把他放回
  // 原来那条消息：位置是锚在消息上的，距离会被推走，锚点不会。
  useLayoutEffect(() => {
    const pane = stream.current
    if (!pane) return
    const currentFirst = messages[0]?.id
    const previousFirst = firstMessageId.current
    firstMessageId.current = currentFirst
    if (previousFirst === undefined || previousFirst === currentFirst) return
    if (follow.current) return
    const position = readingPosition(sessionKey)
    if (!position || position.atBottom) return
    const room = Math.max(0, pane.scrollHeight - pane.clientHeight)
    const top = scrollTopForAnchor(position, messageRows(pane, position.anchorId), room)
    if (top === null) return
    pane.scrollTop = top
  }, [messages, sessionKey])
  // 关掉应用之前，把读到的地方写下来。滚动本身有节流，这里补上最后一次，
  // 免得读者刚停下来就被关掉，那一段就白读了。
  useEffect(() => () => { flushReadingPosition(sessionKey) }, [sessionKey])
  // 本地进程退出是一条新的事实，它不能被留在屏幕外面。读者可能在读更早的
  // 消息，错误卡片自己走进视野里。
  //
  // 打开会话时不算：那时读者自己的位置算数，卡片仍在会话记录里，活动面板
  // 也带着它。读者回到自己读到的地方，不是被拉走。
  const exitSeen = useRef(!!processExit)
  useEffect(() => {
    if (!processExit) {
      exitSeen.current = false
      return
    }
    if (exitSeen.current) return
    exitSeen.current = true
    exitNotice.current?.scrollIntoView?.({ block: 'nearest' })
  }, [processExit])
  const match = useRef<HTMLElement>(null)
  const matchId = find.selected === undefined ? undefined : messages[find.selected]?.id
  useLayoutEffect(() => {
    if (find.selected === undefined) return
    follow.current = false
    match.current?.scrollIntoView?.({ block: 'start' })
  }, [find.selected, matchId])
  const request = execution?.request ?? null
  useLayoutEffect(() => {
    followedTop.current = null
    sessionMounted(sessionKey)
  }, [sessionKey])
  const observed = useRef<{ sessionKey: string; request: string | null; start: number | null } | null>(null)
  const hasText = !!answer.trim()
  useLayoutEffect(() => {
    // Only time turns observed before their first displayable text. Reopening
    // a session mid-answer must not create a zero-latency sample.
    const turn = observed.current
    if (!streaming) observed.current = null
    else if (!turn || turn.sessionKey !== sessionKey || turn.request !== request) {
      observed.current = { sessionKey, request, start: hasText ? null : performance.now() }
    } else if (hasText && turn.start !== null) {
      measureLocal('firstText', turn.start)
      turn.start = null
      watchFrames()
    }
  }, [streaming, hasText, request, sessionKey])
  useLayoutEffect(() => {
    if (find.open || history.restoring || !follow.current) {
      followedTop.current = null
      return
    }
    // Multiple streams can commit in one frame. Read layout once the frame
    // is ready, and scroll only this pane. Keep entry/terminal positioning
    // synchronous, and don't override an intervening manual scroll.
    if (streaming && answer && stream.current && typeof requestAnimationFrame === 'function') {
      return followOnFrame(stream, follow, followedTop)
    }
    // A terminal commit may also precede the reader's scroll event.
    const pane = stream.current
    const previous = followedTop.current
    followedTop.current = null
    if (previous !== null && pane && tailMovedUp(pane.scrollTop, pane.scrollHeight - pane.clientHeight, previous)) {
      follow.current = false
      return
    }
    const anchor = end.current as { scrollIntoView?: (arg: unknown) => void } | null
    if (anchor && typeof anchor.scrollIntoView === 'function') {
      anchor.scrollIntoView({ block: 'end' })
    }
  }, [find.open, history.restoring, lastMessage?.id, lastMessage?.text, answer, streaming, execution?.request, execution?.stage])

  return (
    <div className="alpha2-session" aria-label={title} onKeyDown={find.keyDown}>
      <p className="sr-only" role="status" aria-live="polite">{liveStatus}</p>
      {find.bar}
      {history.failed && <button tabIndex={0} type="button" className="control-chip" aria-label="重试加载历史"
        onClick={history.retry}>历史消息加载失败，点击重试</button>}
      {history.loading && <span role="status">正在加载更早的消息…</span>}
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
          if (history.restoring) return
          const expected = followedTop.current
          const remaining = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight
          // A delayed acknowledgement of this pane's previous bottom is
          // not a scroll back. A different position always takes precedence.
          if (streaming && follow.current && !find.open && !view.later && remaining >= 64 &&
              expected !== null && Math.abs(expected - currentTarget.scrollTop) <= 1) return
          const atBottom = !view.later && remaining < 64
          followedTop.current = streaming && atBottom && !find.open ? currentTarget.scrollTop : null
          follow.current = atBottom
          view.track(atBottom)
          if (currentTarget.scrollTop < 96 && remaining > 96) history.previous(true)
          else if (remaining < 96 && currentTarget.scrollTop > 96) view.move(1, true)
          // Live output has no saved message id. Still track manual scrolls,
          // but don't walk a growing reply looking for a nonexistent anchor.
          if (!view.rows.length) return
          const anchor = paneAnchor(currentTarget)
          if (!anchor) return
          rememberReadingPosition(sessionKey, {
            anchorId: anchor.anchorId,
            offset: anchor.offset,
            top: currentTarget.scrollTop,
            atBottom,
          })
        }}
        onKeyDown={event => {
          const jump = (event.key === 'Home' && (view.earlier || history.more)) ||
            (event.key === 'End' && (view.later || history.restoring))
          if (event.target === event.currentTarget && jump) {
            event.preventDefault()
            history.edge(event.key === 'End')
          } else {
            scrollPaneWithKeyboard(event)
            // End is an explicit request to follow. A new batch can grow
            // the pane before WebKit delivers the scroll we just requested.
            if (event.key === 'End' && event.target === event.currentTarget && streaming && !find.open) {
              follow.current = true
              followedTop.current = event.currentTarget.scrollTop
              view.track(true)
            }
          }
        }}
      >
        <div className="alpha2-stream-inner">
          {messages.length === 0 && !streaming && !execution && (
            <p className="alpha2-stream-empty">这段会话还没有消息。</p>
          )}
          {(view.earlier || history.more) && <button tabIndex={0} type="button" className="control-chip" aria-label="查看更早消息"
            onClick={() => history.previous()}>查看更早消息</button>}
          {view.rows.map((message, index) => {
            if (message.role === 'system') return null
            return <Message key={message.id} message={message} badge={badge}
              match={view.start + index === find.selected ? match : null} />
          })}
          {view.later && <div>
            <button tabIndex={0} type="button" className="control-chip" aria-label="查看更新消息"
              onClick={() => view.move(1)}>查看更新消息</button>
            <button tabIndex={0} type="button" className="control-chip" onClick={() => history.edge(true)}>跳至最新消息</button>
          </div>}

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
            <div className="alpha2-inline alpha2-inline-error" role="alert" ref={exitNotice}>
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
              <div className="alpha2-message-body is-markdown">
                <StreamingMarkdown key={JSON.stringify([sessionKey, request])} value={answer} />
              </div>
            </article>
          )}

          {streaming && contextUsage && <ContextMeter usage={contextUsage} />}
          <div ref={end} />
        </div>
      </div>

      <SessionComposer {...controls} manifest={manifest} streaming={streaming} cancelPending={cancelPending}
        unknownOutcome={unknownOutcome} findButton={find.button} />
    </div>
  )
})

// The editor has its own IME, shortcut and send state. A new token doesn't
// change any of them. Always compare the action callbacks and stop state.
type ComposerProps = Pick<UnifiedSessionViewProps,
  'manifest' | 'modelId' | 'thinking' | 'onModelChange' | 'onThinkingChange' | 'agentId' |
  'draft' | 'onDraftChange' | 'onSend' | 'canSend' | 'sendHint' | 'streaming' | 'stopReady' |
  'cancelPending' | 'onStop' | 'actions' | 'composerContext' | 'projectRecords' | 'unknownOutcome' |
  'disabled' | 'selectionDisabled' | 'lockedNotice' | 'notice'> & { findButton: ReactNode }

const SessionComposer = memo(function SessionComposer({
  manifest, modelId, thinking, onModelChange, onThinkingChange, agentId, draft, onDraftChange,
  onSend, canSend, sendHint, streaming, stopReady = true, cancelPending, onStop, actions,
  composerContext, projectRecords, unknownOutcome, disabled = false, selectionDisabled = false,
  lockedNotice, notice, findButton,
}: ComposerProps) {
  const { field, submit, shortcutHint, canSubmit } = useMessageInput(
    draft, onDraftChange, canSend && !streaming, onSend, disabled,
  )
  return (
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
          {findButton}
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
  )
})
