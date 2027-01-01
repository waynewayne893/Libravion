// A drawing supplies a plan for review. It has no task, session or
// project identity. Only the fields below can enter the new draft.
import { conversationText } from '../conversationText.ts'
import { roleNames, type Role } from './contract.ts'
import { collaborationPlan, type Step } from './collaboration.ts'
import { lengthOf, limits } from './model.ts'

export type ProposedLayout = {
  goal?: string
  planets: readonly {
    key: string; name: string; role: Role | null; goal: string; acceptance?: string
  }[]
  routes: readonly { key: string; sourceKey: string; targetKey: string; kind: string }[]
}
export type LayoutReview = {
  // Fresh project goal, and the unmodified issue list from C's parser.
  goal: string
  issues: readonly string[]
  parallel?: number
}

function checkedText(text: string | undefined, limit: number, message: string): string {
  if (typeof text !== 'string' || !text.trim() || lengthOf(text) > limit || conversationText(text) !== text)
    throw message
  return text.trim()
}

function reaches(steps: Step[], target: number, source: number) {
  const parents = new Set(steps[target]!.dependsOn)
  for (const i of parents) {
    if (source === i) return true
    for (const j of steps[i]!.dependsOn) parents.add(j)
  }
  return false
}

// Take a primitive copy before the first IPC read. The caller must discard
// the result if the visible project or proposal changed during the read.
export function prepareLayout(layout: ProposedLayout, review: LayoutReview) {
  if (!Array.isArray(review?.issues) || review.issues.length)
    throw '请先修正方案读取时报告的问题，重新核对完整布局。'
  const goal = checkedText(review.goal,limits.goal,'请填写并核对本项目的新目标，最多 2000 字。')
  const parallel = review.parallel === undefined ? 1 : review.parallel
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > 4) throw '请选择 1 到 4 的并发上限。'
  if (!Array.isArray(layout?.planets) || !Array.isArray(layout.routes) || !layout.planets.length ||
      layout.planets.length >= limits.nodes || layout.routes.length > limits.nodes ** 2)
    throw '请保留至少一个任务，并为人工交接和最终审批留出节点。'

  const keys = new Map<string,number>()
  const steps: Step[] = []
  const tasks: Array<{ title:string; goal:string; acceptance:string }> = []
  for (const p of layout.planets) {
    const label = '任务 ' + (steps.length + 1)
    if (!p || typeof p.key !== 'string' || !p.key.trim() || keys.has(p.key))
      throw label + ' 的布局编号为空或重复。'
    if (typeof p.role !== 'string' || !Object.hasOwn(roleNames,p.role))
      throw label + ' 需要先指定角色。'
    keys.set(p.key,steps.length)
    tasks.push({
      title:checkedText(p.name,limits.name,label + ' 需要名称，最多 80 字。'),
      goal:checkedText(p.goal,limits.goal,label + ' 需要目标，最多 2000 字。'),
      acceptance:checkedText(p.acceptance,limits.acceptance,label + ' 需要明确验收标准，最多 1000 字。'),
    })
    steps.push({ task:{kind:'agent',role:p.role,needs:p.role === 'auditor' ? 'freshText' : 'plainText'}, dependsOn:[] })
  }

  const ids = new Set<string>(), edges = new Set<string>()
  const simultaneous: [number,number][] = []
  for (const r of layout.routes) {
    if (!r || typeof r.key !== 'string' || !r.key.trim() || ids.has(r.key)) throw '请检查连线编号，不能留空或重复。'
    ids.add(r.key)
    const from = keys.get(r.sourceKey), to = keys.get(r.targetKey)
    if (from === undefined || to === undefined || from === to) throw '请移除指向自身或缺少端点的连线。'
    if (!['gate','dependency','handoff','delivery','parallel'].includes(r.kind))
      throw '分支、委派或未知连线无法直接转成协作步骤。请手动规划这些决定。'
    const edge = r.kind === 'parallel' ? [Math.min(from,to),Math.max(from,to)] : [from,to,r.kind]
    const key = JSON.stringify(edge)
    if (edges.has(key)) throw '方案里有重复连线，请先核对。'
    edges.add(key)
    if (r.kind === 'parallel') {
      simultaneous.push([from,to])
      continue
    }
    // An order constraint carries no original answer. Each data edge
    // gets its own selection even when a source has several recipients.
    const handoff = r.kind === 'handoff' || r.kind === 'delivery'
    steps[to]!.dependsOn.push(steps.length)
    steps.push({ task:handoff ? {kind:'human',purpose:'handoff'} : {kind:'approval'}, dependsOn:[from] })
    if (steps.length >= limits.nodes) throw '添加人工步骤和最终审批后超过 32 个节点，请拆分。'
  }
  for (const [a,b] of simultaneous) {
    if (parallel < 2 || reaches(steps,a,b) || reaches(steps,b,a))
      throw '并行任务不能相互依赖。请核对依赖并明确选择至少 2 的并发上限。'
  }
  steps.push({task:{kind:'approval'}, dependsOn:tasks.map((_,i) => i)})
  const template = collaborationPlan(steps,parallel)
  return { template, tasks, goal, hasParallel:simultaneous.length > 0 }
}
