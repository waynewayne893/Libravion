// What the pod of an instance says.
//
// The card of an instance carries three lines: the name of the node, the
// one line that says what it is doing, and the small bar of facts at its
// foot. The rules that decide those lines live here, pure, so a test can
// pin them instead of a picture.
//
// The native multi-agent contract adds states and identities that the
// projection of today does not carry yet. The view is ready for them: a
// field that the host did not report says so, and nothing is invented.

import {
  planetStatusLabels,
  type PlanetStatus,
  type RouteKind,
  type RouteStatus,
} from './model.ts'
import { planetStatusFromNodeState } from './adapters/workflow.ts'

export type PodEvent = { label: string; state?: string | undefined; seq?: number | undefined }

// What an instance that is bound to nothing says.
export const UNBOUND_SUMMARY = '未绑定工作流节点'

// What the view says about a field the host did not report.
export const UNKNOWN = '宿主未报告'

// ---- the states of a node ------------------------------------------------

// The states a node can be in. The projection of today knows fewer of
// them; the view is ready for the ones the contract names.
export type PodStatus =
  | PlanetStatus
  | 'submitted'
  | 'stopping'
  | 'pending'
  | 'blocked'

export const POD_STATUS_LABELS: Record<PodStatus, string> = {
  ...planetStatusLabels,
  // The contract is explicit: a finished stream is not a finished node.
  // The result waits for a human, and only then it is done.
  submitted: '成果待验收',
  stopping: '等待在途回执',
  pending: '待排',
  blocked: '等待依赖',
}

// The state of a whole run, as the contract names it.
export const FLOW_STATE_LABELS: Record<string, string> = {
  draft: '草稿',
  active: '可调度',
  paused: '已暂停',
  stopping: '等待在途回执',
  stopped: '已停止',
  failed: '失败',
  unknown: '待对账',
  done: '全部完成',
}

// ---- the identity of an execution ----------------------------------------

// The optional execution identity of a run. It separates the instance
// from the round: an instance says which runtime and which session, a
// round says which attempt and which request.
export type ExecutionIdentity = {
  instanceId?: string | null | undefined
  runtimeId?: string | null | undefined
  model?: string | null | undefined
  effort?: string | null | undefined
  catalogEpoch?: number | null | undefined
  protocol?: string | null | undefined
  phase?: string | null | undefined
  registeredAt?: number | null | undefined
  settledAt?: number | null | undefined
}

/**
 * What the view may say about an execution.
 *
 * `dispatched` means the host registered the run; `running` means the
 * runtime confirmed a progress. Without an observation the view says only
 * that the run is in flight: it never claims that a model started and it
 * never claims that anything was billed.
 */
export function executionLabel(input: {
  status: PodStatus
  phase?: string | null | undefined
}): string | null {
  const phase = input.phase ?? null
  if (phase === 'dispatched') return '已派发等待响应'
  if (phase === 'running') return '执行中'
  if (phase === 'accepted') return '已验收'
  if (input.status === 'running') return '在途'
  return null
}

/**
 * The state a card or a cockpit shows.
 *
 * The execution speaks first when it says something: a run that the host
 * only registered is not a run that is executing.
 */
export function podStatusLabel(input: {
  status: PodStatus
  phase?: string | null | undefined
  // Whether the host reported an execution for this run. The view calls a
  // run unobserved only when the host positively reported none: a phase
  // the view does not know is still an observation.
  executionObserved?: boolean | null | undefined
  nodeState?: string | null | undefined
}): string {
  const execution = executionLabel(input)
  if (execution) return execution
  // A run the host has not confirmed is in flight, not unknown. The
  // projection says so by keeping the instance unknown while the node
  // still runs: the view reports what it saw and nothing more. The host
  // has to have reported no execution at all, or it did observe one.
  if (
    input.status === 'unknown' &&
    input.nodeState === 'running' &&
    input.executionObserved === false
  ) {
    return '在途 · 未观测'
  }
  return POD_STATUS_LABELS[input.status] ?? '状态未知'
}

// ---- the trace of a run ---------------------------------------------------

export type TraceField = { key: string; label: string; value: string }

export type TraceSource = {
  attempt?: number | null | undefined
  requestId?: string | null | undefined
  runtimeId?: string | null | undefined
  sessionId?: string | null | undefined
  instanceId?: string | null | undefined
}

/**
 * The trace of an execution: the attempt, the request, the runtime and the
 * session. Every field is optional and every missing field says that the
 * host did not report it.
 */
