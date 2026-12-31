// In-memory, project-scoped view. Never initiate a quota read or persist
// account, runtime, session or grant information in a suggestion.
import { previewHostFor } from '../agentCapability.ts'
import { antigravityWindows } from '../antigravityQuota.ts'
import { currentAccount, LIVE_MS, measured, type QuotaHost } from '../quotaModel.ts'
import { codexOrdinaryQuota, parseQuotaEvidence, windowLabel, type AgentAuthSnapshot,
  type CodexAccountSnapshot } from '../agentAccountModel.ts'
import { conversationText } from '../conversationText.ts'
import { agents, type Agent, type Destination, type Flow, type NodeRun, type NodeSpec, type SessionChoice } from './contract.ts'
import { routable } from './model.ts'
import type { UnifiedSession } from '../unifiedSession'

type Reading = { name: string; remaining: number | null; reset: number | null }
export type Sample = {
  group: 'Codex 订阅' | 'Gemini Models' | 'Claude and GPT models'
  sampledAt: number; expires: number; allowed: boolean | null; windows: Reading[]
}
export type EnergySlot = {
  agent: Agent; ready: boolean; models: string[]; stoppable: number; resume: 'thread' | 'acp' | null
  runtimeId: string | null; catalogEpoch: number | null; samples: Sample[]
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
  return [{ group: 'Codex 订阅', sampledAt: s.readAt * 1000, expires, allowed, windows }]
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
    samples.push({ group, sampledAt, expires, allowed: windows.every(w => w.remaining !== null && w.remaining > 0), windows })
  }
  return samples
}

const flash = '["deepseek-account","deepseek-flash"]'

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
    const state = key ? preview?.agents[key] : null
    const codex = agent === 'codex'
    const c = host.codexRuntime
    const active = codex ? c?.connected && c.blocked === false && c.hasModels && !!c.epoch && host.codexDiscovered === true
      : preview && !preview.closed && !preview.storeError && state?.connected && !state.connecting && state.blocked === false &&
        state.authState !== 'needsLogin' && (!state.macLifecycle || state.macLifecycle.phase === 'connected')
    const matches = host.manifests.filter(m => m.agentId === agent)
    const manifest = matches.length === 1 ? matches[0] : undefined
    const runtimeId = (codex ? runtime : state?.runtime) || null
    const entry = auth?.agents[agent]
    const conflict = entry?.auth.billingSource === 'payg_api' || entry?.auth.status === 'blocked' ||
      entry?.flow.state === 'waiting' || entry?.flow.state === 'cancelling' ||
      (codex ? host.codexBusy || snapshot?.account.type === 'apiKey' || snapshot?.quota.accountMatched === false ||
        (snapshot && !currentAccount(host, auth, snapshot, now))
        : state?.sendBlockedReason || entry?.auth.status === 'signedOut')
    const connected = !!(online && active && runtimeId && routable(agent) && manifest?.executionScope === 'local' &&
      manifest.availability === 'ready' && manifest.capabilities.plainTextChat && !conflict)
    const catalog = connected ? manifest!.models.map(m => m.id) : []
    const counts = new Map<string, number>()
    for (const id of catalog) counts.set(id, (counts.get(id) ?? 0) + 1)
    const models = catalog.filter(m => counts.get(m) === 1 && m && m.trim() === m &&
      m.length <= 512 && !/[\r\n]/.test(m) && conversationText(m) === m &&
      (agent !== 'deepseek-harness' || m === flash))
    const ready = connected && models.length > 0
    const hello = state?.hello
    const resume = !ready ? null : codex ? 'thread' : hello?.protocolVersion === 1 && hello.sessionList &&
      (hello.sessionResume || hello.loadSession) ? 'acp' : null
    // A restricted agent can still report why it is unavailable.
    const samples = !online || !active || !runtimeId || entry?.auth.billingSource === 'payg_api' ? [] : codex ? codexSamples(host, auth, snapshot, now)
      : agent === 'antigravity' ? agySamples(host, auth) : []
    return { agent, ready, models, resume, stoppable: stops.get(agent) ?? 0, samples,
      runtimeId: active && online ? runtimeId : null, catalogEpoch: codex && active && online ? c?.epoch ?? null : null }
  })
  return { projectId, slots }
}

export function status(sample: Sample | undefined, now: number) {
  if (!sample) return 'unknown'
  if (!Number.isFinite(now) || sample.sampledAt > now || sample.expires <= now) return 'stale'
  return sample.allowed === true ? 'available' : sample.allowed === false ? 'restricted' : 'unknown'
}

export function matching(slot: EnergySlot | undefined, target: Destination) {
  if (!slot?.ready || !slot.models.includes(target.model) || slot.runtimeId !== target.runtimeId || slot.catalogEpoch !== target.catalogEpoch) return undefined
  const group = slot.agent === 'codex' ? 'Codex 订阅' : slot.agent !== 'antigravity' ? null :
    target.model.startsWith('gemini-') ? 'Gemini Models' :
      target.model.startsWith('gpt-') || target.model.startsWith('claude-') ? 'Claude and GPT models' : null
  return slot.samples.find(s => s.group === group)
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
  const fresh = node.role === 'auditor' || flow.definition.nodes.some(n => n.blindPeer === node.id)
  const chosen = !flow.requirementsUnavailable ? node.energy?.candidate : undefined
  const counts = new Map<string, number>()
  for (const choice of sessions) {
    const key = choice.agent + ':' + choice.id
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const options = (run.routes ?? []).map(route => {
    const slot = frame?.projectId === flow.projectId ? frame.slots.find(s => s.agent === route.agent) : undefined
    const models = new Map<string, ReturnType<typeof status>>()
    for (const choice of sessions) {
      const t = choice.target
      if (!choice.available || !t || choice.agent !== route.agent || (fresh && choice.empty !== true) ||
          (frame && (!slot?.ready || !slot.models.includes(t.model) || t.runtimeId !== slot.runtimeId || t.catalogEpoch !== slot.catalogEpoch)) ||
          !t.model || t.model !== conversationText(t.model) || counts.get(choice.agent + ':' + choice.id) !== 1 ||
          (route.agent === 'deepseek-harness' && t.model !== flash) || !routable(route.agent)) continue
      models.set(t.model, status(matching(slot, t), now))
    }
    const possible = [...models].filter(([, s]) => s === 'available' || s === 'unknown')
    const checked = possible.some(([, s]) => s === 'available')
    const eligible = possible.filter(([, s]) => !checked || s === 'available')
    const preferred = eligible.find(([model]) => chosen?.agent === route.agent && chosen.model === model)
    const model = preferred?.[0] ?? eligible[0]?.[0]
    const ready = !!model && !global && !route.blocked && !route.active && !route.unknown
    return { ...route, slot, model, models, checked, ready, matches: !!preferred }
  })
  // Stable sort preserves native independence, fallback and project history
  // ordering within each group. No cross-vendor conversion or inferred prices.
  const suggestion = options.filter(o => o.ready).sort((a, b) =>
    Number(b.checked) - Number(a.checked) || Number(b.matches) - Number(a.matches))[0]
  return { options, suggestion, fresh, global }
}
