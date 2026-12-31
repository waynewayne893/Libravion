import { isPreviewSnapshot, validHistoryTail, type PreviewSession, type PreviewSnapshot } from './nativePreviewModel.ts'
import { sameProjection } from './sameProjection.ts'

// History references exist only on idle status reads. Never cache a projected
// UNKNOWN, a locked session, a partial snapshot or state from a failed store.
export function knownHistory(snapshot: PreviewSnapshot | null): string[] {
  if (!snapshot || snapshot.storeError) return []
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
    if (!Object.hasOwn(previous, key) || !sameProjection(previous[key], row[key])) return false
  }
  return true
}

// A missing or ambiguous binding is a cache miss. Do not publish a partial list
// or confuse omitted history with a newly empty transcript.
export function resolvePoll(base: PreviewSnapshot, input: unknown): PreviewSnapshot | null {
  if (!input || typeof input !== 'object' || !('sessions' in input) || !Array.isArray(input.sessions)) return null
  const old = new Map<string, PreviewSession>()
  for (const previous of base.sessions) {
    if (old.has(previous.id)) return null
    old.set(previous.id, previous)
  }
  const seen = new Set<string>()
  const sessions: Row[] = []
  for (const row of input.sessions as Row[]) {
    if (!row || typeof row.id !== 'string' || seen.has(row.id)) return null
    seen.add(row.id)
    if (!('historyUnchanged' in row)) {
      if (!Array.isArray(row.history)) return null
      sessions.push(row)
      continue
    }
    const previous = old.get(row.id)
    if (row.historyUnchanged !== true || 'history' in row || 'historyOffset' in row || !previous || base.storeError ||
        ('storeError' in input && input.storeError) || row.locked !== false || previous.locked !== false ||
        !previous.historyTag || row.historyTag !== previous.historyTag ||
        row.agent !== previous.agent || row.nativeSessionId !== previous.nativeSessionId ||
        row.projectId !== previous.projectId || row.lifecycleRevision !== previous.lifecycleRevision) return null
    if (sameReferencedRow(previous, row)) {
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