export function traceFields(source: TraceSource): TraceField[] {
  const attempt =
    source.attempt === null || source.attempt === undefined
      ? UNKNOWN
      : '#' + source.attempt
  const fields: TraceField[] = [
    { key: 'attempt', label: '尝试', value: attempt },
    { key: 'request', label: '请求', value: source.requestId || UNKNOWN },
    { key: 'runtime', label: '运行时', value: source.runtimeId || UNKNOWN },
    { key: 'session', label: '会话', value: source.sessionId || UNKNOWN },
  ]
  return fields
}

// One entry of the run history, with the fields the contract names.
export type TracedEvent = {
  id?: string | undefined
  label?: string | undefined
  state?: string | undefined
  at?: number | undefined
  seq?: number | undefined
  agent?: string | null | undefined
  evidence?: readonly string[] | undefined
  requestId?: string | null | undefined
  sessionId?: string | null | undefined
}

/**
 * The events of a node, newest first.
 *
 * The host orders them by its own sequence; the view orders them by the
 * same sequence and never by the order it happened to receive them.
 */
export function sortTraceEvents(events: readonly TracedEvent[]): TracedEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      const left = a.event.seq
      const right = b.event.seq
      if (typeof left === 'number' && typeof right === 'number' && left !== right) {
        return right - left
      }
      if (typeof left === 'number' && typeof right !== 'number') return -1
      if (typeof left !== 'number' && typeof right === 'number') return 1
      return a.index - b.index
    })
    .map((entry) => entry.event)
}

// The moment of an event, as a short time of the day.
export function traceTime(at: number | null | undefined): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) return UNKNOWN
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
  )
}

// ---- the one line of the card --------------------------------------------

/**
 * Whether an event contradicts the state of its instance.
 *
 * A running instance that shows a finished event is showing the event of
 * another instance, and an event that contradicts the state is not shown.
 */
function contradicts(status: PodStatus, eventState: string | undefined): boolean {
  if (!eventState) return false
  if (status === 'running') return eventState === 'done'
  if (status === 'done') return eventState === 'running'
  return false
}

/**
 * The one line of the card.
 *
 * An instance that is not connected to a workflow has no run to report, so
 * it shows its goal. An instance that runs shows the last thing that
 * happened to it. Without a goal and without an event the card says that
 * it is not bound to anything.
 */
export function podSummary(input: {
  status: PodStatus
  goal?: string | null | undefined
  events?: readonly PodEvent[] | undefined
}): string {
  const goal = input.goal?.trim() ?? ''
  if (input.status === 'unlinked') return goal || UNBOUND_SUMMARY
  // The host hands the events newest first; the sequence settles it.
  const events = sortTraceEvents(input.events ?? [])
  const latest = events.length > 0 ? events[0] : undefined
  if (latest && latest.label && latest.label.trim() && !contradicts(input.status, latest.state)) {
    return latest.label.trim()
  }
  return goal || UNBOUND_SUMMARY
}

/**
 * Whether a session is bound to an instance.
 *
 * The session the host observed is the truth. The space may still remember
 * a binding that the host does not report any more, and the host may know
 * a session the space never stored.
 */
export function podSessionBound(
  planet: { sessionId?: string | null | undefined },
  node: { sessionId?: string | null | undefined } | undefined,
): boolean {
  return Boolean(node?.sessionId ?? planet.sessionId)
}

// ---- the pill of attention ------------------------------------------------

export type AttentionTone = 'awaiting' | 'failed' | 'submitted'

export type Attention = {
  planetId: string
  name: string
  tone: AttentionTone
}

// The order of the urgency: a failure first, then the results that wait
// for a human.
const ATTENTION_TIERS: Record<AttentionTone, number> = {
  failed: 0,
  awaiting: 1,
  submitted: 1,
}

/**
 * The instances that wait for a human, or that failed.
 *
 * They are the ones the reader has to look at, so the canvas points at
 * them. The most urgent comes first: a failure before a result that waits
 * for an acceptance.
 */
export function attentionTargets(
  planets: readonly { id: string; name: string }[],
  statuses: Record<string, PodStatus>,
): Attention[] {
  const out: Attention[] = []
  for (const planet of planets) {
    const status = statuses[planet.id]
    if (status === 'awaiting') {
      out.push({ planetId: planet.id, name: planet.name, tone: 'awaiting' })
    } else if (status === 'submitted') {
      out.push({ planetId: planet.id, name: planet.name, tone: 'submitted' })
    } else if (status === 'failed') {
      out.push({ planetId: planet.id, name: planet.name, tone: 'failed' })
    }
  }
  return out
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const tier = ATTENTION_TIERS[a.item.tone] - ATTENTION_TIERS[b.item.tone]
      return tier !== 0 ? tier : a.index - b.index
    })
    .map((entry) => entry.item)
}

/**
 * The one line the pill of attention says.
 *
 * An empty attention says nothing: there is no pill without a reason. The
 * parts are ordered by urgency: a failure first.
 */
