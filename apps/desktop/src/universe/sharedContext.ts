// The shared context of a project.
//
// The context lives in the host. This module carries only the shape the space
// displays and the order the entries are read in. It never writes to the
// context and never invents an entry the host did not report.

export type SharedContextEntry = {
  id: string
  // The category key of the host. The host owns the label.
  category: string
  label: string
  body: string
  updatedAt: number | null
}

export type SharedContextProjection = {
  entries: SharedContextEntry[]
  // Why the context is empty, when it is.
  note: string | null
}

// The order the categories are read in. The labels belong to the host; this
// is only the order of the reading.
export const contextOrder = [
  'goal',
  'decision',
  'progress',
  'todo',
  'reference',
  'result',
  'issue',
  'next',
  'summary',
]

export type SharedContextGroup = {
  category: string
  label: string
  entries: SharedContextEntry[]
}

function rank(category: string): number {
  const index = contextOrder.indexOf(category)
  return index >= 0 ? index : contextOrder.length
}

// The newest entry of a category comes first; a category without a time
// keeps the order it was reported in.
export function sortContextEntries(entries: SharedContextEntry[]): SharedContextEntry[] {
  return entries.slice().sort((a, b) => {
    const byCategory = rank(a.category) - rank(b.category)
    if (byCategory !== 0) return byCategory
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
  })
}

export function groupContextEntries(entries: SharedContextEntry[]): SharedContextGroup[] {
  const groups: SharedContextGroup[] = []
  for (const entry of sortContextEntries(entries)) {
    const last = groups[groups.length - 1]
    if (last && last.category === entry.category) {
      last.entries.push(entry)
      continue
    }
    groups.push({ category: entry.category, label: entry.label, entries: [entry] })
  }
  return groups
}
