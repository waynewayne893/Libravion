// The projection of one workflow onto a space.
//
// One instance stands for one workflow node. The state of the instance is
// the state the host reported for that node, and nothing else: an instance
// without a node is not connected, and an instance whose node the host did
// not report stays unknown.

import { productForDisplay } from '../../productAgents.ts'
import type { Agent, Flow, NodeRun, NodeSpec, NodeState, WorkflowEvent } from '../../workflow/contract.ts'
import type { PlanetStatus, RouteStatus, Space } from '../model.ts'
import type { SharedContextEntry } from '../sharedContext.ts'
import {
  planetStatusFromNodeState,
  routeStatusFromPlanetStatus,
  type PlanetArtifact,
  type PlanetDetails,
  type PlanetMaterial,
} from './workflow.ts'

export type NodeChoice = Pick<NodeSpec, 'id' | 'title' | 'agent' | 'kind'> & {
  // What the host's own node spec says about this node. It is read only:
  // the view shows the role, the goal and the acceptance, it never writes
  // them back.
  role?: NodeSpec['role']
  goal?: string
  acceptance?: string
}
export type WorkflowNodeProjection = {
  agent: Agent | null
  id: string
  title: string
  kind: string
  state: NodeState
  detail: string
  // The session the host bound to this node. It is observed, never stored.
  sessionId: string | null
  handoffNodeId?: string
  attempt?: number
  requestId?: string | null
  execution?: NodeRun['execution']
  // How many excerpts the host published from this node.
  publicationCount?: NodeRun['publicationCount']
  // The one follow-up a human may still take before the first approval.
  followUp?: NodeRun['followUp']
  // The routes this run carries, as the host counted them.
  routes?: NodeRun['routes']
  // What the node asked for: complexity, model preference and the model a
  // human marked.
  requirement?: NodeSpec['energy']
}

export type FlowProjection = {
  planets: Record<string, PlanetStatus>
  routes: Record<string, RouteStatus>
  nodes: Record<string, WorkflowNodeProjection>
  details: Record<string, PlanetDetails>
  controls: string[]
}

// The number of events one instance keeps in the panel.
const EVENT_LIMIT = 8

// The details of one instance, read from the node the host reported.
function detailsOf(
  spec: NodeSpec | undefined,
  run: NodeRun | undefined,
  events: readonly WorkflowEvent[],
  nodeId: string,
): PlanetDetails {
  const inputs: PlanetMaterial[] = []
  for (const note of spec?.projectNotes ?? []) {
    inputs.push({
      id: 'note-' + note.id,
      label: note.mode === 'full' ? '笔记 ' + note.stamp : '笔记摘录 ' + note.stamp,
      kind: 'note',
    })
  }
  for (const link of spec?.links ?? []) {
    inputs.push({ id: 'link-' + inputs.length, label: link, kind: 'link' })
  }
  const outputs: PlanetArtifact[] = []
  if (run?.result && run.result.trim()) {
    outputs.push({ id: 'result', label: run.result, kind: 'result' })
  }
  for (const evidence of run?.evidence ?? []) {
    outputs.push({ id: 'evidence-' + outputs.length, label: evidence, kind: 'evidence' })
  }
  const own = events
    .filter((event) => event.nodeId === nodeId)
    .slice(-EVENT_LIMIT)
    .reverse()
    .map((event) => ({
      id: 'event-' + event.seq,
      at: event.time,
      label: event.label,
      state: event.state,
      agent: event.agent,
    }))
  return {
    inputs,
    outputs,
    events: own,
    // The host decides which actions a node accepts. An empty list is a
    // closed door, not an open one.
    allowed: [...(run?.allowed ?? [])],
    // The workflow contract does not report the tools of an instance yet.
    tools: null,
    // The workflow contract does not report a quota yet.
    quota: null,
  }
}

