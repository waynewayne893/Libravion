import type { TaskInspect } from './continuityModel.ts'
import type { Observation, ObservationStatus } from './observation.ts'
import { aggregateObservationStatus, isCompleteKnown } from './observation.ts'

export type SchedulerQuery =
  | { kind: 'pools' }
  | { kind: 'quota'; pool: string }
  | { kind: 'agents'; task: number }
  | { kind: 'policy' }
  | { kind: 'evaluate'; task: number }
  | { kind: 'reservations'; task: number }
  | { kind: 'usage'; task: number }

export type QuotaSample = {
  schema: number
  window: string
  status: string
  remaining: number | null
  limit: number | null
  reset: number | null
  observed: number
  valid_until: number
  source: string
  grade: string
  evidence: string
}

export type PoolLimits = {
  capacity: number
  concurrency: number
  state: string
  windows: string[]
}

export type PoolSnapshot = {
  id: string
  revision: number
  limits: PoolLimits
  reserved: number
  free: number
  concurrent: number
  samples: Record<string, [number, QuotaSample]>
  remaining: number | null
  valid_until: number | null
  blockers: string[]
}

export type QuotaHistoryEntry = {
  id: number
  sample: QuotaSample
}

export type RuntimeEntity = {
  id: string
  provider_id: string
  agent_id: string
  adapter_id: string
  adapter_version: string
  account_id: string
  location: string
  resource_pool: string | null
}

export type SchedulerAgentEntry = {
  runtime: RuntimeEntity
  availability: string
}

export type PolicyBody = {
  agent: string | null
  preferred: string[]
  forbidden: string[]
  reserve: Record<string, number>
  min_complexity: Record<string, number>
  max_micros: number | null
  prefer_by_capability: Record<string, string[]>
}

export type PolicySnapshot = {
  version: number
  policy: PolicyBody
}

export type EstimateValue = {
  value: number
  grade: string
  evidence: string
}

export type CandidateFactors = {
  preferred: number | null
  role: number | null
  capacity_margin: number
  extras: number
  verified_deliveries: string[]
  headroom: number | null
  micros: EstimateValue | null
  seconds: EstimateValue | null
}

export type CandidateSnapshot = {
  runtime: string
  agent: string
  provider: string | null
  model: string | null
  account: string
  fault_domain: string | null
  pool: PoolSnapshot | null
  evidence: string
  valid_until: number
  offer_digest: string
  factors: CandidateFactors
  blockers: string[]
  pending: string[]
}

export type AssignmentIntent = {
  task: number
  stage: string
  attempt: number
  dispatch: string
  runtime: string
  pool: string
  units: number
  fingerprint: string
}

export type ReviewPlan = {
  deterministic_tests: boolean
  human_acceptance: boolean
  independent: boolean
  scope: string
  authority: string
}

export type HandoverPlan = {
  execution: string
  previous_runtime: string
  blocked_alternatives: string[]
  requires: string[]
}

export type SchedulerDecision = {
  schema: 1
  policy_version: number | null
  blocked: boolean
  blockers: string[]
  recommended: CandidateSnapshot | null
  alternatives: CandidateSnapshot[]
  rejected: CandidateSnapshot[]
  intent: AssignmentIntent | null
  review: ReviewPlan | null
  handover: HandoverPlan | null
  automatic_dispatch: boolean
}

export type ReservationRecord = {
  dispatch: string
  instance: string
  pool: string
  units: number
  state: string
  expires: number
  reason: string | null
  policy: number
  created: number
  changed: number
  plan: CandidateSnapshot | null
  execution: string | null
  ownership: string | null
}

export type UsageDetail = {
  started: number | null
  ended: number | null
  tokens: number | null
  cost_micros: number | null
  interventions: number | null
  rework: number | null
  tests: boolean | null
  delivery: string | null
  failure: string | null
  source: string
  evidence: string
}

export type UsageLedgerRecord = {
  dispatch: string
  task: number
  attempt: number
  stage: string
  provider: string | null
  agent: string | null
  runtime: string | null
  pool: string
  usage: UsageDetail
}

export type SharedPoolRelation = {
  poolId: string
  pool: PoolSnapshot | null
  runtimes: string[]
  accounts: string[]
  faultDomains: string[]
  shared: boolean
}

export type UnknownOccupancyItem = {
  source: 'reservation' | 'decision' | 'handover' | 'continuity'
  title: string
  detail: string
  dispatch: string | null
  runtime: string | null
  pool: string | null
}

// UI-F06: scheduler queries are task-scoped. There is no authoritative global
// UNKNOWN-occupancy projection, so a selected Task's item count must never be
// presented as a workspace-wide total.
export type UnknownOccupancyScope = {
  taskScoped: boolean
  taskId: number | null
  count: number | null
  label: string
  note: string
  empty: string
}

