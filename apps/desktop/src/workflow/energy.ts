// In-memory, project-scoped view. Never initiate a quota read or persist
// account, runtime, session or grant information in a suggestion.
import { observedPeer } from './destination.ts'
import { currentPreviewCatalog } from '../nativePreviewModel.ts'
import { previewHostFor } from '../agentCapability.ts'
import { antigravityWindows } from '../antigravityQuota.ts'
import { currentAccount, LIVE_MS, measured, type QuotaHost } from '../quotaModel.ts'
import { agentReadiness, isStale, codexBillingSource, codexOrdinaryQuota, codexSpendCapped, parseQuotaEvidence, windowLabel, type AgentAuthSnapshot,
  type CodexAccountSnapshot } from '../agentAccountModel.ts'
import { conversationText } from '../conversationText.ts'
import { agents, type Advice, type Definition, type Route, type Requirement, type Agent, type Destination, type Flow, type NodeRun, type NodeSpec, type SessionChoice } from './contract.ts'
import { flashModel, incompatible, independentPeers, layers, minimaxSubscriptionModel, needsNewSession, routable, validDestination } from './model.ts'
import type { UnifiedSession } from '../unifiedSession'

type Reading = { name: string; remaining: number | null; reset: number | null }
export type Sample = {
  group: 'Codex 订阅' | 'Gemini Models' | 'Claude and GPT models'
  source?: 'codex/account/read' | 'agy/usage'
  sampledAt: number; expires: number; allowed: boolean | null; windows: Reading[]
}
export type EnergySlot = {
  agent: Agent; ready: boolean; models: string[]; stoppable: number; resume: 'thread' | 'acp' | null
  runtimeId: string | null; catalogEpoch: number | null; samples: Sample[]
  subscriptionCheckedAt?: number
}
export type EnergyFrame = { projectId: number; slots: EnergySlot[] }

function observed(raw: unknown, time: number, source: 'codex/account/read' | 'agy/usage') {
  // Older hosts provide the scoped snapshot alone. If a receipt was
  // supplied, malformed or contradictory data must never look like absence.
  if (raw === undefined) return true
  const e = parseQuotaEvidence(raw)
  return !!e && e.revision > 0 && e.observed && e.runtime.verified && !e.refreshing &&
    e.quota.source === source && e.quota.status === 'ok' && e.quota.evidence === 'measured' &&
    e.account.status !== 'signedOut' && e.account.status !== 'blocked' &&
    e.updatedAt.fresh === true && e.updatedAt.evidence === 'measured' && e.updatedAt.sampledAt === time
}

function codexSamples(host: QuotaHost, auth: AgentAuthSnapshot | null, previous: CodexAccountSnapshot | null, now: number): Sample[] {
  const s = currentAccount(host, auth, previous, now)
  if (!measured(s) || s.incompleteQuotaEvidence || !s.readAt || !s.accountRevision || !Number.isSafeInteger(s.accountRevision) ||
      s.accountRevision < 1 || s.account.status !== 'signedIn' || s.account.failure || s.quota.accountMatched !== true ||
      !observed(s.evidence, s.readAt, 'codex/account/read')) return []
  const main = s.quota.buckets.filter(b => b.limitId === 'codex')
  if (main.length > 1) return []
  const windows: Reading[] = []
  let expires = s.readAt * 1000 + LIVE_MS
  for (const bucket of s.quota.buckets) {
    for (const w of [bucket.primary, bucket.secondary]) {
      if (!w) continue
      const reset = w.resetsAt === null ? null : w.resetsAt * 1000
      if (reset !== null) {
        if (!Number.isSafeInteger(reset) || reset <= 0) return []
        expires = Math.min(expires, reset)
      }
      if (bucket !== main[0]) continue
      if (![w.remainingPercent, w.usedPercent].every(v => Number.isFinite(v) && v >= 0) || w.remainingPercent > 100 ||
          Math.abs(w.remainingPercent - Math.max(0, 100 - w.usedPercent)) > 1e-6) return []
      windows.push({ name: windowLabel(w.windowMinutes), remaining: w.remainingPercent, reset })
    }
  }
  // A reported zero can veto a suggestion. Positive percentages in a
  // particular window cannot stand in for ordinaryUsageAllowed.
  const allowed = windows.some(w => w.remaining === 0) || main[0]?.limitReached ? false : codexOrdinaryQuota(s, now)
  return [{ group: 'Codex 订阅', sampledAt: s.readAt * 1000, expires, allowed, windows,
    ...(s.evidence !== undefined && { source:'codex/account/read' }) }]
}

