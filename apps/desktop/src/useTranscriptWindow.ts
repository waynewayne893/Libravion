import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { UnifiedMessage } from './unifiedSession'
import { readingPosition } from './readingPosition'

const size = 16
const step = size / 2

type Tail = {
  pane: RefObject<HTMLDivElement | null>
  follow: RefObject<boolean>
  followed: RefObject<number | null>
}
const tails = new Set<Tail>()
let nextFrame: number | undefined

// Scroll events can arrive after both an input and our queued frame. A
// smaller offset away from the bottom is already a user move. Growth
// alone leaves scrollTop unchanged, and a shrink can clamp it to limit.
export function tailMovedUp(top: number, limit: number, previous: number | null) {
  return previous !== null && top < previous - 1 && limit - top >= 64
}

// Separate layout reads from scroll writes even when several roots commit
// independently. Never take the reader back to a tail they have left.
export function followOnFrame(pane: Tail['pane'], follow: Tail['follow'], followed: Tail['followed']) {
  const task = { pane, follow, followed }
  tails.add(task)
  nextFrame ??= requestAnimationFrame(() => {
    nextFrame = undefined
    const pending = Array.from(tails)
    tails.clear()
    const positions = pending.map(({ pane, follow, followed }) => {
      const node = pane.current
      if (!node || !follow.current) return null
      const top = node.scrollHeight
      const limit = Math.max(0, top - node.clientHeight)
      const current = node.scrollTop
      if (tailMovedUp(current, limit, followed.current)) {
        follow.current = false
        followed.current = null
        return null
      }
      if (current !== limit) return { node, top, limit }
      followed.current = current
      return null
    })
    positions.forEach((target, index) => {
      const view = pending[index]!
      if (target && view.pane.current === target.node && view.follow.current) {
        // WebKit reports the clamped offset asynchronously. Another batch
        // may have enlarged the scroll range by the time the event arrives.
        view.followed.current = target.limit
        target.node.scrollTop = target.top
      }
    })
  })
  return () => {
    if (tails.delete(task) && !tails.size && nextFrame !== undefined) {
      cancelAnimationFrame(nextFrame)
      nextFrame = undefined
    }
  }
}

type Move = { id: string; top: number } | 'first' | 'last' | 'previous' | 'next'

// A variable-height sliding window. Neighbouring windows overlap by half.
// Align the shared article itself, including WebKit's grid gap and wrapping.
// This avoids making up heights for unmeasured code and formula blocks.
export function useTranscriptWindow(messages: readonly UnifiedMessage[], sessionKey: string,
  selected: number | undefined, pane: RefObject<HTMLDivElement | null>, follow: RefObject<boolean>) {
  const [first, setFirst] = useState<string | null | undefined>(() => {
    const pos = readingPosition(sessionKey)
    return pos && !pos.atBottom ? undefined : null
  })
  const pending = useRef<Move | null>(null)
  const tail = Math.max(0, messages.length - size)
  const saved = first === undefined ? readingPosition(sessionKey) : undefined
  const id = saved && !saved.atBottom ? saved.anchorId : first
  const index = id ? messages.findIndex(m => m.id === id) : -1
  const normal = index < 0 ? tail : Math.min(tail, Math.max(0, index - (first === undefined ? 4 : 0)))
  // Prepending a page can replace the first match without changing its index.
  const hitId = selected === undefined ? undefined : messages[selected]?.id
  const previousHit = useRef<{ index: number; id: string | undefined } | null>(null)
  const jump = selected !== undefined && (previousHit.current?.index !== selected || previousHit.current.id !== hitId)
  const start = jump ? Math.min(tail, Math.max(0, selected - 4)) : normal
  const earlier = start > 0, later = start < tail
  const save = (i: number) => setFirst(i >= tail ? null : messages[i]?.id)
  useLayoutEffect(() => {
    previousHit.current = selected === undefined ? null : { index: selected, id: hitId }
    if (jump || (first === undefined && messages.length && (!saved || saved.atBottom || index >= 0))) save(start)
    const node = pane.current
    const target = pending.current
    pending.current = null
    if (!node || !target) return
    if (target === 'last') node.scrollTop = node.scrollHeight
    else if (target === 'first') node.scrollTop = 0
    else if (target === 'previous') node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight * 1.8)
    else if (target === 'next') node.scrollTop = node.clientHeight * 0.8
    else {
      const row = Array.from(node.querySelectorAll<HTMLElement>('[data-message-id]'))
        .find(el => el.dataset.messageId === target.id)
      if (row) node.scrollTop += row.getBoundingClientRect().top - target.top
    }
  }, [start, selected, hitId, messages, first])

  function move(direction: -1 | 1, auto = false) {
    if (direction === -1 ? !earlier : !later) return
    const next = Math.min(tail, Math.max(0, start + direction * step))
    const node = pane.current
    const shared = new Set(messages.slice(Math.max(next, start), Math.min(next, start) + size).map(m => m.id))
    const anchor = node && Array.from(node.querySelectorAll<HTMLElement>('[data-message-id]'))
      .find(el => shared.has(el.dataset.messageId ?? ''))
    if (anchor) {
      pending.current = { id: anchor.dataset.messageId!, top: anchor.getBoundingClientRect().top -
        (auto ? 0 : direction * node!.clientHeight * 0.8) }
    } else pending.current = direction < 0 ? 'previous' : 'next'
    follow.current = false
    save(next)
  }
  function edge(last: boolean) {
    follow.current = last
    if (last ? later : earlier) {
      pending.current = last ? 'last' : 'first'
      save(last ? tail : 0)
    } else if (pane.current) pane.current.scrollTop = last ? pane.current.scrollHeight : 0
  }
  function track(atBottom: boolean) {
    // While reading the last window, an append must not move its first
    // row. Release the pin when the reader deliberately follows the tail.
    if (atBottom && first != null) setFirst(null)
    else if (!atBottom && first === null && messages.length >= size) setFirst(messages[start]?.id)
  }
  return { start, earlier, later, rows: messages.slice(start, start + size), move, edge, track }
}
