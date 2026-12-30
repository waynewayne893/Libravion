// The projection of one workflow onto a space.
//
// One instance stands for one workflow node. The state of the instance is
// the state the host reported for that node, and nothing else: an instance
// without a node is not connected, and an instance whose node the host did
// not report stays unknown.

import type { Flow, NodeState } from '../../workflow/contract.ts'
import type { PlanetStatus, RouteStatus, Space } from '../model.ts'
import type { SharedContextEntry } from '../sharedContext.ts'
import { planetStatusFromNodeState, routeStatusFromPlanetStatus } from './workflow.ts'

export type WorkflowNodeProjection = {
  id: string
  title: string
  kind: string
  state: NodeState
  detail: string
  // The session the host bound to this node. It is observed, never stored.
  sessionId: string | null
}

export type FlowProjection = {
  planets: Record<string, PlanetStatus>
  routes: Record<string, RouteStatus>
  nodes: Record<string, WorkflowNodeProjection>
}

export function projectFlow(flow: Flow | null, space: Space): FlowProjection {
  const planets: Record<string, PlanetStatus> = {}
  const routes: Record<string, RouteStatus> = {}
  const nodes: Record<string, WorkflowNodeProjection> = {}
  const runs = new Map((flow?.nodes ?? []).map((node) => [node.id, node]))
  const specs = new Map((flow?.definition?.nodes ?? []).map((node) => [node.id, node]))

  for (const planet of space.planets) {
    const nodeId = planet.nodeId ?? null
    if (!nodeId) {
      // Nothing of the workflow is bound to this instance.
      planets[planet.id] = 'unlinked'
      continue
    }
    const run = runs.get(nodeId)
    if (!run) {
      // The host was asked and did not report this node.
      planets[planet.id] = 'unknown'
      continue
    }
    const spec = specs.get(nodeId)
    planets[planet.id] = planetStatusFromNodeState(run.state)
    nodes[planet.id] = {
      id: run.id,
      title: spec?.title ?? run.id,
      kind: spec?.kind ?? 'agent',
      state: run.state,
      detail: run.detail,
      sessionId: run.sessionId,
    }
  }

  for (const route of space.routes) {
    routes[route.id] = routeStatusFromPlanetStatus(planets[route.targetPlanetId])
  }
  return { planets, routes, nodes }
}

// The shape of one entry of the shared context, as the host reports it.
export type ContextEntryLike = {
  id: string
  category: string
  body: string
  updatedAt: number
  deleted: boolean
}

// The labels belong to the host. A category the host did not name keeps its
// key, so nothing is invented here.
export function projectContextEntries(
  entries: readonly ContextEntryLike[],
  labels: Readonly<Record<string, string>>,
): SharedContextEntry[] {
  return entries
    .filter((entry) => entry && !entry.deleted && typeof entry.body === 'string' && entry.body.trim())
    .map((entry) => ({
      id: entry.id,
      category: entry.category,
      label: labels[entry.category] ?? entry.category,
      body: entry.body,
      updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : null,
    }))
}
