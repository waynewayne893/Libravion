// The Universe store.
//
// A pure reducer over an immutable document, so every change can be undone and
// every rule can be tested without a browser. Nothing here talks to the host:
// the document holds the collaboration space only.

import {
  createPlanet,
  createRoute,
  createSpace,
  emptyDocument,
  findSpace,
  nextId,
  type Planet,
  type RouteKind,
  type Space,
  type SpaceId,
  type UniverseDocument,
  type UniverseRoute,
  type Viewport,
  type SpaceWorkflowBinding,
} from './model.ts'
import { workflowLayout } from './workflowLayout.ts'
import type { Flow } from '../workflow/contract.ts'
import { isValidSpace, validateRoute, wouldCreateCycle } from './validation.ts'
import { constellationToSpace, type ConstellationTemplate } from './templates.ts'

export type UniverseAction =
  | { type: 'space/create'; name?: string; projectId?: number | null }
  | { type: 'space/rename'; id: SpaceId; name: string }
  | { type: 'space/copy'; id: SpaceId }
  | { type: 'space/archive'; id: SpaceId; archived: boolean }
  | { type: 'space/remove'; id: SpaceId }
  | { type: 'space/activate'; id: SpaceId }
  | { type: 'space/setViewport'; id: SpaceId; viewport: Viewport }
  | { type: 'space/bindWorkflow'; id: SpaceId; workflow: SpaceWorkflowBinding | null }
  | { type: 'space/fromWorkflow'; projectId: number; flow: Flow }
  | { type: 'space/fromTemplate'; template: ConstellationTemplate; projectId?: number | null }
  | { type: 'space/replaceTemplate'; template: ConstellationTemplate }
  | {
      type: 'planet/add'
      agent: Planet['agent']
      name?: string
      role?: Planet['role'] | null
      sessionId?: string | null
      x?: number
      y?: number
      goal?: string
      nodeId?: string | null
    }
  | { type: 'planet/update'; id: string; patch: Partial<Omit<Planet, 'id'>> }
  | { type: 'planet/move'; id: string; x: number; y: number; transient?: boolean }
  | { type: 'planet/remove'; id: string }
  | { type: 'planet/copy'; id: string }
  | { type: 'route/add'; source: string; target: string; kind: RouteKind; label?: string }
  | { type: 'route/remove'; id: string }
  | { type: 'select/planet'; id: string | null }
  | { type: 'select/route'; id: string | null }
  | { type: 'planet/layout'; positions: { id: string; x: number; y: number }[] }
  | { type: 'history/checkpoint' }
  | { type: 'undo' }
  | { type: 'redo' }

export type UniverseRuntime = {
  document: UniverseDocument
  selectedPlanetId: string | null
  selectedRouteId: string | null
  past: UniverseDocument[]
  future: UniverseDocument[]
}

export type ReduceResult = {
  runtime: UniverseRuntime
  error: string | null
}

export function createRuntime(document: UniverseDocument = emptyDocument()): UniverseRuntime {
  return { document, selectedPlanetId: null, selectedRouteId: null, past: [], future: [] }
}

function withDocument(
  runtime: UniverseRuntime,
  document: UniverseDocument,
  selection?: { planetId?: string | null; routeId?: string | null },
): UniverseRuntime {
  return {
    document,
    selectedPlanetId: selection && 'planetId' in selection ? (selection.planetId ?? null) : runtime.selectedPlanetId,
    selectedRouteId: selection && 'routeId' in selection ? (selection.routeId ?? null) : runtime.selectedRouteId,
    past: runtime.past.concat(runtime.document),
    future: [],
  }
}

function replaceSpace(document: UniverseDocument, space: Space): UniverseDocument {
  return {
    ...document,
    spaces: document.spaces.map((item) => (item.id === space.id ? space : item)),
  }
}

function touch(space: Space, now: number): Space {
  return { ...space, updatedAt: now }
}

