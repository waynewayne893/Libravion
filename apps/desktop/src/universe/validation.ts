// Validation of the Universe data structures.
//
// Every rule is checked before a change is committed, so a space can never
// hold a dangling route or a dependency cycle. The same code recovers a
// damaged stored document: unreadable parts are reported and dropped instead
// of taking the whole space down.

import {
  DEFAULT_VIEWPORT,
  LEGACY_ROUTE_KINDS,
  ROUTE_KINDS,
  UNIVERSE_VERSION,
  type Planet,
  type RouteKind,
  type Space,
  type UniverseDocument,
  type UniverseRoute,
} from './model.ts'

export type ValidationIssue = {
  path: string
  message: string
}

export function validatePlanet(planet: Planet, index: number, path: string): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!planet.id || typeof planet.id !== 'string')
    issues.push({ path: path + '.id', message: '实例标识缺失' })
  if (!planet.name || !planet.name.trim())
    issues.push({ path: path + '.name', message: '实例名称缺失' })
  if (!Number.isFinite(planet.x) || !Number.isFinite(planet.y))
    issues.push({ path: path + '.xy', message: '坐标不是有效数值' })
  if (planet.sessionId !== null && typeof planet.sessionId !== 'string')
    issues.push({ path: path + '.sessionId', message: '会话标识必须是字符串或空' })
  if (index < 0) issues.push({ path, message: '实例位置无效' })
  return issues
}

export function validateRoute(
  route: UniverseRoute,
  space: Space,
  path: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const ids = new Set(space.planets.map((planet) => planet.id))
  if (!route.id) issues.push({ path: path + '.id', message: '连线标识缺失' })
  if (!ROUTE_KINDS.includes(route.kind))
    issues.push({ path: path + '.kind', message: '未知的连线类型' })
  if (route.sourcePlanetId === route.targetPlanetId)
    issues.push({ path, message: '连线不能指向自身' })
  if (!ids.has(route.sourcePlanetId))
    issues.push({ path: path + '.sourcePlanetId', message: '来源实例不存在' })
  if (!ids.has(route.targetPlanetId))
    issues.push({ path: path + '.targetPlanetId', message: '目标实例不存在' })
  const duplicate = space.routes.some(
    (other) =>
      other.id !== route.id &&
      other.sourcePlanetId === route.sourcePlanetId &&
      other.targetPlanetId === route.targetPlanetId &&
      other.kind === route.kind,
  )
  if (duplicate) issues.push({ path, message: '同样的连线已经存在' })
  return issues
}

// Depth first search over the dependency edges. Returns the offending cycle
// or null, so a rejected change can explain itself.
export function dependencyCycle(space: Space): string[] | null {
  const adjacency = new Map<string, string[]>()
  for (const planet of space.planets) adjacency.set(planet.id, [])
  for (const route of space.routes) {
    if (route.kind !== 'dependency') continue
    const list = adjacency.get(route.sourcePlanetId)
    if (list) list.push(route.targetPlanetId)
  }
  const state = new Map<string, 'visiting' | 'done'>()
  const stack: string[] = []
  let cycle: string[] | null = null
  const walk = (id: string): string[] | null => {
    const current = state.get(id)
    if (current === 'done') return null
    if (current === 'visiting') {
      const start = stack.indexOf(id)
      return start >= 0 ? stack.slice(start).concat(id) : stack.concat(id)
    }
    state.set(id, 'visiting')
    stack.push(id)
    for (const next of adjacency.get(id) ?? []) {
      const found = walk(next)
      if (found) return found
    }
    stack.pop()
    state.set(id, 'done')
    return null
  }
  for (const planet of space.planets) {
    cycle = walk(planet.id)
    if (cycle) break
  }
  return cycle
}

