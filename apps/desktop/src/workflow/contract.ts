// Versioned workflow boundary. The host, never the editor, owns observed state.
import { productAgentIds } from '../productAgents.ts'
export const agents = productAgentIds
export type Agent = typeof agents[number]
export const roleNames = { planner: '规划者', coordinator: '协调者', executor: '执行者', auditor: '复核者', integrator: '整合者' } as const
export type Role = keyof typeof roleNames
export type Route = {
  agent: Agent; protocol: string; replies: number; failures: number; active: number; unknown: number
  reviewed?: number; accepted?: number; preferred: boolean; meanMs: number | null; blocked: string | null
}
export type NodeKind = 'human' | 'approval' | 'agent' | 'checkpoint'
export type NodeState = 'pending' | 'running' | 'submitted' | 'waiting' | 'done' | 'failed' | 'blocked' | 'unknown' | 'stopped'
export type RunState = 'draft' | 'active' | 'paused' | 'stopping' | 'stopped' | 'done' | 'failed' | 'unknown'
export type NotePick = { id: string; version: number; stamp: string; mode: 'full' | 'extract' }
export type InputReference = Pick<NotePick,'id' | 'version' | 'mode'>
export type InputSourceCheck = {
  projectId: number; flow: Ref; nodeId: string; checkedAt: number
  items: Array<InputReference & {
    sources: Array<{ entryId: string; version: number; flowId: number; nodeId: string; attempt: number }>
  }>
}
export type NoteOption = Omit<NotePick, 'mode'> & {
  category: string; source: string; updatedAt?: number; body: string; extract: string
}
export type NotePage = { projectId: number; offset: number; items: NoteOption[]; more: boolean }
export const methodTopics = ['evidence','scope','handoff','audit','blind','parallel','approval'] as const
export type Topic = typeof methodTopics[number]
export type MethodUse = { id: string; edition: number } & (
  | { structure: 'matching' | 'modified'; scope: Domain | null }
  | { structure: 'unavailable' }
)
export type MethodOrigin = { id: string; stamp: string; edition: number }
export type MethodPattern = {
  edition: number; template: import('./collaboration').CollaborationTemplate; outputs: Output[][]
}
export type MethodConsent = { edition: number; scope: Domain | null }
export type MethodInput = { step: number; text: string }
export type MethodParameter = { step: number; text?: string; acceptance?: string }
export type LibraryMethod = {
  pattern: MethodPattern; scope: Domain | null; origin: MethodOrigin; body: string; source?: Ref
  history: Array<Ref & { state: RunState }>
}
export type LibraryPage = { projectId: number; offset: number; more: boolean; items: LibraryMethod[] }
export type MethodPreview = {projectId:number; flow:Ref; stamp:string; items:Array<{id:Topic; text:string}>; pattern?:MethodPattern}
export type OwnedMethod = {id:string; flow:Ref; body:string; stamp:string; active:boolean}
export type MethodPage = {projectId:number; offset:number; more:boolean; items:OwnedMethod[]}
type MethodAction =
  | { kind:'prepare'; flow:Ref }
  | { kind:'share'; flow:Ref; stamp:string; selected:Topic[]; constellation?: MethodConsent }
  | { kind:'library'; offset:number }
  | { kind:'apply'; origin:MethodOrigin; goal:string; acceptance:string; input:MethodInput | null; parameters?:MethodParameter[] }
  | { kind:'owned'; offset:number }
  | { kind:'withdraw'; id:string; stamp:string }
  | { kind:'browse'; offset:number; query:string }
