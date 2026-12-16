import { Channel, invoke } from '@tauri-apps/api/core'
import {
  executeContinuityMutation,
  parseContinuityInspect,
  parseContinuityList,
  parseContinuityLookup,
  type Baseline,
  type ContinuityMutationResult,
  type ContinuityRequest,
  type GoalSummary,
  type TaskInspect,
  type AttemptLookup,
} from './continuityModel.ts'

export * from './continuityModel.ts'

// Refresh from SQLite after a gap. Never retry a mutation on a lost channel.
export async function continuity(request: ContinuityRequest, invalidate: () => void) {
  const events = new Channel<unknown>()
  events.onmessage = event => {
    if (
      event &&
      typeof event === 'object' &&
      'schema' in event &&
      event.schema === 1 &&
      'kind' in event &&
      event.kind === 'continuity.changed'
    ) {
      invalidate()
    }
  }
  const result = await invoke<Record<string, unknown>>('continuity', { request, events })
  if (result?.schema !== 1) throw new Error('Unsupported continuity response')
  return result
}

export async function continuityList(project: number): Promise<GoalSummary[]> {
  const events = new Channel<unknown>()
  const raw = await invoke<unknown>('continuity', {
    request: { kind: 'list', project } satisfies ContinuityRequest,
    events,
  })
  return parseContinuityList(raw)
}

export async function continuityInspect(task: number, baseline: Baseline): Promise<TaskInspect> {
  const events = new Channel<unknown>()
  const raw = await invoke<unknown>('continuity', {
    request: { kind: 'inspect', task, baseline } satisfies ContinuityRequest,
    events,
  })
  return parseContinuityInspect(raw)
}

export async function continuityLookup(dispatch: string): Promise<AttemptLookup> {
  const events = new Channel<unknown>()
  const raw = await invoke<unknown>('continuity', {
    request: { kind: 'lookup', dispatch } satisfies ContinuityRequest,
    events,
  })
  return parseContinuityLookup(raw)
}

export async function continuityMutate(
  request: Exclude<ContinuityRequest, { kind: 'list' | 'inspect' | 'lookup' }>,
  refresh: () => Promise<void>,
): Promise<ContinuityMutationResult> {
  return executeContinuityMutation({
    send: onEvent => {
      const events = new Channel<unknown>()
      events.onmessage = onEvent
      return invoke<unknown>('continuity', { request, events })
    },
    refresh,
  })
}