export function attentionSummary(attention: readonly Attention[]): {
  text: string
  tone: AttentionTone
} {
  const failed = attention.filter((item) => item.tone === 'failed').length
  const awaiting = attention.filter((item) => item.tone === 'awaiting').length
  const submitted = attention.filter((item) => item.tone === 'submitted').length
  const parts: string[] = []
  if (failed > 0) parts.push(failed + ' 个节点失败')
  if (awaiting > 0) parts.push(awaiting + ' 个节点等待人工确认')
  if (submitted > 0) parts.push(submitted + ' 个成果待验收')
  const tone: AttentionTone =
    failed > 0 ? 'failed' : awaiting > 0 ? 'awaiting' : 'submitted'
  return {
    text: parts.length > 0 ? parts.join(' · ') + ' · 点击定位' : '',
    tone,
  }
}

// ---- the evidence of the compute ------------------------------------------

// What the provider said about its quota. Every part is optional: the view
// shows what came and says so about the rest. There is no balance and no
// countdown here that the host did not report.
export type EnergyQuota = {
  label?: string | null | undefined
  state?: string | null | undefined
  source?: string | null | undefined
  observedAt?: number | null | undefined
  resetAt?: number | null | undefined
}

// The budget of the rounds of a project.
export type EnergyBudget = {
  rounds?: number | null | undefined
  used?: number | null | undefined
  // Whether the budget moved since the last preview. A moved budget ends
  // the old preview, even when the revision of the run did not change.
  stalePreview?: boolean | null | undefined
}

// What the rounds of a project cost and how they were accepted.
export type EnergyStats = {
  elapsedMs?: number | null | undefined
  accepted?: number | null | undefined
  submitted?: number | null | undefined
}

// A suggestion to hand the work over. It is a note, never an action.
// The fields are the ones the core line's own recommendation carries: who
// it picked, which model, whether it has usable quota evidence, and
// whether it matches the model a human marked.
export type EnergySuggestion = {
  agent?: string | null | undefined
  model?: string | null | undefined
  checked?: boolean | null | undefined
  matches?: boolean | null | undefined
}

// One candidate of the handover. The order is the host's: the view reads
// it as it comes and never re-ranks it.
export type EnergyCandidate = {
  agent?: string | null | undefined
  model?: string | null | undefined
  checked?: boolean | null | undefined
  matches?: boolean | null | undefined
}

// One quota window of a provider: its name, how much is left and when it
// resets. The windows are never added together.
export type EnergyReading = {
  name?: string | null | undefined
  remaining?: number | null | undefined
  reset?: number | null | undefined
}

// One quota group of a provider, as the core line reports it: the group,
// what the host says about it, and the windows it carries.
export type EnergySample = {
  group?: string | null | undefined
  sampledAt?: number | null | undefined
  expires?: number | null | undefined
  allowed?: boolean | null | undefined
  windows?: readonly EnergyReading[] | null | undefined
}

// One product in the project: whether it is connected, what it can run, how
// many sessions can still be cancelled and the quota windows it reported.
// The runtime identity is deliberately absent: it belongs to the host.
export type EnergySlot = {
  agent?: string | null | undefined
  ready?: boolean | null | undefined
  models?: readonly string[] | null | undefined
  stoppable?: number | null | undefined
  resume?: 'thread' | 'acp' | null | undefined
  samples?: readonly EnergySample[] | null | undefined
}

// The energy evidence a host may attach to an instance.
export type EnergyEvidence = {
  model?: string | null | undefined
  capability?: string | null | undefined
  quota?: EnergyQuota | null | undefined
  budget?: EnergyBudget | null | undefined
  stats?: EnergyStats | null | undefined
  suggestion?: EnergySuggestion | null | undefined
  slots?: readonly EnergySlot[] | null | undefined
  candidates?: readonly EnergyCandidate[] | null | undefined
}

/** The moment of a reading, as a short time of the day. */
export function readingTime(at: number | null | undefined): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) return UNKNOWN
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}

/** The one line a product slot says. */
export function slotSummary(slot: EnergySlot | null | undefined): string {
  if (!slot) return UNKNOWN
  const parts: string[] = []
  parts.push(slot.ready === true ? '已连接' : slot.ready === false ? '未就绪' : '连接未报告')
  parts.push('模型 ' + (slot.models?.length ? slot.models.length + ' 个' : '未报告'))
  parts.push('可取消 ' + (typeof slot.stoppable === 'number' ? String(slot.stoppable) : '未报告'))
  parts.push(
    '恢复 ' +
      (slot.resume === 'thread' ? '线程' : slot.resume === 'acp' ? 'ACP' : '未报告'),
  )
  return parts.join(' · ')
}