export type Requirement = {
  complexity: 'routine' | 'standard' | 'complex'
  preference: 'balanced' | 'planning' | 'economy'
  candidate?: { agent: Agent; model: string }
}
export const outputNames = {
  plan: '方案', references: '来源清单', dataset: '数据表', script: '脚本',
  diff: '代码差异', verification: '验证记录', argument: '推导', report: '报告',
} as const
export type Output = keyof typeof outputNames
export type NodeSpec = {
  outputs?: Output[] | undefined // expected, never evidence that a file exists
  energy?: Requirement | undefined
  id: string // local [A-Za-z][A-Za-z0-9_-]{0,39}
  title: string
  kind: NodeKind
  agent: Agent | null // agent only, null means ask for assignment
  role?: Role | undefined
  fallback?: Agent | null | undefined
  blindPeer?: string | undefined
  dependsOn: string[]
  goal: string
  context: string // human reviewed, node-local
  projectNotes?: NotePick[] | undefined
  acceptance: string
  priority: number // 0..9
  links: string[] // GitHub issue, PR, commit, Actions run or release tag URL, 40-hex commit or worktree:<safe label>
}
export type Policy = {
  parallel: number // 1..4
  maxAgentTurns: number // 0..32, 0 is manual-only
  maxRetries: number // per node 0..3
  ttlMinutes: number // 5..10080
  maxDepth: number // 1..16
  delegation?: boolean
}
export type Definition = { name: string; goal: string; nodes: NodeSpec[]; policy: Policy }
export type Action = 'complete' | 'accept' | 'approve' | 'revoke' | 'reject' | 'retry' | 'rework' | 'assign' | 'correct' | 'dispatch' | 'reconcile' | 'stop'
export type FileReference = { name: string; bytes: number; sha256: string; excerpt?: string }
// Human verification only. Never add file contents or a path to this field.
export type LocalFile = Omit<FileReference,'excerpt'> & { excerpt?: never }
export type HandoffMaterial = { files: FileReference[]; diff?: string; acceptance: string }
export type Citation = { sourceId: string; sourceAttempt: number; excerpt: string }
export type HandoffSelection = { sourceId: string; sourceAttempt: number; material: HandoffMaterial }
export type Decision = { kind: 'pending' | 'accepted' | 'approved' } |
  { kind: 'rejected' | 'revoked'; reason: string }
