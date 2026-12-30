// Constellation templates.
//
// A constellation is a reusable arrangement of instances and relations. It
// holds a shape, never a run: no state, no session, no account and no
// result. A template is saved, used to build a space, used to replace one,
// imported and exported.

import type { Agent, Role } from '../workflow/contract.ts'
import {
  createPlanet,
  createRoute,
  nextId,
  type Counters,
  type Planet,
  type RouteKind,
  type UniverseRoute,
} from './model.ts'

export const CONSTELLATION_KEY = 'libravion.universe.constellations'
// The format of the stored record and the version of a template are two
// different numbers: one describes the record, the other the shape.
export const CONSTELLATION_FORMAT = 1
export const CONSTELLATION_VERSION = 1

export type ConstellationPlanet = {
  // A key inside the template. It is not an identifier of the space.
  key: string
  agent: Agent
  name: string
  role: Role | null
  goal: string
  x: number
  y: number
}

export type ConstellationRoute = {
  key: string
  sourceKey: string
  targetKey: string
  kind: RouteKind
  label: string
}

export type ConstellationTemplate = {
  id: string
  name: string
  description: string
  version: number
  planets: ConstellationPlanet[]
  routes: ConstellationRoute[]
  // A template that came with the product is not stored and not editable.
  builtin: boolean
}

export type ConstellationStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

const ROUTE_KINDS: readonly RouteKind[] = ['dependency', 'handoff', 'reference']

// The templates that come with the product. They are shapes only.
export function builtinConstellations(): ConstellationTemplate[] {
  return [
    {
      id: 'constellation-delivery',
      name: '软件交付链',
      description: '规划、实现、复核、整合：一条带依赖的交付链。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      planets: [
        { key: 'p1', agent: 'codex', name: '架构规划', role: 'planner', goal: '产出接口与数据结构方案', x: 40, y: 160 },
        { key: 'p2', agent: 'codex', name: '实现执行', role: 'executor', goal: '按方案实现并通过测试', x: 320, y: 40 },
        { key: 'p3', agent: 'antigravity', name: '设计复核', role: 'auditor', goal: '复核一致性并给出修订意见', x: 320, y: 280 },
        { key: 'p4', agent: 'minimax-code', name: '文档整合', role: 'integrator', goal: '汇总为交付说明', x: 600, y: 160 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'dependency', label: '任务依赖' },
        { key: 'r3', sourceKey: 'p3', targetKey: 'p4', kind: 'handoff', label: '上下文交接' },
      ],
    },
    {
      id: 'constellation-review',
      name: '双人复核',
      description: '一位执行者与一位复核者：一条依赖加一条交接。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      planets: [
        { key: 'p1', agent: 'codex', name: '实现执行', role: 'executor', goal: '完成实现并自测', x: 80, y: 120 },
        { key: 'p2', agent: 'antigravity', name: '设计复核', role: 'auditor', goal: '复核并给出修订意见', x: 400, y: 120 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
      ],
    },
    {
      id: 'constellation-research',
      name: '研究与落地',
      description: '调研、推演与落地：依赖加成果引用。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      planets: [
        { key: 'p1', agent: 'codex', name: '方案推演', role: 'planner', goal: '比较方案并给出结论', x: 60, y: 60 },
        { key: 'p2', agent: 'deepseek-harness', name: '调研取证', role: 'coordinator', goal: '收集证据与出处', x: 60, y: 280 },
        { key: 'p3', agent: 'codex', name: '落地实现', role: 'executor', goal: '把结论变成代码', x: 400, y: 160 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p3', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'reference', label: '成果引用' },
      ],
    },
  ]
}

