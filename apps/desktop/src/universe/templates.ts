// Constellation templates.
//
// A constellation is a reusable arrangement of instances and relations. It
// holds a shape, never a run: no state, no session, no account and no
// result. A template is saved, used to build a space, used to replace one,
// imported and exported.

import { agents, roleNames, type Agent, type Requirement, type Role } from '../workflow/contract.ts'
import { isCollaboration, type CollaborationTemplate } from '../workflow/collaboration.ts'
import { productForDisplay } from '../productAgents.ts'
import {
  createPlanet,
  createRoute,
  nextId,
  ROUTE_KINDS,
  type Counters,
  type Planet,
  type RouteKind,
  type UniverseRoute,
} from './model.ts'

export const CONSTELLATION_KEY = 'libravion.universe.constellations'
// The format of the stored record and the version of a template are two
// different numbers: one describes the record, the other the shape.
export const CONSTELLATION_FORMAT = 1
export const CONSTELLATION_VERSION = 1 // layout
export const COLLABORATION_VERSION = 2
export const MAX_TEMPLATE_TEXT = 128 * 1024

export type ConstellationPlanet = {
  // A key inside the template. It is not an identifier of the space.
  key: string
  agent: Agent
  name: string
  role: Role | null
  // The model the instance runs on. A template may replace it.
  model: string
  goal: string
  // What the host declared the instance must deliver. Missing means the
  // host did not declare it: the view says so and writes no default.
  acceptance?: string
  // The agent the host named as the backup of this instance. Missing means
  // the host did not name one.
  fallback?: Agent | null
  // The complexity, the model preference and the model a human marked.
  // Missing means the host did not declare it.
  energy?: Requirement
  x: number
  y: number
}

// The requirement a host declared for an instance. A malformed record is
// not a requirement: it is read as no requirement at all, and the view
// then says the host declared none.
const COMPLEXITIES: Requirement['complexity'][] = ['routine', 'standard', 'complex']
const PREFERENCES: Requirement['preference'][] = ['balanced', 'planning', 'economy']

function parseRequirement(raw: unknown): Requirement | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as { complexity?: unknown; preference?: unknown; candidate?: unknown }
  if (typeof item.complexity !== 'string' ||
      !COMPLEXITIES.includes(item.complexity as Requirement['complexity'])) return null
  if (typeof item.preference !== 'string' ||
      !PREFERENCES.includes(item.preference as Requirement['preference'])) return null
  const requirement: Requirement = {
    complexity: item.complexity as Requirement['complexity'],
    preference: item.preference as Requirement['preference'],
  }
  if (item.candidate && typeof item.candidate === 'object') {
    const candidate = item.candidate as { agent?: unknown; model?: unknown }
    if (typeof candidate.agent === 'string' &&
        agents.includes(productForDisplay(candidate.agent) as Agent) &&
        typeof candidate.model === 'string') {
      requirement.candidate = {
        agent: productForDisplay(candidate.agent) as Agent,
        model: candidate.model,
      }
    }
  }
  return requirement
}

export type ConstellationRoute = {
  key: string
  sourceKey: string
  targetKey: string
  kind: RouteKind
  label: string
}

export type ConstellationTemplate = {
  collaboration?: CollaborationTemplate['collaboration']
  id: string
  name: string
  description: string
  version: number
  planets: ConstellationPlanet[]
  routes: ConstellationRoute[]
  // The goal of the plan, as the proposer stated it. Absent means the
  // host did not state one.
  goal?: string
  // Why this shape was proposed. It comes from the agent that suggested the
  // constellation and stays with the template as a note.
  rationale: string
  // A template that came with the product is not stored and not editable.
  builtin: boolean
}

export type ConstellationStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