export type Execution = Destination & {
  attemptOutcome?: 'running' | 'unknown' | 'done' | 'failed' // provider attempt ledger, separate from review
  instanceId: string
  protocol: 'app-server' | 'acp'
  phase: 'dispatched' | 'running' | 'submitted' | 'accepted' | 'failed' | 'unknown' | 'stopped'
  registeredAt: number
  settledAt: number | null
}
export type PublicationSummary = {
  projectId: number
  visibility: 'project'
  sourceState: 'accepted' | 'invalidated'
  count: number
  withdrawnCount: number
  supersededCount: number
  canWithdraw: boolean // eligible for review in project context, never authority to delete here
  truncated: boolean
  items: { entryId: string; version: number; state: 'current' | 'withdrawn' | 'superseded' }[]
}
export type NodeRun = {
  canTakeOver?: true
  continuedFrom?: { agent: Agent | null; attempt: number; state: 'waiting' | 'failed' }
  decision?: Decision
  citations?: Citation[]
  localFiles?: LocalFile[]
  handoff?: HandoffSelection
  followUp?: { sourceId: string; auditors: Agent[] }
  publicationCount?: number
  publicationSummary?: PublicationSummary
  execution?: Execution
  id: string
  state: NodeState
  detail: string
  attempt: number
  result: string
  evidence: string[]
  sessionId: string | null
  requestId: string | null
  allowed: Action[]
  isolated?: boolean
  routes?: Route[]
  rework?: Array<{ source: string; affected: string[] }>
  proposals?: Array<{ before: string; digest: string; child: NodeSpec }>
}
export type WorkflowEvent = {
  rejectionReason?: string
  methodOrigin?: MethodOrigin
  citations?: Citation[]
  localFiles?: LocalFile[]
  handoff?: HandoffSelection
  seq: number; time: number; nodeId: string | null; label: string; state: NodeState | RunState
  attempt: number; agent: Agent | null; evidence: string[]; requestId?: string | null; sessionId?: string | null; result?: string
}
export type Summary = {
  unavailable?: true
  id: number; projectId: number; revision: number; name: string; state: RunState; updatedAt: number
}
export type ProjectLimits = { maxAgentTurns: number; parallel: number }
export type BudgetChange = ({ kind: 'limit' } & ProjectLimits) | { kind: 'remove' }
export type ProjectBudget = {
  projectId: number; revision: number; updatedAt: number | null; stamp: string
  limits: ProjectLimits | null; usedAgentTurns: number; outstanding: number; unknown: number; blocked: string | null
}
export type Flow = Summary & {
  methodUse?: MethodUse
  projectBudget?: ProjectBudget
  budgetUnavailable?: true
  requirementsUnavailable?: true
  executionUnavailable?: true
  publicationsUnavailable?: true
  definition: Definition
  nodes: NodeRun[]
  events: WorkflowEvent[]
  usedAgentTurns: number
  suspended?: boolean
  expiresAt: number | null
  controls: Array<'start' | 'pause' | 'resume' | 'stop' | 'delete'>
}
export type Ref = { id: number; revision: number }
export type EventPage = { projectId: number; flow: Ref; before: number; events: WorkflowEvent[] }
export type Domain = 'software' | 'empirical' | 'research'
export type Advice = {
  projectId: number; projectBudget: ProjectBudget; suspended: boolean
  tasks: { nodeId: string; routes: Route[] }[]
}
export type Proposal = { origin?: MethodOrigin; definition: Definition; reasons: string[]; parallelItems?: string[]; parallelSources?: string[] }
export type Destination = { runtimeId: string; model: string; effort: string | null; catalogEpoch: number | null }
export type WorkflowBinding = { projectId: number; flow: Ref; nodeId: string; digest: string; reviewedInputs?: string }
export type SessionChoice = { id: string; agent: Agent; title: string; available: boolean; empty?: boolean; reason: string; target?: Destination }
export type DispatchPreview = { projectBudget?: ProjectBudget; reviewInputs?: boolean; sharedAgentInput?: boolean; prompt: string; digest: string; agent: Agent; sessionId: string; target?: Destination }
export type Command =
  | { op: 'list' }
  | { op: 'methods'; action: MethodAction }
  | { op: 'projectBudget' }
  | { op: 'setBudget'; stamp: string; change: BudgetChange }
  | { op: 'inputSources'; flow: Ref; nodeId: string }
  | { op: 'readNote'; item: NotePick }
  | { op: 'projectNotes'; query: string; offset: number }
  | { op: 'read'; id: number }
  | { op: 'earlierEvents'; flow: Ref; before: number }
  | { op: 'propose' | 'proposeReview'; goal: string }
  | { op: 'proposeProductivity'; goal: string; domain: Domain | null; splitItems?: boolean }
  | { op: 'advise'; definition: Definition }
  | { op: 'captureTemplate'; flow: Ref }
  | { op: 'proposeTemplate'; template: import('./collaboration').CollaborationTemplate; goal: string }
  | { op: 'followUp'; flow: Ref; nodeId: string; sourceId: string; mode: 'human' | 'auditor'; question: string; excerpt: string }
  | { op: 'publish'; flow: Ref; nodeId: string; excerpt: string }
  | { op: 'handoff'; flow: Ref; nodeId: string; sourceId: string; excerpt: string; evidence: string[]; material?: HandoffMaterial }
  | { op: 'save'; prior: Ref | null; definition: Definition; origin?: MethodOrigin; requirements?: Array<Requirement & { nodeId: string }> }
  | { op: 'control'; flow: Ref; action: 'start' | 'pause' | 'resume' | 'stop' | 'delete' }
  | { op: 'node'; flow: Ref; nodeId: string; action: Exclude<Action,'dispatch'>; text: string; evidence: string[]; agent: Agent | null; citations?: Citation[]; localFiles?: LocalFile[] }
  | { op: 'takeOver'; flow: Ref; nodeId: string }
  | { op: 'isolate'; flow: Ref; nodeId: string; requestId: string; reason: string; evidence: string[] }
  | { op: 'delegate'; flow: Ref; parent: string; before: string; digest: string }
  | { op: 'preview'; flow: Ref; nodeId: string; sessionId: string; target: Destination }
export type SendSelection = {
  flow: Ref; nodeId: string; preview: DispatchPreview; reviewedInputs?: string
}
export type WorkflowPanelProps = {
  energy?: import('./energy').EnergyFrame | undefined
  projectId: number
  sessions: readonly SessionChoice[]
  onOpenSession: (agent: Agent, sessionId: string) => void
  onDispatch: (selection: SendSelection) => Promise<void>
}
