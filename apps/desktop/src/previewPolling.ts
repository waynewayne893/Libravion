import { isPreviewSnapshot, validHistoryTail, type PreviewSession, type PreviewSnapshot } from './nativePreviewModel.ts'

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

// A missing or ambiguous binding is a cache miss. Do not publish a partial list
// or confuse omitted history with a newly empty transcript.
export function resolvePoll(base: PreviewSnapshot, input: unknown): PreviewSnapshot | null {
  if (!input || typeof input !== 'object' || !('sessions' in input) || !Array.isArray(input.sessions)) return null
  const old = new Map(base.sessions.map(s => [s.id, s]))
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
    const { historyUnchanged: _, ...fresh } = row
    sessions.push({ ...fresh, history: previous.history,
      ...(previous.historyOffset && { historyOffset: previous.historyOffset }) })
  }
  const result = { ...input, sessions }
  if (!isPreviewSnapshot(result)) return null
  // Keep React's snapshot identity only when *all* other state also agrees.
  // These are JSON wire objects. Only inspect metadata, never stringify histories.
  if (result.sessions.length === base.sessions.length &&
      result.sessions.every((s, i) => s.history === base.sessions[i]?.history ||
        (!s.history.length && base.sessions[i]?.history.length === 0))) {
    const meta = (s: PreviewSnapshot) => JSON.stringify({
      ...s, sessions: s.sessions.map(({ history: _, ...fields }) => fields),
    })
    if (meta(base) === meta(result)) return base
  }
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
