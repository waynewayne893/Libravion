import { invoke } from '@tauri-apps/api/core'
import type { ProjectResource } from './localResourcesModel'
import type { AgentId } from './agentCapability'

export const categories = {
  goal: '目标与背景',
  decision: '已确认决策',
  progress: '进度',
  todo: '待办',
  reference: '文件与 Git 引用',
  result: 'Agent 成果',
  issue: '已知问题',
  next: '下一步',
  summary: '交接摘要',
} as const

export type Category = keyof typeof categories
export type ContextRef = { id: string; version: number }
export type SourceKey = { agentId: AgentId; sessionId: string; revision: number; turn: number }
export type Source = SourceKey & { side: 'agent' | 'human' }
export type Sources = { sources: (SourceKey & { title: string })[]; previewUnavailable: boolean }
export type Entry = ContextRef & {
  category: Category
  body: string
  updatedAt: number
  deleted: boolean
  publication?: { flow: number; node: string; attempt: number }
  publicationUnavailable?: boolean
  origin: { kind: 'manual' | 'edited' | 'deleted' } |
    { kind: 'excerpt'; source: Source } |
    { kind: 'markdown'; digest: string } |
    { kind: 'git' } |
    { kind: 'summary'; items: ContextRef[] }
}
export type ContextFolder = { path: string; boundAtMs: number; current: boolean }
export type ProjectRecords = {
  projectId: number; name: string; entries: Entry[]
  transfers: boolean; folder: ContextFolder | null; sessionResources?: boolean
}
export type SessionResource = { item: ProjectResource; portion: 'description' | 'markdown' | 'declaration' }
export type ContextRoute = { runtimeId: string; catalogEpoch: number | null; effort: string | null }
export type HandoffMode = 'continue' | 'review' | 'independent'
export type HandoffBrief = Partial<Record<
  'goal' | 'constraints' | 'completed' | 'pending' | 'decisions' | 'references' | 'evidence', string
>>
export type Destination = {
  agentId: AgentId; modelId: string; text: string; route: ContextRoute; resources?: SessionResource[]
  purpose?: Exclude<HandoffMode, 'continue'>
  brief?: HandoffBrief
}
export type ProjectScope = Pick<Destination, 'modelId' | 'text'> & {
  agentId: AgentId | null; projectId: number | null; scope: string; route: ContextRoute | null
}
export type ContextPreview = { ticket: string; preview: string }
export type ProjectHandoff = ContextPreview & {
  projectId: number
  items: ContextRef[]
  destination: Destination
}

type Selection = { items: ContextRef[] }
type Review = { ticket: string; proof: string }
type FilePreview = { review: Review; text: string }
type ImportChange = {
  state: 'new' | 'revise' | 'conflict' | 'same'
  category: Category
  body: string
  local: ContextRef | null
  localBody: string | null
}
export type PickedFile = FilePreview & { relative: string; stamp: string; content: string | null }
export type TransferPreview =
  | { kind: 'file'; data: PickedFile }
  | { kind: 'import'; data: FilePreview & { digest: string; changes: ImportChange[] } }
  | { kind: 'export'; items: ContextRef[]; data: FilePreview & { existing: string | null; backup?: string } }
  | { kind: 'git'; data: FilePreview }
export type SourceSelection = { snapshot: string; needle: string; hit: number }
type TransferRequests = {
  previewFile: [Record<string, never>, PickedFile | null]
  confirmFile: [{ review: Review; relative: string; stamp: string; lines: [number, number] | null; body: string }, ContextRef]
  previewGitExcerpt: [{ selection: SourceSelection }, FilePreview]
  confirmGitExcerpt: [{ selection: SourceSelection; review: Review }, ContextRef]
  previewImport: [object, Extract<TransferPreview, { kind: 'import' }>['data']]
  confirmImport: [{ review: Review; selected: number[] }, { saved: ContextRef[] }]
  previewExport: [Selection, Extract<TransferPreview, { kind: 'export' }>['data']]
  confirmExport: [Selection & { review: Review; overwrite: boolean }, { backup: string | null }]
  previewGit: [object, FilePreview]
  confirmGit: [{ review: Review }, ContextRef]
}

