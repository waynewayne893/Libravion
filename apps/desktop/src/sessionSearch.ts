// Read-only transient session search backed by MiniSearch (MIT) BM25 scoring
// plus exact/prefix literal ranking so every existing substring, CJK, Unicode
// NFKC, and privacy invariant is preserved verbatim.
// Never stringifies a session object or indexes private fields (cwd, stopToken, key).

import MiniSearch from 'minisearch'
import { AGENT_BADGE_CODES, AGENT_DISPLAY_NAMES } from './agentCapability.ts'
import type { UnifiedSession } from './unifiedSession'

type SessionMetadata = Pick<UnifiedSession, 'key' | 'title' | 'agentId' | 'projectId'>
export type SearchProject = { id: number; name: string; archived?: boolean }
type SearchHit = Pick<SessionMetadata, 'key' | 'title'> & {
  project: string
  agent: string
  badge: string
  duplicateNumber?: number
}

function fold(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

// Preserve whitespace-separated tokens plus CJK character bigrams so both
// multi-word English queries and Chinese phrase queries rank accurately.
function tokenize(text: string): string[] {
  const normalized = fold(text)
  if (!normalized) return []
  const tokens: string[] = []
  for (const part of normalized.split(' ')) {
    if (!part) continue
    tokens.push(part)
    const chars = Array.from(part)
    if (chars.length >= 2 && /[\u4e00-\u9fff]/u.test(part)) {
      for (let i = 0; i < chars.length - 1; i += 1) {
        tokens.push(chars[i]! + chars[i + 1]!)
      }
    }
  }
  return tokens
}

/** A transient index of the loaded snapshot. Never stringify a session or use its key as search text. */
export function createSessionSearch(sessions: readonly SessionMetadata[], projects: readonly SearchProject[]) {
  const names = new Map(projects.map(({ id, name }) => [id, name.trim()]))
  const labels = new Map<string, SearchHit[]>()
  let mini: MiniSearch<{ id: number; title: string; meta: string }> | undefined

  const rows = sessions.map(({ key, title, agentId, projectId }, id) => {
    const project = projectId === null ? '独立会话' : names.get(projectId) || '项目名称不可用'
    const agent = AGENT_DISPLAY_NAMES[agentId]
    const badge = AGENT_BADGE_CODES[agentId]
    const hit: SearchHit = { key, title: title.trim() || '未命名会话', project, agent, badge }
    const name = fold(hit.title)
    const fields = [fold(project), fold(agent), fold(badge)]
    const label = JSON.stringify([name, ...fields])
    const group = labels.get(label)
    if (group) group.push(hit)
    else labels.set(label, [hit])
    return { id, hit, name, fields, meta: fields.join(' ') }
  })

  // Number only indistinguishable labels. A host reorder must not renumber them or sort the results.
  for (const group of labels.values()) {
    if (group.length < 2) continue
    group.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    group.forEach((hit, index) => { hit.duplicateNumber = index + 1 })
  }

  return (query: string): readonly SearchHit[] => {
    const phrase = fold(query)
    if (!phrase) return rows.map(row => row.hit)
    const terms = [...new Set(phrase.split(' '))]
    const exact: SearchHit[] = []
    const prefix: SearchHit[] = []
    const title: SearchHit[] = []
    const combined: SearchHit[] = []
    const matched = new Set<number>()

    // Preserve exact/prefix/title/combined ranking and input-order tie-breaking.
    // Terms must match one session (visible fields only), in any order.
    for (const { id, hit, name, fields } of rows) {
      if (name === phrase) {
        exact.push(hit)
        matched.add(id)
      } else if (name.startsWith(phrase)) {
        prefix.push(hit)
        matched.add(id)
      } else if (terms.every(term => name.includes(term))) {
        title.push(hit)
        matched.add(id)
      } else if (terms.every(term => name.includes(term) || fields.some(field => field.includes(term)))) {
        combined.push(hit)
        matched.add(id)
      }
    }

    // Supplement with MiniSearch BM25 matches (e.g. token prefix matches across
    // visible fields), without admitting fuzzy false-positives for punctuation or
    // non-matching literal queries such as ".*" or private field values.
    const ranked = exact.concat(prefix, title, combined)
    if (ranked.length === 0) {
      // The sidebar uses the empty query for labels on every list change.
      // Index only when the search dialog needs its fallback for this snapshot.
      if (!mini) {
        mini = new MiniSearch({
          fields: ['title', 'meta'], storeFields: [], tokenize, processTerm: term => term,
          searchOptions: { boost: { title: 3, meta: 1 }, prefix: true, combineWith: 'AND' },
        })
        mini.addAll(rows.map(row => ({ id: row.id, title: row.name, meta: row.meta })))
      }
      const bm25 = mini.search(phrase)
      for (const result of bm25) {
        const row = rows[result.id as number]
        if (!row || matched.has(row.id)) continue
        const allText = row.name + ' ' + row.meta
        if (terms.every(term => allText.includes(term))) {
          ranked.push(row.hit)
          matched.add(row.id)
        }
      }
    }
    return ranked
  }
}
