import { Channel, invoke } from '@tauri-apps/api/core'

export interface Goal {
  objective: string
  scope: string
  constraints: string
  criteria: string[]
}
export interface Baseline {
  repository: string
  branch: string
  worktree: string
  sha: string
}
export interface TaskSpec {
  scope: string
  criteria: string[]
  baseline: Baseline
  sources: string[]
  decisions: string[]
  risks: string[]
  tests: string[]
  deliverables: string[]
  risk_review: boolean
  human: boolean
  capability: string
  complexity: number
}
export type ContinuityRequest =
  | { kind: 'create', project: number, goal: Goal }
  | { kind: 'revise', id: number, version: number, goal: Goal }
  | { kind: 'lifecycle', id: number, version: number, state: 'paused' | 'active' | 'cancelled' | 'completed' | 'archived' }
  | { kind: 'task', goal: number, version: number, logical: string, spec: TaskSpec, dependencies: number[] }
  | { kind: 'depend', task: number, dependency: number }
  | { kind: 'list', project: number }
  | { kind: 'inspect', task: number, baseline: Baseline }
  | { kind: 'lookup', dispatch: string }

// Refresh from SQLite after a gap. Never retry a mutation on a lost channel.
export async function continuity(request: ContinuityRequest, invalidate: () => void) {
  const events = new Channel<unknown>()
  events.onmessage = event => {
    if (event && typeof event === 'object' && 'schema' in event && event.schema === 1
      && 'kind' in event && event.kind === 'continuity.changed') invalidate()
  }
  const result = await invoke<Record<string, unknown>>('continuity', { request, events })
  if (result?.schema !== 1) throw new Error('Unsupported continuity response')
  return result
}
