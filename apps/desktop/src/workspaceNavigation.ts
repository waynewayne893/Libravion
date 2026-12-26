import type { PreviewAgent } from './nativePreviewModel'

export type HostSelection = { agent: PreviewAgent; id: string }
export type WorkspaceLocation = {
  view: 'home' | 'project' | 'session'
  projectId: number | null
  preview?: HostSelection
}

// SQLite owns the current project and Codex selection. The presentation hint
// contains only the view and local host identity, never the provider session,
// title, draft, message, or a continuation token. It cannot trigger a resume.
const KEY = 'libravion.workspace.location.v1'

export function rememberLocation(location: WorkspaceLocation) {
  try {
    const { view, projectId, preview } = location
    localStorage.setItem(KEY, JSON.stringify({
      view, projectId, ...(preview && { preview: { agent: preview.agent, id: preview.id } }),
    }))
  } catch { /* Storage may be unavailable. The workspace selection still survives. */ }
}

export function restoreLocation(snapshot: {
  project: number | null
  session: number | null
  projects: readonly { id: number }[]
  sessions: readonly { id: number }[]
}): WorkspaceLocation {
  const projectId = snapshot.project
  const home = { view: 'home', projectId: null } as const
  if (projectId !== null && !snapshot.projects.some(p => p.id === projectId)) return home
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (value?.view === 'home') return home
    if (value?.projectId === projectId && snapshot.session === null && value.view === 'session') {
      const { agent, id } = value.preview ?? {}
      if (['dsh', 'antigravity', 'minimax-code', 'cursor-agent'].includes(agent) &&
          typeof id === 'string' && id.trim() && id.length <= 256) {
        return { view: 'session', projectId, preview: { agent, id } }
      }
    }
  } catch { /* Ignore corrupt or unavailable presentation hints. */ }
  if (snapshot.session !== null && snapshot.sessions.some(s => s.id === snapshot.session)) {
    return { view: 'session', projectId }
  }
  return projectId === null ? home : { view: 'project', projectId }
}