export function validateSpace(space: Space): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!space.id) issues.push({ path: 'space.id', message: '空间标识缺失' })
  if (!space.name || !space.name.trim()) issues.push({ path: 'space.name', message: '空间名称缺失' })
  if (!Number.isFinite(space.viewport?.zoom) || space.viewport.zoom <= 0)
    issues.push({ path: 'space.viewport.zoom', message: '缩放比例必须是正数' })
  const seen = new Set<string>()
  space.planets.forEach((planet, index) => {
    if (seen.has(planet.id)) issues.push({ path: 'space.planets[' + index + '].id', message: '实例标识重复' })
    seen.add(planet.id)
    issues.push(...validatePlanet(planet, index, 'space.planets[' + index + ']'))
  })
  space.routes.forEach((route, index) => {
    issues.push(...validateRoute(route, space, 'space.routes[' + index + ']'))
  })
  const cycle = dependencyCycle(space)
  if (cycle) issues.push({ path: 'space.routes', message: '依赖连线形成了循环：' + cycle.join(' → ') })
  return issues
}

export function isValidSpace(space: Space): boolean {
  return validateSpace(space).length === 0
}

// A single dependency edge is refused when it would close a cycle.
export function wouldCreateCycle(space: Space, route: UniverseRoute): boolean {
  if (route.kind !== 'dependency') return false
  const probe: Space = { ...space, routes: space.routes.concat(route) }
  return dependencyCycle(probe) !== null
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function planetsOf(value: unknown, issues: ValidationIssue[], path: string): Planet[] {
  if (!Array.isArray(value)) {
    issues.push({ path, message: '实例列表不是数组' })
    return []
  }
  const planets: Planet[] = []
  value.forEach((entry, index) => {
    const item = entry as Partial<Planet> | null
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) {
      issues.push({ path: path + '[' + index + ']', message: '实例记录损坏，已忽略' })
      return
    }
    const agent = item.agent
    if (typeof agent !== 'string') {
      issues.push({ path: path + '[' + index + '].agent', message: '实例缺少 Agent 身份，已忽略' })
      return
    }
    const planet: Planet = {
      id: item.id,
      agent: agent as Planet['agent'],
      name: stringOr(item.name, agent),
      role: (item.role ?? null) as Planet['role'],
      sessionId: typeof item.sessionId === 'string' ? item.sessionId : null,
      x: numberOr(item.x, 0),
      y: numberOr(item.y, 0),
    }
    if (typeof item.goal === 'string' && item.goal.trim()) planet.goal = item.goal
    if (typeof item.nodeId === 'string') planet.nodeId = item.nodeId
    if (typeof item.model === 'string') planet.model = item.model
    if (typeof item.workingDirectory === 'string') planet.workingDirectory = item.workingDirectory
    planets.push(planet)
  })
  return planets
}