export function describeUnknownOccupancyScope(
  taskId: number | null,
  count: number | null,
): UnknownOccupancyScope {
  if (taskId === null) {
    return {
      taskScoped: false,
      taskId: null,
      count: null,
      label: 'UNKNOWN / 未释放占用（无权威全局观测）',
      note: '未选择治理 Task；调度器没有权威全局观测，全局 UNKNOWN / 未释放占用未知，不能推断为 0。',
      empty: 'UNKNOWN：未选择治理 Task。scheduler IPC 只有按 task 的 reservations/evaluate 查询，没有权威全局观测，不能确认全局无 UNKNOWN 或未释放占用。',
    }
  }
  if (count === null) {
    return {
      taskScoped: true,
      taskId,
      count: null,
      label: `UNKNOWN / 未释放占用（仅 Task #${taskId}，非全局；观测未完成）`,
      note: `仅所选 Task #${taskId} 的 reservations/evaluate/inspect 结果；观测未完成或不完整，不能给出确定计数（不能推断为 0）。`,
      empty: `Task #${taskId} 的观测未完成或不完整；不能确认无未释放占用。`,
    }
  }
  return {
    taskScoped: true,
    taskId,
    count,
    label: `UNKNOWN / 未释放占用（仅 Task #${taskId}，非全局）`,
    note: `仅所选 Task #${taskId} 的 reservations/evaluate/inspect 完整观测；非全局计数（按 dispatch 去重的实例数），另列阻断信号数。`,
    empty: `Task #${taskId} 的完整观测未返回未释放执行实例；仅此 Task 范围，不能推断其他 Task 或全局无占用。`,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`Scheduler 字段 ${label} 非字符串`)
  return value
}

function asOptionalString(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error(`Scheduler 字段 ${label} 非可空字符串`)
  return value
}

function asNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Scheduler 字段 ${label} 非有效数字`)
  }
  return value
}

function asOptionalNumber(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Scheduler 字段 ${label} 非可空数字`)
  }
  return value
}

function asBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`Scheduler 字段 ${label} 非布尔值`)
  return value
}

function asOptionalBoolean(value: unknown, label: string): boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'boolean') throw new Error(`Scheduler 字段 ${label} 非可空布尔值`)
  return value
}

function asStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`Scheduler 字段 ${label} 非数组`)
  return value.map((item, idx) => asString(item, `${label}[${idx}]`))
}

function unwrapEnvelope(raw: unknown): unknown {
  if (!isRecord(raw) || raw.schema !== 1 || !('data' in raw)) {
    throw new Error('Scheduler IPC 返回未知 schema 或缺少 data 字段')
  }
  return raw.data
}

function parseSample(raw: unknown, label: string): QuotaSample {
  if (!isRecord(raw)) throw new Error(`Scheduler 字段 ${label} 非对象`)
  return {
    schema: asNumber(raw.schema, `${label}.schema`),
    window: asString(raw.window, `${label}.window`),
    status: asString(raw.status, `${label}.status`),
    remaining: asOptionalNumber(raw.remaining, `${label}.remaining`),
    limit: asOptionalNumber(raw.limit, `${label}.limit`),
    reset: asOptionalNumber(raw.reset, `${label}.reset`),
    observed: asNumber(raw.observed, `${label}.observed`),
    valid_until: asNumber(raw.valid_until, `${label}.valid_until`),
    source: asString(raw.source, `${label}.source`),
    grade: asString(raw.grade, `${label}.grade`),
    evidence: asString(raw.evidence, `${label}.evidence`),
  }
}

function parsePool(raw: unknown, label: string): PoolSnapshot {
  if (!isRecord(raw) || !isRecord(raw.limits)) {
    throw new Error(`Scheduler 字段 ${label} 缺少 Pool 或 limits 对象`)
  }
  const samples: Record<string, [number, QuotaSample]> = {}
  if (isRecord(raw.samples)) {
    for (const [win, pair] of Object.entries(raw.samples)) {
      if (!Array.isArray(pair) || pair.length !== 2) {
        throw new Error(`Scheduler 字段 ${label}.samples.${win} 非二元组`)
      }
      samples[win] = [
        asNumber(pair[0], `${label}.samples.${win}[0]`),
        parseSample(pair[1], `${label}.samples.${win}[1]`),
      ]
    }
  }
  return {
    id: asString(raw.id, `${label}.id`),
    revision: asNumber(raw.revision, `${label}.revision`),
    limits: {
      capacity: asNumber(raw.limits.capacity, `${label}.limits.capacity`),
      concurrency: asNumber(raw.limits.concurrency, `${label}.limits.concurrency`),
      state: asString(raw.limits.state, `${label}.limits.state`),
      windows: asStringArray(raw.limits.windows, `${label}.limits.windows`),
    },
    reserved: asNumber(raw.reserved, `${label}.reserved`),
    free: asNumber(raw.free, `${label}.free`),
    concurrent: asNumber(raw.concurrent, `${label}.concurrent`),
    samples,
    remaining: asOptionalNumber(raw.remaining, `${label}.remaining`),
    valid_until: asOptionalNumber(raw.valid_until, `${label}.valid_until`),
    blockers: asStringArray(raw.blockers, `${label}.blockers`),
  }
}

