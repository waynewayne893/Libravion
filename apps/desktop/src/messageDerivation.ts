// Stable conversation messages (LIBRAVION-VISUAL-001 §10.12).
//
// The shell keeps a one-second clock, so the tree re-renders every second.
// A conversation changes only when its own content changes, so the message
// list is reconciled against the last committed list: a message whose content
// did not change keeps its object identity. That identity is what lets the
// memoized message component skip the re-render, and it survives a host
// snapshot that was replaced without a content change.

import { useLayoutEffect, useRef } from 'react'
import { codexTurnsToMessages, type CodexTurnDetail, type UnifiedMessage } from './unifiedSession'
import type { ContextUsage } from './providers/contextUsage'

/** An empty list that keeps its identity. */
export const NO_MESSAGES: readonly UnifiedMessage[] = []

/** An empty turn ledger that keeps its identity. */
export const NO_TURNS: readonly CodexTurnLike[] = []

/** The turn fields the conversation surface reads. */
export type CodexTurnLike = {
  id: number
  prompt: string
  reply: string | null
  state: CodexTurnDetail['state']
}

/** A send the host has not confirmed in the turn ledger yet. */
export type PendingCodexMessage = {
  request: string
  prompt: string
}

function sameContextUsage(a: ContextUsage | undefined, b: ContextUsage | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.used === b.used && a.size === b.size
}

/** True when two messages would render exactly the same thing. */
export function sameMessage(a: UnifiedMessage, b: UnifiedMessage): boolean {
  return a.id === b.id && a.role === b.role && a.text === b.text && a.state === b.state &&
    sameContextUsage(a.contextUsage, b.contextUsage)
}

/**
 * Reuses the previous object for every message whose content did not change.
 * The returned list keeps the previous identity when nothing changed, and a
 * changed message never invalidates its unchanged neighbours.
 */
export function reconcileMessages(
  next: readonly UnifiedMessage[],
  previous: readonly UnifiedMessage[] | null,
): readonly UnifiedMessage[] {
  if (!previous) return next
  // History extends the front, a new turn extends the back. Verify content,
  // state and usage even when ids match.
  const extra = next.length - previous.length
  const offset = extra > 0 && next[extra]?.id === previous[0]?.id ? extra : 0
  let changed = extra !== 0
  const merged = next.map((item, index) => {
    const old = previous[index - offset]
    if (old && sameMessage(old, item)) return old
    changed = true
    return item
  })
  return changed ? merged : previous
}

/**
 * The conversation list of a Codex session. A send that the host has not
 * confirmed yet is shown as the last user message.
 */
export function codexConversationMessages(
  turns: readonly CodexTurnLike[],
  pending: PendingCodexMessage | null,
): readonly UnifiedMessage[] {
  const messages = codexTurnsToMessages(turns)
  if (!pending) return messages
  return [...messages, {
    id: 'codex-pending-' + pending.request,
    role: 'user' as const,
    text: pending.prompt,
    state: 'normal' as const,
  }]
}

/**
 * Keeps the conversation list stable across the clock tick. The derivation
 * runs on every render, but the result keeps the identity of the last
 * committed list as long as the content did not change. The committed list is
 * written after the commit, so a discarded render never replaces it.
 */
export function useStableMessages(
  derive: () => readonly UnifiedMessage[],
): readonly UnifiedMessage[] {
  const committed = useRef<readonly UnifiedMessage[] | null>(null)
  const merged = reconcileMessages(derive(), committed.current)
  useLayoutEffect(() => { committed.current = merged })
  return merged
}