/** The quota groups of a product slot, one line each: what the host said
 * about the group and when it was sampled. The view does not judge the
 * reading's age on its own clock — that is the host's own state. */
export function slotQuotaGroups(slot: EnergySlot | null | undefined): string[] {
  if (!slot?.samples?.length) return []
  const out: string[] = []
  for (const sample of slot.samples) {
    const group = sample.group ?? '额度组'
    const state =
      sample.allowed === true
        ? '有可用额度证据'
        : sample.allowed === false
          ? '受限或已用尽'
          : '额度未知'
    const sampled =
      typeof sample.sampledAt === 'number'
        ? '采样于 ' + readingTime(sample.sampledAt)
        : '采样时间' + UNKNOWN
    const expires =
      typeof sample.expires === 'number'
        ? '有效至 ' + readingTime(sample.expires)
        : '失效时间' + UNKNOWN
    out.push(group + ' · ' + state + ' · ' + sampled + ' · ' + expires)
  }
  return out
}

/** The quota windows of a product slot, one line each. The windows are
 * never added together, and a group that carries none says so. */
export function slotWindows(slot: EnergySlot | null | undefined): string[] {
  if (!slot?.samples?.length) return []
  const out: string[] = []
  for (const sample of slot.samples) {
    const group = sample.group ?? '额度组'
    const windows = sample.windows ?? []
    if (windows.length === 0) {
      out.push(group + ' · 窗口' + UNKNOWN)
      continue
    }
    for (const window of windows) {
      const name = window.name ?? '窗口'
      const remaining =
        typeof window.remaining === 'number' ? '剩余 ' + window.remaining + '%' : '剩余未知'
      const reset =
        typeof window.reset === 'number' ? '重置 ' + readingTime(window.reset) : '重置未知'
      out.push(group + ' · ' + name + ' · ' + remaining + ' · ' + reset)
    }
  }
  return out
}

/**
 * The energy evidence of a node, when the host reported any.
 *
 * The projection of today carries none of it; the field is read as it
 * comes, so the card fills itself the day the host starts to report.
 */
export function readEnergyEvidence(node: unknown): EnergyEvidence | null {
  if (!node || typeof node !== 'object') return null
  const energy = (node as { energy?: EnergyEvidence | null }).energy
  if (!energy || typeof energy !== 'object') return null
  return energy
}

/** Whether an energy evidence says anything at all. */
export function hasEnergyEvidence(energy: EnergyEvidence | null | undefined): boolean {
  return Boolean(
    energy &&
      (energy.model ||
        energy.capability ||
        energy.quota ||
        energy.budget ||
        energy.stats ||
        energy.suggestion ||
        (energy.candidates && energy.candidates.length > 0) ||
        (energy.slots && energy.slots.length > 0)),
  )
}

/**
 * Whether a result can be reconciled.
 *
 * An unknown result is never sent again: it has to be checked first, and
 * only the host may ask for that check.
 */
export function canReconcileResult(input: {
  status: PodStatus
  allowed: readonly string[]
}): boolean {
  return input.status === 'unknown' && input.allowed.includes('reconcile')
}

// ---- the excerpts of an accepted result (4a) ----------------------------

// The publication of an excerpt of an accepted result. The host owns the
// versioning; the view shows what it reports and says so about the rest.
export type ExcerptPublication = {
  count?: number | null | undefined
  entryId?: string | null | undefined
  version?: number | null | undefined
  stamp?: string | null | undefined
  source?: string | null | undefined
  excerpt?: string | null | undefined
}

export type ExcerptSource = { key: string; label: string; value: string }

/**
 * The source of an excerpt: the entry, its version and where it came from.
 *
 * Every part is optional and every missing part says that the host did not
 * report it. An excerpt without a source is never presented as traceable.
 */
export function excerptSources(
  excerpt: ExcerptPublication | null | undefined,
): ExcerptSource[] {
  return [
    { key: 'entry', label: '条目', value: excerpt?.entryId || UNKNOWN },
    {
      key: 'version',
      label: '版本',
      value: typeof excerpt?.version === 'number' ? 'v' + excerpt.version : UNKNOWN,
    },
    { key: 'source', label: '来源', value: excerpt?.source || UNKNOWN },
  ]
}

// ---- the human branch and the lock (4b) ----------------------------------

// One option of a human branch. The host owns the options and the lock.
export type BranchChoice = {
  id: string
  label: string
  locked?: boolean | undefined
}

export type BranchInfo = {
  routeId?: string | null | undefined
  options?: readonly BranchChoice[] | null | undefined
  lockedId?: string | null | undefined
}

/**
 * The options of a human branch.
 *
 * A branch with no options is not a branch: the view says that the host did
 * not report any, and it offers nothing.
 */