function agySamples(host: QuotaHost, auth: AgentAuthSnapshot | null): Sample[] {
  const state = host.previewSnapshot?.agents.antigravity
  const record = auth?.agents.antigravity
  const isolation = state?.install?.['isolation'] as { quotaAllowed?: boolean } | undefined
  const time = state?.quota?.sampledAt
  if (!state?.safeToStart || isolation?.quotaAllowed !== true || !time || time < 1 || !Number.isSafeInteger(time * 1000) ||
      record?.auth.status === 'blocked' || record?.auth.status === 'signedOut' ||
      (record?.flow.finishedAt ?? 0) > time || ['waiting','cancelling'].includes(record?.flow.state ?? '') ||
      !observed(state.quota.evidence, time, 'agy/usage')) return []
  const readings = antigravityWindows(state)
  if (!readings) return []
  const samples: Sample[] = []
  for (const group of ['Gemini Models', 'Claude and GPT models'] as const) {
    const windows = readings.filter(w => w.group === group).map(({ name, remaining, reset }) => ({ name, remaining, reset }))
    if (!windows.length) continue
    const sampledAt = time * 1000
    const expires = Math.min(sampledAt + LIVE_MS, ...windows.map(w => w.reset ?? Infinity))
    samples.push({ group, sampledAt, expires, allowed: windows.every(w => w.remaining !== null && w.remaining > 0), windows,
      ...(state.quota.evidence !== undefined && { source:'agy/usage' }) })
  }
  return samples
}


// Treat an explicit denial differently from a missing measurement. The
// account module resolves older sign-out observations against a later read.
function codexBlocked(host: QuotaHost, auth: AgentAuthSnapshot | null, snapshot: CodexAccountSnapshot | null,
  now: number, samples: Sample[]) {
  if (host.codexBusy) return true
  if (!snapshot) return auth?.agents.codex?.auth.status === 'signedOut'
  const { quota } = snapshot
  if (!currentAccount(host, auth, snapshot, now) || codexBillingSource(snapshot) !== 'subscription' ||
      quota.accountMatched === false || quota.status === 'blocked') return true
  // A complete sample is evaluated by status() for each model at selection time.
  if (samples.length) return false
  return quota.status === 'ok' || snapshot.evidence !== undefined || !!snapshot.incompleteQuotaEvidence ||
    quota.ordinaryUsageAllowed === false || codexSpendCapped(quota)
}