// The templates that come with the product. They are shapes only.
export function builtinConstellations(): ConstellationTemplate[] {
  return [
    {
      id: 'constellation-delivery',
      name: '软件交付链',
      description: '规划、实现、复核、整合：一条带依赖的交付链。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'codex', name: '架构规划', role: 'planner', model: '', goal: '产出接口与数据结构方案', x: 40, y: 160 },
        { key: 'p2', agent: 'codex', name: '实现执行', role: 'executor', model: '', goal: '按方案实现并通过测试', x: 320, y: 40 },
        { key: 'p3', agent: 'antigravity', name: '设计复核', role: 'auditor', model: '', goal: '复核一致性并给出修订意见', x: 320, y: 280 },
        { key: 'p4', agent: 'minimax-code', name: '文档整合', role: 'integrator', model: '', goal: '汇总为交付说明', x: 600, y: 160 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'delegation', label: '任务委派' },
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
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'codex', name: '实现执行', role: 'executor', model: '', goal: '完成实现并自测', x: 80, y: 120 },
        { key: 'p2', agent: 'antigravity', name: '设计复核', role: 'auditor', model: '', goal: '复核并给出修订意见', x: 400, y: 120 },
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
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'codex', name: '方案推演', role: 'planner', model: '', goal: '比较方案并给出结论', x: 60, y: 60 },
        { key: 'p2', agent: 'deepseek-harness', name: '调研取证', role: 'coordinator', model: '', goal: '收集证据与出处', x: 60, y: 280 },
        { key: 'p3', agent: 'codex', name: '落地实现', role: 'executor', model: '', goal: '把结论变成代码', x: 400, y: 160 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p3', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'delivery', label: '成果传递' },
      ],
    },
    {
      id: 'constellation-finance',
      name: '金融研究',
      description: '数据采集、财务建模、风险复核与结论：一条带复核的链路。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'codex', name: '数据采集', role: 'coordinator', model: '', goal: '整理口径一致的市场与财务数据', x: 40, y: 120 },
        { key: 'p2', agent: 'codex', name: '财务建模', role: 'executor', model: '', goal: '搭建估值模型并跑出敏感度', x: 320, y: 40 },
        { key: 'p3', agent: 'antigravity', name: '风险复核', role: 'auditor', model: '', goal: '复核假设、敏感度与口径', x: 320, y: 280 },
        { key: 'p4', agent: 'minimax-code', name: '结论报告', role: 'integrator', model: '', goal: '汇总为可复核的研究结论', x: 600, y: 160 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'delivery', label: '成果传递' },
        { key: 'r3', sourceKey: 'p3', targetKey: 'p4', kind: 'handoff', label: '上下文交接' },
      ],
    },
    {
      id: 'constellation-math',
      name: '数学研究',
      description: '形式化、证明、反例与复核：一条带并行验证的推导链。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'codex', name: '命题形式化', role: 'planner', model: '', goal: '把问题写成可证伪的命题', x: 40, y: 120 },
        { key: 'p2', agent: 'codex', name: '证明尝试', role: 'executor', model: '', goal: '给出完整推导与每一步依据', x: 320, y: 40 },
        { key: 'p3', agent: 'deepseek-harness', name: '反例搜索', role: 'auditor', model: '', goal: '寻找反例与边界情形', x: 320, y: 260 },
        { key: 'p4', agent: 'antigravity', name: '结论复核', role: 'auditor', model: '', goal: '独立复核推导是否成立', x: 600, y: 150 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'parallel', label: '并行执行' },
        { key: 'r3', sourceKey: 'p3', targetKey: 'p4', kind: 'branch', label: '条件分支' },
      ],
    },
    {
      id: 'constellation-academic',
      name: '学术研究',
      description: '文献综述、研究设计、数据分析与写作：一条带人工确认的链路。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'deepseek-harness', name: '文献综述', role: 'coordinator', model: '', goal: '整理已有工作与争议点', x: 40, y: 120 },
        { key: 'p2', agent: 'codex', name: '研究设计', role: 'planner', model: '', goal: '确定方法、变量与检验方式', x: 320, y: 40 },
        { key: 'p3', agent: 'codex', name: '数据分析', role: 'executor', model: '', goal: '按设计跑出可复现的结果', x: 320, y: 260 },
        { key: 'p4', agent: 'minimax-code', name: '论文写作', role: 'integrator', model: '', goal: '写成可投稿的稿件', x: 600, y: 150 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'handoff', label: '上下文交接' },
        { key: 'r3', sourceKey: 'p3', targetKey: 'p4', kind: 'gate', label: '等待人工确认' },
      ],
    },
    {
      id: 'constellation-content',
      name: '内容创作',
      description: '选题、素材、撰写与校对：素材与校对并行，成稿前等一次确认。',
      version: CONSTELLATION_VERSION,
      builtin: true,
      rationale: '内置形状：按该场景的常见分工预置，可以替换其中的实例与角色。',
      planets: [
        { key: 'p1', agent: 'codex', name: '选题策划', role: 'planner', model: '', goal: '定下角度、读者与结构', x: 40, y: 120 },
        { key: 'p2', agent: 'deepseek-harness', name: '素材准备', role: 'coordinator', model: '', goal: '收集事实、案例与出处', x: 320, y: 20 },
        { key: 'p3', agent: 'antigravity', name: '事实校对', role: 'auditor', model: '', goal: '核对事实、引用与一致性', x: 320, y: 260 },
        { key: 'p4', agent: 'minimax-code', name: '撰写发布', role: 'executor', model: '', goal: '成稿并整理发布清单', x: 600, y: 140 },
      ],
      routes: [
        { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
        { key: 'r2', sourceKey: 'p1', targetKey: 'p3', kind: 'parallel', label: '并行执行' },
        { key: 'r3', sourceKey: 'p2', targetKey: 'p4', kind: 'delivery', label: '成果传递' },
        { key: 'r4', sourceKey: 'p3', targetKey: 'p4', kind: 'gate', label: '等待人工确认' },
        { key: 'r5', sourceKey: 'p2', targetKey: 'p3', kind: 'branch', label: '条件分支' },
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
      model: planet.model ?? '',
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
    rationale: '',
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
      model: shape.model,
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
let localCounter = 0
export function localTemplateId() {
  return 'constellation-' + Date.now() + '-' + (++localCounter)
}

// Keep local display metadata separate from the closed v2 wire record.
// A role is never rendered as a real product until a user assigns it.
export function collaborationCard(doc: CollaborationTemplate, id = localTemplateId()): ConstellationTemplate {
  if (!isCollaboration(doc)) throw new Error('协作结构无效。')
  const { steps } = doc.collaboration
  return { id, version:2, builtin:false, name:'协作星座 · ' + steps.length + ' 步', description:'',
    planets:[], routes:[], rationale:'', collaboration:doc.collaboration }
}

export function collaborationWire(card: ConstellationTemplate): CollaborationTemplate {
  const doc = { format:1, version:card.version, collaboration:card.collaboration }
  if (!isCollaboration(doc)) throw new Error('无法核对这份协作结构。')
  return doc
}

// Legacy layouts can contain private free-form fields. Only project-local
// storage retains those labels. Neither public direction accepts them.
function portableLayout(t: ConstellationTemplate): ConstellationTemplate {
  const keys = new Map<string,string>()
  const coordinate = (value:number) => Number.isFinite(value) ? Math.max(-100000,Math.min(100000,Math.round(value))) : 0
  const planets: ConstellationPlanet[] = []
  for (const p of t.planets) {
    const agent = productForDisplay(p.agent) as Agent
    if (!agents.includes(agent) || keys.has(p.key)) continue
    const key = 'p' + (planets.length+1)
    keys.set(p.key,key)
    const role = p.role && typeof p.role === 'string' && Object.hasOwn(roleNames,p.role) ? p.role : null
    planets.push({ key, agent, role, name:(role ? roleNames[role] : '实例') + ' ' + (planets.length+1),
      goal:'', model:'', x:coordinate(p.x), y:coordinate(p.y) })
  }
  const routes: ConstellationRoute[] = []
  for (const r of t.routes) {
    const sourceKey=keys.get(r.sourceKey), targetKey=keys.get(r.targetKey)
    if (!sourceKey || !targetKey || sourceKey===targetKey || !ROUTE_KINDS.includes(r.kind)) continue
    routes.push({key:'r'+(routes.length+1),sourceKey,targetKey,kind:r.kind,label:''})
  }
  return { id:'layout',name:'空间',description:'',rationale:'',version:1,builtin:false,planets,routes }
}

export function parseConstellation(raw: unknown, origin:'public'|'local'|'proposal' = 'public'): {
  template: ConstellationTemplate | null
  issues: string[]
} {
  const issues: string[] = []
  if (!raw || typeof raw !== 'object') {
    return { template: null, issues: ['模板内容不是对象，无法导入。'] }
  }
  const source = raw as Partial<ConstellationTemplate>
  if (source.version === COLLABORATION_VERSION || Object.hasOwn(raw,'collaboration')) {
    if (origin === 'proposal' || !isCollaboration(raw))
      return { template:null, issues:['协作模板包含额外字段、无效关系、未知任务或不允许的权限，未导入。'] }
    return { template:collaborationCard(raw), issues:[] }
  }
  if (typeof source.name !== 'string' || !source.name.trim()) {
    return { template: null, issues: ['模板缺少名称，无法导入。'] }
  }
  const version = typeof source.version === 'number' ? source.version : CONSTELLATION_VERSION
  if (version > COLLABORATION_VERSION) {
    return {
      template: null,
      issues: ['模板版本 ' + version + ' 高于当前支持的 ' + COLLABORATION_VERSION + '，未导入。'],
    }
  }
  if ((source.version !== undefined && source.version !== 1) ||
      ('format' in source && source.format !== CONSTELLATION_FORMAT)) return {template:null,issues:['布局模板版本无效，未导入。']}
  const rawPlanets = Array.isArray(source.planets) ? source.planets : []
  if (rawPlanets.length > 512 || (Array.isArray(source.routes) && source.routes.length > 4096))
    return { template:null, issues:['模板规模超出支持范围，未导入。'] }
  const planets: ConstellationPlanet[] = []
  rawPlanets.forEach((entry, index) => {
    const item = entry as Partial<ConstellationPlanet> | null
    if (!item || typeof item !== 'object' || typeof item.key !== 'string' || !item.key) {
      issues.push('模板中的第 ' + (index + 1) + ' 个实例已损坏，已忽略。')
      return
    }
    if (typeof item.agent !== 'string' || !agents.includes(productForDisplay(item.agent) as Agent) ||
        planets.some(p=>p.key === item.key)) {
      issues.push('模板中的实例身份未知或重复，已忽略。')
      return
    }
    const energy = parseRequirement(item.energy)
    planets.push({
      key: item.key,
      agent: productForDisplay(item.agent) as Agent,
      name: typeof item.name === 'string' && item.name.trim() ? item.name : (item.agent as Agent),
      role: typeof item.role === 'string' && Object.hasOwn(roleNames,item.role) ? item.role : null,
      model: typeof item.model === 'string' ? item.model : '',
      goal: typeof item.goal === 'string' ? item.goal : '',
      // What the host declared. A field it did not declare stays absent.
      ...(typeof item.acceptance === 'string' && item.acceptance.trim()
        ? { acceptance: item.acceptance.trim() }
        : {}),
      // A backup the host named, or an explicit "no backup". Absent means
      // the host said nothing about it.
      ...(item.fallback === null
        ? { fallback: null }
        : typeof item.fallback === 'string' && agents.includes(productForDisplay(item.fallback) as Agent)
        ? { fallback: productForDisplay(item.fallback) as Agent }
        : {}),
      ...(energy ? { energy } : {}),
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
  const template:ConstellationTemplate = {
    id: typeof source.id === 'string' && source.id ? source.id : localTemplateId(),
    name: source.name.trim(),
    description: typeof source.description === 'string' ? source.description : '',
    version: CONSTELLATION_VERSION,
    planets, routes,
    goal: typeof source.goal === 'string' ? source.goal : '',
    rationale: typeof source.rationale === 'string' ? source.rationale : '',
    builtin: false,
  }
  if (origin !== 'public') return { template, issues }
  return { template: { ...portableLayout(template), id:localTemplateId() }, issues }
}

// A proposal is what an agent suggests: a plan the human still has to accept.
// It is never applied directly. The human reads it, edits it and confirms it,
// and only then does it become a template like any other.
export type ConstellationProposal = {
  name: string
  description: string
  // The goal of the plan, as the proposer states it.
  goal: string
  // Why the agent proposes this arrangement.
  rationale: string
  planets: ConstellationPlanet[]
  routes: ConstellationRoute[]
}

// Reads a proposal. The shape is checked with the same rules as a template,
// so a broken proposal is repaired where it can be and reported where it
// cannot.
export function parseConstellationProposal(raw: unknown): {
  proposal: ConstellationProposal | null
  issues: string[]
} {
  if (!raw || typeof raw !== 'object') {
    return { proposal: null, issues: ['方案内容不是对象，无法读取。'] }
  }
  const source = raw as Partial<ConstellationProposal> & { goal?: unknown }
  const goal = typeof source.goal === 'string' ? source.goal.trim() : ''
  const name =
    typeof source.name === 'string' && source.name.trim()
      ? source.name.trim()
      : goal
        ? '针对「' + goal + '」的方案'
        : ''
  if (!name) {
    return { proposal: null, issues: ['方案缺少名称与目标，无法读取。'] }
  }
  const parsed = parseConstellation({ ...source, name }, 'proposal')
  if (!parsed.template) return { proposal: null, issues: parsed.issues }
  return {
    proposal: {
      name: parsed.template.name,
      description: parsed.template.description,
      goal,
      rationale: typeof source.rationale === 'string' ? source.rationale : '',
      planets: parsed.template.planets,
      routes: parsed.template.routes,
    },
    issues: parsed.issues,
  }
}

// The confirmed proposal becomes an ordinary template. It is a shape like
// any other: no state, no session, no account.
export function proposalToTemplate(
  proposal: ConstellationProposal,
  id: string,
): ConstellationTemplate {
  return {
    id,
    name: proposal.name.trim() || '未命名方案',
    description: proposal.description.trim(),
    version: CONSTELLATION_VERSION,
    planets: proposal.planets,
    routes: proposal.routes,
    goal: proposal.goal,
    rationale: proposal.rationale.trim(),
    builtin: false,
  }
}

export function serializeConstellation(template: ConstellationTemplate): string {
  if (template.version === COLLABORATION_VERSION || template.collaboration)
    return JSON.stringify(collaborationWire(template), null, 2)
  if (template.version !== CONSTELLATION_VERSION) throw new Error('未知布局版本。')
  const shape = portableLayout(template)
  return JSON.stringify({ format:CONSTELLATION_FORMAT, version:1, name:shape.name,
    planets:shape.planets, routes:shape.routes },null,2)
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
  if (!parsed || typeof parsed !== 'object') return { templates:[], issues:['本地模板记录已损坏。'] }
  const record = parsed as { format?: number; templates?: unknown[] }
  if (typeof record.format === 'number' && record.format > CONSTELLATION_FORMAT) {
    return { templates: [], issues: ['本地模板格式高于当前支持，未加载。'] }
  }
  const list = Array.isArray(record.templates) ? record.templates : []
  const templates: ConstellationTemplate[] = []
  const issues: string[] = []
  for (const entry of list) {
    const parsedTemplate = parseConstellation(entry,'local')
    if (!parsedTemplate.template) {
      issues.push(...parsedTemplate.issues)
      continue
    }
    issues.push(...parsedTemplate.issues)
    if (templates.some(t=>t.id===parsedTemplate.template!.id)) parsedTemplate.template.id=localTemplateId()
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
        templates: templates.filter((template) => !template.builtin).map(t => {
          if (t.version === COLLABORATION_VERSION || t.collaboration) return collaborationWire(t)
          const shape = parseConstellation(t, 'local')
          if (!shape.template || shape.issues.length) throw new Error('布局字段无法核对。')
          return shape.template
        }),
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
