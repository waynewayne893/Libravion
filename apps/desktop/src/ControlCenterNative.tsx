import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Cpu,
  Database,
  GitBranch,
  Layers,
  Lock,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react'
import type { GoalSummary, TaskInspect } from './continuityModel'
import { PROCESS_UNKNOWN_DETAIL } from './userCopy'
import { AGENT_STATUS_WORDS } from './agentStatusWords.ts'
import { isCompleteKnown, observationStatusLabel, type Observation } from './observation'
import type { ControlCenterObservationBook } from './observationModel'
import { isLiveChatAdmitted, type ExecutionProfileId, type HarnessCapabilityState, profileLabel } from './harness'
import { isConnectedPhase, shortId, type RuntimeActivityState } from './runtime'
import {
  deriveSharedPoolRelations,
  policyObservationState,
  summarizeUnknownOccupancyObservation,
  describeEmptyPlannerState,
  describePendingFactor,
  describeSchedulerBlocker,
  formatCostMicros,
  formatUnixSeconds,
  type CandidateSnapshot,
  type PolicySnapshot,
  type PoolSnapshot,
  type QuotaHistoryEntry,
  type ReservationRecord,
  type SchedulerAgentEntry,
  type SchedulerDecision,
  type UsageLedgerRecord,
} from './schedulerModel'

export type ControlCenterNativeProps = {
  observations: ControlCenterObservationBook
  projectName: string | undefined
  goals: readonly GoalSummary[]
  selectedTaskId: number | null
  taskInspect: TaskInspect | null
  onSelectTaskId: (taskId: number | null) => void
  pools: readonly PoolSnapshot[]
  selectedPoolId: string | null
  onSelectPoolId: (poolId: string) => void
  quotaHistory: readonly QuotaHistoryEntry[]
  agents: readonly SchedulerAgentEntry[]
  policy: PolicySnapshot | null
  decision: SchedulerDecision | null
  reservations: readonly ReservationRecord[]
  usage: readonly UsageLedgerRecord[]
  loading: boolean
  errors: readonly string[]
  onRefresh: () => void
  onBackToWorkspace: () => void
  capabilityState: HarnessCapabilityState
  selectedProfile: ExecutionProfileId
  adapter: { executable: string | null; warning: string | null; blocked: boolean } | undefined
  activityState: RuntimeActivityState
  currentModelName: string
}

export function deriveCodexLiveStatus(params: {
  capabilityState: HarnessCapabilityState
  adapter: { executable: string | null; warning: string | null; blocked: boolean } | undefined
  activityState: RuntimeActivityState
  selectedProfile: ExecutionProfileId
}): {
  status: 'connected' | 'disconnected' | 'unadmitted' | 'unknown'
  label: string
  tone: 'teal' | 'neutral' | 'warning'
  detail: string
} {
  const { capabilityState, adapter, activityState, selectedProfile } = params
  if (
    activityState.phase === 'process_unknown' ||
    activityState.process.state === 'unknown' ||
    activityState.stopState.stopUnknown?.active
  ) {
    return {
      status: 'unknown',
      label: '状态还不确定',
      tone: 'warning',
      detail: PROCESS_UNKNOWN_DETAIL,
    }
  }
  if (
    capabilityState.status === 'blocked' ||
    !isLiveChatAdmitted(capabilityState) ||
    selectedProfile !== 'chatOnly' ||
    adapter?.blocked
  ) {
    return {
      status: 'unadmitted',
      label: '未准入 / 门禁受阻',
      tone: 'warning',
      detail:
        selectedProfile !== 'chatOnly'
          ? `${profileLabel(selectedProfile)} 未准入真实环境（仅允许 Chat Only）。`
          : adapter?.warning ?? 'Harness 能力或本地运行权限门禁未通过。',
    }
  }
  if (isConnectedPhase(activityState.phase)) {
    return {
      status: 'connected',
      label: '原生连接 (Connected)',
      tone: 'teal',
      detail: `runtime ${shortId(activityState.runtimeId)} · PID ${activityState.process.pid ?? '未知'}`,
    }
  }
  return {
    status: 'disconnected',
    label: '未连接 (Disconnected)',
    tone: 'neutral',
    detail: '当前未启动原生 Codex 进程；本地 Codex 仅限 M3 Chat Only，未注册为 M5 调度节点。',
  }
}

