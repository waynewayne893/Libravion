import type { PreviewSession, PreviewTurn } from '../nativePreviewModel'
import type { PreviewStream } from '../previewHost'

/** An ACP context window is independent of subscription or API balances. */
export type ContextUsage = { used: number; size: number }

export function parseContextUsage(value: unknown): ContextUsage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { used, size } = value as Partial<ContextUsage>
  if (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0 ||
      typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || used > size) return null
  return { used, size }
}

/** Unknown rows can retain an untrusted receipt in older hosts. Apply the
 * same request and native session check to both the reply and its counters. */
export function savedPreviewOutcome(session: PreviewSession, turn: PreviewTurn) {
  const outcome = turn.outcome
  if (turn.state !== 'completed' || !outcome ||
      typeof session.nativeSessionId !== 'string' || !session.nativeSessionId.trim() ||
      typeof outcome.runtimeId !== 'string' || !outcome.runtimeId.trim() ||
      typeof turn.request !== 'string' || !turn.request.trim() || typeof outcome.text !== 'string' ||
      outcome.sessionId !== session.nativeSessionId || outcome.requestId !== turn.request) return null
  return outcome
}

export function savedContextUsage(session: PreviewSession, turn: PreviewTurn) {
  const outcome = savedPreviewOutcome(session, turn)
  return outcome && Array.isArray(outcome.usageUpdates) ? parseContextUsage(outcome.usageUpdates.at(-1)) : null
}

export function streamingContextUsage(session: PreviewSession, stream: PreviewStream | null) {
  if (!stream || !stream.request || !stream.runtime || !session.nativeSessionId ||
      stream.agent !== session.agent || stream.id !== session.id || stream.nativeSession !== session.nativeSessionId)
    return null
  return parseContextUsage(stream.contextUsage)
}