function parseEstimate(raw: unknown, label: string): EstimateValue | null {
  if (raw === null || raw === undefined) return null
  if (!isRecord(raw)) throw new Error(`Scheduler 字段 ${label} 非对象`)
  return {
    value: asNumber(raw.value, `${label}.value`),
    grade: asString(raw.grade, `${label}.grade`),
    evidence: asString(raw.evidence, `${label}.evidence`),
  }
}

function parseCandidate(raw: unknown, label: string): CandidateSnapshot {
  if (!isRecord(raw) || !isRecord(raw.factors)) {
    throw new Error(`Scheduler 字段 ${label} 缺少 Candidate 或 factors`)
  }
  return {
    runtime: asString(raw.runtime, `${label}.runtime`),
    agent: asString(raw.agent, `${label}.agent`),
    provider: asOptionalString(raw.provider, `${label}.provider`),
    model: asOptionalString(raw.model, `${label}.model`),
    account: asString(raw.account, `${label}.account`),
    fault_domain: asOptionalString(raw.fault_domain, `${label}.fault_domain`),
    pool: raw.pool === null || raw.pool === undefined ? null : parsePool(raw.pool, `${label}.pool`),
    evidence: asString(raw.evidence, `${label}.evidence`),
    valid_until: asNumber(raw.valid_until, `${label}.valid_until`),
    offer_digest: asString(raw.offer_digest, `${label}.offer_digest`),
    factors: {
      preferred: asOptionalNumber(raw.factors.preferred, `${label}.factors.preferred`),
      role: asOptionalNumber(raw.factors.role, `${label}.factors.role`),
      capacity_margin: asNumber(raw.factors.capacity_margin, `${label}.factors.capacity_margin`),
      extras: asNumber(raw.factors.extras, `${label}.factors.extras`),
      verified_deliveries: asStringArray(
        raw.factors.verified_deliveries,
        `${label}.factors.verified_deliveries`,
      ),
      headroom: asOptionalNumber(raw.factors.headroom, `${label}.factors.headroom`),
      micros: parseEstimate(raw.factors.micros, `${label}.factors.micros`),
      seconds: parseEstimate(raw.factors.seconds, `${label}.factors.seconds`),
    },
    blockers: asStringArray(raw.blockers, `${label}.blockers`),
    pending: asStringArray(raw.pending, `${label}.pending`),
  }
}

export function parsePoolsResponse(raw: unknown): PoolSnapshot[] {
  const data = unwrapEnvelope(raw)
  if (!Array.isArray(data)) throw new Error('Scheduler pools 响应非数组')
  return data
    .filter(item => item !== null && item !== undefined)
    .map((item, idx) => parsePool(item, `pools[${idx}]`))
}

export function parseQuotaHistoryResponse(raw: unknown): QuotaHistoryEntry[] {
  const data = unwrapEnvelope(raw)
  if (!Array.isArray(data)) throw new Error('Scheduler quota 响应非数组')
  return data.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`quota[${idx}] 非对象`)
    return {
      id: asNumber(item.id, `quota[${idx}].id`),
      sample: parseSample(item.sample, `quota[${idx}].sample`),
    }
  })
}

export function parseAgentsResponse(raw: unknown): SchedulerAgentEntry[] {
  const data = unwrapEnvelope(raw)
  if (!Array.isArray(data)) throw new Error('Scheduler agents 响应非数组')
  return data.map((item, idx) => {
    if (!isRecord(item) || !isRecord(item.runtime)) {
      throw new Error(`agents[${idx}] 缺少 runtime 对象`)
    }
    const r = item.runtime
    return {
      runtime: {
        id: asString(r.id, `agents[${idx}].runtime.id`),
        provider_id: asString(r.provider_id, `agents[${idx}].runtime.provider_id`),
        agent_id: asString(r.agent_id, `agents[${idx}].runtime.agent_id`),
        adapter_id: asString(r.adapter_id, `agents[${idx}].runtime.adapter_id`),
        adapter_version: asString(r.adapter_version, `agents[${idx}].runtime.adapter_version`),
        account_id: asString(r.account_id, `agents[${idx}].runtime.account_id`),
        location: asString(r.location, `agents[${idx}].runtime.location`),
        resource_pool: asOptionalString(r.resource_pool, `agents[${idx}].runtime.resource_pool`),
      },
      availability: asString(item.availability, `agents[${idx}].availability`),
    }
  })
}

