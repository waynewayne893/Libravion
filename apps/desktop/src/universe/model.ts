// Universe domain model.
//
// The model describes the collaboration space only. Execution state is never
// stored here: it is projected from the host workflow and session data by the
// adapters in ./adapters. A Planet is an instance, never a provider identity,
// so two Planets may share one agent without sharing a run.

import type { Agent, Role } from '../workflow/contract.ts'

// Bumped whenever the persisted layout shape changes.
export const UNIVERSE_VERSION = 1

export type SpaceId = string
export type PlanetId = string
export type RouteId = string

export type Planet = {
  id: PlanetId
  // Which agent executes this instance.
  agent: Agent
  // Human readable name of this instance, not of the provider.
  name: string
  // The collaboration role inside this space.
  role: Role | null
  // The bound host session, null while the instance is not connected.
  sessionId: string | null
  // The model the instance runs on, when the host named one. It is a note
  // for the reader: the host owns the real choice.
  model?: string | null
  // The directory the instance works in. It is a note for the reader: the
  // host decides where a run really happens.
  workingDirectory?: string | null
  // Canvas position in flow coordinates.
  x: number
  y: number
  // What this instance is expected to produce.
  goal?: string
  // The workflow node this instance stands for, when it is bound.
  nodeId?: string | null
}

// A Route is a planned or observed relation between two instances. The
// kind says what the relation means, the state says what was observed. Only
// a dependency that satisfies the workflow contract may become a task
// dependency; every other kind stays a visualisation.
export type RouteKind =
  // A task cannot start before the other one is done.
  | 'dependency'
  // Work is delegated to the other instance.
  | 'delegation'
  // Context is handed over to the other instance.
  | 'handoff'
  // A result is passed on to the other instance.
  | 'delivery'
  // Both instances run at the same time.
  | 'parallel'
  // The continuation depends on a condition.
  | 'branch'
  // The continuation waits for a confirmation by a human.
  | 'gate'

// Every kind the module understands, in the order they are read.
export const ROUTE_KINDS: readonly RouteKind[] = [
  'dependency',
  'delegation',
  'handoff',
  'delivery',
  'parallel',
  'branch',
  'gate',
]

// The name of every kind, in one place: the toolbar, the inspector and the
// templates all read the same wording.
export const routeKindLabels: Record<RouteKind, string> = {
  dependency: '前置依赖',
  delegation: '任务委派',
  handoff: '上下文交接',
  delivery: '成果传递',
  parallel: '并行执行',
  branch: '条件分支',
  gate: '等待人工确认',
}

// A record written by an earlier version called the result relation
// "reference". It is read as the result relation it always was.
export const LEGACY_ROUTE_KINDS: Readonly<Record<string, RouteKind>> = {
  reference: 'delivery',
}

export type UniverseRoute = {
  id: RouteId
  sourcePlanetId: PlanetId
  targetPlanetId: PlanetId
  kind: RouteKind
  label?: string
}

export type Viewport = {
  x: number
  y: number
  zoom: number
}

// The optional link to a real workflow of the current project. The name is
// distinct from the workflow contract's own WorkflowBinding, which binds a
// destination to a session.
export type SpaceWorkflowBinding = {
  projectId: number
  flowId: number
}

// The state of one instance, projected from the host. It is never stored in a
// space: without host evidence an instance stays unlinked or unknown.
export type PlanetStatus =
  | 'unlinked'
  | 'waiting'
  | 'running'
  | 'awaiting'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'unknown'

export const planetStatusLabels: Record<PlanetStatus, string> = {
  unlinked: '未连接',
  waiting: '等待',
  running: '运行中',
  awaiting: '等待确认',
  done: '已完成',
  failed: '失败',
  stopped: '已停止',
  unknown: '状态未知',
}

// The state of one route. A route that is not bound to a workflow stays
// planned: it describes a relation, not an execution.
export type RouteStatus = 'planned' | 'waiting' | 'active' | 'done' | 'blocked' | 'unknown'

export const routeStatusLabels: Record<RouteStatus, string> = {
  planned: '计划中',
  waiting: '等待上游',
  active: '传递中',
  done: '已完成',
  blocked: '已阻塞',
  unknown: '状态未知',
}

// The state of a space as a whole. It is never the state of one
// instance: a space is only as settled as its instances allow.
export type SpaceStatus =
  | 'running'
  | 'awaiting'
  | 'failed'
  | 'waiting'
  | 'done'
  | 'unlinked'
  | 'mixed'
  | 'unknown'

export const spaceStatusLabels: Record<SpaceStatus, string> = {
  running: '运行中',
  awaiting: '等待确认',
  failed: '有失败',
  waiting: '等待中',
  done: '已完成',
  unlinked: '未连接',
  mixed: '状态不一',
  unknown: '状态未知',
}