export function branchOptions(branch: BranchInfo | null | undefined): BranchChoice[] {
  return branch?.options ? branch.options.slice() : []
}

/** The branch that is locked right now, if any. */
export function lockedBranch(
  branch: BranchInfo | null | undefined,
): BranchChoice | null {
  if (!branch?.lockedId) return null
  return branchOptions(branch).find((option) => option.id === branch.lockedId) ?? null
}

// The lock of an attempt that nobody can read: after a crash or a restart
// the ledger still holds the request, and the space must say so.
export type LockInfo = {
  requestId?: string | null | undefined
  attempt?: number | null | undefined
  since?: number | null | undefined
  reason?: string | null | undefined
}

/** What the panel says about a lock that is still held. */
export function lockLabel(lock: LockInfo | null | undefined): string {
  if (!lock) return ''
  const request = lock.requestId ? '请求 ' + lock.requestId : '请求未知'
  const attempt =
    typeof lock.attempt === 'number' ? '第 ' + lock.attempt + ' 次尝试' : '尝试次数未知'
  return request + ' · ' + attempt + (lock.reason ? ' · ' + lock.reason : '')
}

// The follow-up a human may still add at an approval point.
export type FollowUpInfo = {
  sourceId?: string | null | undefined
  auditors?: readonly string[] | null | undefined
  question?: string | null | undefined
}

/** What the panel says about a pending follow-up. */
export function followUpLabel(followUp: FollowUpInfo | null | undefined): string {
  if (!followUp) return ''
  const auditors = followUp.auditors?.length ? followUp.auditors.join('、') : ''
  const question = followUp.question ? followUp.question : '宿主未报告补查问题'
  return auditors ? question + ' · ' + auditors : question
}

/**
 * The state of a parallel relation.
 *
 * A fork is a shape of the plan, not a run: it says where the work may
 * split, never that it did. An end that nobody can read is still held.
 */
export function parallelState(input: {
  sourceStatus: PodStatus
  targetStatus: PodStatus
}): { text: string; held: boolean; joined: boolean } {
  const held = input.sourceStatus === 'unknown' || input.targetStatus === 'unknown'
  const joined = input.sourceStatus === 'done' && input.targetStatus === 'done'
  const text = joined
    ? '分叉已汇合'
    : held
      ? '分叉未汇合，其中一端仍持锁'
      : '分叉进行中'
  return { text, held, joined }
}

/** Whether a relation is a shape of the plan rather than a dependency. */
export function isStructuralRoute(kind: RouteKind): boolean {
  return kind === 'parallel' || kind === 'branch'
}

// ---- the budget of the rounds of a project (5a) --------------------------

// The budget of a project, as the host reports it. Every part is optional:
// a project without a budget is not a project without rounds.
export type BudgetInfo = {
  limits?: { maxAgentTurns?: number | null; parallel?: number | null } | null
  usedAgentTurns?: number | null
  outstanding?: number | null
  unknown?: number | null
  blocked?: string | null
  // Whether the budget moved since the last preview. A moved budget ends
  // the old preview, even when the revision of the run did not change.
  stalePreview?: boolean | null | undefined
}

/**
 * The one line the budget says.
 *
 * A budget that the host did not report says nothing at all: there is no
 * capsule without a number behind it.
 */
export function budgetSummary(budget: BudgetInfo | null | undefined): string {
  if (!budget) return ''
  const limits = budget.limits ?? null
  const rounds = typeof limits?.maxAgentTurns === 'number' ? limits.maxAgentTurns : null
  const parallel = typeof limits?.parallel === 'number' ? limits.parallel : null
  const used = typeof budget.usedAgentTurns === 'number' ? budget.usedAgentTurns : null
  const parts: string[] = []
  parts.push(rounds !== null ? '轮次 ' + (used !== null ? used + '/' + rounds : String(rounds)) : '轮次未报告')
  parts.push(parallel !== null ? '并发 ' + parallel : '并发未报告')
  return parts.join(' · ')
}

/**
 * What the panel says when the budget moved and the old preview ended.
 *
 * The hint is gentle: the reader is not told that something is broken,
 * only that the preview has to be made again.
 */
export function budgetPreviewHint(budget: BudgetInfo | null | undefined): string {
  if (!budget || budget.stalePreview !== true) return ''
  return '预算已变动：旧的预览作废，需要重新预览后再发送。'
}

/**
 * What the panel says when the limit is reached.
 *
 * Reaching the limit stops a new dispatch; it never stops an acceptance, a
 * saved excerpt or a stop.
 */