function CandidateCard({
  title,
  candidate,
  tone,
}: {
  title: string
  candidate: CandidateSnapshot
  tone: 'teal' | 'blue' | 'warning'
}) {
  return (
    <article className="scheduler-candidate-card">
      <div className="between">
        <div className="tags">
          <span className={`badge ${tone}`}>{title}</span>
          <strong>
            {candidate.runtime} ({candidate.agent})
          </strong>
        </div>
        <code>{candidate.model ?? '未指定模型'}</code>
      </div>
      <div className="inspect-grid">
        <div>
          <small>Provider / Account / Fault Domain</small>
          <code>
            {candidate.provider ?? '无'} · {candidate.account} ·{' '}
            {candidate.fault_domain ?? '未知故障域'}
          </code>
        </div>
        <div>
          <small>Pool / 证据有效期</small>
          <code>
            {candidate.pool?.id ?? '未绑定池'} · 至 {formatUnixSeconds(candidate.valid_until)}
          </code>
        </div>
        <div>
          <small>排序因子</small>
          <code>
            preferred={candidate.factors.preferred ?? '—'} · role={candidate.factors.role ?? '—'} ·
            margin={candidate.factors.capacity_margin} · extras={candidate.factors.extras} ·
            headroom={candidate.factors.headroom ?? '未知'} · verified=
            {candidate.factors.verified_deliveries.length}
          </code>
        </div>
        <div>
          <small>费用 / 耗时证据</small>
          <code>
            micros:{' '}
            {candidate.factors.micros
              ? `${candidate.factors.micros.value} (${candidate.factors.micros.grade})`
              : '未知'}
            {' · '}
            sec:{' '}
            {candidate.factors.seconds
              ? `${candidate.factors.seconds.value} (${candidate.factors.seconds.grade})`
              : '未知'}
          </code>
        </div>
      </div>
      {candidate.pending.length > 0 && (
        <div className="tags">
          {candidate.pending.map(p => (
            <span key={p} className="badge warning" title={describePendingFactor(p)}>
              待核验: {p}
            </span>
          ))}
        </div>
      )}
      {candidate.blockers.length > 0 && (
        <ul className="binding-issues">
          {candidate.blockers.map(b => (
            <li key={b}>
              <code>{b}</code>：{describeSchedulerBlocker(b)}
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

export function ControlCenterNative({
  observations,
  projectName,
  goals,
  selectedTaskId,
  onSelectTaskId,
  pools,
  selectedPoolId,
  onSelectPoolId,
  quotaHistory,
  agents,
  policy,
  decision,
  reservations,
  usage,
  loading,
  errors,
  onRefresh,
  onBackToWorkspace,
  capabilityState,
  selectedProfile,
  adapter,
  activityState,
  currentModelName,
}: ControlCenterNativeProps) {
  const allTasks = goals.flatMap(g =>
    g.tasks.map(t => ({ ...t, goalId: g.id, goalState: g.state })),
  )
  const codexLive = deriveCodexLiveStatus({
    capabilityState,
    adapter,
    activityState,
    selectedProfile,
  })
  const emptyReasons = describeEmptyPlannerState({
    pools,
    policy,
    agents,
    decision,
    taskId: selectedTaskId,
  })
  const { relations, unboundRuntimes } = deriveSharedPoolRelations({
    pools,
    agents,
    decision,
    reservations,
  })
  const unknownSummary = summarizeUnknownOccupancyObservation({
    taskId: selectedTaskId,
    reservations: observations.reservations,
    decision: observations.decision,
    inspect: observations.inspect,
  })
  const unknownScope = unknownSummary.scope
  const policyState = policyObservationState(observations.policy)
  const policyComplete = policyState.kind === 'installed' || policyState.kind === 'absent'
  const observationStatuses = [
    ['Pools', observations.pools.status],
    ['Policy', observations.policy.status],
    ['Quota', observations.quota.status],
    ['Agents', observations.agents.status],
    ['Decision', observations.decision.status],
    ['Reservations', observations.reservations.status],
    ['Usage', observations.usage.status],
    ['Inspect', observations.inspect.status],
  ] as const
  const allObservationsComplete =
    isCompleteKnown(observations.pools) &&
    policyComplete &&
    isCompleteKnown(observations.quota) &&
    isCompleteKnown(observations.agents) &&
    isCompleteKnown(observations.decision) &&
    isCompleteKnown(observations.reservations) &&
    isCompleteKnown(observations.usage) &&
    isCompleteKnown(observations.inspect)
  const plannerInputItems = [
    {
      name: 'Resource Pools',
      complete: isCompleteKnown(observations.pools),
      status: observationStatusLabel[observations.pools.status],
    },
    {
      name: 'Policy',
      complete: policyComplete,
      status: observationStatusLabel[observations.policy.status],
    },
    {
      name: 'Agents',
      complete: isCompleteKnown(observations.agents),
      status: observationStatusLabel[observations.agents.status],
    },
    {
      name: 'Decision',
      complete: isCompleteKnown(observations.decision),
      status: observationStatusLabel[observations.decision.status],
    },
  ]
  const plannerInputsComplete = plannerInputItems.every(item => item.complete)
  const incompletePlannerInputs = plannerInputItems.filter(item => !item.complete)
  // For the default-Planner hint, only state facts from observations known to
  // be complete. Missing inputs stay explicitly incomplete rather than being
  // rendered as empty arrays.
  const knownPlannerReasons: string[] = []
  if (isCompleteKnown(observations.pools) && pools.length === 0) {
    knownPlannerReasons.push('尚未配置任何 Resource Pool（pool_limits 为空）；默认 Planner 保持空白只读。')
  }
  if (policyState.kind === 'absent') {
    knownPlannerReasons.push('尚未安装调度策略（policy=null）；所有评估保持 blocked。')
  }
  if (isCompleteKnown(observations.agents) && agents.length === 0) {
    knownPlannerReasons.push('当前宿主进程内 AgentRegistry 未登记运行节点（默认生产 Planner 为空）。')
  }
  if (selectedTaskId === null) {
    knownPlannerReasons.push('尚未选择 M4 Task，无法评估任务级候选推荐、淘汰原因、预占与 Usage Ledger。')
  } else if (isCompleteKnown(observations.decision) && decision?.blockers.includes('host_inputs_missing')) {
    knownPlannerReasons.push(
      `任务 #${selectedTaskId} 在默认 Planner 中无宿主注入的 Demand/Offer（host_inputs_missing）。`,
    )
  }
  const plannerReasons = plannerInputsComplete ? emptyReasons : knownPlannerReasons
  const showPlannerPrompt = !plannerInputsComplete || plannerReasons.length > 0
  const pendingObservation = <T,>(name: string, observation: Observation<T>) => (
    <p className="empty">
      {name} 观测：{observationStatusLabel[observation.status]}；未完成完整有效观测，不显示空集或 0。
    </p>
  )

  return (
    <div className="control" aria-label="Libravion Control Center">
      <div className="between page-heading">
        <div>
          <h1>Control Center · 资源调度与算力治理</h1>
          <small>
            {projectName ? `当前项目：${projectName}` : '未选择项目（独立会话）'} · 只读查询{' '}
            <code>scheduler</code> IPC（7 项只读接口）
          </small>
        </div>
        <div className="tags">
          <span className="badge neutral">
            <Lock /> automatic_dispatch={String(decision?.automatic_dispatch ?? false)} · 只读无派工入口
          </span>
          <button tabIndex={0} type="button" className="outline" disabled={loading} onClick={onRefresh}>
            <RefreshCw />
            {loading ? '刷新中…' : '只读刷新'}
          </button>
          <button tabIndex={0} type="button" className="outline" onClick={onBackToWorkspace}>
            <ArrowLeft />
            返回 Workspace
          </button>
        </div>
      </div>

      <div className="panel compact control-task-bar">
        <div className="between">
          <div className="tags">
            <GitBranch />
            <strong>治理目标 Task</strong>
            <select
              aria-label="选择治理 Task"
              value={selectedTaskId ?? ''}
              onChange={e => onSelectTaskId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">
                {allTasks.length > 0 ? '请选择 Task（按任务查询调度与账本）' : '当前项目暂无 M4 Task'}
              </option>
              {allTasks.map(t => (
                <option key={t.id} value={t.id}>
                  Task #{t.id} · {t.logical} (Goal #{t.goalId} · rev {t.revision} · epoch {t.epoch})
                </option>
              ))}
            </select>
          </div>
          {decision && (
            <span className={`badge ${decision.blocked ? 'warning' : 'teal'}`}>
              {decision.blocked ? '评估受阻 (blocked)' : '存在合格候选（未自动派工）'}
            </span>
          )}
        </div>
      </div>

      <div className="panel compact" aria-label="观测快照身份与完整性">
        <div className="between">
          <div className="tags">
            <strong>观测快照</strong>
            <span className="badge neutral">
              Project {observations.pools.scope.projectId ?? '—'} · Task{' '}
              {observations.inspect.scope.taskId ?? '—'} · Pool{' '}
              {observations.quota.scope.poolId ?? '—'}
            </span>
            <span className="badge neutral">
              epoch P{observations.pools.selectionEpoch}/T{observations.inspect.selectionEpoch}/Q
              {observations.quota.selectionEpoch} · request #{observations.inspect.requestId}
            </span>
            <span className={`badge ${allObservationsComplete ? 'teal' : 'warning'}`}>
              {allObservationsComplete ? '完整观测 (Known)' : '观测未完整'}
            </span>
          </div>
        </div>
        <div className="tags">
          {observationStatuses.map(([name, status]) => (
            <span
              key={name}
              className={`badge ${status === 'known' ? 'teal' : status === 'error' ? 'warning' : 'neutral'}`}
            >
              {name}: {observationStatusLabel[status]}
            </span>
          ))}
        </div>
        <small>
          快照身份含 Project / Task / Pool、请求代次、选择代次与观测完整性；只有全部 Known 且无缺失才展示确定计数。切换 Project / Task / Pool 后旧快照立即不可见。
        </small>
      </div>

      {errors.length > 0 && (
        <div role="alert" className="alert badge warning">
          <AlertTriangle size={17} />
          <div>
            <strong>调度查询错误：</strong>
            {errors.join('；')}
          </div>
        </div>
      )}

      {showPlannerPrompt && (
        <div role="alert" className="alert badge warning">
          <ShieldAlert size={17} />
          <div>
            <strong>
              默认 Planner 空状态 / 待配置原因{plannerInputsComplete ? '：' : '（观测未完成）：'}
            </strong>
            {plannerReasons.join(' ')}
            {!plannerInputsComplete && (
              <span>
                {' '}尚未完成观测：
                {incompletePlannerInputs.map(item => `${item.name}（${item.status}）`).join('、')}
                ；不能推断其余空状态原因。
              </span>
            )}
          </div>
        </div>
      )}

      <div className="metrics">
        <div className="panel metric-card">
          <small>Resource Pools</small>
          <b>
            {isCompleteKnown(observations.pools) ? (
              <>
                {pools.length} <small>个显式池</small>
              </>
            ) : (
              observationStatusLabel[observations.pools.status]
            )}
          </b>
          <span>
            {isCompleteKnown(observations.pools)
              ? `${relations.filter(r => r.shared).length} 个共享额度池`
              : '未完成有效观测，不显示 0 或空集'}
          </span>
        </div>
        <div className="panel metric-card">
          <small>已登记调度节点 (Agents)</small>
          <b>
            {isCompleteKnown(observations.agents) ? (
              <>
                {agents.length} <small>个 Runtime</small>
              </>
            ) : (
              observationStatusLabel[observations.agents.status]
            )}
          </b>
          <span>M3 本地 Codex：{codexLive.label}</span>
        </div>
        <div className="panel metric-card" data-policy-state={policyState.kind}>
          <small>当前调度策略</small>
          <b>
            {policyState.kind === 'installed'
              ? `v${policyState.policy.version}`
              : policyState.kind === 'absent'
                ? '未安装'
                : policyState.kind === 'pending'
                  ? observationStatusLabel[policyState.status]
                  : '查询失败或观测不完整'}
          </b>
          <span>
            {policyState.kind === 'installed'
              ? 'scheduling_policy 已安装（Known）'
              : policyState.kind === 'absent'
                ? '已完成观测 (Known)：policy=null，未安装调度策略'
                : policyState.kind === 'pending'
                  ? `尚未完成观测（${observationStatusLabel[policyState.status]}）`
                  : `观测不完整（${observationStatusLabel[policyState.status]}${policyState.missing.length ? ` · missing: ${policyState.missing.join(', ')}` : ''}）；不能推断策略缺失`}
          </span>
        </div>
        <div className="panel metric-card">
          <small>{unknownScope.label}</small>
          <b>
            {unknownSummary.complete ? (
              <>
                {unknownSummary.count} <small>个执行实例</small>
              </>
            ) : (
              observationStatusLabel[unknownSummary.status]
            )}
          </b>
          <span>
            {unknownScope.note}
            {unknownSummary.signalCount !== null
              ? ` 阻断信号 ${unknownSummary.signalCount} 条（与实例数分开命名）。`
              : ''}
            {unknownSummary.signalCount !== null && unknownSummary.signalCount > 0
              ? ' 需人工对账，禁止静默改派。'
              : ''}
          </span>
        </div>
      </div>

      <div className="control-grid">
        <section>
          {/* 1. Agent 列表 */}
          <div className="panel">
            <h2>
              <Users />
              1. Agent 列表与本地运行准入状态
            </h2>
            <div className="agent-line">
              <div>
                <strong>Codex Native（本地 M3 通道）</strong>
                <small>
                  执行位置：local · 模型：{currentModelName || AGENT_STATUS_WORDS.unknown} · {codexLive.detail}
                </small>
              </div>
              <span className={`badge ${codexLive.tone}`}>{codexLive.label}</span>
            </div>
            <div className="agent-line">
              <div>
                <strong>DSH / Native Cloud / Remote Runtime</strong>
                <small>工程写入、云端与远端位置尚未取得协议准入与实现</small>
              </div>
              <span className="badge warning">未准入 (BLOCKED)</span>
            </div>
            {!isCompleteKnown(observations.agents) ? (
              pendingObservation('Agent', observations.agents)
            ) : agents.length === 0 ? (
              <p className="empty">
                调度器 AgentRegistry 当前未登记 Runtime（默认生产 Planner 为空，不会自动生成虚拟 Agent）。
              </p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Runtime / Agent</th>
                    <th>Provider / Adapter</th>
                    <th>Account / Pool</th>
                    <th>位置</th>
                    <th>现场可用性</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map(entry => (
                    <tr key={entry.runtime.id}>
                      <td>
                        <strong>{entry.runtime.id}</strong>
                        <small>{entry.runtime.agent_id}</small>
                      </td>
                      <td>
                        {entry.runtime.provider_id}
                        <small>
                          {entry.runtime.adapter_id}@{entry.runtime.adapter_version}
                        </small>
                      </td>
                      <td>
                        {entry.runtime.account_id}
                        <small>{entry.runtime.resource_pool ?? '未绑定 Pool'}</small>
                      </td>
                      <td>
                        <code>{entry.runtime.location}</code>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            entry.availability === 'available'
                              ? 'teal'
                              : entry.availability === 'unknown'
                                ? 'warning'
                                : 'neutral'
                          }`}
                        >
                          {entry.availability}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* 2. Resource Pool */}
          <div className="panel">
            <h2>
              <Database />
              2. Resource Pool（显式资源池）
            </h2>
            {!isCompleteKnown(observations.pools) ? (
              pendingObservation('Resource Pool', observations.pools)
            ) : pools.length === 0 ? (
              <p className="empty">尚未配置 Resource Pool（pool_limits 为空）。</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Pool / Rev</th>
                    <th>容量 / 并发</th>
                    <th>已预占 / 剩余</th>
                    <th>最紧窗口余量</th>
                    <th>阻塞</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {pools.map(p => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.id}</strong>
                        <small>
                          rev {p.revision} · state={p.limits.state}
                        </small>
                      </td>
                      <td>
                        cap {p.limits.capacity} · conc {p.concurrent}/{p.limits.concurrency}
                      </td>
                      <td>
                        reserved {p.reserved} · free {p.free}
                      </td>
                      <td>
                        {p.remaining === null ? '未知 (null)' : p.remaining}
                        <small>有效至 {formatUnixSeconds(p.valid_until)}</small>
                      </td>
                      <td>
                        {p.blockers.length === 0 ? (
                          <span className="badge teal">无阻塞</span>
                        ) : (
                          p.blockers.map(b => (
                            <span key={b} className="badge warning" title={describeSchedulerBlocker(b)}>
                              {b}
                            </span>
                          ))
                        )}
                      </td>
                      <td>
                        <button tabIndex={0}
                          type="button"
                          className="outline"
                          aria-pressed={selectedPoolId === p.id}
                          onClick={() => onSelectPoolId(p.id)}
                        >
                          窗口历史
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* 3. 共享额度池关系 */}
          <div className="panel">
            <h2>
              <Layers />
              3. 共享额度池关系（显式绑定与故障域）
            </h2>
            {!isCompleteKnown(observations.pools) ? (
              pendingObservation('Resource Pool', observations.pools)
            ) : relations.length === 0 && unboundRuntimes.length === 0 ? (
              <p className="empty">尚无显式池绑定关系；调度器从不按模型名称推断资源池。</p>
            ) : (
              <div className="compact">
                {relations.map(rel => (
                  <div key={rel.poolId} className="pool-relation-row">
                    <div className="between">
                      <strong>Pool: {rel.poolId}</strong>
                      <span className={`badge ${rel.shared ? 'blue' : 'neutral'}`}>
                        {rel.shared ? '共享额度池' : '单节点/未共享'}
                      </span>
                    </div>
                    <small>
                      Runtimes: {rel.runtimes.join(', ') || '无'} · Accounts:{' '}
                      {rel.accounts.join(', ') || '无'} · Fault Domains:{' '}
                      {rel.faultDomains.join(', ') || '未知'}
                    </small>
                  </div>
                ))}
                {unboundRuntimes.length > 0 && (
                  <div className="pool-relation-row">
                    <strong>未绑定资源池节点 ({unboundRuntimes.length})</strong>
                    <small>
                      {unboundRuntimes.map(u => u.runtime.id).join(', ')}（缺省池将阻断评估）
                    </small>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. 额度窗口与重置时间 */}
          <div className="panel">
            <h2>
              <Cpu />
              4. 额度窗口、重置边界与观测历史
            </h2>
            <div className="compact">
              <small>
                注意：<code>reset</code> 仅代表到期边界，不构成自动充值证明；每次结算后须有晚于结算秒的新 Observed 样本。
              </small>
            </div>
            {!isCompleteKnown(observations.pools) ? (
              pendingObservation('额度窗口快照', observations.pools)
            ) : pools.some(p => Object.keys(p.samples).length > 0) ? (
              <table>
                <thead>
                  <tr>
                    <th>Pool / 窗口</th>
                    <th>状态 / 级别</th>
                    <th>剩余 / 上限</th>
                    <th>观测 / 有效期 / 重置边界</th>
                    <th>来源 / 证据</th>
                  </tr>
                </thead>
                <tbody>
                  {pools.flatMap(p =>
                    Object.entries(p.samples).map(([win, [sampleId, s]]) => (
                      <tr key={`${p.id}:${win}:${sampleId}`}>
                        <td>
                          <strong>{p.id}</strong>
                          <small>
                            {win} (#{sampleId})
                          </small>
                        </td>
                        <td>
                          <span className={`badge ${s.status === 'Available' ? 'teal' : 'warning'}`}>
                            {s.status} · {s.grade}
                          </span>
                        </td>
                        <td>
                          {s.remaining ?? '未知'} / {s.limit ?? '未知'}
                        </td>
                        <td>
                          观测 {formatUnixSeconds(s.observed)}
                          <small>
                            valid_until {formatUnixSeconds(s.valid_until)} · reset{' '}
                            {formatUnixSeconds(s.reset)}
                          </small>
                        </td>
                        <td>
                          {s.source}
                          <small>{s.evidence}</small>
                        </td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            ) : (
              <p className="empty">当前各池尚无额度窗口观测样本。</p>
            )}
            {selectedPoolId && (
              <div className="compact">
                <strong>
                池「{selectedPoolId}」完整观测历史 (
                {isCompleteKnown(observations.quota)
                  ? quotaHistory.length
                  : observationStatusLabel[observations.quota.status]}
                )
              </strong>
                {!isCompleteKnown(observations.quota) ? (
                  <small>
                    额度历史观测：{observationStatusLabel[observations.quota.status]}；未完成完整有效观测，不显示空集或 0。
                  </small>
                ) : quotaHistory.length === 0 ? (
                  <small>该池尚无历史样本记录。</small>
                ) : (
                  quotaHistory.map(q => (
                    <div key={q.id} className="between">
                      <span>
                        #{q.id} · {q.sample.window} · {q.sample.status} ({q.sample.source}/
                        {q.sample.grade})
                      </span>
                      <code>
                        rem={q.sample.remaining ?? 'null'} · obs={formatUnixSeconds(q.sample.observed)}
                      </code>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* 5. 候选推荐 & 6. 候选淘汰原因 */}
          <div className="panel">
            <h2>
              <Activity />
              5 & 6. 候选推荐与淘汰原因 (evaluate)
            </h2>
            {!selectedTaskId ? (
              <p className="empty">请先在上方选择 M4 Task 以执行只读调度评估。</p>
            ) : !isCompleteKnown(observations.decision) ? (
              pendingObservation('调度评估', observations.decision)
            ) : !decision ? (
              <p className="empty">尚未取得 Task #{selectedTaskId} 的调度评估结果。</p>
            ) : (
              <div className="scheduler-eval-body">
                {decision.blockers.length > 0 && (
                  <div className="compact">
                    <strong>全局阻断原因 ({decision.blockers.length})</strong>
                    <ul className="binding-issues">
                      {decision.blockers.map(b => (
                        <li key={b}>
                          <code>{b}</code>：{describeSchedulerBlocker(b)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {decision.review && (
                  <div className="compact">
                    <strong>复核建议 (ReviewPlan · 不自动设置 DB-02 轴)</strong>
                    <small>
                      scope={decision.review.scope} · authority={decision.review.authority} ·
                      independent={String(decision.review.independent)} · tests=
                      {String(decision.review.deterministic_tests)} · human=
                      {String(decision.review.human_acceptance)}
                    </small>
                  </div>
                )}

                {decision.intent && (
                  <div className="compact">
                    <strong>建议派发意图 (只读预览，不自动派工)</strong>
                    <code>
                      dispatch={decision.intent.dispatch} · runtime={decision.intent.runtime} ·
                      pool={decision.intent.pool} · units={decision.intent.units} · stage=
                      {decision.intent.stage}#{decision.intent.attempt}
                    </code>
                  </div>
                )}

                {decision.recommended ? (
                  <CandidateCard
                    title="首选推荐 (Recommended)"
                    candidate={decision.recommended}
                    tone="teal"
                  />
                ) : (
                  <p className="empty">当前无合格推荐候选。</p>
                )}

                {decision.alternatives.map(alt => (
                  <CandidateCard
                    key={alt.runtime}
                    title="备选候选 (Alternative)"
                    candidate={alt}
                    tone="blue"
                  />
                ))}

                <div className="compact">
                  <strong>淘汰候选与拒绝原因 ({decision.rejected.length})</strong>
                  {decision.rejected.length === 0 ? (
                    <small>当前无被淘汰候选。</small>
                  ) : (
                    decision.rejected.map(rej => (
                      <CandidateCard
                        key={rej.runtime}
                        title="已淘汰 (Rejected)"
                        candidate={rej}
                        tone="warning"
                      />
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 7. 资源预占 */}
          <div className="panel">
            <h2>
              <Lock />
              7. 资源预占 (Reservations)
            </h2>
            {!selectedTaskId ? (
              <p className="empty">请选择 Task 以查看其资源预占与绑定状态。</p>
            ) : !isCompleteKnown(observations.reservations) ? (
              pendingObservation('资源预占', observations.reservations)
            ) : reservations.length === 0 ? (
              <p className="empty">Task #{selectedTaskId} 尚无资源预占记录。</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Dispatch / Instance</th>
                    <th>Pool / Units</th>
                    <th>预占状态 / 过期</th>
                    <th>M4 执行 / 所有权</th>
                    <th>原因 / Policy</th>
                  </tr>
                </thead>
                <tbody>
                  {reservations.map(r => (
                    <tr key={r.dispatch}>
                      <td>
                        <strong>{r.dispatch}</strong>
                        <small>{r.instance}</small>
                      </td>
                      <td>
                        {r.pool} · {r.units}
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            r.state === 'settled'
                              ? 'teal'
                              : r.state === 'cancelled'
                                ? 'neutral'
                                : 'warning'
                          }`}
                        >
                          {r.state}
                        </span>
                        <small>至 {formatUnixSeconds(r.expires)}</small>
                      </td>
                      <td>
                        <code>
                          exec={r.execution ?? '未认领'} · own={r.ownership ?? '未绑定'}
                        </code>
                      </td>
                      <td>
                        {r.reason ?? '无'}
                        <small>policy v{r.policy}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* 8. Usage Ledger */}
          <div className="panel">
            <h2>
              <Database />
              8. Usage Ledger（用量与执行证据账本）
            </h2>
            {!selectedTaskId ? (
              <p className="empty">请选择 Task 以查看已登记的 Usage Ledger。</p>
            ) : !isCompleteKnown(observations.usage) ? (
              pendingObservation('Usage Ledger', observations.usage)
            ) : usage.length === 0 ? (
              <p className="empty">Task #{selectedTaskId} 尚无 Usage Ledger 记录（未知字段保留 null，不从套餐价倒推）。</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Dispatch / Stage</th>
                    <th>Runtime / Pool</th>
                    <th>Tokens / 费用</th>
                    <th>质量 / 测试 / 交付</th>
                    <th>来源 / 证据</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.map(u => (
                    <tr key={u.dispatch}>
                      <td>
                        <strong>{u.dispatch}</strong>
                        <small>
                          {u.stage} · attempt {u.attempt}
                        </small>
                      </td>
                      <td>
                        {u.runtime ?? '未知'} ({u.agent ?? '未知'})
                        <small>pool: {u.pool}</small>
                      </td>
                      <td>
                        tokens: {u.usage.tokens ?? '未知 (null)'}
                        <small>{formatCostMicros(u.usage.cost_micros)}</small>
                      </td>
                      <td>
                        tests:{' '}
                        {u.usage.tests === null ? '未知 (null)' : String(u.usage.tests)} · rework:{' '}
                        {u.usage.rework ?? '未知'} · interventions: {u.usage.interventions ?? '未知'}
                        <small>
                          delivery={u.usage.delivery ?? 'null'} · failure={u.usage.failure ?? 'null'}
                        </small>
                      </td>
                      <td>
                        {u.usage.source}
                        <small>{u.usage.evidence}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <aside>
          {/* 9. 当前调度策略 */}
          <div className="panel">
            <h2>
              <ShieldAlert />
              9. 当前调度策略 (Policy)
            </h2>
            {policyState.kind === 'pending' ? (
              <div className="compact" data-policy-state="pending">
                <strong>尚未完成观测（{observationStatusLabel[policyState.status]}）</strong>
                <small>策略观测尚未完成；当前不能断言是否已安装策略。</small>
              </div>
            ) : policyState.kind === 'incomplete' ? (
              <div className="compact" data-policy-state="incomplete">
                <strong>
                  查询失败或观测不完整
                  {policyState.missing.length > 0
                    ? `（${observationStatusLabel[policyState.status]} · missing: ${policyState.missing.join(', ')}）`
                    : `（${observationStatusLabel[policyState.status]}）`}
                </strong>
                <small>观测不完整，不能断言是否已安装策略。</small>
              </div>
            ) : policyState.kind === 'absent' ? (
              <div className="compact" data-policy-state="absent">
                <strong>未安装调度策略 (policy=null)</strong>
                <small>已完成有效观测 (Known)：policy=null；在安装经宿主审查的 Policy 前，Planner 评估保持阻断。</small>
              </div>
            ) : (
              <div className="compact" data-policy-state="installed">
                <div className="between">
                  <span>策略版本</span>
                  <code>v{policyState.policy.version}</code>
                </div>
                <div className="between">
                  <span>固定 Agent</span>
                  <code>{policyState.policy.policy.agent ?? '未限制'}</code>
                </div>
                <div className="between">
                  <span>优先节点 (preferred)</span>
                  <code>{policyState.policy.policy.preferred.join(', ') || '无'}</code>
                </div>
                <div className="between">
                  <span>禁止节点 (forbidden)</span>
                  <code>{policyState.policy.policy.forbidden.join(', ') || '无'}</code>
                </div>
                <div className="between">
                  <span>费用上限 (max_micros)</span>
                  <code>{formatCostMicros(policyState.policy.policy.max_micros)}</code>
                </div>
                <div>
                  <small>池保留下限 (reserve)</small>
                  <code>{JSON.stringify(policyState.policy.policy.reserve)}</code>
                </div>
                <div>
                  <small>复杂度门槛 (min_complexity)</small>
                  <code>{JSON.stringify(policyState.policy.policy.min_complexity)}</code>
                </div>
                <div>
                  <small>能力偏好 (prefer_by_capability)</small>
                  <code>{JSON.stringify(policyState.policy.policy.prefer_by_capability)}</code>
                </div>
              </div>
            )}
          </div>

          {/* 10. UNKNOWN 占用 */}
          <div className="panel">
            <h2>
              <AlertTriangle />
              10. UNKNOWN 占用与移交门禁
            </h2>
            <p
              className="empty"
              data-unknown-scope={unknownScope.taskScoped ? `task:${unknownScope.taskId}` : 'global-unknown'}
            >
              {unknownScope.note}
            </p>
            {unknownSummary.complete && unknownSummary.report ? (
              unknownSummary.report.instances.length === 0 &&
              unknownSummary.report.signals.length === 0 ? (
                <div className="compact">
                  <strong>完整观测：所选 Task 未发现未释放执行实例或阻断信号（非全局）</strong>
                  <small>{unknownScope.empty}</small>
                  <small>
                    仅当存在未结算预占、legacy_occupancy_unknown 或 M4 所有权未释放时显示阻断详情；当前无强制释放按钮。
                  </small>
                </div>
              ) : (
                <div className="compact">
                  <strong>
                    去重执行实例 {unknownSummary.report.instanceCount} 个 · 阻断信号{' '}
                    {unknownSummary.report.signalCount} 条
                  </strong>
                  <small>
                    执行实例按 dispatch 去重（reservation 与 continuity 同一实例只计一次）；此外列出的阻断信号可能不属于某个执行实例，不能当实例数。
                  </small>
                  {unknownSummary.report.instances.map(item => (
                    <div key={item.dispatch} className="unknown-occupancy-item">
                      <span className="badge warning">instance</span>
                      <strong>{item.title}</strong>
                      <small>
                        {item.detail} · sources: {item.sources.join(' + ')}
                      </small>
                    </div>
                  ))}
                  {unknownSummary.report.signals.length > 0 && (
                    <>
                      <strong>阻断信号 {unknownSummary.report.signalCount} 条</strong>
                      {unknownSummary.report.signals.map((item, idx) => (
                        <div key={`${item.source}-${idx}`} className="unknown-occupancy-item">
                          <span className="badge warning">{item.source}</span>
                          <strong>{item.title}</strong>
                          <small>{item.detail}</small>
                        </div>
                      ))}
                    </>
                  )}
                  <small>仅完整观测后显示计数；缺失或失败不视为 0。</small>
                </div>
              )
            ) : (
              <div className="compact">
                <strong>
                  UNKNOWN（{observationStatusLabel[unknownSummary.status]}）· 观测未完成
                </strong>
                <small>
                  只有 reservations / evaluate / inspect 全部 Known 且无缺失时才显示确定计数；当前不能确认零占用。
                </small>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
