import type { AgentId } from '../agentCapability'
export type Mode = 'chat' | 'split' | 'terminal'
export type Tool =
  | AgentId
  | 'codex-cloud'
  | 'shell'
  | 'remote'
  | 'ssh'
  | 'codespace'
  | 'workflow'
  | 'runs'
  | 'log'
  | 'pr'
  | 'issues'
  | 'branches'
  | 'changes'
  | 'worktrees'
  | 'mcp'
  | 'plugins'
  | 'conversations'
export type Launch = {
  tool: Tool
  project: number | null
  target?: string
  branch?: string
  repo?: string
  resume?: boolean
  login?: boolean
  isolatedLogin?: boolean
  image?: string
}
export type Panel = {
  id: number
  title: string
  kind: 'web' | 'terminal' | 'file' | 'attachment'
  project: number | null
  launch?: Launch
  url?: string
  files?: File[]
  /** The tab came back from a previous run and still has to be reopened. */
  restored?: boolean
  /** The names of the files an attachment tab held. The files themselves are gone. */
  fileNames?: string[]
}
export function layout() {
  try {
    const s = JSON.parse(localStorage.getItem('libravion.studio') ?? '{}')
    const mode: Mode = s.mode === 'split' || s.mode === 'terminal' ? s.mode : 'chat'
    return {
      mode,
      width: Number.isInteger(s.width) ? Math.max(320, Math.min(s.width, 1400)) : 510,
      vertical: s.vertical === true,
    }
  } catch {
    return { mode: 'chat' as Mode, width: 510, vertical: false }
  }
}
/** Files an attachment tab holds that never reached the draft. */
export function unreferencedFiles(panel: Panel, referenced?: Set<string>): string[] {
  if (panel.kind !== 'attachment') return []
  return (panel.files ?? [])
    .map((file) => file.webkitRelativePath || file.name)
    .filter((name) => !referenced?.has(name))
}

/**
 * What has to be asked before a tab may be closed.
 * - `live`       a terminal is still running.
 * - `dirty`      a document has edits that were not saved.
 * - `unreferenced` an attachment never reached the draft.
 */
export type CloseGuard = 'live' | 'dirty' | 'unreferenced' | null

export function closeGuard(
  panel: Panel,
  state: { live: boolean; dirty: boolean; referenced?: Set<string> | undefined },
): CloseGuard {
  if (state.live) return 'live'
  if (state.dirty) return 'dirty'
  if (unreferencedFiles(panel, state.referenced).length > 0) return 'unreferenced'
  return null
}

const PANEL_KEY = 'libravion.studio.panels'

const PANEL_KINDS: Panel['kind'][] = ['web', 'terminal', 'file', 'attachment']

/**
 * The tab list survives an application restart. What is inside a tab does
 * not: a terminal needs the host to bring the session back, and an attachment
 * is a file the user picked, not something the app may keep. The list is
 * stored so the person sees what they were working on, and every restored
 * tab says plainly that it still has to be reopened.
 */
export function storePanels(panels: readonly Panel[]): void {
  try {
    const stored = panels.map(panel => ({
      id: panel.id,
      kind: panel.kind,
      title: panel.title,
      project: panel.project,
      launch: panel.launch ?? null,
      url: panel.url ?? null,
      files: panel.kind === 'attachment'
        ? (panel.files ?? []).map(file => file.webkitRelativePath || file.name)
        : null,
    }))
    localStorage.setItem(PANEL_KEY, JSON.stringify(stored))
  } catch {}
}

/** Reads the stored tab list. Anything the app did not write is ignored. */
export function restorePanels(): Panel[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PANEL_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    const panels: Panel[] = []
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue
      const id = entry['id']
      const kind = entry['kind']
      const title = entry['title']
      if (!Number.isSafeInteger(id) || (id as number) <= 0) continue
      if (!PANEL_KINDS.includes(kind)) continue
      if (typeof title !== 'string' || !title.trim() || title.length > 200) continue
      const project = entry['project']
      const panel: Panel = {
        id: id as number,
        kind: kind as Panel['kind'],
        title,
        project: typeof project === 'number' ? project : null,
        restored: true,
      }
      // Optional keys are only written when the stored tab really had them.
      if (entry['launch'] && typeof entry['launch'] === 'object') panel.launch = entry['launch']
      if (typeof entry['url'] === 'string') panel.url = entry['url']
      if (Array.isArray(entry['files'])) {
        panel.fileNames = entry['files']
          .filter((name): name is string => typeof name === 'string')
          .slice(0, 500)
      }
      panels.push(panel)
    }
    return panels
  } catch {
    return []
  }
}

export function movePanel<T extends { id: number }>(items: T[], from: number, to: number) {
  const item = items.find((x) => x.id === from)
  const target = items.findIndex((x) => x.id === to)
  if (!item || target < 0 || from === to) return items
  const next = items.filter((x) => x !== item)
  next.splice(target, 0, item)
  return next
}
// The shape of a reference is shared with the composer, so both write the
// same thing into the draft.
export { quote } from '../referenceFormat.ts'
export type Reference = (title: string, value: string) => void
