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

export function movePanel<T extends { id: number }>(items: T[], from: number, to: number) {
  const item = items.find((x) => x.id === from)
  const target = items.findIndex((x) => x.id === to)
  if (!item || target < 0 || from === to) return items
  const next = items.filter((x) => x !== item)
  next.splice(target, 0, item)
  return next
}
export function quote(title: string, text: string) {
  return (
    '引用 · ' +
    title +
    '\n' +
    text
      .trim()
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n')
  )
}
export type Reference = (title: string, value: string) => void