export function requestTransfer<K extends keyof TransferRequests>(
  projectId: number, boundAtMs: number, op: K, fields: TransferRequests[K][0],
): Promise<TransferRequests[K][1]> {
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Number.isSafeInteger(boundAtMs) || boundAtMs < 0) {
    return Promise.reject(new Error('请在项目中选择本地文件夹。'))
  }
  return invoke('project_context_request', {
    projectId, request: { op: 'transfer', boundAtMs, action: { ...fields, op } },
  })
}

export type GithubNote = {
  repository: string; updatedAtMs: number; issue: number
  agentId: AgentId | 'human'; kind: 'task' | 'result' | 'review' | 'decision'; text: string
  pull: number | null; comment: number | null; run: number | null; commit: string | null
}

type ContextRequests = {
  githubNote: [{ note: GithubNote }, ContextPreview]
  confirmGithubNote: [{ note: GithubNote; confirmation: ContextPreview }, ContextRef]
  list: [object, ProjectRecords]
  history: [{ id: string }, Entry[]]
  summarySources: [{ summary: ContextRef }, Entry[]]
  save: [{ previous: ContextRef | null; category: Category; body: string }, ContextRef]
  delete: [{ previous: ContextRef }, ContextRef]
  sources: [object, Sources]
  readSource: [{ source: Source }, { text: string }]
  excerpt: [{ source: Source; category: Category; body: string }, ContextRef]
  summary: [Selection, ContextPreview]
  confirmSummary: [Selection & ContextPreview, ContextRef]
  preview: [Selection & { destination: Destination }, ContextPreview]
  confirm: [Selection & ContextPreview & { destination: Destination }, { ticket: string }]
  redeem: [Selection & ContextPreview & { destination: Destination; sessionId: string }, { message: string }]
  discard: [{ ticket: string }, null]
}

export function contextRequest<K extends keyof ContextRequests>(
  projectId: number, op: K, fields: ContextRequests[K][0],
): Promise<ContextRequests[K][1]> {
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    return Promise.reject(new Error('请选择有效的项目。'))
  }
  return invoke('project_context_request', { projectId, request: { ...fields, op } })
}

export function reference({ id, version }: ContextRef): ContextRef {
  return { id, version }
}

export function discardApproval(projectId: number, ticket: string) {
  // Native proofs are local hashes, bounded and expiring even on a lost IPC.
  void contextRequest(projectId, 'discard', { ticket }).catch(() => {})
}

export function sameRoute(a: ContextRoute | null, b: ContextRoute | null) {
  return a === b || (!!a && !!b && a.runtimeId === b.runtimeId &&
    a.catalogEpoch === b.catalogEpoch && a.effort === b.effort)
}

export function matchesDestination(value: ProjectHandoff, target: Omit<ProjectScope, 'scope'>) {
  const expected = value.destination
  return value.projectId === target.projectId && expected.agentId === target.agentId &&
    !!target.route?.runtimeId && sameRoute(expected.route, target.route) &&
    expected.modelId === target.modelId && expected.text === target.text.trim()
}

// Never merge an attachment into a session title or a retryable composer
// draft. Resolve once, only after the host has verified the newly created
// session. The host also consumes a proof inside its reservation lock.
const taken = new WeakSet<ProjectHandoff>()
export async function resolveProjectHandoff(
  handoff: ProjectHandoff,
  target: Omit<ProjectScope, 'scope'> & { sessionId: string },
): Promise<string> {
  const invalid = '交接已失效或目标已改变，请重新预览。消息未发送。'
  if (taken.has(handoff)) throw new Error(invalid)
  taken.add(handoff)
  if (!target.sessionId || !matchesDestination(handoff, target)) {
    discardApproval(handoff.projectId, handoff.ticket)
    throw new Error(invalid)
  }
  const { projectId, items, destination, ticket, preview } = handoff
  const result = await contextRequest(projectId, 'redeem', {
    items, destination, ticket, preview, sessionId: target.sessionId,
  })
  if (!result?.message || result.message !== preview || result.message.trim() !== result.message) {
    throw new Error(invalid)
  }
  return result.message
}
