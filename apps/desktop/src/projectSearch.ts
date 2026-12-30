import type { SearchProject } from './sessionSearch'

function fold(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

/** Project-only lookup also covers empty and archived projects. Keep this
 * separate from session ranking. Only display names are searchable. */
export function createProjectSearch(projects: readonly SearchProject[]) {
  const counts = new Map<number, number>()
  for (const { id } of projects) counts.set(id, (counts.get(id) ?? 0) + 1)
  const rows = projects.filter(({ id }) => Number.isSafeInteger(id) && id > 0 && counts.get(id) === 1)
    .map(({ id, name, archived }) => {
      const title = name.trim() || '未命名项目'
      return { hit: { key: 'project:' + id, projectId: id, title, archived: archived === true }, name: fold(title) }
    })

  return (query: string) => {
    const phrase = fold(query)
    if (!phrase) return rows.map(row => row.hit)
    const terms = [...new Set(phrase.split(' '))]
    const exact = [], prefix = [], other = []
    for (const { hit, name } of rows) {
      if (name === phrase) exact.push(hit)
      else if (name.startsWith(phrase)) prefix.push(hit)
      else if (terms.every(term => name.includes(term))) other.push(hit)
    }
    return [...exact, ...prefix, ...other]
  }
}