export function budgetWarning(budget: BudgetInfo | null | undefined): string {
  if (!budget) return ''
  if (budget.blocked) {
    return '已达项目预算或并发上限：新派发暂停，仍可验收成果、保存摘录与停止。'
  }
  const limits = budget.limits ?? null
  const rounds = typeof limits?.maxAgentTurns === 'number' ? limits.maxAgentTurns : null
  const used = typeof budget.usedAgentTurns === 'number' ? budget.usedAgentTurns : null
  const parallel = typeof limits?.parallel === 'number' ? limits.parallel : null
  const outstanding = typeof budget.outstanding === 'number' ? budget.outstanding : null
  if (rounds !== null && used !== null && used >= rounds) {
    return '已达项目预算上限：新派发暂停，仍可验收成果、保存摘录与停止。'
  }
  if (parallel !== null && outstanding !== null && outstanding >= parallel) {
    return '已达并发上限：新派发暂停，仍可验收成果、保存摘录与停止。'
  }
  return ''
}

// ---- the verification of an imported shape (6a) ---------------------------

// The fields a shape must never carry: a private session, a credential or
// a budget belong to the project, never to a structure.
const SENSITIVE_FIELDS: Record<string, string> = {
  session: '私人会话',
  sessionId: '私人会话',
  conversation: '私人会话',
  token: '令牌',
  apiKey: '账户凭据',
  apikey: '账户凭据',
  credential: '账户凭据',
  credentials: '账户凭据',
  account: '账户凭据',
  password: '账户凭据',
  secret: '账户凭据',
  budget: '项目预算',
  quota: '项目预算',
  billing: '项目预算',
}

/**
 * The sensitive fields a piece of text carries.
 *
 * The names are reported in the words of the reader: a session is a private
 * session, a key is a credential, a budget is the budget of the project.
 */
export function sensitiveFieldNames(value: unknown): string[] {
  const found = new Set<string>()
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (!node || typeof node !== 'object') return
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      const label = SENSITIVE_FIELDS[key]
      if (label) found.add(label)
      walk(child)
    }
  }
  walk(value)
  return [...found]
}

export type ImportVerification = {
  ok: boolean
  // What the shape would bring, in the words of the reader.
  lines: string[]
  // Why it was refused, in the words of the reader.
  reasons: string[]
}

/**
 * The check of a shape before it is imported.
 *
 * A shape is a structure: it carries no session, no credential and no
 * budget, and importing it grants no permission. The summary says so
 * before the reader applies anything.
 */
export function importVerification(text: string): ImportVerification {
  const lines = [
    '导入后预算归零：不携带任何轮次、额度或费用',
    '不含私人会话与账户凭据',
    '不自动授予执行权限：应用后仍需逐次预览与确认',
  ]
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      ok: false,
      lines,
      reasons: ['内容不是有效的 JSON，未读取。'],
    }
  }
  const sensitive = sensitiveFieldNames(parsed)
  if (sensitive.length > 0) {
    return {
      ok: false,
      lines,
      reasons: [
        '含有' + sensitive.join('、') + '字段，结构里不允许出现，已拒绝导入。',
      ],
    }
  }
  return { ok: true, lines, reasons: [] }
}

// ---- the routes -----------------------------------------------------------


/**
 * Whether a relation carries a run.
 *
 * The core decides: a line that only shows where an instance stands is
 * projected as planned, and only a relation that really is a dependency of
 * the bound workflow gets a state of its own. The view never invents a run.
 */
export function isRuntimeRoute(status: RouteStatus, kind?: RouteKind): boolean {
  if (status === 'planned') return false
  // Only a dependency and a gate can carry a run: the core draws them from
  // the real dependencies of the bound workflow. A transfer, a fork or a
  // branch never does, whatever the state of its far end.
  if (kind === undefined) return true
  return kind === 'dependency' || kind === 'gate'
}

// What a line that is only a layout says when the pointer rests on it.
export const LAYOUT_ROUTE_HINT = '仅布局示意，非执行依赖'

// ---- the constellation ----------------------------------------------------

export type StructureLabels = {
  nodes: number
  links: number
  gates: number
  roles: string[]
}

/**
 * The structure of a constellation: how many instances, how many
 * relations, how many gates wait for a human and which roles it needs.
 */
export function structureLabels(template: {
  planets: readonly { role?: string | null | undefined }[]
  routes: readonly { kind: RouteKind }[]
}): StructureLabels {
  const roles: string[] = []
  for (const planet of template.planets) {
    if (planet.role && !roles.includes(planet.role)) roles.push(planet.role)
  }
  return {
    nodes: template.planets.length,
    links: template.routes.length,
    gates: template.routes.filter((route) => route.kind === 'gate').length,
    roles,
  }
}

// The roles a constellation needs, in the words of the contract.
export const ROLE_LABELS: Record<string, string> = {
  planner: '规划者',
  coordinator: '协调者',
  executor: '执行者',
  auditor: '复核者',
  integrator: '整合者',
}