export function parsePolicyResponse(raw: unknown): PolicySnapshot | null {
  const data = unwrapEnvelope(raw)
  if (data === null || data === undefined) return null
  if (!isRecord(data) || !isRecord(data.policy)) {
    throw new Error('Scheduler policy 响应无效')
  }
  const p = data.policy
  const reserve: Record<string, number> = {}
  if (isRecord(p.reserve)) {
    for (const [k, v] of Object.entries(p.reserve)) {
      reserve[k] = asNumber(v, `policy.reserve.${k}`)
    }
  }
  const minComplexity: Record<string, number> = {}
  if (isRecord(p.min_complexity)) {
    for (const [k, v] of Object.entries(p.min_complexity)) {
      minComplexity[k] = asNumber(v, `policy.min_complexity.${k}`)
    }
  }
  const preferByCap: Record<string, string[]> = {}
  if (isRecord(p.prefer_by_capability)) {
    for (const [k, v] of Object.entries(p.prefer_by_capability)) {
      preferByCap[k] = asStringArray(v, `policy.prefer_by_capability.${k}`)
    }
  }
  return {
    version: asNumber(data.version, 'policy.version'),
    policy: {
      agent: asOptionalString(p.agent, 'policy.agent'),
      preferred: Array.isArray(p.preferred) ? asStringArray(p.preferred, 'policy.preferred') : [],
      forbidden: Array.isArray(p.forbidden) ? asStringArray(p.forbidden, 'policy.forbidden') : [],
      reserve,
      min_complexity: minComplexity,
      max_micros: asOptionalNumber(p.max_micros, 'policy.max_micros'),
      prefer_by_capability: preferByCap,
    },
  }
}

export function parseEvaluateResponse(raw: unknown): SchedulerDecision {
  const data = unwrapEnvelope(raw)
  if (!isRecord(data) || data.schema !== 1) {
    throw new Error('Scheduler evaluate 响应缺少 schema=1')
  }
  const intent =
    data.intent === null || data.intent === undefined
      ? null
      : (() => {
          if (!isRecord(data.intent)) throw new Error('evaluate.intent 非对象')
          return {
            task: asNumber(data.intent.task, 'intent.task'),
            stage: asString(data.intent.stage, 'intent.stage'),
            attempt: asNumber(data.intent.attempt, 'intent.attempt'),
            dispatch: asString(data.intent.dispatch, 'intent.dispatch'),
            runtime: asString(data.intent.runtime, 'intent.runtime'),
            pool: asString(data.intent.pool, 'intent.pool'),
            units: asNumber(data.intent.units, 'intent.units'),
            fingerprint: asString(data.intent.fingerprint, 'intent.fingerprint'),
          }
        })()

  const review =
    data.review === null || data.review === undefined
      ? null
      : (() => {
          if (!isRecord(data.review)) throw new Error('evaluate.review 非对象')
          return {
            deterministic_tests: asBoolean(
              data.review.deterministic_tests,
              'review.deterministic_tests',
            ),
            human_acceptance: asBoolean(data.review.human_acceptance, 'review.human_acceptance'),
            independent: asBoolean(data.review.independent, 'review.independent'),
            scope: asString(data.review.scope, 'review.scope'),
            authority: asString(data.review.authority, 'review.authority'),
          }
        })()

  const handover =
    data.handover === null || data.handover === undefined
      ? null
      : (() => {
          if (!isRecord(data.handover)) throw new Error('evaluate.handover 非对象')
          return {
            execution: asString(data.handover.execution, 'handover.execution'),
            previous_runtime: asString(data.handover.previous_runtime, 'handover.previous_runtime'),
            blocked_alternatives: asStringArray(
              data.handover.blocked_alternatives,
              'handover.blocked_alternatives',
            ),
            requires: asStringArray(data.handover.requires, 'handover.requires'),
          }
        })()

  const alts = Array.isArray(data.alternatives) ? data.alternatives : []
  const rejs = Array.isArray(data.rejected) ? data.rejected : []

  return {
    schema: 1,
    policy_version: asOptionalNumber(data.policy_version, 'evaluate.policy_version'),
    blocked: asBoolean(data.blocked, 'evaluate.blocked'),
    blockers: asStringArray(data.blockers, 'evaluate.blockers'),
    recommended:
      data.recommended === null || data.recommended === undefined
        ? null
        : parseCandidate(data.recommended, 'evaluate.recommended'),
    alternatives: alts.map((c, idx) => parseCandidate(c, `evaluate.alternatives[${idx}]`)),
    rejected: rejs.map((c, idx) => parseCandidate(c, `evaluate.rejected[${idx}]`)),
    intent,
    review,
    handover,
    automatic_dispatch: asBoolean(data.automatic_dispatch, 'evaluate.automatic_dispatch'),
  }
}

