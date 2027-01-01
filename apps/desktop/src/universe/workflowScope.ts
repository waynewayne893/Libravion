import { agents, type Agent, type Flow, type Proposal } from '../workflow/contract.ts'
import { projectProductivity } from './adapters/productivity.ts'
import type { UniverseProjection } from './adapters/workflow.ts'
import type { Space } from './model.ts'

// Lives for one observation in one active space. No part is a native
// credential. Reads are fenced again in Rust by project, revision and digest.
export type WorkflowScope = {
  space: Space
  projection: UniverseProjection
  current: () => boolean
  refresh: () => void
  map: (flow: Flow) => void
}

type Request =
  | { kind: 'open' }
  | { kind: 'control'; control: string }
  | { kind: 'session' | 'handoff'; planetId: string }
  | { kind: 'node'; planetId: string; action: string }

export const expired = '空间、运行版本或权限已变化，请刷新状态后重新选择。'
function requireCurrent(valid: unknown): asserts valid {
  if (!valid) throw new Error(expired)
}

export function currentSpace(scope: WorkflowScope, projectId: number) {
  const { projection, space } = scope
  requireCurrent(scope.current() && !space.archived && space.projectId === projectId &&
    Number.isSafeInteger(projectId) && projectId > 0 && projection.mode === 'live')
}

export function controlType(value: string): value is 'start' | 'pause' | 'resume' | 'stop' {
  return ['start', 'pause', 'resume', 'stop'].includes(value)
}

export async function inspect(scope: WorkflowScope, project: number, request: Request,
  read: (projectId: number, id: number) => Promise<Flow>) {
  currentSpace(scope, project)
  const { space, projection } = scope
  const ref = projection.observed
  requireCurrent(ref && ref.projectId === project && ref.id === space.workflow?.flowId &&
    space.workflow.projectId === project && !projection.note)
  const flow = await read(project, ref.id)
  currentSpace(scope, project)
  requireCurrent(flow.projectId === project && flow.id === ref.id && flow.revision === ref.revision &&
    flow.state === ref.state && !flow.unavailable)
  if (request.kind === 'open') return { flow }
  if (request.kind === 'control') {
    const value = request.control
    requireCurrent(controlType(value) && projection.controls?.includes(value) && flow.controls.includes(value))
    return { flow, control: value }
  }

  const id = request.planetId
  const matches = space.planets.filter(p => p.id === id)
  const previous = projection.nodes?.[id]
  // Use the same eligibility as the displayed actions. A publication
  // selection only opens the form. Saving still requires the native publish command.
  const next = projectProductivity(flow, space)
  const node = next.nodes[id]
  requireCurrent(matches.length === 1 && previous && node && node.id === matches[0]?.nodeId &&
    node.id === previous.id && node.kind === previous.kind && node.agent === previous.agent &&
    node.state === previous.state && node.attempt === previous.attempt && node.sessionId === previous.sessionId &&
    node.requestId === previous.requestId && node.execution?.instanceId === previous.execution?.instanceId)
  if (request.kind === 'handoff') {
    requireCurrent(node.handoffNodeId && node.handoffNodeId === previous.handoffNodeId)
  } else if (request.kind === 'session') {
    requireCurrent(node.agent && node.sessionId)
  } else if (request.kind === 'node') {
    // Legacy aliases are display-only. A manual gate or unassigned node
    // carries no execution identity. A planet may never supply one.
    requireCurrent((!node.agent || agents.includes(node.agent)) &&
      projection.details?.[id]?.allowed.includes(request.action) && next.details[id]?.allowed.includes(request.action))
  }
  return { flow, node }
}

// The selected product is a suggestion on one editable task. There is no
// attempt to choose a runtime, an account or a fallback session here.
export function suggestFirst(proposal: Proposal, agent: Agent): Proposal {
  const first = proposal.definition.nodes.find(node => node.kind === 'agent' && !node.agent && node.role !== 'auditor')
  if (!first || !agents.includes(agent) || agent === 'grok-build') return proposal
  return { ...proposal,
    definition: { ...proposal.definition, nodes: proposal.definition.nodes.map(node =>
      node === first ? { ...node, agent } : node) },
    reasons: [...proposal.reasons, '主 Agent 仅作为首个任务的候选，执行前需核对会话、费用与完整输入。'],
  }
}