// The kinds of a workflow node, in the words of the contract. A binding
// dropdown that does not say what kind of node it offers lets a reader
// bind an agent instance to a human gate.
export const NODE_KIND_LABELS: Record<string, string> = {
  human: '人工节点',
  approval: '审批节点',
  agent: 'Agent 节点',
  checkpoint: '检查点',
}

/**
 * What the kind of a node says.
 *
 * A kind the contract does not name stays as it is: the view never
 * invents a meaning for a name it does not know.
 */
export function nodeKindLabel(kind: string | null | undefined): string {
  if (!kind) return UNKNOWN
  return NODE_KIND_LABELS[kind] ?? kind
}

// ---- the framing of the space ------------------------------------------------

// The room that must stay free on every side of the drawn instances, so a
// card never touches the edge of the drawing area.
export const FRAME_MARGIN = 12

export type FrameBounds = { x: number; y: number; width: number; height: number }

export type FrameInput = {
  // The bounds of the instances, in the coordinates of the flow.
  bounds: FrameBounds
  // The size of the drawing area.
  width: number
  height: number
  minZoom: number
  maxZoom: number
  // The room that must stay free above and below the instances, taken by
  // the capsule at the top and the dock at the bottom.
  top: number
  bottom: number
}

export type Frame = {
  zoom: number
  // The point of the flow that belongs in the middle of the drawing area.
  centreX: number
  centreY: number
}

/**
 * The view that frames a space.
 *
 * The instances never touch the edge of the drawing area: the margin is
 * kept on every side, and the bands of the floating controls are kept free
 * as well, so a capsule never lies on top of a card. The instances sit in
 * the middle of the room that is left, which is not the middle of the
 * canvas when the top and the bottom take a different amount of room.
 */
export function frameSpace(input: FrameInput): Frame {
  const { bounds, width, height, minZoom, maxZoom } = input
  const margin = FRAME_MARGIN
  const top = Math.max(0, input.top)
  const bottom = Math.max(0, input.bottom)
  const usableWidth = Math.max(1, width - margin * 2)
  const usableHeight = Math.max(1, height - margin * 2 - top - bottom)
  const byWidth = bounds.width > 0 ? usableWidth / bounds.width : maxZoom
  const byHeight = bounds.height > 0 ? usableHeight / bounds.height : maxZoom
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(byWidth, byHeight)))
  const centreX = bounds.x + bounds.width / 2
  const centreY = bounds.y + bounds.height / 2 + (bottom - top) / (2 * zoom)
  return { zoom, centreX, centreY }
}

// The height that is left for the instances when the floating controls have
// taken their bands.
export function usableCanvasHeight(input: {
  height: number
  top: number
  bottom: number
}): number {
  return Math.max(0, input.height - Math.max(0, input.top) - Math.max(0, input.bottom))
}

// A drawing area that is too short for the ordinary controls switches to
// the compact ones: a small pill at the top and a floating bar at the
// bottom, so neither of them lies on top of a card.
export const COMPACT_HEIGHT = 340

export function isCompactCanvas(input: {
  height: number
  top: number
  bottom: number
}): boolean {
  return usableCanvasHeight(input) < COMPACT_HEIGHT
}

// ---- the timeline of a run ----------------------------------------------------

export type TimelineEntry = {
  // The place of this step in the timeline, counting from one.
  seq: number
  planetId: string
  // The identifier the host gave the event.
  eventId: string
  label: string
  state: string
  agent: string | null
  // The time the host reported. Zero means the host reported no time.
  at: number
}

export type TimelineEvent = {
  id: string
  at: number
  label: string
  state: string
  agent: string | null
}

/**
 * The events of every instance, in one line.
 *
 * The host lists the events of an instance newest first, so the timeline
 * is built the other way round. An event the host gave no time to cannot
 * be placed in the line: it keeps the order of the run and is marked as
 * untimed, and the view never makes a time up for it.
 */
export function mergeTimeline(input: {
  planets: readonly { id: string }[]
  details: Record<string, { events: readonly TimelineEvent[] }>
}): TimelineEntry[] {
  const collected: Omit<TimelineEntry, 'seq'>[] = []
  for (const planet of input.planets) {
    const events = input.details[planet.id]?.events ?? []
    for (const event of [...events].reverse()) {
      collected.push({
        planetId: planet.id,
        eventId: event.id,
        label: event.label,
        state: event.state,
        agent: event.agent,
        at: event.at,
      })
    }
  }
  const timed = collected.filter((entry) => entry.at > 0).sort((a, b) => a.at - b.at)
  const untimed = collected.filter((entry) => !(entry.at > 0))
  return [...timed, ...untimed].map((entry, index) => ({ ...entry, seq: index + 1 }))
}