export function parseReservationsResponse(raw: unknown): ReservationRecord[] {
  const data = unwrapEnvelope(raw)
  if (!Array.isArray(data)) throw new Error('Scheduler reservations 响应非数组')
  return data.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`reservations[${idx}] 非对象`)
    let plan: CandidateSnapshot | null = null
    if (isRecord(item.plan) && 'factors' in item.plan) {
      plan = parseCandidate(item.plan, `reservations[${idx}].plan`)
    }
    return {
      dispatch: asString(item.dispatch, `reservations[${idx}].dispatch`),
      instance: asString(item.instance, `reservations[${idx}].instance`),
      pool: asString(item.pool, `reservations[${idx}].pool`),
      units: asNumber(item.units, `reservations[${idx}].units`),
      state: asString(item.state, `reservations[${idx}].state`),
      expires: asNumber(item.expires, `reservations[${idx}].expires`),
      reason: asOptionalString(item.reason, `reservations[${idx}].reason`),
      policy: asNumber(item.policy, `reservations[${idx}].policy`),
      created: asNumber(item.created, `reservations[${idx}].created`),
      changed: asNumber(item.changed, `reservations[${idx}].changed`),
      plan,
      execution: asOptionalString(item.execution, `reservations[${idx}].execution`),
      ownership: asOptionalString(item.ownership, `reservations[${idx}].ownership`),
    }
  })
}

export function parseUsageResponse(raw: unknown): UsageLedgerRecord[] {
  const data = unwrapEnvelope(raw)
  if (!Array.isArray(data)) throw new Error('Scheduler usage 响应非数组')
  return data.map((item, idx) => {
    if (!isRecord(item) || !isRecord(item.usage)) {
      throw new Error(`usage[${idx}] 缺少 usage 对象`)
    }
    const u = item.usage
    return {
      dispatch: asString(item.dispatch, `usage[${idx}].dispatch`),
      task: asNumber(item.task, `usage[${idx}].task`),
      attempt: asNumber(item.attempt, `usage[${idx}].attempt`),
      stage: asString(item.stage, `usage[${idx}].stage`),
      provider: asOptionalString(item.provider, `usage[${idx}].provider`),
      agent: asOptionalString(item.agent, `usage[${idx}].agent`),
      runtime: asOptionalString(item.runtime, `usage[${idx}].runtime`),
      pool: asString(item.pool, `usage[${idx}].pool`),
      usage: {
        started: asOptionalNumber(u.started, `usage[${idx}].usage.started`),
        ended: asOptionalNumber(u.ended, `usage[${idx}].usage.ended`),
        tokens: asOptionalNumber(u.tokens, `usage[${idx}].usage.tokens`),
        cost_micros: asOptionalNumber(u.cost_micros, `usage[${idx}].usage.cost_micros`),
        interventions: asOptionalNumber(u.interventions, `usage[${idx}].usage.interventions`),
        rework: asOptionalNumber(u.rework, `usage[${idx}].usage.rework`),
        tests: asOptionalBoolean(u.tests, `usage[${idx}].usage.tests`),
        delivery: asOptionalString(u.delivery, `usage[${idx}].usage.delivery`),
        failure: asOptionalString(u.failure, `usage[${idx}].usage.failure`),
        source: asString(u.source, `usage[${idx}].usage.source`),
        evidence: asString(u.evidence, `usage[${idx}].usage.evidence`),
      },
    }
  })
}

