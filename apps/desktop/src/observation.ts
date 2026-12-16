// Unified observation snapshot identity + validity helpers (M5-I-FIX-001).
// A snapshot may only be rendered when its Project/Task/Pool scope, selection
// generation and request generation all match the current selection.

export type ObservationScope = {
  projectId: number | null
  taskId: number | null
  poolId: string | null
}

export type ObservationStatus =
  | 'not_loaded'
  | 'loading'
  | 'known'
  | 'unknown'
  | 'partial'
  | 'error'

export type Observation<T> = {
  scope: ObservationScope
  selectionEpoch: number
  requestId: number
  status: ObservationStatus
  data: T | null
  error: string | null
  missing: string[]
}

export type ObservationOutcome<T> = {
  status: 'known' | 'unknown' | 'partial' | 'error'
  data?: T | null
  error?: string | null
  missing?: string[]
}

export const EMPTY_OBSERVATION_SCOPE: ObservationScope = {
  projectId: null,
  taskId: null,
  poolId: null,
}

export function emptyObservation<T>(): Observation<T> {
  return {
    scope: EMPTY_OBSERVATION_SCOPE,
    selectionEpoch: 0,
    requestId: 0,
    status: 'not_loaded',
    data: null,
    error: null,
    missing: [],
  }
}

export function sameScope(a: ObservationScope, b: ObservationScope): boolean {
  return a.projectId === b.projectId && a.taskId === b.taskId && a.poolId === b.poolId
}

export function sameObservationContext<T>(
  observation: Observation<T>,
  scope: ObservationScope,
  selectionEpoch: number,
  requestId: number,
): boolean {
  return (
    observation.requestId === requestId &&
    observation.selectionEpoch === selectionEpoch &&
    sameScope(observation.scope, scope)
  )
}

// A new request starts in Loading. Data from the same scope/selection may stay
// visible as Loading, but data for another selection is dropped immediately.
export function beginObservation<T>(
  previous: Observation<T>,
  scope: ObservationScope,
  selectionEpoch: number,
  requestId: number,
): Observation<T> {
  const sameIdentity =
    sameScope(previous.scope, scope) && previous.selectionEpoch === selectionEpoch
  const keep = sameIdentity && (previous.status === 'known' || previous.status === 'partial') ? previous.data : null
  return {
    scope,
    selectionEpoch,
    requestId,
    status: 'loading',
    data: keep,
    error: null,
    missing: [],
  }
}

export function settleObservation<T>(
  current: Observation<T>,
  token: { scope: ObservationScope; selectionEpoch: number; requestId: number },
  outcome: ObservationOutcome<T>,
): Observation<T> {
  if (!sameObservationContext(current, token.scope, token.selectionEpoch, token.requestId)) {
    return current
  }
  return {
    ...current,
    status: outcome.status,
    data: outcome.status === 'known' || outcome.status === 'partial' ? (outcome.data ?? null) : null,
    error: outcome.error ?? null,
    missing: outcome.missing ?? [],
  }
}

export function visibleObservation<T>(
  observation: Observation<T>,
  scope: ObservationScope,
  selectionEpoch: number,
): Observation<T> | null {
  if (observation.selectionEpoch !== selectionEpoch || !sameScope(observation.scope, scope)) return null
  return observation
}

export function isCompleteKnown<T>(observation: Observation<T>): boolean {
  return (
    observation.status === 'known' &&
    observation.missing.length === 0 &&
    observation.error === null &&
    observation.data !== null
  )
}

export function aggregateObservationStatus(statuses: readonly ObservationStatus[]): ObservationStatus {
  if (statuses.length === 0) return 'not_loaded'
  const set = new Set(statuses)
  if (set.size === 1) return statuses[0]!
  if (set.has('loading')) return 'loading'
  if (statuses.every(s => s === 'known')) return 'known'
  if (statuses.every(s => s === 'not_loaded')) return 'not_loaded'
  if (statuses.every(s => s === 'unknown')) return 'unknown'
  if (statuses.every(s => s === 'error')) return 'error'
  return 'partial'
}

export const observationStatusLabel: Record<ObservationStatus, string> = {
  not_loaded: 'Not Loaded',
  loading: 'Loading',
  known: 'Known',
  unknown: 'Unknown',
  partial: 'Partial',
  error: 'Error',
}

// Explicit clearing is user intent: a late list response may not auto-select a
// fallback task after the user cleared the selection.
export function selectTaskAfterList<T extends { id: number }>(
  taskId: number | null,
  explicitlyCleared: boolean,
  candidates: readonly T[],
  fallback: T | null,
): T | null {
  const kept = taskId === null ? null : candidates.find(task => task.id === taskId) ?? null
  if (kept) return kept
  if (explicitlyCleared) return null
  return fallback
}