// A layout edge may cross one explicit Human review, but never skips
// another Agent. A drawn relation does not establish a dependency.
export function relation(specs: ReadonlyMap<string, NodeSpec>, from: string, to: string) {
  const parents = specs.get(to)?.dependsOn ?? []
  if (!specs.has(from) || from === to) return
  if (parents.includes(from)) return 'direct'
  const gates = parents.filter(id => {
    const node = specs.get(id)
    return (node?.kind === 'human' || node?.kind === 'approval') && node.dependsOn.includes(from)
  })
  if (gates.length === 1) return 'viaHuman'
}

export function projectFlow(flow: Flow | null, space: Space): FlowProjection {
  const planets: Record<string, PlanetStatus> = {}
  const routes: Record<string, RouteStatus> = {}
  const nodes: Record<string, WorkflowNodeProjection> = {}
  const details: Record<string, PlanetDetails> = {}
  if (space.workflow && (flow?.projectId !== space.projectId || space.workflow.projectId !== space.projectId ||
    space.workflow.flowId !== flow?.id)) flow = null
  const links = new Map<string, number>()
  for (const planet of space.planets) {
    if (planet.nodeId) links.set(planet.nodeId, (links.get(planet.nodeId) ?? 0) + 1)
  }
  const runs = new Map((flow?.nodes ?? []).map((node) => [node.id, node]))
  const specs = new Map((flow?.definition?.nodes ?? []).map((node) => [node.id, node]))
  const events = flow?.events ?? []

  for (const planet of space.planets) {
    const nodeId = planet.nodeId ?? null
    if (!nodeId) {
      // Nothing of the workflow is bound to this instance.
      planets[planet.id] = 'unlinked'
      continue
    }
    const run = runs.get(nodeId)
    const spec = specs.get(nodeId)
    if (!run || !spec || links.get(nodeId) !== 1 || (spec.agent && productForDisplay(spec.agent) !== planet.agent)) {
      // The host was asked and did not report this node.
      planets[planet.id] = 'unknown'
      continue
    }
    const handoffs = spec.kind === 'agent' && run.state === 'done' && run.requestId && run.result ?
      [...specs.values()].filter(n => n.kind === 'human' && n.dependsOn.length === 1 && n.dependsOn[0] === nodeId &&
        runs.get(n.id)?.state === 'waiting' && runs.get(n.id)?.allowed.includes('complete')) : []
    // A request ID is a local reservation. Without an observation it cannot
    // prove that a model started, even if the ledger still holds the session.
    const unverified = run.state === 'running' && !run.execution && (flow?.executionUnavailable || run.requestId)
    planets[planet.id] = unverified ? 'unknown' : planetStatusFromNodeState(run.state)
    nodes[planet.id] = {
      agent: spec?.kind === 'agent' ? spec.agent ?? null : null,
      id: run.id,
      title: spec?.title ?? run.id,
      kind: spec?.kind ?? 'agent',
      state: run.state,
      detail: run.detail,
      sessionId: run.sessionId,
      attempt: run.attempt, requestId: run.requestId, execution: run.execution,
      // The host's own numbers, read as they come: a field it did not
      // report stays absent and the view says so.
      publicationCount: run.publicationCount,
      followUp: run.followUp,
      routes: run.routes,
      requirement: spec?.energy,
      ...(handoffs.length === 1 && { handoffNodeId: handoffs[0]!.id }),
    }
    details[planet.id] = detailsOf(spec, run, events, nodeId)
  }

  for (const route of space.routes) {
    const source = nodes[route.sourcePlanetId]
    const target = nodes[route.targetPlanetId]
    const link = source && target && relation(specs, source.id, target.id)
    if (!link || (link === 'viaHuman' && route.kind !== 'gate') || route.kind === 'parallel') {
      routes[route.id] = 'planned'
      continue
    }
    const status = routeStatusFromPlanetStatus(planets[route.targetPlanetId])
    // A gate waits for a human: while the other side runs or waits, the
    // continuation is blocked. An unreported instance stays unreported.
    routes[route.id] =
      route.kind === 'gate' && (status === 'waiting' || status === 'blocked')
        ? 'blocked'
        : status
  }
  return { planets, routes, nodes, details, controls: [...(flow?.controls ?? [])] }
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
