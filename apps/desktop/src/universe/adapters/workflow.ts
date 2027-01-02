// The adapter layer between a space and the observed host state.
//
// The adapter is read only. It turns the workflow ledger, the run states and
// the session binding into the state a space displays. It never dispatches a
// task, approves an execution or stops a process: those stay with the host
// and with the human.

import type { Flow, Ref, RunState } from '../../workflow/contract.ts'
import type { PlanetStatus, RouteStatus, Space } from '../model.ts'
import type { SharedContextProjection } from '../sharedContext.ts'
import type { ObservedNode, PanelObservation, projectProductivity } from './productivity.ts'
import type { LedgerTimeline } from './replay.ts'
import type { NodeChoice, WorkflowNodeProjection } from './workflowProjection.ts'

export type ProductivityGate = ReturnType<typeof projectProductivity>['gates'][number]
export type ProductivityProgress = ReturnType<typeof projectProductivity>['progress']

// The material a node was given. It comes from the host: a note the human
// picked or a reference the node carries.
export type PlanetMaterial = { id: string; label: string; kind: 'note' | 'link' }

// What a node produced: its result and the evidence it collected.
export type PlanetArtifact = { id: string; label: string; kind: 'result' | 'evidence' }

// One entry of the run history of a node.
export type PlanetEvent = {
  id: string
  at: number
  label: string
  state: string
  agent: string | null
}

// Everything the host knows about one instance besides its state.
export type PlanetDetails = {
  inputs: PlanetMaterial[]
  outputs: PlanetArtifact[]
  events: PlanetEvent[]
  // The actions the host permits on this node right now. An empty list means
  // the host offers none, never that the human may do anything.
  allowed: string[]
  // The tools the instance may use. Null means the host did not report it.
  tools: string[] | null
  // The quota of the instance. Null means the host did not report it.
  quota: { label: string; state: string } | null
}

export type UniverseProjection = {
  // live means the state comes from the host, fixture means demonstration data.
  mode: 'live' | 'fixture'
  // A checked observation, never a dispatch credential.
  observed?: Ref & { projectId: number; state: RunState; watch: boolean }
  planets: Record<string, PlanetStatus>
  routes: Record<string, RouteStatus>
  note: string | null
  // The shared context of the project, as the host reports it. Null when the
  // host has not reported any context at all.
  context?: SharedContextProjection | null
  // The workflow nodes the host reported, keyed by the instance they stand
  // for. An instance without an entry was not reported.
  choices?: NodeChoice[]
  nodes?: Record<string, WorkflowNodeProjection | ObservedNode>
  // The details the host reported, keyed by the instance. An instance
  // without an entry has no details.
  details?: Record<string, PlanetDetails>
  // The controls the host offers for the whole run. Empty means none.
  controls?: string[]
  // The budget of the project, as the host reported it. Absent means the
  // host did not report one — the capsule then says nothing.
  projectBudget?: Flow['projectBudget']
  // Independent Human gates reported by projectProductivity (never mapped to Agent stars).
  gates?: ProductivityGate[]
  // Explicit host anomalies reported by projectProductivity.
  issues?: string[]
  // Overall workflow progress summary reported by projectProductivity.
  progress?: ProductivityProgress
  // Paginated ledger timeline reported by projectProductivity.
  timeline?: LedgerTimeline | null
}

// One workflow of a project a space may be bound to.
export type WorkflowSummary = {
  id: number
  name: string
  state: string
  revision: number
  // The host reported that the workflow is not available right now.
  unavailable: boolean
}

export type UniverseAdapter = {
  project: (space: Space, projectId: number | null, refresh?: number, panel?: PanelObservation) => Promise<UniverseProjection>
  // Re-read only the bound ledger while the space is visible.
  poll?: (space: Space, projectId: number, refresh: number, panel?: PanelObservation) => Promise<UniverseProjection>
  // The workflows of a project, as the host reports them. Missing means the
  // host offers no list to bind.
  flows?: (projectId: number) => Promise<WorkflowSummary[]>
}

export const emptyProjection: UniverseProjection = {
  mode: 'live',
  planets: {},
  routes: {},
  note: null,
}

// The actions a human may take on a node, as the host names them. The space
// only offers what the host allows, so these are the labels of the buttons.
export const nodeActionLabels: Record<string, string> = {
  complete: '标记完成',
  accept: '接受结果',
  approve: '批准',
  revoke: '撤销批准',
  reject: '驳回',
  retry: '重试',
  rework: '返工',
  assign: '指派',
  correct: '纠正',
  stop: '停止',
  dispatch: '派发',
  reconcile: '对账',
  // The universe publishes an excerpt of an accepted result. The host names
  // the action in English; the panel speaks Chinese.
  publish: '发布摘录',
}

// The controls of the whole run, as the host names them.
export const flowControlLabels: Record<string, string> = {
  start: '开始',
  pause: '暂停',
  resume: '继续',
  stop: '停止',
  delete: '删除',
}

// The run state of the workflow contract, expressed as the state of an
// instance. A state the host did not report stays unknown.
export function planetStatusFromNodeState(state: string | undefined): PlanetStatus {
  switch (state) {
    case 'pending':
    case 'blocked':
      return 'waiting'
    case 'running':
      return 'running'
    case 'submitted':
      return 'awaiting'
    case 'waiting':
      return 'awaiting'
    case 'done':
      return 'done'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
    case 'unknown':
      return 'unknown'
    default:
      return 'unknown'
  }
}

// The state of a route follows the instance it delivers to.
export function routeStatusFromPlanetStatus(status: PlanetStatus | undefined): RouteStatus {
  switch (status) {
    case 'running':
      return 'active'
    case 'done':
      return 'done'
    case 'awaiting':
      return 'blocked'
    case 'waiting':
      return 'waiting'
    case 'failed':
    case 'stopped':
    case 'unknown':
      return 'unknown'
    default:
      return 'planned'
  }
}