// The banner of the replay. The number is the place of the step in the
// timeline, and the view writes that it is a reading, not an action.
export function replayBanner(step: number): string {
  return '历史回放中 · #' + step + ' · 只读'
}

// The caption of one step of the timeline. An event the host gave no time
// to says so: the view never fills the gap with a time of its own.
export function timelineCaption(entry: TimelineEntry): string {
  return '#' + entry.seq + ' · ' + (entry.at > 0 ? traceTime(entry.at) : '时间未报告')
}

// The state of every instance at a step of the timeline. An instance the
// host said nothing about yet stays unknown; an instance that is not bound
// to a node keeps that fact.
export function timelineStatusAt(input: {
  timeline: readonly TimelineEntry[]
  step: number
  live: Record<string, PlanetStatus>
}): Record<string, PlanetStatus> {
  const out: Record<string, PlanetStatus> = {}
  for (const [id, status] of Object.entries(input.live)) {
    out[id] = status === 'unlinked' ? 'unlinked' : 'unknown'
  }
  for (const entry of input.timeline) {
    if (entry.seq > input.step) break
    out[entry.planetId] = planetStatusFromNodeState(entry.state)
  }
  return out
}

// The instance that just started to need the reader. The host does not
// report when a state changed, so the view compares what it saw with what
// it sees now.
export function newAttention(
  before: readonly string[],
  now: readonly Attention[],
): Attention | null {
  const known = new Set(before)
  return now.find((item) => !known.has(item.planetId)) ?? null
}

// ---- the roles that lead --------------------------------------------------

// The roles that lead a collaboration. Their card wears a stronger rim and
// a small mark in the corner, so the reader sees who is in charge.
const ROLE_MARKS: Record<string, string> = {
  coordinator: '协',
  planner: '规',
}

/** The mark of a leading role, or null for every other role. */
export function roleMark(role: string | null | undefined): { mark: string; lead: boolean } | null {
  if (!role) return null
  const mark = ROLE_MARKS[role]
  if (!mark) return null
  return { mark, lead: true }
}

/* The ring around the core ---------------------------------------------- */

// The ring that tells the state of a run. Six states speak for themselves;
// the others wear a quiet ring and say their word on the plate.
export type RingState =
  | 'submitted'
  | 'running'
  | 'dispatched'
  | 'unknown'
  | 'failed'
  | 'done'
  | 'plain'

/**
 * The ring of a state.
 *
 * A result that waits for a human is the gold ring with the four corner
 * brackets; a run that executes turns its own arc; a run that is on its
 * way wears the thin cobalt ring and the arrow that came in; a state the
 * host never reported is a broken grey ring; a failure is a red ring with
 * a break; a finished run is a closed ring with the mark of a job done.
 */
export function ringState(status: PodStatus): RingState {
  switch (status) {
    case 'submitted':
      return 'submitted'
    case 'running':
      return 'running'
    case 'awaiting':
      return 'dispatched'
    case 'unknown':
      return 'unknown'
    case 'failed':
      return 'failed'
    case 'done':
      return 'done'
    default:
      return 'plain'
  }
}

/**
 * The state of the instances of a space, in one line.
 *
 * The words are the host's: a space the host did not report says so
 * instead of showing an empty count.
 */
export function galaxyStatusLine(
  statuses: Readonly<Record<string, PlanetStatus>> | null | undefined,
): string {
  if (!statuses) return '运行状态：宿主未报告'
  const counts = new Map<string, number>()
  for (const status of Object.values(statuses)) counts.set(status, (counts.get(status) ?? 0) + 1)
  const order = [
    'submitted',
    'running',
    'awaiting',
    'failed',
    'done',
    'unknown',
    'waiting',
    'stopped',
    'stopping',
    'pending',
    'blocked',
    'unlinked',
  ]
  const parts: string[] = []
  for (const status of order) {
    const count = counts.get(status)
    if (!count) continue
    parts.push(count + ' ' + (POD_STATUS_LABELS[status as PodStatus] ?? status))
  }
  return parts.length ? parts.join(' · ') : '运行状态：宿主未报告'
}

/**
 * The main ticks of a role on the tick ring, in degrees.
 *
 * The planner marks one point, the coordinator three, the reviewer four,
 * the integrator a pair, and the executor none.
 */
export function roleMajorTicks(role: string | null | undefined): number[] {
  switch (role) {
    case 'planner':
      return [0]
    case 'coordinator':
      return [0, 120, 240]
    case 'auditor':
      return [0, 90, 180, 270]
    case 'integrator':
      return [155, 205]
    default:
      return []
  }
}