export function deriveSharedPoolRelations(params: {
  pools: readonly PoolSnapshot[]
  agents: readonly SchedulerAgentEntry[]
  decision: SchedulerDecision | null
  reservations: readonly ReservationRecord[]
}): { relations: SharedPoolRelation[]; unboundRuntimes: SchedulerAgentEntry[] } {
  const map = new Map<
    string,
    {
      pool: PoolSnapshot | null
      runtimes: Set<string>
      accounts: Set<string>
      faultDomains: Set<string>
    }
  >()

  const ensurePool = (poolId: string, poolObj: PoolSnapshot | null = null) => {
    const existing = map.get(poolId)
    if (existing) {
      if (!existing.pool && poolObj) existing.pool = poolObj
      return existing
    }
    const created = {
      pool: poolObj,
      runtimes: new Set<string>(),
      accounts: new Set<string>(),
      faultDomains: new Set<string>(),
    }
    map.set(poolId, created)
    return created
  }

  for (const p of params.pools) {
    ensurePool(p.id, p)
  }

  const unboundRuntimes: SchedulerAgentEntry[] = []
  for (const entry of params.agents) {
    if (entry.runtime.resource_pool) {
      const bucket = ensurePool(entry.runtime.resource_pool)
      bucket.runtimes.add(entry.runtime.id)
      bucket.accounts.add(entry.runtime.account_id)
    } else {
      unboundRuntimes.push(entry)
    }
  }

  const allCandidates: CandidateSnapshot[] = []
  if (params.decision) {
    if (params.decision.recommended) allCandidates.push(params.decision.recommended)
    allCandidates.push(...params.decision.alternatives, ...params.decision.rejected)
  }
  for (const c of allCandidates) {
    if (c.pool) {
      const bucket = ensurePool(c.pool.id, c.pool)
      bucket.runtimes.add(c.runtime)
      bucket.accounts.add(c.account)
      if (c.fault_domain) bucket.faultDomains.add(c.fault_domain)
    }
  }
  for (const r of params.reservations) {
    const bucket = ensurePool(r.pool)
    if (r.plan) {
      bucket.runtimes.add(r.plan.runtime)
      bucket.accounts.add(r.plan.account)
      if (r.plan.fault_domain) bucket.faultDomains.add(r.plan.fault_domain)
    }
  }

  const relations: SharedPoolRelation[] = Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([poolId, info]) => {
      const runtimes = Array.from(info.runtimes).sort()
      const accounts = Array.from(info.accounts).sort()
      const faultDomains = Array.from(info.faultDomains).sort()
      return {
        poolId,
        pool: info.pool,
        runtimes,
        accounts,
        faultDomains,
        shared: runtimes.length > 1 || accounts.length > 1,
      }
    })

  return { relations, unboundRuntimes }
}

export type UnknownOccupancyInstance = {
  dispatch: string
  sources: UnknownOccupancyItem['source'][]
  title: string
  detail: string
  runtime: string | null
  pool: string | null
}

export type UnknownOccupancyReport = {
  signals: UnknownOccupancyItem[]
  instances: UnknownOccupancyInstance[]
  signalCount: number
  instanceCount: number
}

export type UnknownOccupancySummary = {
  status: ObservationStatus
  complete: boolean
  count: number | null
  signalCount: number | null
  report: UnknownOccupancyReport | null
  scope: UnknownOccupancyScope
  missing: string[]
}

// A reservation and a continuity head with the same dispatch are the same
// execution instance. Count distinct execution instances by dispatch; keep
// decision/handover blockers as separately named blocking signals.
export function deriveUnknownOccupancyReport(params: {
  reservations: readonly ReservationRecord[]
  decision: SchedulerDecision | null
  inspect: TaskInspect | null
}): UnknownOccupancyReport {
  const signals: UnknownOccupancyItem[] = []
  const instances = new Map<string, UnknownOccupancyInstance>()
  const addInstance = (
    dispatch: string,
    source: UnknownOccupancyItem['source'],
    title: string,
    detail: string,
    runtime: string | null,
    pool: string | null,
  ) => {
    const existing = instances.get(dispatch)
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source)
      if (!existing.detail.includes(detail)) existing.detail += ' · ' + detail
      existing.runtime = existing.runtime ?? runtime
      existing.pool = existing.pool ?? pool
    } else {
      instances.set(dispatch, { dispatch, sources: [source], title, detail, runtime, pool })
    }
  }

  for (const r of params.reservations) {
    const isUnknownOrHeld =
      r.state === 'reserved' ||
      r.state === 'bound' ||
      r.execution === 'UNKNOWN' ||
      (r.ownership !== null && r.ownership !== 'RELEASED')
    if (isUnknownOrHeld) {
      const title = r.dispatch
      const detail = `ownership=${r.ownership ?? '未绑定(reserved)'} · execution=${r.execution ?? '未开始'} · units=${r.units}`
      signals.push({
        source: 'reservation',
        title: `预占 ${r.dispatch} (${r.state})`,
        detail,
        dispatch: r.dispatch,
        runtime: r.plan?.runtime ?? null,
        pool: r.pool,
      })
      addInstance(r.dispatch, 'reservation', title, detail, r.plan?.runtime ?? null, r.pool)
    }
  }

  if (params.decision) {
    for (const blocker of params.decision.blockers) {
      if (blocker === 'legacy_occupancy_unknown' || blocker.startsWith('ownership/')) {
        signals.push({
          source: 'decision',
          title: `调度阻断：${blocker}`,
          detail: describeSchedulerBlocker(blocker),
          dispatch: null,
          runtime: null,
          pool: null,
        })
      }
    }
    if (params.decision.handover) {
      const h = params.decision.handover
      signals.push({
        source: 'handover',
        title: `移交受阻 · 前实例运行 ${h.previous_runtime} (${h.execution})`,
        detail: `禁止静默改派（${h.blocked_alternatives.join(', ') || '无备选'}），必须满足：${h.requires.join(' → ')}`,
        dispatch: null,
        runtime: h.previous_runtime,
        pool: null,
      })
    }
  }

  if (params.inspect?.head && params.inspect.head.ownership !== 'RELEASED') {
    const h = params.inspect.head
    const detail = `execution=${h.execution} · stop=${h.stop} · conflict=${h.conflict} · pause=${h.pause ?? '无'}`
    signals.push({
      source: 'continuity',
      title: `M4 所有权未释放 (${h.ownership}) · ${h.dispatch}`,
      detail,
      dispatch: h.dispatch,
      runtime: h.runtime,
      pool: null,
    })
    addInstance(h.dispatch, 'continuity', h.dispatch, detail, h.runtime, null)
  }

  const list = [...instances.values()]
  return { signals, instances: list, signalCount: signals.length, instanceCount: list.length }
}