export function reduce(runtime: UniverseRuntime, action: UniverseAction): ReduceResult {
  const now = Date.now()
  const document = runtime.document

  switch (action.type) {
    case 'undo': {
      const previous = runtime.past[runtime.past.length - 1]
      if (!previous) return { runtime, error: null }
      return {
        runtime: {
          document: previous,
          selectedPlanetId: runtime.selectedPlanetId,
          selectedRouteId: runtime.selectedRouteId,
          past: runtime.past.slice(0, -1),
          future: [document, ...runtime.future],
        },
        error: null,
      }
    }
    case 'redo': {
      const next = runtime.future[0]
      if (!next) return { runtime, error: null }
      return {
        runtime: {
          document: next,
          selectedPlanetId: runtime.selectedPlanetId,
          selectedRouteId: runtime.selectedRouteId,
          past: runtime.past.concat(document),
          future: runtime.future.slice(1),
        },
        error: null,
      }
    }
    case 'select/planet':
      return {
        runtime: { ...runtime, selectedPlanetId: action.id, selectedRouteId: null },
        error: null,
      }
    case 'select/route':
      return {
        runtime: { ...runtime, selectedRouteId: action.id, selectedPlanetId: null },
        error: null,
      }
    case 'space/create': {
      const counters = { ...document.counters }
      const space = createSpace({
        id: nextId(counters, 'space'),
        name: action.name ?? '新建空间',
        projectId: action.projectId ?? null,
        now,
      })
      const next: UniverseDocument = {
        ...document,
        counters,
        spaces: document.spaces.concat(space),
        activeSpaceId: space.id,
      }
      return { runtime: withDocument(runtime, next, { planetId: null, routeId: null }), error: null }
    }
    case 'space/rename': {
      const space = findSpace(document, action.id)
      if (!space) return { runtime, error: '空间不存在' }
      const name = action.name.trim()
      if (!name) return { runtime, error: '空间名称不能为空' }
      const next = replaceSpace(document, touch({ ...space, name }, now))
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'space/archive': {
      const space = findSpace(document, action.id)
      if (!space) return { runtime, error: '空间不存在' }
      const next = replaceSpace(document, touch({ ...space, archived: action.archived }, now))
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'space/activate': {
      if (!findSpace(document, action.id)) return { runtime, error: '空间不存在' }
      const next = { ...document, activeSpaceId: action.id }
      return { runtime: withDocument(runtime, next, { planetId: null, routeId: null }), error: null }
    }
    case 'space/remove': {
      if (!findSpace(document, action.id)) return { runtime, error: '空间不存在' }
      const spaces = document.spaces.filter((space) => space.id !== action.id)
      const next: UniverseDocument = {
        ...document,
        spaces,
        activeSpaceId:
          document.activeSpaceId === action.id ? (spaces[0]?.id ?? null) : document.activeSpaceId,
      }
      return { runtime: withDocument(runtime, next, { planetId: null, routeId: null }), error: null }
    }
    case 'space/setViewport': {
      const space = findSpace(document, action.id)
      if (!space) return { runtime, error: '空间不存在' }
      const zoom = action.viewport.zoom
      if (!Number.isFinite(zoom) || zoom <= 0) return { runtime, error: '缩放比例必须是正数' }
      const next = replaceSpace(document, touch({ ...space, viewport: action.viewport }, now))
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'space/bindWorkflow': {
      const space = findSpace(document, action.id)
      if (!space) return { runtime, error: '空间不存在' }
      if (action.workflow && space.projectId !== null && action.workflow.projectId !== space.projectId)
        return { runtime, error: '绑定的工作流不属于当前项目' }
      // Node ids are local to a workflow. The same name in a second flow
      // must never silently reassign a planet or its conversation.
      if (space.workflow?.flowId === action.workflow?.flowId &&
          space.workflow?.projectId === action.workflow?.projectId) return { runtime, error: null }
      const planets = space.planets.map(planet => ({ ...planet, nodeId: null, sessionId: null }))
      const next = replaceSpace(document, touch({ ...space, planets, workflow: action.workflow }, now))
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'space/fromWorkflow': {
      const current = activeSpace(runtime)
      if (!current || current.archived || current.projectId !== action.projectId ||
        action.flow.projectId !== action.projectId || action.flow.unavailable)
        return { runtime, error: '任务不属于当前项目' }
      const counters = { ...document.counters }
      const space = workflowLayout(action.flow, counters, now)
      if (!isValidSpace(space)) return { runtime, error: '无法建立有效的任务布局' }
      const next = { ...document, counters, spaces: document.spaces.concat(space), activeSpaceId: space.id }
      return { runtime: withDocument(runtime, next, { planetId: null, routeId: null }), error: null }
    }
    case 'space/fromTemplate': {
      if (action.template.version !== 1 || action.template.collaboration)
        return { runtime, error:'协作结构需要先审阅草稿，不能用来替换布局。' }
      const counters = { ...document.counters }
      const space = createSpace({
        id: nextId(counters, 'space'),
        name: action.template.name,
        projectId: action.projectId ?? null,
        now,
      })
      const parts = constellationToSpace(action.template, counters)
      const next: UniverseDocument = {
        ...document,
        counters,
        spaces: document.spaces.concat({ ...space, ...parts }),
        activeSpaceId: space.id,
      }
      return { runtime: withDocument(runtime, next, { planetId: null, routeId: null }), error: null }
    }
    case 'space/replaceTemplate': {
      if (action.template.version !== 1 || action.template.collaboration)
        return { runtime, error:'协作结构需要先审阅草稿，不能用来替换布局。' }
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const counters = { ...document.counters }
      const parts = constellationToSpace(action.template, counters)
      const next = replaceSpace(document, touch({ ...space, ...parts, workflow:null }, now))
      return {
        runtime: withDocument(runtime, { ...next, counters }, { planetId: null, routeId: null }),
        error: null,
      }
    }
    case 'space/copy': {
      const source = findSpace(document, action.id)
      if (!source) return { runtime, error: '空间不存在' }
      const counters = { ...document.counters }
      const copy = createSpace({
        id: nextId(counters, 'space'),
        name: source.name + ' · 副本',
        projectId: source.projectId,
        now,
      })
      const planetIds = new Map<string, string>()
      const planets = source.planets.map((planet) => {
        const id = nextId(counters, 'planet')
        planetIds.set(planet.id, id)
        return { ...planet, id }
      })
      const routes = source.routes.map((route) => ({
        ...route,
        id: nextId(counters, 'route'),
        sourcePlanetId: planetIds.get(route.sourcePlanetId) ?? route.sourcePlanetId,
        targetPlanetId: planetIds.get(route.targetPlanetId) ?? route.targetPlanetId,
      }))
      const next: UniverseDocument = {
        ...document,
        counters,
        spaces: document.spaces.concat({ ...copy, planets, routes, viewport: { ...source.viewport } }),
        activeSpaceId: copy.id,
      }
      return { runtime: withDocument(runtime, next, { planetId: null, routeId: null }), error: null }
    }
    case 'planet/add': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const counters = { ...document.counters }
      const planet = createPlanet({
        id: nextId(counters, 'planet'),
        agent: action.agent,
        name: action.name,
        role: action.role ?? null,
        sessionId: action.sessionId ?? null,
        x: action.x ?? space.planets.length * 40,
        y: action.y ?? space.planets.length * 40,
        goal: action.goal,
        nodeId: action.nodeId,
      })
      const next = replaceSpace(document, touch({ ...space, planets: space.planets.concat(planet) }, now))
      return {
        runtime: withDocument(runtime, { ...next, counters }, { planetId: planet.id, routeId: null }),
        error: null,
      }
    }
    case 'planet/update': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const index = space.planets.findIndex((planet) => planet.id === action.id)
      if (index < 0) return { runtime, error: '实例不存在' }
      const current = space.planets[index]!
      const patch = action.patch
      const updated: Planet = {
        id: current.id,
        agent: patch.agent ?? current.agent,
        name: patch.name !== undefined ? patch.name : current.name,
        role: patch.role !== undefined ? patch.role : current.role,
        sessionId: patch.sessionId !== undefined ? patch.sessionId : current.sessionId,
        x: patch.x !== undefined ? patch.x : current.x,
        y: patch.y !== undefined ? patch.y : current.y,
      }
      if (patch.goal !== undefined) updated.goal = patch.goal
      if (patch.nodeId !== undefined) updated.nodeId = patch.nodeId
      if (patch.model !== undefined) updated.model = patch.model
      if (patch.workingDirectory !== undefined) updated.workingDirectory = patch.workingDirectory
      const planets = space.planets.slice()
      planets[index] = updated
      const next = replaceSpace(document, touch({ ...space, planets }, now))
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'planet/move': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const index = space.planets.findIndex((planet) => planet.id === action.id)
      if (index < 0) return { runtime, error: '实例不存在' }
      const planets = space.planets.slice()
      const current = planets[index]!
      planets[index] = { ...current, x: action.x, y: action.y }
      const next = replaceSpace(document, touch({ ...space, planets }, now))
      // A drag reports every frame. Only the start of the drag becomes one
      // undo step, so the history stays readable.
      if (action.transient) return { runtime: { ...runtime, document: next }, error: null }
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'planet/layout': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const positions = new Map(action.positions.map((item) => [item.id, item]))
      const planets = space.planets.map((planet) => {
        const position = positions.get(planet.id)
        return position ? { ...planet, x: position.x, y: position.y } : planet
      })
      const next = replaceSpace(document, touch({ ...space, planets }, now))
      return { runtime: withDocument(runtime, next), error: null }
    }
    case 'history/checkpoint': {
      // Remember the state before a gesture, so one undo reverses the whole
      // gesture instead of a single frame.
      return {
        runtime: {
          ...runtime,
          past: runtime.past.concat(document),
          future: [],
        },
        error: null,
      }
    }
    case 'planet/copy': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const index = space.planets.findIndex((planet) => planet.id === action.id)
      if (index < 0) return { runtime, error: '实例不存在' }
      const counters = { ...document.counters }
      const current = space.planets[index]!
      // The copy is a new instance: it starts without a session.
      const copy = createPlanet({
        id: nextId(counters, 'planet'),
        agent: current.agent,
        name: current.name + ' · 副本',
        role: current.role,
        model: current.model,
        sessionId: null,
        goal: current.goal,
        x: current.x + 48,
        y: current.y + 48,
      })
      const planets = space.planets.slice()
      planets.splice(index + 1, 0, copy)
      const next = replaceSpace(document, touch({ ...space, planets }, now))
      return {
        runtime: withDocument(runtime, { ...next, counters }, { planetId: copy.id, routeId: null }),
        error: null,
      }
    }
    case 'planet/remove': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      if (!space.planets.some((planet) => planet.id === action.id))
        return { runtime, error: '实例不存在' }
      // Routes that touch the removed instance are dropped with it.
      const planets = space.planets.filter((planet) => planet.id !== action.id)
      const routes = space.routes.filter(
        (route) => route.sourcePlanetId !== action.id && route.targetPlanetId !== action.id,
      )
      const next = replaceSpace(document, touch({ ...space, planets, routes }, now))
      return {
        runtime: withDocument(
          runtime,
          next,
          runtime.selectedPlanetId === action.id ? { planetId: null } : undefined,
        ),
        error: null,
      }
    }
    case 'route/add': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      const counters = { ...document.counters }
      const route: UniverseRoute = createRoute({
        id: nextId(counters, 'route'),
        sourcePlanetId: action.source,
        targetPlanetId: action.target,
        kind: action.kind,
        label: action.label,
      })
      const issues = validateRoute(route, space, 'route')
      if (issues.length) return { runtime, error: issues[0]!.message }
      if (wouldCreateCycle(space, route)) return { runtime, error: '这条依赖会让执行关系形成循环' }
      const next = replaceSpace(
        document,
        touch({ ...space, routes: space.routes.concat(route) }, now),
      )
      return {
        runtime: withDocument(runtime, { ...next, counters }, { routeId: route.id, planetId: null }),
        error: null,
      }
    }
    case 'route/remove': {
      const space = findSpace(document, document.activeSpaceId)
      if (!space) return { runtime, error: '没有可用的空间' }
      if (!space.routes.some((route) => route.id === action.id))
        return { runtime, error: '连线不存在' }
      const routes = space.routes.filter((route) => route.id !== action.id)
      const next = replaceSpace(document, touch({ ...space, routes }, now))
      return {
        runtime: withDocument(runtime, next, runtime.selectedRouteId === action.id ? { routeId: null } : undefined),
        error: null,
      }
    }
    default:
      return { runtime, error: null }
  }
}

export type UniverseStore = {
  getState: () => UniverseRuntime
  dispatch: (action: UniverseAction) => ReduceResult
  subscribe: (listener: () => void) => () => void
}

// A tiny observable store. React binds it with useSyncExternalStore.
export function createUniverseStore(initial: UniverseDocument = emptyDocument()): UniverseStore {
  let runtime = createRuntime(initial)
  const listeners = new Set<() => void>()
  return {
    getState: () => runtime,
    dispatch: (action) => {
      const result = reduce(runtime, action)
      runtime = result.runtime
      for (const listener of listeners) listener()
      return result
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export function activeSpace(runtime: UniverseRuntime): Space | undefined {
  return findSpace(runtime.document, runtime.document.activeSpaceId)
}

export function planetById(runtime: UniverseRuntime, id: string | null): Planet | undefined {
  const space = activeSpace(runtime)
  if (!space || !id) return undefined
  return space.planets.find((planet) => planet.id === id)
}

export function routeById(runtime: UniverseRuntime, id: string | null): UniverseRoute | undefined {
  const space = activeSpace(runtime)
  if (!space || !id) return undefined
  return space.routes.find((route) => route.id === id)
}
