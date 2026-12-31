// What the pod of an instance says.
//
// The card of an instance carries three lines: the name of the node, the
// one line that says what it is doing, and the small bar of facts at its
// foot. The rules that decide those lines live here, pure, so a test can
// pin them instead of a picture.

import type { PlanetStatus } from './model.ts'

export type PodEvent = { label: string; state?: string | undefined }

// What an instance that is bound to nothing says.
export const UNBOUND_SUMMARY = '未绑定工作流节点'

/**
 * Whether an event contradicts the state of its instance.
 *
 * A running instance that shows a finished event is showing the event of
 * another instance, and an event that contradicts the state is not shown.
 */
function contradicts(status: PlanetStatus, eventState: string | undefined): boolean {
  if (!eventState) return false
  if (status === 'running') return eventState === 'done'
  if (status === 'done') return eventState === 'running'
  return false
}

/**
 * The one line of the card.
 *
 * An instance that is not connected to a workflow has no run to report, so
 * it shows its goal. An instance that runs shows the last thing that
 * happened to it. Without a goal and without an event the card says that
 * it is not bound to anything.
 */
export function podSummary(input: {
  status: PlanetStatus
  goal?: string | null | undefined
  events?: readonly PodEvent[] | undefined
}): string {
  const goal = input.goal?.trim() ?? ''
  if (input.status === 'unlinked') return goal || UNBOUND_SUMMARY
  const events = input.events ?? []
  const last = events.length > 0 ? events[events.length - 1] : undefined
  if (last && last.label.trim() && !contradicts(input.status, last.state)) {
    return last.label.trim()
  }
  return goal || UNBOUND_SUMMARY
}

/**
 * Whether a session is bound to an instance.
 *
 * The session the host observed is the truth. The space may still remember
 * a binding that the host does not report any more, and the host may know
 * a session the space never stored.
 */
export function podSessionBound(
  planet: { sessionId?: string | null | undefined },
  node: { sessionId?: string | null | undefined } | undefined,
): boolean {
  return Boolean(node?.sessionId ?? planet.sessionId)
}

export type AttentionTone = 'awaiting' | 'failed'

export type Attention = {
  planetId: string
  name: string
  tone: AttentionTone
}

/**
 * The instances that wait for a human, or that failed.
 *
 * They are the ones the reader has to look at, so the canvas points at
 * them. The order follows the space, so the first one is the first that
 * needs a decision.
 */
export function attentionTargets(
  planets: readonly { id: string; name: string }[],
  statuses: Record<string, PlanetStatus>,
): Attention[] {
  const out: Attention[] = []
  for (const planet of planets) {
    const status = statuses[planet.id]
    if (status === 'awaiting') {
      out.push({ planetId: planet.id, name: planet.name, tone: 'awaiting' })
    } else if (status === 'failed') {
      out.push({ planetId: planet.id, name: planet.name, tone: 'failed' })
    }
  }
  return out
}

/**
 * The one line the pill of attention says.
 *
 * An empty attention says nothing: there is no pill without a reason.
 */
export function attentionSummary(attention: readonly Attention[]): {
  text: string
  tone: AttentionTone
} {
  const awaiting = attention.filter((item) => item.tone === 'awaiting').length
  const failed = attention.filter((item) => item.tone === 'failed').length
  const parts: string[] = []
  if (awaiting > 0) parts.push(awaiting + ' 个节点等待人工确认')
  if (failed > 0) parts.push(failed + ' 个节点失败')
  return {
    text: parts.length > 0 ? parts.join(' · ') + ' · 点击定位' : '',
    tone: failed > 0 ? 'failed' : 'awaiting',
  }
}

// The roles that lead a collaboration. Their card wears a stronger rim and
// a small mark in the corner, so the reader sees who is in charge.
const ROLE_MARKS: Record<string, string> = {
  coordinator: '协',
  planner: '规',
}

/** The mark of a leading role, or null for every other role. */
export function roleMark(role: string | null | undefined): { mark: string; lead: boolean } | null {
  if (!role) return null
  const mark = ROLE_MARKS[role]
  if (!mark) return null
  return { mark, lead: true }
}