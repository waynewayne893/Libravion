import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { conversationText } from './conversationText'
import type { UnifiedMessage } from './unifiedSession'
import './conversationFind.css'

const fold = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

/** Search only the loaded questions and displayable answer source in this
 * session. No system frames, live chunks, raw receipts or saved query. */
export function transcriptMatches(messages: readonly UnifiedMessage[], query: string) {
  return createMatcher(query)(messages)
}

// A query may cross several history pages. Cache only a boolean, scoped to
// this query and immutable message identity. No index of the conversation
// survives closing find, and a correction creates a new message object.
function createMatcher(query: string) {
  const term = fold(query)
  const matched = new WeakMap<UnifiedMessage, boolean>()
  return (messages: readonly UnifiedMessage[]) => {
    const hits: number[] = []
    if (!term) return hits
    messages.forEach((message, index) => {
      if (message.role === 'system') return
      let hit = matched.get(message)
      if (hit === undefined) {
        const visible = message.role === 'assistant' ? conversationText(message.text) : message.text
        hit = fold(visible).includes(term)
        matched.set(message, hit)
      }
      if (hit) hits.push(index)
    })
    return hits
  }
}

export function useConversationFind(messages: readonly UnifiedMessage[], latest: () => void) {
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const composing = useRef(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  const [cursor, setCursor] = useState(0)
  const match = useMemo(() => createMatcher(term), [term])
  const hits = useMemo(() => match(messages), [messages, match])
  const current = Math.min(cursor, Math.max(0, hits.length - 1))
  const selected = hits[current]

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  function search(value: string) {
    setTerm(value)
    setCursor(0)
  }
  function close() {
    setOpen(false)
    composing.current = false
    setQuery('')
    search('')
    trigger.current?.focus()
  }
  function move(direction: number) {
    if (hits.length) setCursor((current + direction + hits.length) % hits.length)
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        composing.current || event.altKey || (event.target as HTMLElement).closest?.('dialog')) return
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'f' && messages.length) {
      event.preventDefault()
      if (open) {
        input.current?.focus()
        input.current?.select()
      } else setOpen(true)
    } else if (open && event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (open && event.target === input.current && event.key === 'Enter') {
      event.preventDefault()
      move(event.shiftKey ? -1 : 1)
    }
  }

  const available = messages.length > 0 || open
  const button = useMemo(() => available && (
    <button tabIndex={0} type="button" className="control-chip" ref={trigger} aria-label="在当前会话查找"
      aria-expanded={open} title="查找已加载的消息" onClick={() => open ? close() : setOpen(true)}>
      <Search size={14} />
    </button>
  ), [available, open])
  return {
    selected, open, keyDown, button,
    bar: open && (
      <div role="search" className="conversation-find" aria-label="在当前会话查找">
        <input type="search" aria-label="查找已加载的消息" placeholder="查找已加载的消息" maxLength={256}
          ref={input} autoComplete="off" spellCheck={false} value={query}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={event => { composing.current = false; search(event.currentTarget.value) }}
          onChange={event => {
            setQuery(event.target.value)
            if (!composing.current) search(event.target.value)
          }} />
        <small role="status">{!term.trim() ? '仅限本会话' : hits.length ? (current + 1) + ' / ' + hits.length + ' 条' : '没有匹配'}</small>
        <button tabIndex={0} type="button" className="control-chip" disabled={!hits.length}
          aria-label="上一条匹配" onClick={() => move(-1)}><ChevronUp size={14} /></button>
        <button tabIndex={0} type="button" className="control-chip" disabled={!hits.length}
          aria-label="下一条匹配" onClick={() => move(1)}><ChevronDown size={14} /></button>
        <button tabIndex={0} type="button" className="control-chip"
          onClick={() => { close(); latest() }}>回到最新</button>
        <button tabIndex={0} type="button" className="control-chip" aria-label="关闭会话内查找"
          onClick={close}><X size={14} /></button>
      </div>
    ),
  }
}