export function summarizeUnknownOccupancyObservation(params: {
  taskId: number | null
  reservations: Observation<ReservationRecord[]>
  decision: Observation<SchedulerDecision | null>
  inspect: Observation<TaskInspect | null>
}): UnknownOccupancySummary {
  const required = [params.reservations, params.decision, params.inspect] as Observation<unknown>[]
  if (params.taskId === null) {
    return {
      status: 'not_loaded',
      complete: false,
      count: null,
      signalCount: null,
      report: null,
      scope: describeUnknownOccupancyScope(null, null),
      missing: ['未选择治理 Task'],
    }
  }
  const status = aggregateObservationStatus(required.map(item => item.status))
  const complete = required.every(item => isCompleteKnown(item))
  const report =
    complete
      ? deriveUnknownOccupancyReport({
          reservations: params.reservations.data ?? [],
          decision: params.decision.data,
          inspect: params.inspect.data,
        })
      : null
  return {
    status,
    complete,
    count: report ? report.instanceCount : null,
    signalCount: report ? report.signalCount : null,
    report,
    scope: describeUnknownOccupancyScope(params.taskId, report ? report.instanceCount : null),
    missing: status === 'known' && !complete ? ['观测数据不完整'] : [],
  }
}

export function describeSchedulerBlocker(code: string): string {
  if (code.startsWith('quota_missing/')) {
    return `额度窗口 ${code.slice('quota_missing/'.length)} 尚无观测样本`
  }
  if (code.startsWith('quota_stale/')) {
    return `额度窗口 ${code.slice('quota_stale/'.length)} 观测已过期、已到重置边界或结算后未重新观测`
  }
  if (code.startsWith('quota_unknown/')) {
    return `额度窗口 ${code.slice('quota_unknown/'.length)} 非实测 Observed 或状态为 Unknown`
  }
  if (code.startsWith('quota_exhausted/')) {
    return `额度窗口 ${code.slice('quota_exhausted/'.length)} 已耗尽`
  }
  if (code.startsWith('remaining_unknown/')) {
    return `额度窗口 ${code.slice('remaining_unknown/'.length)} 剩余量未知`
  }
  if (code.startsWith('ownership/')) {
    return `任务仍由前实例持有所有权 (${code.slice('ownership/'.length)})，未释放前禁止新派工`
  }
  if (code.startsWith('core/')) {
    return `M4 核心预检拒绝 (${code.slice('core/'.length)})`
  }
  switch (code) {
    case 'policy_missing':
      return '工作区尚未安装调度策略（scheduling_policy 为空）'
    case 'host_inputs_missing':
      return '宿主 Planner 未为当前任务注入现场 Demand 与 Offer（默认 Planner 为空）'
    case 'legacy_occupancy_unknown':
      return '存在未绑定到资源池的旧实例未释放占用，须先人工对账'
    case 'reservation_held':
      return '当前任务已有处于 reserved 或 bound 状态的占用'
    case 'duplicate_reservation':
      return 'dispatch 或 instance 与现有预占记录重复'
    case 'mixed_attempts':
      return 'Offer 中混杂了不同的 stage / attempt / expected_epoch'
    case 'no_eligible_candidate':
      return '没有候选 Runtime 通过全部硬门禁条件'
    case 'host_not_admitted':
      return '宿主未准入该 Adapter 投影（需 AdapterHub::register_projection 显式准入）'
    case 'start_unverified':
      return 'Start 能力缺少静态或运行时验证证据'
    case 'pool_missing':
      return 'Runtime 未绑定显式资源池或池限额尚未配置'
    case 'pool_unavailable':
      return '资源池当前状态非 available'
    case 'concurrency':
      return '资源池已达到并发上限'
    case 'capacity':
      return '资源池剩余容量低于任务需求 units'
    case 'quota_insufficient':
      return '最紧额度窗口剩余量扣除预占后不足'
    case 'reserve_floor':
      return '扣除策略保留下限 (reserve) 后余量不足'
    case 'forbidden':
      return '策略 forbidden 列表禁止该 Runtime'
    case 'reserved_for_complex':
      return '任务复杂度低于策略 min_complexity 门槛'
    case 'agent_pin':
      return '策略固定了其他 Agent'
    case 'location':
      return 'Runtime 执行位置与任务要求位置不一致'
    case 'cost_limit':
      return '费用未知或超出策略/需求上限 (max_micros)'
    case 'deadline':
      return '耗时未知或预计超过任务截止时间'
    case 'independent_review_not_in_contract':
      return '任务需要独立审查但契约未登记 risk_review=true'
    case 'runtime_evidence_stale':
      return 'Runtime 现场证据标签无效或已过期'
    case 'data_scope':
      return 'Runtime 数据范围未覆盖任务要求'
    case 'missing_capability':
      return 'Runtime 缺少任务要求的额外能力'
    case 'permit_scope':
      return 'Intent 参数摘要与 M4 许可范围不匹配'
    default:
      return code
  }
}

