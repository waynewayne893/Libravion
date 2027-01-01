import { isPreviewSnapshot, validHistoryTail, type PreviewSession, type PreviewSnapshot } from './nativePreviewModel.ts'
import { sameProjection } from './sameProjection.ts'
import { finishHistoryPoll, observeHistoryPoll } from './historyPageRead.ts'

// History references exist only on idle status reads. Never cache a projected
// UNKNOWN, a locked session, a partial snapshot or state from a failed store.
export function knownHistory(snapshot: PreviewSnapshot | null): string[] {
  if (!snapshot || snapshot.storeError) return []
  observeHistoryPoll(snapshot)
  const tags: string[] = []
  for (const s of snapshot.sessions) {
    if (s.locked === false && s.historyTag && /^[a-f0-9]{64}$/.test(s.historyTag)) {
      tags.push(s.historyTag)
      if (tags.length === 2048) break
    }
  }
  return tags
}

type Row = Partial<PreviewSession> & { historyUnchanged?: unknown }

// The wire replaces "history" (and an optional offset) with one reference
// marker. Compare the remaining projection before creating two new objects
// per session. Binding checks and full snapshot validation still run.
function sameReferencedRow(previous: PreviewSession, row: Row): boolean {
  if (!Object.hasOwn(row, 'historyUnchanged') || 'historyUnchanged' in previous ||
      !Object.hasOwn(previous, 'history') || Object.getPrototypeOf(row) !== Object.prototype ||
      Object.getPrototypeOf(previous) !== Object.prototype) return false
  const keys = Object.keys(row) as (keyof Row)[]
  if (keys.length + Number(!!previous.historyOffset) !== Object.keys(previous).length) return false
  for (const key of keys) {
    if (key === 'historyUnchanged') continue
    if (!Object.hasOwn(previous, key)) return false
    const value = previous[key]
    if (!Object.is(value, row[key]) && !sameProjection(value, row[key])) return false
  }
  return true
}

// A missing or ambiguous binding is a cache miss. Do not publish a partial list
// or confuse omitted history with a newly empty transcript.
export function resolvePoll(base: PreviewSnapshot, input: unknown): PreviewSnapshot | null {
  const result = reconcilePoll(base, input)
  finishHistoryPoll(base, result === base)
  return result
}

function reconcilePoll(base: PreviewSnapshot, input: unknown): PreviewSnapshot | null {
  if (!input || typeof input !== 'object' || !('sessions' in input) || !Array.isArray(input.sessions)) return null
  // A null entry is an already consumed ID, including one new to this poll.
  const old = new Map<string, PreviewSession | null>()
  for (const previous of base.sessions) {
    if (old.has(previous.id)) return null
    old.set(previous.id, previous)
  }
  const incoming = input.sessions as Row[]
  // Only allocate a replacement list on the first different row. Agent
  // changes still produce a fresh snapshot and all tails are revalidated.
  let sessions: Row[] = incoming.length === base.sessions.length ? base.sessions : []
  for (let i = 0; i < incoming.length; i++) {
    const row = incoming[i]
    if (!row || typeof row.id !== 'string') return null
    const previous = old.get(row.id)
    if (previous === null) return null
    old.set(row.id, null)
    if (!('historyUnchanged' in row)) {
      if (!Array.isArray(row.history)) return null
      if (sessions === base.sessions) sessions = sessions.slice(0, i)
      sessions.push(row)
      continue
    }
    if (row.historyUnchanged !== true || 'history' in row || 'historyOffset' in row || !previous || base.storeError ||
        ('storeError' in input && input.storeError) || row.locked !== false || previous.locked !== false ||
        !previous.historyTag || row.historyTag !== previous.historyTag ||
        row.agent !== previous.agent || row.nativeSessionId !== previous.nativeSessionId ||
        row.projectId !== previous.projectId || row.lifecycleRevision !== previous.lifecycleRevision) return null
    const same = sameReferencedRow(previous, row)
    if (sessions === base.sessions) {
      if (same && previous === sessions[i]) continue
      sessions = sessions.slice(0, i)
    }
    if (same) {
      sessions.push(previous)
      continue
    }
    const { historyUnchanged: _, ...fresh } = row
    sessions.push({ ...fresh, history: previous.history,
      ...(previous.historyOffset && { historyOffset: previous.historyOffset }) })
  }
  const result = { ...input, sessions }
  if (!isPreviewSnapshot(result)) return null
  // Offset is appended locally, so its key order may differ from the first
  // snapshot. Only compare metadata after verifying shared or empty histories.
  if (result.sessions === base.sessions) return sameProjection(base, result) ? base : result
  if (result.sessions.length === base.sessions.length &&
      result.sessions.every((s, i) => s.history === base.sessions[i]?.history ||
        (!s.history.length && base.sessions[i]?.history.length === 0)) &&
      sameProjection(base, result)) return base
  return result
}

export function prependPage(current: PreviewSession, input: unknown): PreviewSession | null {
  const before = current.historyOffset
  if (!before || !current.historyTag || !input || typeof input !== 'object') return null
  const page = input as Partial<PreviewSession>
  if (page.id !== current.id || page.historyTag !== current.historyTag ||
      page.historyOffset !== Math.max(0, before - 32) || !Array.isArray(page.history) ||
      page.history.length !== Math.min(32, before)) return null
  const { historyOffset: _, ...rest } = current
  const history = [...page.history, ...current.history]
  if (!validHistoryTail({ ...current, history }) ||
      new Set(history.map(turn => turn.request)).size !== history.length) return null
  return { ...rest, history, ...(page.historyOffset && { historyOffset: page.historyOffset }) }
}