// The shape of a space becomes a template. The identifiers of the space stay
// in the space: a template only knows the relation between its own parts.
export function constellationFromSpace(
  space: { name: string; planets: Planet[]; routes: UniverseRoute[] },
  id: string,
  description = '',
): ConstellationTemplate {
  const keys = new Map<string, string>()
  const planets = space.planets.map((planet, index) => {
    const key = 'p' + (index + 1)
    keys.set(planet.id, key)
    return {
      key,
      agent: planet.agent,
      name: planet.name,
      role: planet.role ?? null,
      goal: planet.goal ?? '',
      x: planet.x,
      y: planet.y,
    }
  })
  const routes = space.routes
    .filter((route) => keys.has(route.sourcePlanetId) && keys.has(route.targetPlanetId))
    .map((route, index) => ({
      key: 'r' + (index + 1),
      sourceKey: keys.get(route.sourcePlanetId)!,
      targetKey: keys.get(route.targetPlanetId)!,
      kind: route.kind,
      label: route.label ?? '',
    }))
  return {
    id,
    name: space.name,
    description,
    version: CONSTELLATION_VERSION,
    planets,
    routes,
    builtin: false,
  }
}

// The instances and the routes of a template, with the identifiers of a new
// space.
export function constellationToSpace(
  template: ConstellationTemplate,
  counters: Counters,
): { planets: Planet[]; routes: UniverseRoute[] } {
  const ids = new Map<string, string>()
  const planets = template.planets.map((shape) => {
    const id = nextId(counters, 'planet')
    ids.set(shape.key, id)
    return createPlanet({
      id,
      agent: shape.agent,
      name: shape.name,
      role: shape.role,
      goal: shape.goal,
      x: shape.x,
      y: shape.y,
    })
  })
  const routes = template.routes
    .filter((route) => ids.has(route.sourceKey) && ids.has(route.targetKey))
    .map((route) =>
      createRoute({
        id: nextId(counters, 'route'),
        sourcePlanetId: ids.get(route.sourceKey)!,
        targetPlanetId: ids.get(route.targetKey)!,
        kind: route.kind,
        label: route.label,
      }),
    )
  return { planets, routes }
}

// The import of a template. A record that is not a template is refused with a
// reason; a shape that carries an unknown type is repaired where it can be.
export function parseConstellation(raw: unknown): {
  template: ConstellationTemplate | null
  issues: string[]
} {
  const issues: string[] = []
  if (!raw || typeof raw !== 'object') {
    return { template: null, issues: ['模板内容不是对象，无法导入。'] }
  }
  const source = raw as Partial<ConstellationTemplate>
  if (typeof source.name !== 'string' || !source.name.trim()) {
    return { template: null, issues: ['模板缺少名称，无法导入。'] }
  }
  const version = typeof source.version === 'number' ? source.version : CONSTELLATION_VERSION
  if (version > CONSTELLATION_VERSION) {
    return {
      template: null,
      issues: ['模板版本 ' + version + ' 高于当前支持的 ' + CONSTELLATION_VERSION + '，未导入。'],
    }
  }
  const rawPlanets = Array.isArray(source.planets) ? source.planets : []
  const planets: ConstellationPlanet[] = []
  rawPlanets.forEach((entry, index) => {
    const item = entry as Partial<ConstellationPlanet> | null
    if (!item || typeof item !== 'object' || typeof item.key !== 'string' || !item.key) {
      issues.push('模板中的第 ' + (index + 1) + ' 个实例已损坏，已忽略。')
      return
    }
    if (typeof item.agent !== 'string') {
      issues.push('模板中的实例缺少 Agent 身份，已忽略。')
      return
    }
    planets.push({
      key: item.key,
      agent: item.agent as Agent,
      name: typeof item.name === 'string' && item.name.trim() ? item.name : (item.agent as Agent),
      role: (item.role ?? null) as Role | null,
      goal: typeof item.goal === 'string' ? item.goal : '',
      x: typeof item.x === 'number' && Number.isFinite(item.x) ? item.x : 0,
      y: typeof item.y === 'number' && Number.isFinite(item.y) ? item.y : 0,
    })
  })
  const known = new Set(planets.map((planet) => planet.key))
  const rawRoutes = Array.isArray(source.routes) ? source.routes : []
  const routes: ConstellationRoute[] = []
  rawRoutes.forEach((entry, index) => {
    const item = entry as Partial<ConstellationRoute> | null
    if (!item || typeof item !== 'object' || typeof item.key !== 'string' || !item.key) {
      issues.push('模板中的第 ' + (index + 1) + ' 条连线已损坏，已忽略。')
      return
    }
    if (!ROUTE_KINDS.includes(item.kind as RouteKind)) {
      issues.push('模板中的连线类型未知，已忽略。')
      return
    }
    if (
      typeof item.sourceKey !== 'string' ||
      typeof item.targetKey !== 'string' ||
      !known.has(item.sourceKey) ||
      !known.has(item.targetKey)
    ) {
      issues.push('模板中的连线指向不存在的实例，已忽略。')
      return
    }
    if (item.sourceKey === item.targetKey) {
      issues.push('模板中的连线指向自身，已忽略。')
      return
    }
    routes.push({
      key: item.key,
      sourceKey: item.sourceKey,
      targetKey: item.targetKey,
      kind: item.kind as RouteKind,
      label: typeof item.label === 'string' ? item.label : '',
    })
  })
  return {
    template: {
      id: typeof source.id === 'string' && source.id ? source.id : 'imported-' + Date.now(),
      name: source.name.trim(),
      description: typeof source.description === 'string' ? source.description : '',
      version: CONSTELLATION_VERSION,
      planets,
      routes,
      builtin: false,
    },
    issues,
  }
}