export function describePendingFactor(code: string): string {
  switch (code) {
    case 'cost_unknown':
      return '费用实测/估算未知'
    case 'duration_unknown':
      return '耗时实测/估算未知'
    case 'synthetic_only':
      return '仅含 Synthetic 合成额度样本，尚缺真实观测'
    case 'delivery_unverified':
      return '尚无经人工验收且 M4 complete 复验通过的历史同能力交付'
    default:
      return code
  }
}

export function describeEmptyPlannerState(params: {
  pools: readonly PoolSnapshot[]
  policy: PolicySnapshot | null
  agents: readonly SchedulerAgentEntry[]
  decision: SchedulerDecision | null
  taskId: number | null
}): string[] {
  const reasons: string[] = []
  if (params.pools.length === 0) {
    reasons.push('尚未配置任何 Resource Pool（pool_limits 为空）；默认 Planner 保持空白只读。')
  }
  if (!params.policy) {
    reasons.push('尚未安装调度策略（policy=null）；所有评估保持 blocked。')
  }
  if (params.agents.length === 0) {
    reasons.push('当前宿主进程内 AgentRegistry 未登记运行节点（默认生产 Planner 为空）。')
  }
  if (params.taskId === null) {
    reasons.push('尚未选择 M4 Task，无法评估任务级候选推荐、淘汰原因、预占与 Usage Ledger。')
  } else if (params.decision?.blockers.includes('host_inputs_missing')) {
    reasons.push(`任务 #${params.taskId} 在默认 Planner 中无宿主注入的 Demand/Offer（host_inputs_missing）。`)
  }
  return reasons
}

export type PolicyObservationState =
  | { kind: 'installed'; status: 'known'; policy: PolicySnapshot }
  | { kind: 'absent'; status: 'known'; policy: null }
  | { kind: 'pending'; status: 'not_loaded' | 'loading'; policy: null }
  | { kind: 'incomplete'; status: ObservationStatus; policy: null; missing: string[] }

// SMOKE-FINDING-01: policy=null is a legitimate Known result (no policy is
// installed), unlike a missing/unloaded policy read. Keep this policy-specific:
// the generic isCompleteKnown still treats `data === null` as incomplete for
// occupancy and other observations.
export function policyObservationState(
  observation: Observation<PolicySnapshot | null>,
): PolicyObservationState {
  if (observation.status === 'known') {
    if (observation.error !== null || observation.missing.length > 0) {
      return { kind: 'incomplete', status: 'known', policy: null, missing: observation.missing }
    }
    return observation.data === null
      ? { kind: 'absent', status: 'known', policy: null }
      : { kind: 'installed', status: 'known', policy: observation.data }
  }
  if (observation.status === 'loading' || observation.status === 'not_loaded') {
    return { kind: 'pending', status: observation.status, policy: null }
  }
  return {
    kind: 'incomplete',
    status: observation.status,
    policy: null,
    missing: observation.missing,
  }
}

export function isPolicyObservationComplete(
  observation: Observation<PolicySnapshot | null>,
): boolean {
  const state = policyObservationState(observation)
  return state.kind === 'installed' || state.kind === 'absent'
}

export function formatUnixSeconds(sec: number | null): string {
  if (sec === null || sec === undefined) return '未知 (null)'
  const d = new Date(sec * 1000)
  if (Number.isNaN(d.getTime())) return String(sec)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function formatCostMicros(micros: number | null): string {
  if (micros === null || micros === undefined) return '未知 (null)'
  return `${micros} μ (${(micros / 1_000_000).toFixed(4)} 基准单位)`
}
