// Build on the existing spatial mapping. A drawn planet, route or role
// cannot create tasks, unlock actions or provide a missing observation.
import type { Flow, WorkflowPanelProps } from '../../workflow/contract.ts'
import { nodeChoice, observeTask, projectState } from '../../workflow/observation.ts'
import type { Space } from '../model.ts'
import { projectFlow, type WorkflowNodeProjection } from './workflowProjection.ts'

type Task = NonNullable<ReturnType<typeof observeTask>>
export type ObservedNode = WorkflowNodeProjection & Task['fields']
export type PanelObservation = Pick<WorkflowPanelProps, 'projectId' | 'sessions' | 'energy'>

// Call after a checked read, and again with the current in-memory frame
// when account or quota observations change. Never store the result in Space.
export function projectProductivity(flow: Flow | null, space: Space, panel?: PanelObservation, now = Date.now()) {
  const binding = space.workflow
  if (!binding || !flow || space.archived || flow.unavailable || binding.projectId !== space.projectId ||
      flow.projectId !== binding.projectId || flow.id !== binding.flowId ||
      (panel && panel.projectId !== flow.projectId) || (flow.projectBudget && flow.projectBudget.projectId !== flow.projectId)) flow = null

  const base = projectFlow(flow, space)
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
      nodes[planet] = { ...node, ...task.fields }
      details[planet] = { ...detail, allowed: task.allowed }
    }
  }
  return {
    ...base, nodes, details, issues,
    choices: flow?.definition.nodes.map(nodeChoice) ?? [],
    projectBudget: flow?.budgetUnavailable ? undefined : flow?.projectBudget,
    progress: flow && projectState(flow),
  }
}
