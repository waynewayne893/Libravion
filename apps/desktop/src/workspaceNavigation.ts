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
    if (snapshot.session === null && value?.view === 'session') {
      const { agent, id } = value.preview ?? {}
      const hintProject = value.projectId ?? null
      // A session that belongs to no project is restored whatever the
      // workspace is on: it is not part of any project, so there is no
      // project to cross. A session of a project is restored only while
      // the workspace is still on that project.
      const withinProject = hintProject === null || hintProject === projectId
      // The hosts a preview can run under. Codex is deliberately not here:
      // a Codex conversation belongs to the database and is restored from
      // there, not from a hint.
      if (withinProject && ['dsh', 'antigravity', 'minimax-code', 'cursor-agent'].includes(agent) &&
          typeof id === 'string' && id.trim() && id.length <= 256) {
        return { view: 'session', projectId: hintProject, preview: { agent, id } }
      }
    }
  } catch { /* Ignore corrupt or unavailable presentation hints. */ }
  if (snapshot.session !== null && snapshot.sessions.some(s => s.id === snapshot.session)) {
    return { view: 'session', projectId }
  }
  return projectId === null ? home : { view: 'project', projectId }
}
