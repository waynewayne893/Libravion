import { createSessionSearch, type SearchProject } from './sessionSearch.ts'
import type { UnifiedSession } from './unifiedSession'

export function projectLabels(projects: readonly SearchProject[]) {
  const names = new Map<string, number[]>()
  for (const { id, name } of projects) {
    const key = name.normalize('NFKC').trim().toLowerCase()
    const ids = names.get(key) ?? []
    ids.push(id)
    names.set(key, ids)
  }
  const ranks = new Map<number, number>()
  for (const ids of names.values()) {
    if (ids.length > 1) ids.sort((a, b) => a - b).forEach((id, i) => ranks.set(id, i + 1))
  }
  return projects.map(({ id, name, archived }) => ({
    id, name: ranks.has(id) ? name + ' · ' + ranks.get(id) : name,
    ...(archived === true ? { archived: true } : {}),
  }))
}

export function sessionBranches(projects: readonly SearchProject[], sessions: readonly UnifiedSession[]) {
  const labels = createSessionSearch(sessions, projects)('')
  const branches = new Map<number | null, { session: UnifiedSession; label: string }[]>()
  sessions.forEach((session, index) => {
    const list = branches.get(session.projectId) ?? []
    const hit = labels[index]!
    list.push({ session, label: hit.duplicateNumber ? hit.title + ' · ' + hit.duplicateNumber : hit.title })
    branches.set(session.projectId, list)
  })
  const roots: { id: number | null; name: string; archived?: boolean }[] = [{ id: null, name: '独立会话' }, ...projects]
  // A partial project snapshot must not turn an orphan into a personal chat.
  const known = new Set(roots.map(row => row.id))
  for (const id of branches.keys()) if (!known.has(id)) roots.push({ id, name: '项目暂不可用' })
  return roots.map(root => ({ ...root, available: known.has(root.id), rows: branches.get(root.id) ?? [] }))
}
