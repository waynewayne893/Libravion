export interface Goal {
  objective: string
  scope: string
  constraints: string
  criteria: string[]
}

export interface Baseline {
  repository: string
  branch: string
  worktree: string
  sha: string
}

export interface TaskSpec {
  scope: string
  criteria: string[]
  baseline: Baseline
  sources: string[]
  decisions: string[]
  risks: string[]
  tests: string[]
  deliverables: string[]
  risk_review: boolean
  human: boolean
  capability: string
  complexity: number
}

export type GoalState = 'active' | 'paused' | 'completed' | 'cancelled' | 'archived'

export type ContinuityRequest =
  | { kind: 'create'; project: number; goal: Goal }
  | { kind: 'revise'; id: number; version: number; goal: Goal }
  | { kind: 'lifecycle'; id: number; version: number; state: GoalState }
  | {
      kind: 'task'
      goal: number
      version: number
      logical: string
      spec: TaskSpec
      dependencies: number[]
    }
  | { kind: 'depend'; task: number; dependency: number }
  | { kind: 'list'; project: number }
  | { kind: 'inspect'; task: number; baseline: Baseline }
  | { kind: 'lookup'; dispatch: string }

export type GoalRevisionRecord = {
  revision: number
  at: number
  goal: Goal
}

export type TaskSummary = {
  id: number
  logical: string
  revision: number
  epoch: number
  baseline: Baseline
}

export type GoalSummary = {
  id: number
  project: number
  state: string
  version: number
  revision: number
  created: number
  updated: number
  history: GoalRevisionRecord[]
  tasks: TaskSummary[]
}

export type AttemptStatusAxes = {
  execution: string
  review: string
  acceptance: string
}

export type AttemptLookup = {
  schema: 1
  dispatch: string
  task: number
  stage: string
  attempt: number
  instance: string
  epoch: number
  seq: number
  execution: string
  ownership: string
  stop: string
  pause: string | null
  proof: string | null
  decision: string | null
  conflict: number
  checkpoint: number
  fingerprint: string
  agent: string | null
  runtime: string | null
  status: AttemptStatusAxes
}

export type CheckpointWork = {
  output: string | null
  done: string[]
  remaining: string[]
  blockers: string[]
  files: string[]
  patch: string | null
  evidence: string
  artifacts: Record<string, string>
  tests: Record<string, string>
  recipient: string
  access: string
}

export type VerifiedCheckpoint = {
  // null means an older backend did not expose the checkpoint body schema.
  schema: number | null
  digest: string
  revision: number
  execution: string
  proof_digest: string | null
  work: CheckpointWork
}

export type FixedTaskContract = {
  schema: 1
  project: number
  logical: string
  goal: number
  revision: number
  contract: Goal
  spec: TaskSpec
  dependencies: number[]
}

export type CurrentGoalSnapshot = {
  revision: number
  state: string
  contract: Goal
}

export type TaskInspect = {
  schema: 1
  task: number
  fixed: FixedTaskContract
  current_goal: CurrentGoalSnapshot
  epoch: number
  head: AttemptLookup | null
  issues: string[]
  history: string[]
  checkpoint: VerifiedCheckpoint | null
  blocks: string[]
  requires_new_permit: boolean
  complete: boolean
}

export type ContinuityMutationResult =
  | {
      ok: true
      id: number
      eventReceived: boolean
      ambiguousReceipt: false
    }
  | {
      ok: false
      id: number | null
      eventReceived: boolean
      ambiguousReceipt: true
      error: string
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`Continuity 字段 ${label} 非字符串`)
  return value
}

function asOptionalString(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error(`Continuity 字段 ${label} 非可空字符串`)
  return value
}

function asNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Continuity 字段 ${label} 非有效数字`)
  }
  return value
}

function asBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`Continuity 字段 ${label} 非布尔值`)
  return value
}

function asStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`Continuity 字段 ${label} 非数组`)
  return value.map((item, idx) => asString(item, `${label}[${idx}]`))
}

function asNumberArray(value: unknown, label: string): number[] {
  if (!Array.isArray(value)) throw new Error(`Continuity 字段 ${label} 非数组`)
  return value.map((item, idx) => asNumber(item, `${label}[${idx}]`))
}

function asStringMap(value: unknown, label: string): Record<string, string> {
  if (!isRecord(value)) throw new Error(`Continuity 字段 ${label} 非映射`)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value)) {
    out[k] = asString(v, `${label}.${k}`)
  }
  return out
}

function parseGoal(raw: unknown, label = 'goal'): Goal {
  if (!isRecord(raw)) throw new Error(`Continuity 字段 ${label} 非对象`)
  return {
    objective: asString(raw.objective, `${label}.objective`),
    scope: asString(raw.scope, `${label}.scope`),
    constraints: asString(raw.constraints, `${label}.constraints`),
    criteria: asStringArray(raw.criteria, `${label}.criteria`),
  }
}

function parseBaseline(raw: unknown, label = 'baseline'): Baseline {
  if (!isRecord(raw)) throw new Error(`Continuity 字段 ${label} 非对象`)
  return {
    repository: asString(raw.repository, `${label}.repository`),
    branch: asString(raw.branch, `${label}.branch`),
    worktree: asString(raw.worktree, `${label}.worktree`),
    sha: asString(raw.sha, `${label}.sha`),
  }
}

function parseTaskSpec(raw: unknown, label = 'spec'): TaskSpec {
  if (!isRecord(raw)) throw new Error(`Continuity 字段 ${label} 非对象`)
  return {
    scope: asString(raw.scope, `${label}.scope`),
    criteria: asStringArray(raw.criteria, `${label}.criteria`),
    baseline: parseBaseline(raw.baseline, `${label}.baseline`),
    sources: asStringArray(raw.sources, `${label}.sources`),
    decisions: asStringArray(raw.decisions, `${label}.decisions`),
    risks: asStringArray(raw.risks, `${label}.risks`),
    tests: asStringArray(raw.tests, `${label}.tests`),
    deliverables: asStringArray(raw.deliverables, `${label}.deliverables`),
    risk_review: asBoolean(raw.risk_review, `${label}.risk_review`),
    human: asBoolean(raw.human, `${label}.human`),
    capability: asString(raw.capability, `${label}.capability`),
    complexity: asNumber(raw.complexity, `${label}.complexity`),
  }
}

export function parseContinuityWrite(raw: unknown): { schema: 1; id: number } {
  if (!isRecord(raw) || raw.schema !== 1) {
    throw new Error('Continuity 写入返回了未知或不支持的 schema 版本')
  }
  return {
    schema: 1,
    id: asNumber(raw.id, 'id'),
  }
}

export function parseContinuityList(raw: unknown): GoalSummary[] {
  if (!isRecord(raw) || raw.schema !== 1 || !Array.isArray(raw.goals)) {
    throw new Error('Continuity list 响应缺少 schema=1 或 goals 列表')
  }
  return raw.goals.map((g, gIdx) => {
    if (!isRecord(g)) throw new Error(`goals[${gIdx}] 非对象`)
    const historyRaw = Array.isArray(g.history) ? g.history : []
    const tasksRaw = Array.isArray(g.tasks) ? g.tasks : []
    return {
      id: asNumber(g.id, `goals[${gIdx}].id`),
      project: asNumber(g.project, `goals[${gIdx}].project`),
      state: asString(g.state, `goals[${gIdx}].state`),
      version: asNumber(g.version, `goals[${gIdx}].version`),
      revision: asNumber(g.revision, `goals[${gIdx}].revision`),
      created: asNumber(g.created, `goals[${gIdx}].created`),
      updated: asNumber(g.updated, `goals[${gIdx}].updated`),
      history: historyRaw.map((h, hIdx) => {
        if (!isRecord(h)) throw new Error(`goals[${gIdx}].history[${hIdx}] 非对象`)
        return {
          revision: asNumber(h.revision, `history[${hIdx}].revision`),
          at: asNumber(h.at, `history[${hIdx}].at`),
          goal: parseGoal(h.goal, `history[${hIdx}].goal`),
        }
      }),
      tasks: tasksRaw.map((t, tIdx) => {
        if (!isRecord(t)) throw new Error(`goals[${gIdx}].tasks[${tIdx}] 非对象`)
        return {
          id: asNumber(t.id, `tasks[${tIdx}].id`),
          logical: asString(t.logical, `tasks[${tIdx}].logical`),
          revision: asNumber(t.revision, `tasks[${tIdx}].revision`),
          epoch: asNumber(t.epoch, `tasks[${tIdx}].epoch`),
          baseline: parseBaseline(t.baseline, `tasks[${tIdx}].baseline`),
        }
      }),
    }
  })
}

export function parseContinuityLookup(raw: unknown): AttemptLookup {
  if (!isRecord(raw) || raw.schema !== 1) {
    throw new Error('Continuity lookup 响应缺少 schema=1')
  }
  if (!isRecord(raw.status)) {
    throw new Error('Continuity lookup 响应缺少 status 三轴对象')
  }
  return {
    schema: 1,
    dispatch: asString(raw.dispatch, 'dispatch'),
    task: asNumber(raw.task, 'task'),
    stage: asString(raw.stage, 'stage'),
    attempt: asNumber(raw.attempt, 'attempt'),
    instance: asString(raw.instance, 'instance'),
    epoch: asNumber(raw.epoch, 'epoch'),
    seq: asNumber(raw.seq, 'seq'),
    execution: asString(raw.execution, 'execution'),
    ownership: asString(raw.ownership, 'ownership'),
    stop: asString(raw.stop, 'stop'),
    pause: asOptionalString(raw.pause, 'pause'),
    proof: asOptionalString(raw.proof, 'proof'),
    decision: asOptionalString(raw.decision, 'decision'),
    conflict: asNumber(raw.conflict, 'conflict'),
    checkpoint: asNumber(raw.checkpoint, 'checkpoint'),
    fingerprint: asString(raw.fingerprint, 'fingerprint'),
    agent: asOptionalString(raw.agent, 'agent'),
    runtime: asOptionalString(raw.runtime, 'runtime'),
    status: {
      execution: asString(raw.status.execution, 'status.execution'),
      review: asString(raw.status.review, 'status.review'),
      acceptance: asString(raw.status.acceptance, 'status.acceptance'),
    },
  }
}

export function parseContinuityInspect(raw: unknown): TaskInspect {
  if (!isRecord(raw) || raw.schema !== 1) {
    throw new Error('Continuity inspect 响应缺少 schema=1')
  }
  if (!isRecord(raw.fixed) || raw.fixed.schema !== 1) {
    throw new Error('Continuity inspect 响应缺少 fixed.schema=1')
  }
  if (!isRecord(raw.current_goal)) {
    throw new Error('Continuity inspect 响应缺少 current_goal')
  }

  let checkpoint: VerifiedCheckpoint | null = null
  if (raw.checkpoint !== null && raw.checkpoint !== undefined) {
    if (!isRecord(raw.checkpoint) || !isRecord(raw.checkpoint.work)) {
      throw new Error('Continuity inspect checkpoint 字段无效')
    }
    const w = raw.checkpoint.work
    checkpoint = {
      schema:
        raw.checkpoint.schema === undefined
          ? null
          : asNumber(raw.checkpoint.schema, 'checkpoint.schema'),
      digest: asString(raw.checkpoint.digest, 'checkpoint.digest'),
      revision: asNumber(raw.checkpoint.revision, 'checkpoint.revision'),
      execution: asString(raw.checkpoint.execution, 'checkpoint.execution'),
      proof_digest:
        raw.checkpoint.proof_digest === undefined
          ? null
          : asOptionalString(raw.checkpoint.proof_digest, 'checkpoint.proof_digest'),
      work: {
        output: asOptionalString(w.output, 'checkpoint.work.output'),
        done: asStringArray(w.done, 'checkpoint.work.done'),
        remaining: asStringArray(w.remaining, 'checkpoint.work.remaining'),
        blockers: asStringArray(w.blockers, 'checkpoint.work.blockers'),
        files: asStringArray(w.files, 'checkpoint.work.files'),
        patch: asOptionalString(w.patch, 'checkpoint.work.patch'),
        evidence: asString(w.evidence, 'checkpoint.work.evidence'),
        artifacts: asStringMap(w.artifacts, 'checkpoint.work.artifacts'),
        tests: asStringMap(w.tests, 'checkpoint.work.tests'),
        recipient: asString(w.recipient, 'checkpoint.work.recipient'),
        access: asString(w.access, 'checkpoint.work.access'),
      },
    }
  }

  return {
    schema: 1,
    task: asNumber(raw.task, 'task'),
    fixed: {
      schema: 1,
      project: asNumber(raw.fixed.project, 'fixed.project'),
      logical: asString(raw.fixed.logical, 'fixed.logical'),
      goal: asNumber(raw.fixed.goal, 'fixed.goal'),
      revision: asNumber(raw.fixed.revision, 'fixed.revision'),
      contract: parseGoal(raw.fixed.contract, 'fixed.contract'),
      spec: parseTaskSpec(raw.fixed.spec, 'fixed.spec'),
      dependencies: asNumberArray(raw.fixed.dependencies, 'fixed.dependencies'),
    },
    current_goal: {
      revision: asNumber(raw.current_goal.revision, 'current_goal.revision'),
      state: asString(raw.current_goal.state, 'current_goal.state'),
      contract: parseGoal(raw.current_goal.contract, 'current_goal.contract'),
    },
    epoch: asNumber(raw.epoch, 'epoch'),
    head:
      raw.head === null || raw.head === undefined
        ? null
        : parseContinuityLookup(raw.head),
    issues: asStringArray(raw.issues, 'issues'),
    history: asStringArray(raw.history, 'history'),
    checkpoint,
    blocks: asStringArray(raw.blocks, 'blocks'),
    requires_new_permit: asBoolean(raw.requires_new_permit, 'requires_new_permit'),
    complete: asBoolean(raw.complete, 'complete'),
  }
}

// Execute a write mutation once. On error or missing continuity.changed receipt,
// refresh persisted SQLite state and NEVER automatically retry the write.
export async function executeContinuityMutation(params: {
  send: (onEvent: (event: unknown) => void) => Promise<unknown>
  refresh: () => Promise<void>
}): Promise<ContinuityMutationResult> {
  let eventReceived = false
  let eventId: number | null = null
  const onEvent = (event: unknown) => {
    if (
      isRecord(event) &&
      event.schema === 1 &&
      event.kind === 'continuity.changed'
    ) {
      eventReceived = true
      if (typeof event.id === 'number' && Number.isFinite(event.id)) {
        eventId = event.id
      }
    }
  }

  try {
    const raw = await params.send(onEvent)
    const parsed = parseContinuityWrite(raw)
    if (!eventReceived) {
      await params.refresh().catch(() => {})
      return {
        ok: false,
        id: parsed.id,
        eventReceived: false,
        ambiguousReceipt: true,
        error: '写入返回但未收到 continuity.changed 通道事件；已刷新持久化状态，禁止自动重发。',
      }
    }
    return {
      ok: true,
      id: eventId ?? parsed.id,
      eventReceived: true,
      ambiguousReceipt: false,
    }
  } catch (err) {
    await params.refresh().catch(() => {})
    return {
      ok: false,
      id: eventId,
      eventReceived,
      ambiguousReceipt: true,
      error: String(err),
    }
  }
}

function validText(s: string): boolean {
  return s.trim().length > 0 && s.length <= 2048 && !s.includes('\0')
}

export function validateGoalInput(goal: Goal): string[] {
  const issues: string[] = []
  if (!validText(goal.objective)) issues.push('目标 (objective) 不能为空且不超过 2048 字符')
  if (!validText(goal.scope)) issues.push('范围 (scope) 不能为空且不超过 2048 字符')
  if (!validText(goal.constraints)) issues.push('约束 (constraints) 不能为空且不超过 2048 字符')
  if (goal.criteria.length === 0 || !goal.criteria.every(validText)) {
    issues.push('至少需要一条非空验收项 (criteria)')
  }
  return issues
}

export function validateTaskInput(logical: string, spec: TaskSpec): string[] {
  const issues: string[] = []
  if (!/^[a-z0-9._-]{1,128}$/.test(logical)) {
    issues.push('逻辑键 (logical) 仅允许小写字母、数字及 . _ -（1~128 字符）')
  }
  if (!validText(spec.scope)) issues.push('任务范围 (scope) 不能为空')
  if (!validText(spec.capability)) issues.push('所需能力 (capability) 不能为空')
  if (!Number.isInteger(spec.complexity) || spec.complexity < 1 || spec.complexity > 255) {
    issues.push('复杂度 (complexity) 必须为 1~255 的整数')
  }
  if (!validText(spec.baseline.repository)) issues.push('基线 repository 不能为空')
  if (!validText(spec.baseline.branch)) issues.push('基线 branch 不能为空')
  if (!validText(spec.baseline.worktree)) issues.push('基线 worktree 不能为空')
  if (!/^[0-9a-f]{40}$/.test(spec.baseline.sha)) {
    issues.push('基线 sha 必须为 40 位小写十六进制字符串')
  }
  if (spec.criteria.length === 0 || !spec.criteria.every(validText)) {
    issues.push('至少需要一条任务验收项 (criteria)')
  }
  if (spec.tests.length === 0 || !spec.tests.every(validText)) {
    issues.push('至少需要一项必测名称 (tests)')
  }
  if (spec.deliverables.length === 0 || !spec.deliverables.every(validText)) {
    issues.push('至少需要一项交付物名称 (deliverables)')
  }
  return issues
}

export function allowedGoalTransitions(state: string): GoalState[] {
  switch (state) {
    case 'active':
      return ['paused', 'completed', 'cancelled']
    case 'paused':
      return ['active', 'cancelled']
    case 'cancelled':
    case 'completed':
      return ['archived']
    default:
      return []
  }
}

export function goalStateLabel(state: string): string {
  switch (state) {
    case 'active':
      return '进行中 (active)'
    case 'paused':
      return '已暂停 (paused)'
    case 'completed':
      return '已完成 (completed)'
    case 'cancelled':
      return '已取消 (cancelled)'
    case 'archived':
      return '已归档 (archived)'
    default:
      return `未知状态 (${state})`
  }
}

export function taskIssueIdentity(issues: readonly string[] | undefined): {
  kind: 'uninspected' | 'local-draft' | 'bound'
  label: string
} {
  if (issues === undefined) {
    return { kind: 'uninspected', label: '未核验 Issue 绑定（点击查看详情）' }
  }
  if (issues.length === 0) {
    return { kind: 'local-draft', label: '本地草稿（未绑定远端 Issue）' }
  }
  return { kind: 'bound', label: `已绑定 ${issues.length} 个 Issue` }
}

export function describeContinuityBlocker(code: string): string {
  switch (code) {
    case 'goal_changed_or_inactive':
      return '目标已修订或处于非 active 状态，任务永久引用的契约版本与当前目标不一致'
    case 'baseline_changed':
      return '现场基线与任务登记基线不一致'
    case 'dependencies':
      return '存在尚未完成或未验证交付的前置依赖任务'
    case 'owner_held':
      return '当前任务仍被未释放的 Attempt 所有权占用（ownership != RELEASED）'
    case 'reconciliation':
      return '缺少完整停止证明（stop != STOP_CONFIRMED）或存在未解决冲突'
    case 'checkpoint_missing_or_invalid':
      return '缺少经过 SHA-256 校验的有效工程检查点'
    default:
      return `未知阻塞码 (${code})`
  }
}

export function ownershipSeparationNote(head: AttemptLookup | null): string {
  if (!head) {
    return '尚无执行实例占用（epoch=0）；空 blocks 不授予执行授权，仍需外部许可与宿主检查。'
  }
  if (head.ownership === 'RELEASED' && head.stop === 'STOP_CONFIRMED') {
    return '当前实例已完成正向对账与释放；后续接手仍需新许可（requires_new_permit=true）。'
  }
  return 'M3 局部停止确认（stop.confirmed）仅代表 LocalStop，不能直接视为 M4 所有权已释放（须经正向对账、六项停止证明、有效检查点与独立释放决定）。'
}

// UI note from M5-SR acceptance: legacy schema=1 checkpoints have no stop
// proof digest and must never be presented as release/resume evidence.
export function legacyCheckpointNote(checkpoint: VerifiedCheckpoint | null): string | null {
  if (!checkpoint) return null
  if (checkpoint.schema === null) {
    return '检查点 schema 未由后端提供：无法判断是否为旧 v1；按未核验处理，不授予释放或恢复资格。'
  }
  if (checkpoint.schema < 2) {
    return '旧 v1 检查点仅可读取：没有 stop proof_digest，不能作为新 Attempt 的释放或恢复结算依据；须重新核验检查点或人工对账。'
  }
  if (checkpoint.proof_digest === null) {
    return 'v2 检查点缺少 stop proof_digest：不能作为释放或恢复结算依据，须重新核验。'
  }
  return null
}
