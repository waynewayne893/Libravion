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

/** A transient index of the loaded snapshot. Never stringify a session or use its key as search text. */
export function createSessionSearch(sessions: readonly SessionMetadata[], projects: readonly SearchProject[]) {
  const names = new Map(projects.map(({ id, name }) => [id, name.trim()]))
  const labels = new Map<string, SearchHit[]>()
  const rows = sessions.map(({ key, title, agentId, projectId }) => {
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
    return { hit, name, fields }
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
    // Preserve the host's order within each rank. Terms must match one session, in any order.
    for (const { hit, name, fields } of rows) {
      if (name === phrase) exact.push(hit)
      else if (name.startsWith(phrase)) prefix.push(hit)
      else if (terms.every(term => name.includes(term))) title.push(hit)
      else if (terms.every(term => name.includes(term) || fields.some(field => field.includes(term)))) {
        combined.push(hit)
      }
    }
    return exact.concat(prefix, title, combined)
  }
}
