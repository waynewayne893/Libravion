// Where a reader was in a conversation.
//
// The place is a message, not a distance. A distance moves the reader when
// older history is loaded above them; a message anchor does not, because the
// anchor is carried along with the content.
//
// The anchor is a message id. A message id comes from the local turn ledger
// (`codex-user-<turn id>`), so it names the same message after the
// application has been closed and opened again. That is what lets a reading
// place outlive the process that remembered it.

export type ReadingPosition = {
  /** The message the reader was looking at. */
  anchorId: string
  /** How far into that message the reader was, in pixels. */
  offset: number
  /** The same place as a distance, for when the message is gone. */
  top: number
  /** Whether the reader was at the newest message. */
  atBottom: boolean
}

/** A message row of the reading surface, with its offset in the content. */
export type MessageRow = { id: string; top: number }

/** An anchor: the message at the top of the reading surface, and the depth into it. */
export type ReadingAnchor = { anchorId: string; offset: number }

// The place is kept under one key, so a session that is read again does not
// grow the storage without bound.
const STORAGE_KEY = 'libravion.reading.position.v1'
// Sessions that are remembered at once. The oldest writes are dropped first.
const MAX_SESSIONS = 40
// A scroll event arrives far faster than a reader moves. The memory is
// updated on every event; the storage follows at a human pace.
const WRITE_INTERVAL = 250

const held = new Map<string, ReadingPosition>()
let lastWrite = 0

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

function isPosition(value: unknown): value is ReadingPosition {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<ReadingPosition>
  return typeof candidate.anchorId === 'string' && candidate.anchorId.length > 0 &&
    typeof candidate.offset === 'number' && Number.isFinite(candidate.offset) &&
    typeof candidate.top === 'number' && Number.isFinite(candidate.top) &&
    typeof candidate.atBottom === 'boolean'
}

function readStore(): Record<string, ReadingPosition> {
  const store = storage()
  if (!store) return {}
  try {
    const parsed = JSON.parse(store.getItem(STORAGE_KEY) ?? '{}') as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Record<string, ReadingPosition> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (key && isPosition(value)) out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

function writeStore(all: Record<string, ReadingPosition>) {
  const store = storage()
  if (!store) return
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Storage may be unavailable or full. The place still holds for this run.
  }
}

function storePosition(key: string, position: ReadingPosition) {
  const all = readStore()
  // Re-inserted, so the order of the keys is the order of the writes and the
  // least recently read session is the one that is dropped.
  delete all[key]
  all[key] = position
  const keys = Object.keys(all)
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_SESSIONS))) delete all[old]
  writeStore(all)
}

/** The message at the top of the reading surface, and how deep into it the reader is. */
export function readingAnchor(rows: readonly MessageRow[], scrollTop: number): ReadingAnchor | null {
  return measureReadingAnchor(rows.length, scrollTop, i => rows[i]!.top, i => rows[i]!.id)
}

// Message rows are in reading order in a single column. Find the last top
// at or above the viewport, using the first row in the padding before it.
// Query current positions on demand: wrapping and formula layout can change
// between scrolls. No cached heights or DOM nodes survive the event.
export function measureReadingAnchor(count: number, viewportTop: number,
  topAt: (index: number) => number, idAt: (index: number) => string): ReadingAnchor | null {
  if (!count) return null
  let first = 0, end = count
  let top = topAt(0)
  while (top <= viewportTop && first + 1 < end) {
    const middle = Math.floor((first + end) / 2)
    const y = topAt(middle)
    if (y > viewportTop) end = middle
    else {
      first = middle
      top = y
    }
  }
  return { anchorId: idAt(first), offset: viewportTop - top }
}

/**
 * Where the reading surface has to be scrolled to bring the remembered place
 * back. The anchor wins: the message is where it is now, wherever that is.
 * The distance is only used when the message is gone, because a trimmed
 * history is better served by an approximate place than by none.
 */
export function scrollTopForAnchor(
  position: ReadingPosition | undefined,
  rows: readonly MessageRow[],
  limit: number,
): number | null {
  if (!position || position.atBottom) return null
  const anchor = rows.find(row => row.id === position.anchorId)
  const target = anchor ? anchor.top + position.offset : position.top
  return Math.max(0, Math.min(target, limit))
}

/** Remembers where the reader is in a session. */
export function rememberReadingPosition(key: string, position: ReadingPosition) {
  if (!key) return
  held.set(key, position)
  const now = Date.now()
  // A reader at the newest message is worth keeping at once: it is the state
  // that matters most when the application is opened again.
  if (!position.atBottom && now - lastWrite < WRITE_INTERVAL) return
  lastWrite = now
  storePosition(key, position)
}

/** Writes the remembered place to the storage, whatever the interval says. */
export function flushReadingPosition(key: string) {
  if (!key) return
  const position = held.get(key)
  if (!position) return
  lastWrite = Date.now()
  storePosition(key, position)
}

/** The place of a session, from this run or from an earlier one. */
export function readingPosition(key: string): ReadingPosition | undefined {
  if (!key) return undefined
  const inMemory = held.get(key)
  if (inMemory) return inMemory
  const stored = readStore()[key]
  if (stored) held.set(key, stored)
  return stored
}

/** Forgets the place of a session, in this run and in the storage. */
export function forgetReadingPosition(key: string) {
  if (!key) return
  held.delete(key)
  const all = readStore()
  if (!(key in all)) return
  delete all[key]
  writeStore(all)
}

/** Drops the places of this run. The storage keeps them. Used by the tests. */
export function clearReadingPositionMemory() {
  held.clear()
}
