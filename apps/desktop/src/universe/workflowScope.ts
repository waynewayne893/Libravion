import { agents, type Agent, type Flow, type Proposal } from '../workflow/contract.ts'
import { reviewIntent } from '../workflow/reviewIntent.ts'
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

type ReviewHost = Pick<typeof import('../workflow/host.ts'), 'read' | 'change'>
export const rejectionUnconfirmed = '未核对到驳回回执，请刷新该任务并核对决定，切勿重复提交。'

// This is an explicit host action, separate from navigation and the editable
// reason in Run. Keep the confirmation in memory for this mounted card only.
export async function prepareCanvasRejection(scope: WorkflowScope, project: number,
  planetId: string, text: string, host: ReviewHost) {
  const spaceId = scope.space.id
  const request = { kind: 'node', planetId, action: 'reject' } as const

  async function readSubmission() {
    const { flow, node } = await inspect(scope, project, request, host.read)
    const run = flow.nodes.find(n => n.id === node?.id)
    const intent = reviewIntent(flow, node?.id, request.action, text)
    const visible = scope.projection.details?.[planetId]?.outputs
    requireCurrent(scope.space.id === spaceId && intent && node?.kind === 'agent' && node.agent &&
      node.title === scope.projection.nodes?.[planetId]?.title &&
      !flow.executionUnavailable && run?.decision?.kind === 'pending' && run.state === 'submitted' &&
      run.execution?.phase === 'submitted' && run.execution.attemptOutcome === 'done' &&
      run.execution.instanceId && run.attempt > 0 && run.sessionId && run.requestId &&
      run.result.trim() && visible?.length === run.evidence.length + 1 &&
      visible[0]?.kind === 'result' && visible[0].label === run.result &&
      run.evidence.every((s, i) => visible[i + 1]?.kind === 'evidence' && visible[i + 1]?.label === s))
    return { flow, node, run, intent }
  }

  const { flow, node, run, intent } = await readSubmission()
  const ref = { id: flow.id, revision: flow.revision }
  const { id, attempt, sessionId, requestId, result } = run
  const instance = run.execution?.instanceId
  const evidence = [...run.evidence]
  const seq = flow.events.at(-1)?.seq ?? 0
  const title = node.title
  let used = false
  let cancelled = false

  return Object.freeze({
    projectId: project, flowId: ref.id, revision: ref.revision, nodeId: id, title,
    attempt, agent: node.agent, reason: intent.reason,
    cancel() { cancelled = true },
    // Call only on an explicit "confirm rejection" click. The caller checks
    // that the same card, project and reason are still on screen.
    async confirm(current: () => boolean) {
      requireCurrent(!used && !cancelled)
      used = true
      requireCurrent(current() === true)
      const next = await readSubmission()
      requireCurrent(!cancelled && current() === true && scope.current() && next.intent.binding === intent.binding &&
        next.node.title === title && next.run.result === result && evidence.length === next.run.evidence.length &&
        evidence.every((s, i) => next.run.evidence[i] === s))
      try {
        const saved = await host.change(project, {
          op: 'node', flow: ref, nodeId: id, action: 'reject', text: intent.reason, evidence: [], agent: null,
        })
        const rejected = saved?.nodes.find(n => n.id === id)
        requireCurrent(saved && saved.projectId === project && saved.id === ref.id &&
          saved.revision === ref.revision + 1 && rejected?.state === 'failed' &&
          rejected.attempt === attempt && rejected.requestId === requestId && rejected.sessionId === sessionId &&
          rejected.execution?.instanceId === instance && rejected.execution?.phase === 'failed' &&
          rejected.execution.attemptOutcome === 'done' &&
          rejected.decision?.kind === 'rejected' && rejected.decision.reason === intent.reason &&
          saved.events.some(e => e.seq > seq && e.nodeId === id && e.state === 'failed' && e.agent === node.agent && e.attempt === attempt &&
            e.requestId === requestId && e.sessionId === sessionId && e.rejectionReason === intent.reason))
        return saved
      } catch {
        // The write might already have committed. Never infer an outcome
        // from a transport error or send the operation again.
        throw new Error(rejectionUnconfirmed)
      } finally {
        if (scope.current() && current()) scope.refresh()
      }
    },
  })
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