export function energyFrame(host: QuotaHost, auth: AgentAuthSnapshot | null, snapshot: CodexAccountSnapshot | null,
  runtime: string, sessions: readonly UnifiedSession[], now: number): EnergyFrame | undefined {
  const projectId = host.activeProjectId
  if (!projectId || !Number.isSafeInteger(projectId) || projectId < 1) return undefined
  const preview = host.previewSnapshot
  const online = host.noProviderMode === false && !auth?.noProviderMode && !preview?.noProviderMode
  const stops = new Map<Agent, number>()
  for (const row of sessions) {
    if (row.projectId === projectId && !row.lifecycle?.archived && row.stopToken)
      stops.set(row.agentId, (stops.get(row.agentId) ?? 0) + 1)
  }
  const slots = agents.map((agent): EnergySlot => {
    const key = previewHostFor(agent)
    const state = key ? observedPeer(preview, key) : null
    const codex = agent === 'codex'
    const c = host.codexRuntime
    const active = codex ? c?.connected && c.blocked === false && c.hasModels && !!c.epoch && host.codexDiscovered === true
      : !!state
    const matches = host.manifests.filter(m => m.agentId === agent)
    const manifest = matches.length === 1 ? matches[0] : undefined
    const runtimeId = (codex ? runtime : state?.runtime) || null
    const entry = auth?.agents[agent]
    const samples = !online || !active || !runtimeId || entry?.auth.billingSource === 'payg_api' ? []
      : codex ? codexSamples(host, auth, snapshot, now) : agent === 'antigravity' ? agySamples(host, auth) : []
    // A live ACP process may outlast the login that established billing.
    // Reuse the account host's decision. Never probe, refresh or infer quota.
    const mini = agent === 'minimax-code'
      ? agentReadiness(agent, undefined, null, auth, preview ?? null, now, projectId) : undefined
    const conflict = (mini && mini.chat !== 'preflightPassed') || entry?.auth.billingSource === 'payg_api' || entry?.auth.status === 'blocked' ||
      entry?.flow.state === 'waiting' || entry?.flow.state === 'cancelling' ||
      (codex ? codexBlocked(host, auth, snapshot, now, samples) : state?.sendBlockedReason || entry?.auth.status === 'signedOut' ||
        (agent === 'antigravity' && state?.quota?.evidence !== undefined && !samples.length))
    const connected = !!(online && active && runtimeId && routable(agent) && manifest?.executionScope === 'local' &&
      manifest.availability === 'ready' && manifest.capabilities.plainTextChat && !conflict)
    const catalog = connected ? manifest!.models.map(m => m.id) : []
    const subscription = mini && connected ? currentPreviewCatalog(preview ?? null, 'minimax-code', projectId) : null
    const counts = new Map<string, number>()
    for (const id of catalog) counts.set(id, (counts.get(id) ?? 0) + 1)
    const models = catalog.filter(m => counts.get(m) === 1 && m && m.trim() === m &&
      m.length <= 512 && !/[\r\n]/.test(m) && conversationText(m) === m &&
      (agent !== 'deepseek-harness' || m === flashModel) &&
      (!mini || minimaxSubscriptionModel(subscription, m)))
    const ready = connected && models.length > 0
    const hello = state?.hello
    const resume = !ready ? null : codex ? 'thread' : hello?.protocolVersion === 1 && hello.sessionList &&
      (hello.sessionResume || hello.loadSession) ? 'acp' : null
    // A restricted agent can still report why it is unavailable.
    return { agent, ready, models, resume, stoppable: stops.get(agent) ?? 0, samples,
      ...(ready && mini?.evidenceAt ? { subscriptionCheckedAt:mini.evidenceAt } : {}),
      runtimeId: active && online ? runtimeId : null, catalogEpoch: codex && active && online ? c?.epoch ?? null : null }
  })
  return { projectId, slots }
}

// Recheck a cached frame at use time, including after clock changes.
// Cancellation and history remain available independently of new work.
export function currentSlot(slot: EnergySlot, now: number): EnergySlot {
  if (slot.agent !== 'minimax-code' || !isStale(slot.subscriptionCheckedAt ?? null,now)) return slot
  return { ...slot, ready:false, models:[], resume:null }
}

// Cached frames may outlive a window reset. The earliest host deadline
// applies both to a rendered suggestion and to a click before the timer.
export function sampleDeadline(sample: Sample) {
  if (!Number.isSafeInteger(sample.sampledAt) || sample.sampledAt < 1 || !Number.isSafeInteger(sample.expires)) return 0
  let end = Math.min(sample.expires, sample.sampledAt + LIVE_MS)
  for (const { reset } of sample.windows) {
    if (reset === null) continue
    if (!Number.isSafeInteger(reset)) return 0
    end = Math.min(end,reset)
  }
  return end
}

export function status(sample: Sample | undefined, now: number) {
  if (!sample) return 'unknown'
  if (!Number.isFinite(now) || sample.sampledAt > now || sampleDeadline(sample) <= now) return 'stale'
  return sample.allowed === true ? 'available' : sample.allowed === false ? 'restricted' : 'unknown'
}

// Unknown is a warning, never a grant. Missing evidence on a legacy host
// still needs the native preflight. A stale or negative reading is a veto.
export function canPreview(state: ReturnType<typeof status>) {
  return state === 'available' || state === 'unknown'
}

export const signal = { unknown: '额度未知', stale: '读数过期或时钟异常', restricted: '受限或已用尽', available: '有可用额度证据' }

function quotaGroup(agent: Agent, model: string) {
  return agent === 'codex' ? 'Codex 订阅' : agent !== 'antigravity' ? null :
    model.startsWith('gemini-') ? 'Gemini Models' :
      model.startsWith('gpt-') || model.startsWith('claude-') ? 'Claude and GPT models' : null
}

