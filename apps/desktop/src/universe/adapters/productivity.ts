// Build on the existing spatial mapping. A drawn planet, route or role
// cannot create tasks, unlock actions or provide a missing observation.
import type { Flow, WorkflowPanelProps } from '../../workflow/contract.ts'
import { nodeChoice, observeTask, projectState } from '../../workflow/observation.ts'
import { projectTimeline } from './replay.ts'
import type { Space } from '../model.ts'
import { projectFlow, type WorkflowNodeProjection } from './workflowProjection.ts'

type Task = NonNullable<ReturnType<typeof observeTask>>
export type ObservedNode = WorkflowNodeProjection & Task['fields'] & { gateIds: string[] }
export type PanelObservation = Pick<WorkflowPanelProps, 'projectId' | 'sessions' | 'energy'>

// A normal workflow layout has no planet for a Human step. Preserve the
// gate's own identity: an option to ask for more work is never an action
// on the author of the material. Private inputs stay in the task panel.
function gateObservations(flow: Flow) {
  return flow.definition.nodes.flatMap(spec => {
    if (spec.kind === 'agent') return []
    const run = flow.nodes.find(n => n.id === spec.id)
    const task = observeTask(flow, spec.id)
    if (!run || !task) return []
    const { decision, rejectionReason, followUp, delivery, dependsOn, recipients, citationSources, localFileCount } = task.fields
    return [{ id: spec.id, kind: spec.kind, title: spec.title, state: run.state, attempt: run.attempt,
      dependsOn, recipients, decision, rejectionReason, followUp, delivery, citationSources,
      ...(localFileCount && { localFileCount }),
      ...(spec.kind === 'human' && run.continuedFrom && { continuedFrom: run.continuedFrom }) }]
  })
}

// Call after a checked read, and again with the current in-memory frame
// when account or quota observations change. Never store the result in Space.
export function projectProductivity(flow: Flow | null, space: Space, panel?: PanelObservation, now = Date.now()) {
  const binding = space.workflow
  if (!binding || !flow || space.archived || flow.unavailable || binding.projectId !== space.projectId ||
      flow.projectId !== binding.projectId || flow.id !== binding.flowId ||
      (panel && panel.projectId !== flow.projectId) || (flow.projectBudget && flow.projectBudget.projectId !== flow.projectId)) flow = null

  const gates = flow ? gateObservations(flow) : []
  // A Human takeover preserves the task id and dependencies. A previously
  // mapped Agent must not inherit the Human result, actions or replay.
  const local = new Set(gates.filter(g => g.continuedFrom).map(g => g.id))
  const mapped = local.size ? { ...space, planets: space.planets.map(p =>
    p.nodeId && local.has(p.nodeId) ? { ...p, nodeId: null } : p) } : space
  const base = projectFlow(flow, mapped)
  const nodes: Record<string, ObservedNode> = {}
  const details: typeof base.details = {}
  const issues: string[] = []
  if (flow) {
    if (flow.suspended) issues.push('已暂停派发。')
    if (flow.budgetUnavailable) issues.push('项目预算暂时无法核对。')
    if (flow.requirementsUnavailable) issues.push('分配偏好暂时无法核对。')
    if (flow.executionUnavailable) issues.push('执行身份暂时无法核对。')
    if (flow.publicationsUnavailable) issues.push('摘录记录暂时无法核对。')
    for (const [planet, node] of Object.entries(base.nodes)) {
      const task = observeTask(flow, node.id, panel, now)
      const detail = base.details[planet]
      if (!task || !detail) continue
      const gateIds = gates.filter(g => g.dependsOn.includes(node.id) || task.fields.dependsOn.includes(g.id)).map(g => g.id)
      nodes[planet] = { ...node, ...task.fields, gateIds }
      // Keep the layout's stable material ids. Stamps are integrity tokens,
      // not labels or proof that a selected note is an accepted publication.
      const inputs = detail.inputs.map(input => {
        if (input.kind !== 'note') return input
        const note = task.fields.inputReferences.find(r => 'note-'+r.id === input.id)
        const label = note ? (note.mode === 'full' ? '全文 ' : '首句摘录 ') +
          note.id.slice(0,8) + ' · 版本 ' + note.version : '资料版本未核对'
        return {...input,label}
      })
      details[planet] = { ...detail, inputs, allowed: task.allowed }
    }
  }
  return {
    ...base, nodes, details, issues, gates,
    choices: flow?.definition.nodes.map(nodeChoice) ?? [],
    projectBudget: flow?.budgetUnavailable ? undefined : flow?.projectBudget,
    progress: flow && projectState(flow),
    timeline: flow && projectTimeline(flow,mapped,base.nodes),
  }
}