// Rebuilds a stored document. Unknown versions are refused, damaged spaces
// are repaired where possible and every repair is reported.
export function recoverDocument(raw: unknown): {
  document: UniverseDocument
  issues: ValidationIssue[]
} {
  const issues: ValidationIssue[] = []
  if (!raw || typeof raw !== 'object') {
    issues.push({ path: 'universe', message: '存储内容不是对象，已使用空空间集' })
    return { document: { version: UNIVERSE_VERSION, spaces: [], activeSpaceId: null, counters: { space: 0, planet: 0, route: 0 } }, issues }
  }
  const source = raw as Partial<UniverseDocument>
  const version = numberOr(source.version, 0)
  if (version > UNIVERSE_VERSION) {
    issues.push({ path: 'universe.version', message: '存储版本 ' + version + ' 高于当前支持的 ' + UNIVERSE_VERSION + '，未加载' })
    return { document: { version: UNIVERSE_VERSION, spaces: [], activeSpaceId: null, counters: { space: 0, planet: 0, route: 0 } }, issues }
  }
  if (version < UNIVERSE_VERSION)
    issues.push({ path: 'universe.version', message: '存储版本 ' + version + ' 已迁移到 ' + UNIVERSE_VERSION })
  const counters = {
    space: numberOr(source.counters?.space, 0),
    planet: numberOr(source.counters?.planet, 0),
    route: numberOr(source.counters?.route, 0),
  }
  const spaces: Space[] = []
  const rawSpaces = Array.isArray(source.spaces) ? source.spaces : []
  if (!Array.isArray(source.spaces)) issues.push({ path: 'universe.spaces', message: '空间列表不是数组，已忽略' })
  rawSpaces.forEach((entry, index) => {
    const item = entry as Partial<Space> | null
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) {
      issues.push({ path: 'universe.spaces[' + index + ']', message: '空间记录损坏，已忽略' })
      return
    }
    const planets = planetsOf(item.planets, issues, 'universe.spaces[' + index + '].planets')
    const known = new Set(planets.map((planet) => planet.id))
    const routes: UniverseRoute[] = []
    const rawRoutes = Array.isArray(item.routes) ? item.routes : []
    rawRoutes.forEach((routeEntry, routeIndex) => {
      const route = routeEntry as Partial<UniverseRoute> | null
      const path = 'universe.spaces[' + index + '].routes[' + routeIndex + ']'
      if (!route || typeof route !== 'object' || typeof route.id !== 'string' || !route.id) {
        issues.push({ path, message: '连线记录损坏，已忽略' })
        return
      }
      // A kind written by an earlier version is read as the kind it was.
      const kind = ROUTE_KINDS.includes(route.kind as RouteKind)
        ? (route.kind as RouteKind)
        : LEGACY_ROUTE_KINDS[route.kind as string]
      if (!kind) {
        issues.push({ path: path + '.kind', message: '未知的连线类型，已忽略' })
        return
      }
      if (
        typeof route.sourcePlanetId !== 'string' ||
        typeof route.targetPlanetId !== 'string' ||
        !known.has(route.sourcePlanetId) ||
        !known.has(route.targetPlanetId)
      ) {
        issues.push({ path, message: '连线指向不存在的实例，已忽略' })
        return
      }
      if (route.sourcePlanetId === route.targetPlanetId) {
        issues.push({ path, message: '连线不能指向自身，已忽略' })
        return
      }
      const restored: UniverseRoute = {
        id: route.id,
        sourcePlanetId: route.sourcePlanetId,
        targetPlanetId: route.targetPlanetId,
        kind,
      }
      if (typeof route.label === 'string' && route.label.trim()) restored.label = route.label
      routes.push(restored)
    })
    const space: Space = {
      id: item.id,
      projectId: typeof item.projectId === 'number' ? item.projectId : null,
      name: stringOr(item.name, '未命名空间'),
      planets,
      routes,
      viewport: {
        x: numberOr(item.viewport?.x, DEFAULT_VIEWPORT.x),
        y: numberOr(item.viewport?.y, DEFAULT_VIEWPORT.y),
        zoom: numberOr(item.viewport?.zoom, DEFAULT_VIEWPORT.zoom) || 1,
      },
      workflow:
        item.workflow && typeof item.workflow.projectId === 'number' && typeof item.workflow.flowId === 'number'
          ? { projectId: item.workflow.projectId, flowId: item.workflow.flowId }
          : null,
      version: numberOr(item.version, UNIVERSE_VERSION),
      createdAt: numberOr(item.createdAt, 0),
      updatedAt: numberOr(item.updatedAt, 0),
      archived: item.archived === true,
    }
    const cycle = dependencyCycle(space)
    if (cycle) {
      issues.push({ path: 'universe.spaces[' + index + '].routes', message: '依赖连线形成了循环，相关连线已忽略' })
      space.routes = space.routes.filter((route) => route.kind !== 'dependency')
    }
    spaces.push(space)
    counters.space = Math.max(counters.space, Number(item.id.split('-').pop()) || 0)
  })
  for (const space of spaces) {
    counters.planet = Math.max(
      counters.planet,
      ...space.planets.map((planet) => Number(planet.id.split('-').pop()) || 0),
      0,
    )
    counters.route = Math.max(
      counters.route,
      ...space.routes.map((route) => Number(route.id.split('-').pop()) || 0),
      0,
    )
  }
  const activeSpaceId =
    typeof source.activeSpaceId === 'string' && spaces.some((space) => space.id === source.activeSpaceId)
      ? source.activeSpaceId
      : (spaces[0]?.id ?? null)
  return { document: { version: UNIVERSE_VERSION, spaces, activeSpaceId, counters }, issues }
}