// Recommendations and manual previews must agree on the identity used
// for the reading, even if the workflow and account panels refresh apart.
export function matchesSlot(slot: EnergySlot | undefined, target: Destination): slot is EnergySlot {
  return !!slot?.ready && slot.runtimeId === target.runtimeId && slot.catalogEpoch === target.catalogEpoch &&
    slot.models.filter(m => m === target.model).length === 1 &&
    slot.samples.filter(s => s.group === quotaGroup(slot.agent,target.model)).length <= 1
}

export function matching(slot: EnergySlot | undefined, target: Destination) {
  if (!matchesSlot(slot,target)) return undefined
  return slot.samples.find(s => s.group === quotaGroup(slot.agent,target.model))
}

// One compact field can describe only one group. Prefer the actual run's
// catalog binding. Without a run, all advertised models must agree. A
// suggested replacement agent never supplies the current planet's quota.
export function quotaSummary(slot: EnergySlot | undefined, run: NodeRun, now: number) {
  if (!slot?.ready || !slot.runtimeId || (run.requestId && !run.execution)) return
  let sample: Sample | undefined
  if (run.execution) sample = matching(slot,run.execution)
  else {
    const groups = new Set(slot.models.map(model => quotaGroup(slot.agent,model)))
    if (groups.size === 1) sample = slot.samples.find(s => groups.has(s.group))
  }
  if (!sample || slot.samples.filter(s => s.group === sample.group).length !== 1) return
  const state = status(sample,now)
  if (state === 'stale') return
  const reset = sample.windows[0]?.reset
  return {label:sample.group,state:signal[state],observedAt:sample.sampledAt,
    ...(sample.source && {source:sample.source}),
    ...(reset != null && sample.windows.every(w => w.reset === reset) && {resetAt:reset})}
}

export function recommend(flow: Flow, node: NodeSpec, run: NodeRun, sessions: readonly SessionChoice[],
  frame: EnergyFrame | undefined, now: number) {
  const { policy } = flow.definition
  const handover = run.state === 'failed' && flow.state === 'failed' && run.allowed.includes('retry')
  const global = !Number.isFinite(now) || (frame && frame.projectId !== flow.projectId) || !run.allowed.includes('assign') ||
    (!handover && (flow.state !== 'active' || run.state !== 'waiting')) || flow.suspended ||
    flow.executionUnavailable || flow.budgetUnavailable || !!flow.projectBudget?.blocked || flow.usedAgentTurns >= policy.maxAgentTurns ||
    (flow.expiresAt !== null && flow.expiresAt <= now) ||
    flow.nodes.filter(n => n.state === 'running' || n.state === 'unknown').length >= policy.parallel
  const fresh = needsNewSession(flow.definition.nodes,node)
  const chosen = !flow.requirementsUnavailable ? node.energy?.candidate : undefined
  const { options, ranked } = rank(run.routes ?? [], sessions, frame?.projectId === flow.projectId ? frame : undefined,
    now, chosen, fresh, global)
  return { options, ranked, suggestion: ranked[0], fresh, global }
}

