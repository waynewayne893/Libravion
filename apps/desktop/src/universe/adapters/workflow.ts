// The adapter layer between a space and the observed host state.
//
// The adapter is read only. It turns the workflow ledger, the run states and
// the session binding into the state a space displays. It never dispatches a
// task, approves an execution or stops a process: those stay with the host
// and with the human.

import type { PlanetStatus, RouteStatus, Space } from '../model.ts'
import type { SharedContextProjection } from '../sharedContext.ts'

export type UniverseProjection = {
  // live means the state comes from the host, fixture means demonstration data.
  mode: 'live' | 'fixture'
  planets: Record<string, PlanetStatus>
  routes: Record<string, RouteStatus>
  note: string | null
  // The shared context of the project, as the host reports it. Null when the
  // host has not reported any context at all.
  context?: SharedContextProjection | null
}

export type UniverseAdapter = {
  project: (space: Space, projectId: number | null) => Promise<UniverseProjection>
}

export const emptyProjection: UniverseProjection = {
  mode: 'live',
  planets: {},
  routes: {},
  note: null,
}

// The run state of the workflow contract, expressed as the state of an
// instance. A state the host did not report stays unknown.
export function planetStatusFromNodeState(state: string | undefined): PlanetStatus {
  switch (state) {
    case 'pending':
    case 'blocked':
      return 'waiting'
    case 'running':
      return 'running'
    case 'submitted':
      return 'awaiting'
    case 'waiting':
      return 'awaiting'
    case 'done':
      return 'done'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
    case 'unknown':
      return 'unknown'
    default:
      return 'unknown'
  }
}

// The state of a route follows the instance it delivers to.
export function routeStatusFromPlanetStatus(status: PlanetStatus | undefined): RouteStatus {
  switch (status) {
    case 'running':
      return 'active'
    case 'done':
      return 'done'
    case 'awaiting':
      return 'blocked'
    case 'waiting':
      return 'waiting'
    case 'failed':
    case 'stopped':
    case 'unknown':
      return 'unknown'
    default:
      return 'planned'
  }
}
