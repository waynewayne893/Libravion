import type { UnifiedSession } from '../unifiedSession'
import type { Agent } from '../workflow/contract'
import type { UniverseStorage } from './persistence'
import { productForDisplay } from '../productAgents.ts'

// Both the layout and its saved templates belong to this specific workspace.
// Do not migrate the unscoped demonstration keys into a personal project.
export function projectStorage(storage: UniverseStorage | null, projectId: number | null): UniverseStorage | null {
  if (!storage) return null
  const scope = projectId === null ? 'independent' : 'project.' + projectId
  const key = (name: string) => name + '.desktop.' + scope
  return {
    getItem: name => storage.getItem(key(name)),
    setItem: (name, value) => storage.setItem(key(name), value),
    removeItem: name => storage.removeItem(key(name)),
  }
}

export function workflowSession(
  sessions: readonly UnifiedSession[], projectId: number | null, agent: Agent | null, sourceId: string | null,
): UnifiedSession | undefined {
  if (projectId === null || !agent || !sourceId?.trim()) return
  const matches = sessions.filter(s => s.projectId === projectId && s.sourceId === sourceId &&
    s.agentId === productForDisplay(agent))
  if (matches.length !== 1 || matches[0]?.lifecycle?.archived) return
  return matches[0]
}