function rank(routes: Route[], sessions: readonly SessionChoice[], frame: EnergyFrame | undefined, now: number,
  chosen: Requirement['candidate'], fresh: boolean, global: boolean) {
  const counts = new Map<string, number>()
  for (const choice of sessions) {
    const key = choice.agent + ':' + choice.id
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const options = routes.map(route => {
    const slots = frame?.slots.filter(s => s.agent === route.agent)
    const slot = slots?.length === 1 ? currentSlot(slots[0]!,now) : undefined
    const models = new Map<string, ReturnType<typeof status>>()
    const capacity = new Map<string,number>()
    for (const choice of sessions) {
      const t = choice.target
      if (!choice.available || choice.agent !== route.agent || !validDestination(choice.agent, t) || (fresh && choice.empty !== true) ||
          ((frame || choice.agent === 'minimax-code') && !matchesSlot(slot,t)) ||
          counts.get(choice.agent + ':' + choice.id) !== 1) continue
      models.set(t.model, status(matching(slot, t), now))
      if (fresh) capacity.set(t.model, (capacity.get(t.model) ?? 0) + 1)
    }
    const possible = [...models].filter(([, s]) => canPreview(s))
    const checked = possible.some(([, s]) => s === 'available')
    const eligible = possible.filter(([, s]) => !checked || s === 'available')
    const preferred = eligible.find(([model]) => chosen?.agent === route.agent && chosen.model === model)
    const model = preferred?.[0] ?? eligible[0]?.[0]
    const ready = !!model && !global && !route.blocked && !route.active && !route.unknown
    const freshModels = fresh ? new Map(eligible.map(([id]) => [id, capacity.get(id)!])) : undefined
    return { ...route, slot, model, models, checked, ready, matches: !!preferred, freshModels }
  })
  // Stable sort preserves native independence, fallback and project history
  // ordering within each group. No cross-vendor conversion or inferred prices.
  const ranked = options.filter(o => o.ready).sort((a, b) =>
    Number(b.checked) - Number(a.checked) || Number(b.matches) - Number(a.matches))
  return { options, ranked }
}

type Pick = { id: string; agent: Agent; model: string; checked: boolean }
type Assigned = Pick | { id: string; agent: Agent; issue: string }
type Assignment = { picks: Pick[]; assigned?: Assigned[]; problem?: string }

function assignmentIssue(choice: ReturnType<typeof rank>['options'][number] | undefined, fresh: boolean) {
  if (!choice) return '没有可核对的工作流入口'
  if (choice.blocked) return '请核对任务独立性与备用指派'
  if (choice.unknown) return '已有请求待核对'
  if (choice.active) return '已有在途请求'
  if (!choice.slot?.ready) return '请核对连接、模型目录和订阅状态'
  const readings = [...choice.models.values()]
  if (readings.includes('stale')) return signal.stale
  if (readings.includes('restricted')) return signal.restricted
  return fresh ? '缺少独立的空白会话' : '没有匹配当前模型和运行时的可用会话'
}

// The editor may suggest identities, never select a session, reserve a turn,
// or change an existing choice. Recheck peer constraints after every pick.
export function suggestDraft(def: Definition, advice: Advice, sessions: readonly SessionChoice[],
  frame: EnergyFrame | undefined, now: number): Assignment {
  const budget = advice.projectBudget
  const tasks = def.nodes.filter(n => n.kind === 'agent')
  if (!frame || advice.projectId !== frame.projectId || budget.projectId !== advice.projectId ||
      !Number.isFinite(now) || advice.suspended || advice.tasks.length !== tasks.length ||
      tasks.some((node, i) => node.id !== advice.tasks[i]?.nodeId)) {
    return { picks: [], problem: '当前项目未提供可核对的连接或分工依据。请刷新后重试。' }
  }
  if (tasks.length > def.policy.maxAgentTurns || budget.blocked ||
      (budget.limits && tasks.length > budget.limits.maxAgentTurns - budget.usedAgentTurns)) {
    return { picks: [], problem: '当前轮次或项目并发预算不足。请核对用量，或改为人工交付。' }
  }
  // A reviewer or either side of a blind comparison consumes an empty
  // session even when tasks run in sequence. Count only distinct, eligible
  // sessions. Keep their ids out of suggestions and out of the saved plan.
  const fixed: Pick[] = []
  const assigned: Assigned[] = []
  const fresh = new Set(tasks.filter(n => needsNewSession(tasks,n)).map(n => n.id))
  type Choice = ReturnType<typeof rank>['ranked'][number]
  function modelFor(choice: Choice, picks: Map<string,Pick>) {
    if (!choice.freshModels) return choice.model
    const free = new Map(choice.freshModels)
    for (const p of [...fixed,...picks.values()]) {
      if (p.agent === choice.agent && fresh.has(p.id)) free.set(p.model, (free.get(p.model) ?? 0) - 1)
    }
    if (choice.model && (free.get(choice.model) ?? 0) > 0) return choice.model
    for (const [model,count] of free) if (count > 0) return model
  }
  const trial = new Map<string,Pick>()
  let missingFixed = false
  const todo = tasks.flatMap((task, i) => {
    const needsFresh = fresh.has(task.id)
    const { options, ranked } = rank(advice.tasks[i]!.routes, sessions, frame, now, task.energy?.candidate, needsFresh, false)
    if (task.agent) {
      const choice = options.find(r => r.agent === task.agent)
      const model = choice?.ready && modelFor(choice,trial)
      if (choice && model) {
        const pick = {id:task.id,agent:task.agent,model,checked:choice.checked}
        assigned.push(pick)
        if (needsFresh) fixed.push(pick)
      } else {
        assigned.push({id:task.id,agent:task.agent,issue:assignmentIssue(choice,needsFresh)})
        if (needsFresh) missingFixed = true
      }
      return []
    }
    const excluded = incompatible(def.nodes,task)
    const choices = ranked.filter(r => routable(r.agent) && r.agent !== task.fallback && !excluded.includes(r.agent))
    return [{ task, choices }]
  })
  // Try the same scarce-first, native-ranked choices. A locally good
  // assignment can leave two later auditors competing for the only fresh
  // provider. Reconsider draft picks only, keeping the best partial result
  // within a bounded amount of work on the UI thread (up to 32 nodes).
  const peers = new Map(todo.map(({task}) => [task.id,independentPeers(def.nodes,task)]))
  let picks = new Map<string,Pick>()
  let remaining = 512
  function explore(rows: typeof todo) {
    if (trial.size > picks.size) picks = new Map(trial)
    const open = rows.flatMap(row => {
      const choices = fresh.has(row.task.id) ? row.choices.filter(c => modelFor(c,trial)) : row.choices
      return choices.length ? [{...row,choices}] : []
    })
    if (trial.size + open.length <= picks.size) return
    open.sort((a,b) => a.choices.length - b.choices.length)
    const {task,choices} = open.shift()!
    const conflicts = peers.get(task.id)!
    for (const choice of choices) {
      if (!remaining || trial.size + open.length + 1 <= picks.size) return
      const model = modelFor(choice,trial)
      if (!model) continue
      remaining--
      trial.set(task.id, { id:task.id, agent:choice.agent, model, checked:choice.checked })
      explore(open.map(row => !conflicts.has(row.task) ? row :
        { ...row, choices:row.choices.filter(item => item.agent !== choice.agent) }))
      trial.delete(task.id)
      if (!open.some(row => conflicts.has(row.task) || (fresh.has(task.id) && fresh.has(row.task.id)))) return
    }
  }
  explore(todo)

  // Only redistribute equivalent, measured options once the review slots
  // are settled. Do not trade away a quota observation or a preferred model
  // for concurrency. No session, provider capacity or turn is reserved here.
  const width = Math.min(def.policy.parallel, budget.limits ?
    budget.limits.parallel - budget.outstanding : def.policy.parallel)
  if (width > 1) for (const level of layers(def.nodes) ?? []) {
    const counts = new Map<Agent,number>()
    for (const task of level) {
      const id = task.agent ?? picks.get(task.id)?.agent
      if (id) counts.set(id,(counts.get(id) ?? 0) + 1)
    }
    for (const task of level.slice().reverse()) {
      if (counts.size >= width) break
      const pick = picks.get(task.id)
      if (!pick || (counts.get(pick.agent) ?? 0) < 2 || task.energy?.candidate?.agent === pick.agent) continue
      const peersTaken = new Set([...peers.get(task.id)!].map(node => picks.get(node.id)?.agent))
      const alternate = todo.find(row => row.task === task)?.choices.find(choice =>
        choice.checked && !counts.has(choice.agent) && !peersTaken.has(choice.agent) && modelFor(choice,picks))
      const model = alternate && modelFor(alternate,picks)
      if (!alternate || !model) continue
      counts.set(pick.agent,counts.get(pick.agent)! - 1)
      counts.set(alternate.agent,1)
      picks.set(task.id, { id:task.id,agent:alternate.agent,model,checked:true })
    }
  }
  const ordered = tasks.flatMap(n => picks.get(n.id) ?? [])
  const result: Assignment = { picks:ordered, ...(assigned.length && { assigned }) }
  if (missingFixed || tasks.some(t => fresh.has(t.id) && !t.agent && !picks.has(t.id))) {
    result.problem = '部分复核或独立复算缺少可用的独立空白会话。请核对各自的连接、模型和指派。'
  } else if (picks.size < todo.length) {
    result.problem = '部分节点未找到可用或独立的会话，请核对后手动指派。'
  } else if (assigned.some(item => 'issue' in item)) {
    result.problem = '部分已有指派当前不可用。请核对后手动修改，已有选择仍然保留。'
  }
  return result
}