export function serializeConstellation(template: ConstellationTemplate): string {
  return JSON.stringify(
    {
      format: CONSTELLATION_FORMAT,
      version: template.version,
      id: template.id,
      name: template.name,
      description: template.description,
      planets: template.planets,
      routes: template.routes,
    },
    null,
    2,
  )
}

// The saved templates of the local store. A record that cannot be read is an
// empty list with a reason, never a guess.
export function loadConstellations(storage: ConstellationStorage | null | undefined): {
  templates: ConstellationTemplate[]
  issues: string[]
} {
  if (!storage) return { templates: [], issues: [] }
  let raw: string | null = null
  try {
    raw = storage.getItem(CONSTELLATION_KEY)
  } catch {
    return { templates: [], issues: ['无法读取本地模板存储。'] }
  }
  if (!raw) return { templates: [], issues: [] }
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { templates: [], issues: ['本地模板内容无法解析，已忽略。'] }
  }
  const record = parsed as { format?: number; templates?: unknown[] }
  if (typeof record.format === 'number' && record.format > CONSTELLATION_FORMAT) {
    return { templates: [], issues: ['本地模板格式高于当前支持，未加载。'] }
  }
  const list = Array.isArray(record.templates) ? record.templates : []
  const templates: ConstellationTemplate[] = []
  const issues: string[] = []
  for (const entry of list) {
    const parsedTemplate = parseConstellation(entry)
    if (!parsedTemplate.template) {
      issues.push(...parsedTemplate.issues)
      continue
    }
    issues.push(...parsedTemplate.issues)
    templates.push(parsedTemplate.template)
  }
  return { templates, issues }
}

export function saveConstellations(
  storage: ConstellationStorage | null | undefined,
  templates: ConstellationTemplate[],
): { ok: boolean; error: string | null } {
  if (!storage) return { ok: false, error: '没有可用的本地存储' }
  try {
    storage.setItem(
      CONSTELLATION_KEY,
      JSON.stringify({
        format: CONSTELLATION_FORMAT,
        savedAt: Date.now(),
        templates: templates.filter((template) => !template.builtin),
      }),
    )
    return { ok: true, error: null }
  } catch (error) {
    return {
      ok: false,
      error: '本地保存失败：' + (error instanceof Error ? error.message : String(error)),
    }
  }
}