// The state of a space, read from the states of its instances. A space
// without an instance is not connected; a space whose instances disagree
// says so instead of picking one of them.
export function spaceStatusFromPlanets(
  statuses: Readonly<Record<string, PlanetStatus>>,
  planetIds: readonly string[],
): SpaceStatus {
  if (planetIds.length === 0) return 'unlinked'
  const states = planetIds.map((id) => statuses[id] ?? 'unknown')
  if (states.some((status) => status === 'failed')) return 'failed'
  if (states.some((status) => status === 'awaiting')) return 'awaiting'
  if (states.some((status) => status === 'running')) return 'running'
  if (states.some((status) => status === 'unknown')) return 'unknown'
  if (states.some((status) => status === 'waiting')) return 'waiting'
  if (states.every((status) => status === 'done')) return 'done'
  if (states.every((status) => status === 'unlinked')) return 'unlinked'
  return 'mixed'
}

export type Space = {
  id: SpaceId
  projectId: number | null
  name: string
  planets: Planet[]
  routes: UniverseRoute[]
  viewport: Viewport
  workflow: SpaceWorkflowBinding | null
  // The data structure version of this space.
  version: number
  createdAt: number
  updatedAt: number
  archived: boolean
}

// The persisted document: the collection of all spaces of one universe.
export type UniverseDocument = {
  version: number
  spaces: Space[]
  activeSpaceId: SpaceId | null
  // Monotonic counters, so an identifier is never reused inside a document.
  counters: {
    space: number
    planet: number
    route: number
  }
}

export const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 }

export type Counters = UniverseDocument['counters']

export function emptyCounters(): Counters {
  return { space: 0, planet: 0, route: 0 }
}

export function emptyDocument(): UniverseDocument {
  return {
    version: UNIVERSE_VERSION,
    spaces: [],
    activeSpaceId: null,
    counters: emptyCounters(),
  }
}

// Identifiers are instance scoped and never carry a provider identity.
export function nextId(counters: Counters, kind: keyof Counters): string {
  const next = counters[kind] + 1
  counters[kind] = next
  return kind + '-' + next
}

export type PlanetInput = {
  id: PlanetId
  agent: Agent
  name?: string | undefined
  role?: Role | null | undefined
  model?: string | null | undefined
  workingDirectory?: string | null | undefined
  sessionId?: string | null | undefined
  x?: number | undefined
  y?: number | undefined
  goal?: string | undefined
  nodeId?: string | null | undefined
}

export function createPlanet(input: PlanetInput): Planet {
  const planet: Planet = {
    id: input.id,
    agent: input.agent,
    name: input.name?.trim() || input.agent,
    role: input.role ?? null,
    sessionId: input.sessionId ?? null,
    x: Number.isFinite(input.x) ? (input.x as number) : 0,
    y: Number.isFinite(input.y) ? (input.y as number) : 0,
  }
  if (input.goal !== undefined && input.goal.trim()) planet.goal = input.goal.trim()
  if (input.nodeId !== undefined) planet.nodeId = input.nodeId
  if (input.model !== undefined) planet.model = input.model
  if (input.workingDirectory !== undefined) planet.workingDirectory = input.workingDirectory
  return planet
}

export type RouteInput = {
  id: RouteId
  sourcePlanetId: PlanetId
  targetPlanetId: PlanetId
  kind: RouteKind
  label?: string | undefined
}

export function createRoute(input: RouteInput): UniverseRoute {
  const route: UniverseRoute = {
    id: input.id,
    sourcePlanetId: input.sourcePlanetId,
    targetPlanetId: input.targetPlanetId,
    kind: input.kind,
  }
  if (input.label !== undefined && input.label.trim()) route.label = input.label.trim()
  return route
}

export type SpaceInput = {
  id: SpaceId
  name: string
  projectId?: number | null
  now?: number
}

export function createSpace(input: SpaceInput): Space {
  const now = input.now ?? 0
  return {
    id: input.id,
    projectId: input.projectId ?? null,
    name: input.name.trim() || '未命名空间',
    planets: [],
    routes: [],
    viewport: { ...DEFAULT_VIEWPORT },
    workflow: null,
    version: UNIVERSE_VERSION,
    createdAt: now,
    updatedAt: now,
    archived: false,
  }
}

export function findSpace(document: UniverseDocument, id: SpaceId | null): Space | undefined {
  if (!id) return undefined
  return document.spaces.find((space) => space.id === id)
}

export function findPlanet(space: Space, id: PlanetId | null): Planet | undefined {
  if (!id) return undefined
  return space.planets.find((planet) => planet.id === id)
}

export function findRoute(space: Space, id: RouteId | null): UniverseRoute | undefined {
  if (!id) return undefined
  return space.routes.find((route) => route.id === id)
}

// Routes that touch one instance, used when an instance is removed.
export function routesTouching(space: Space, planetId: PlanetId): UniverseRoute[] {
  return space.routes.filter(
    (route) => route.sourcePlanetId === planetId || route.targetPlanetId === planetId,
  )
}

// The dependency graph of one space. Only dependency routes may be mapped to
// task dependencies, so the graph is built from those alone.
export function dependencyGraph(space: Space): Map<PlanetId, PlanetId[]> {
  const graph = new Map<PlanetId, PlanetId[]>()
  for (const planet of space.planets) graph.set(planet.id, [])
  for (const route of space.routes) {
    if (route.kind !== 'dependency') continue
    const list = graph.get(route.sourcePlanetId)
    if (list) list.push(route.targetPlanetId)
  }
  return graph
}
