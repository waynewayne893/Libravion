import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  GitBranch,
  History,
  Link2,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react'
import {
  allowedGoalTransitions,
  describeContinuityBlocker,
  goalStateLabel,
  legacyCheckpointNote,
  ownershipSeparationNote,
  taskIssueIdentity,
  validateGoalInput,
  validateTaskInput,
  type AttemptLookup,
  type Baseline,
  type Goal,
  type GoalState,
  type GoalSummary,
  type TaskInspect,
  type TaskSpec,
} from './continuityModel'
import { Dialog } from './parts'
import { shortId } from './runtime'
import { formatUnixSeconds } from './schedulerModel'
import type { ContinuityWriteOutcome } from './continuityWrite'

type FormKind = 'createGoal' | 'reviseGoal' | 'createTask' | 'addDepend'

type ContinuityPanelProps = {
  contextKey: string
  projectId: number | undefined
  projectName: string | undefined
  goals: readonly GoalSummary[]
  listError: string
  selectedGoalId: number | null
  selectedTaskId: number | null
  taskInspect: TaskInspect | null
  inspectError: string
  busy: boolean
  ambiguousReceipt: string
  lookupResult: AttemptLookup | null
  lookupError: string
  onSelectGoal: (goalId: number) => void
  onSelectTask: (taskId: number, baseline: Baseline) => void
  onRefresh: () => void
  onCreateGoal: (goal: Goal) => Promise<ContinuityWriteOutcome>
  onReviseGoal: (id: number, version: number, goal: Goal) => Promise<ContinuityWriteOutcome>
  onLifecycleGoal: (id: number, version: number, state: GoalState) => Promise<ContinuityWriteOutcome>
  onCreateTask: (
    goalId: number,
    version: number,
    logical: string,
    spec: TaskSpec,
    dependencies: number[],
  ) => Promise<ContinuityWriteOutcome>
  onAddDependency: (taskId: number, dependencyId: number) => Promise<ContinuityWriteOutcome>
  onInspectTask: (taskId: number, baseline: Baseline) => void
  onLookupDispatch: (dispatch: string) => void
  onOpenControlCenter: () => void
}

function splitLines(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map(v => v.trim())
    .filter(Boolean)
}

function lifecycleActionLabel(next: GoalState): string {
  switch (next) {
    case 'paused':
      return '暂停 (paused)'
    case 'active':
      return '恢复 (active)'
    case 'completed':
      return '按证据完成 (completed)'
    case 'cancelled':
      return '取消 (cancelled)'
    case 'archived':
      return '归档 (archived)'
  }
}

export function ContinuityPanel({
  contextKey,
  projectId,
  projectName,
  goals,
  listError,
  selectedGoalId,
  selectedTaskId,
  taskInspect,
  inspectError,
  busy,
  ambiguousReceipt,
  lookupResult,
  lookupError,
  onSelectGoal,
  onSelectTask,
  onRefresh,
  onCreateGoal,
  onReviseGoal,
  onLifecycleGoal,
  onCreateTask,
  onAddDependency,
  onInspectTask,
  onLookupDispatch,
  onOpenControlCenter,
}: ContinuityPanelProps) {
  const [modal, setModal] = useState<FormKind | null>(null)
  const [formError, setFormError] = useState('')

  const [objective, setObjective] = useState('')
  const [goalScope, setGoalScope] = useState('')
  const [constraints, setConstraints] = useState('')
  const [goalCriteriaText, setGoalCriteriaText] = useState('')

  const [logical, setLogical] = useState('')
  const [taskScope, setTaskScope] = useState('')
  const [taskCriteriaText, setTaskCriteriaText] = useState('')
  const [repo, setRepo] = useState('waynewayne893/Libravion')
  const [branch, setBranch] = useState('main')
  const [worktree, setWorktree] = useState('isolated-1')
  const [sha, setSha] = useState('')
  const [capability, setCapability] = useState('ui')
  const [complexity, setComplexity] = useState('1')
  const [testsText, setTestsText] = useState('unit')
  const [deliverablesText, setDeliverablesText] = useState('binary')
  const [sourcesText, setSourcesText] = useState('')
  const [decisionsText, setDecisionsText] = useState('')
  const [risksText, setRisksText] = useState('')
  const [riskReview, setRiskReview] = useState(false)
  const [humanRequired, setHumanRequired] = useState(true)
  const [depInput, setDepInput] = useState('')

  const [dependTargetId, setDependTargetId] = useState('')
  const [dispatchInput, setDispatchInput] = useState('')
  const [inspectSha, setInspectSha] = useState('')
  const [inspectBranch, setInspectBranch] = useState('')
  const [inspectWorktree, setInspectWorktree] = useState('')

  const selectedGoal = goals.find(g => g.id === selectedGoalId) ?? goals[0] ?? null
  const allProjectTasks = goals.flatMap(g => g.tasks)

  // A form instance belongs to the context in which it was opened. Submission
  // completion/error handling must match both the instance and that context.
  const formInstanceRef = useRef(0)
  const latestContextKeyRef = useRef(contextKey)
  latestContextKeyRef.current = contextKey

  function openForm(next: FormKind) {
    formInstanceRef.current += 1
    setFormError('')
    setModal(next)
  }

  function closeForm() {
    formInstanceRef.current += 1
    setFormError('')
    setModal(null)
  }

  function isCurrentForm(instance: number, submittedContext: string) {
    return formInstanceRef.current === instance && latestContextKeyRef.current === submittedContext
  }

  // Changing Project/selection context invalidates any open form and all
  // pending submissions that were opened for the previous context.
  useEffect(() => {
    formInstanceRef.current += 1
    setFormError('')
    setModal(null)
  }, [contextKey])

  useEffect(() => {
    if (taskInspect) {
      setInspectSha(taskInspect.fixed.spec.baseline.sha)
      setInspectBranch(taskInspect.fixed.spec.baseline.branch)
      setInspectWorktree(taskInspect.fixed.spec.baseline.worktree)
    }
  }, [taskInspect?.task, taskInspect?.fixed.spec.baseline.sha])

  if (!projectId || !projectName) {
    return (
      <section className="continuity-panel" aria-label="M4 Persistent Goal 与 Task">
        <div className="between">
          <div className="tags">
            <ListChecks />
            <h2>Persistent Goal & Task</h2>
          </div>
          <span className="badge neutral">独立会话</span>
        </div>
        <small>
          独立会话不关联项目，无法创建或查询持久化 Goal / Task。请先在左侧选择或新建项目。
        </small>
      </section>
    )
  }

  function openCreateGoal() {
    setObjective('')
    setGoalScope('')
    setConstraints('')
    setGoalCriteriaText('')
    openForm('createGoal')
  }

  function openReviseGoal() {
    if (!selectedGoal) return
    const latest = selectedGoal.history[selectedGoal.history.length - 1]?.goal
    setObjective(latest?.objective ?? '')
    setGoalScope(latest?.scope ?? '')
    setConstraints(latest?.constraints ?? '')
    setGoalCriteriaText(latest?.criteria.join('\n') ?? '')
    openForm('reviseGoal')
  }

  function openCreateTask() {
    if (!selectedGoal) return
    const latest = selectedGoal.history[selectedGoal.history.length - 1]?.goal
    setLogical('')
    setTaskScope('')
    setTaskCriteriaText(latest?.criteria[0] ?? '')
    setSha('')
    setDepInput('')
    openForm('createTask')
  }

  async function submitGoalForm() {
    const goalPayload: Goal = {
      objective: objective.trim(),
      scope: goalScope.trim(),
      constraints: constraints.trim(),
      criteria: splitLines(goalCriteriaText),
    }
    const issues = validateGoalInput(goalPayload)
    if (issues.length > 0) {
      setFormError(issues[0] ?? '目标字段无效')
      return
    }
    const instance = formInstanceRef.current
    const submittedContext = contextKey
    let outcome: ContinuityWriteOutcome
    if (modal === 'createGoal') outcome = await onCreateGoal(goalPayload)
    else if (selectedGoal) outcome = await onReviseGoal(selectedGoal.id, selectedGoal.version, goalPayload)
    else return
    if (!isCurrentForm(instance, submittedContext) || outcome.stale) return
    if (outcome.ok) {
      closeForm()
      return
    }
    setFormError(outcome.error)
  }

  async function submitTaskForm() {
    if (!selectedGoal) return
    const deps = splitLines(depInput)
      .map(s => Number(s))
      .filter(n => Number.isSafeInteger(n) && n > 0)
    const spec: TaskSpec = {
      scope: taskScope.trim(),
      criteria: splitLines(taskCriteriaText),
      baseline: {
        repository: repo.trim(),
        branch: branch.trim(),
        worktree: worktree.trim(),
        sha: sha.trim().toLowerCase(),
      },
      sources: splitLines(sourcesText),
      decisions: splitLines(decisionsText),
      risks: splitLines(risksText),
      tests: splitLines(testsText),
      deliverables: splitLines(deliverablesText),
      risk_review: riskReview,
      human: humanRequired,
      capability: capability.trim(),
      complexity: Number(complexity),
    }
    const issues = validateTaskInput(logical.trim(), spec)
    if (issues.length > 0) {
      setFormError(issues[0] ?? '任务字段无效')
      return
    }
    const instance = formInstanceRef.current
    const submittedContext = contextKey
    const outcome = await onCreateTask(
      selectedGoal.id,
      selectedGoal.version,
      logical.trim(),
      spec,
      deps,
    )
    if (!isCurrentForm(instance, submittedContext) || outcome.stale) return
    if (outcome.ok) {
      closeForm()
      return
    }
    setFormError(outcome.error)
  }

  async function submitDependForm() {
    if (!selectedTaskId) return
    const depId = Number(dependTargetId.trim())
    if (!Number.isSafeInteger(depId) || depId <= 0) {
      setFormError('请输入有效的前置依赖 Task 整数 ID')
      return
    }
    const instance = formInstanceRef.current
    const submittedContext = contextKey
    const outcome = await onAddDependency(selectedTaskId, depId)
    if (!isCurrentForm(instance, submittedContext) || outcome.stale) return
    if (outcome.ok) {
      closeForm()
      return
    }
    setFormError(outcome.error)
  }

  const issueInfo = taskInspect
    ? taskIssueIdentity(taskInspect.issues)
    : taskIssueIdentity(undefined)
  const head = taskInspect?.head ?? null

  return (
    <section className="continuity-panel" aria-label="M4 Persistent Goal 与 Task">
      <div className="between">
        <div className="tags">
          <ListChecks />
          <h2>Persistent Goal · {projectName}</h2>
        </div>
        <div className="tags">
          <button tabIndex={0}
            type="button"
            className="outline"
            disabled={busy}
            onClick={onRefresh}
            aria-label="刷新持久化目标状态"
          >
            <RefreshCw />
            刷新
          </button>
          <button tabIndex={0} type="button" className="outline" disabled={busy} onClick={openCreateGoal}>
            <Plus />
            新建 Goal
          </button>
        </div>
      </div>

      <div className="tags">
        <span className="badge neutral">仅本地离线元数据</span>
        <span className="badge neutral">无自动重试 / 无授权派工入口</span>
      </div>

      {ambiguousReceipt && (
        <div role="alert" className="activity-alert">
          <strong>写入回执或通道事件不明：</strong>
          {ambiguousReceipt}
        </div>
      )}

      {listError && (
        <div role="alert" className="activity-alert">
          读取 Goal 列表失败：{listError}
        </div>
      )}

      {goals.length === 0 ? (
        <p className="activity-empty">
          项目「{projectName}」尚无持久化 Goal。可点击「新建 Goal」登记目标契约与验收标准。
        </p>
      ) : (
        <div className="goal-list">
          {goals.map(g => {
            const isSel = selectedGoal?.id === g.id
            const latestGoal = g.history[g.history.length - 1]?.goal
            return (
              <div key={g.id} className={`goal-card ${isSel ? 'selected' : ''}`}>
                <button tabIndex={0}
                  type="button"
                  className="goal-card-head"
                  aria-pressed={isSel}
                  onClick={() => onSelectGoal(g.id)}
                >
                  <div className="between">
                    <strong>
                      Goal #{g.id} · rev {g.revision} · v{g.version}
                    </strong>
                    <span
                      className={`badge ${g.state === 'active' ? 'teal' : g.state === 'paused' ? 'warning' : 'neutral'}`}
                    >
                      {goalStateLabel(g.state)}
                    </span>
                  </div>
                  <small>{latestGoal?.objective ?? '无契约摘要'}</small>
                </button>

                {isSel && (
                  <div className="goal-card-body">
                    {latestGoal && (
                      <div className="goal-contract-meta">
                        <div>
                          <small>当前契约范围 (rev {g.revision})</small>
                          <span>{latestGoal.scope}</span>
                        </div>
                        <div>
                          <small>约束</small>
                          <span>{latestGoal.constraints}</span>
                        </div>
                        <div>
                          <small>验收项 ({latestGoal.criteria.length})</small>
                          <code>{latestGoal.criteria.join(' | ')}</code>
                        </div>
                      </div>
                    )}

                    <div className="tags goal-actions">
                      {['active', 'paused'].includes(g.state) && (
                        <button tabIndex={0}
                          type="button"
                          className="outline"
                          disabled={busy}
                          onClick={openReviseGoal}
                        >
                          修订 Goal
                        </button>
                      )}
                      {g.state === 'active' && (
                        <button tabIndex={0}
                          type="button"
                          className="outline"
                          disabled={busy}
                          onClick={openCreateTask}
                        >
                          <Plus />
                          登记 Task
                        </button>
                      )}
                      {allowedGoalTransitions(g.state).map(nextState => (
                        <button tabIndex={0}
                          key={nextState}
                          type="button"
                          className="outline"
                          disabled={busy}
                          onClick={() => onLifecycleGoal(g.id, g.version, nextState)}
                        >
                          {lifecycleActionLabel(nextState)}
                        </button>
                      ))}
                    </div>

                    {g.history.length > 1 && (
                      <details className="goal-history">
                        <summary>
                          <History /> 契约修订历史 ({g.history.length} 版)
                        </summary>
                        {g.history.map(h => (
                          <div key={h.revision} className="goal-rev-row">
                            <strong>
                              rev {h.revision} · {formatUnixSeconds(h.at)}
                            </strong>
                            <small>{h.goal.objective}</small>
                          </div>
                        ))}
                      </details>
                    )}

                    <div className="task-list">
                      <strong>关联 Tasks ({g.tasks.length})</strong>
                      {g.tasks.length === 0 ? (
                        <small>当前 Goal 尚无 Task。</small>
                      ) : (
                        g.tasks.map(t => {
                          const taskSelected = selectedTaskId === t.id
                          const revStale = t.revision !== g.revision
                          return (
                            <button tabIndex={0}
                              key={t.id}
                              type="button"
                              className={`task-row ${taskSelected ? 'selected' : ''}`}
                              aria-pressed={taskSelected}
                              onClick={() => onSelectTask(t.id, t.baseline)}
                            >
                              <div className="between">
                                <strong>
                                  Task #{t.id} · {t.logical}
                                </strong>
                                <div className="tags">
                                  <span className={`badge ${revStale ? 'warning' : 'teal'}`}>
                                    引用 rev {t.revision}
                                    {revStale ? ` (当前 Goal rev ${g.revision})` : ''}
                                  </span>
                                  <span className="badge neutral">epoch {t.epoch}</span>
                                </div>
                              </div>
                              <small>
                                <GitBranch /> {t.baseline.repository}@{t.baseline.branch} ·{' '}
                                {shortId(t.baseline.sha, 10)}
                                {!taskSelected && ' · 未核验 Issue 绑定'}
                              </small>
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {selectedTaskId !== null && (
        <div className="inspect-box" aria-label="Task 核验与恢复视图">
          <div className="between">
            <div className="tags">
              <strong>Task #{selectedTaskId} 详情与恢复核验</strong>
              <span
                className={`badge ${
                  issueInfo.kind === 'bound'
                    ? 'teal'
                    : issueInfo.kind === 'local-draft'
                      ? 'warning'
                      : 'neutral'
                }`}
              >
                {issueInfo.label}
              </span>
            </div>
            <button tabIndex={0} type="button" className="outline" onClick={onOpenControlCenter}>
              在 Control Center 查看调度
            </button>
          </div>

          {inspectError && (
            <div role="alert" className="activity-alert">
              Inspect 失败：{inspectError}
            </div>
          )}

          {taskInspect && (
            <>
              <div className="inspect-grid">
                <div>
                  <small>Task 永久引用契约</small>
                  <span>
                    Goal #{taskInspect.fixed.goal} · rev {taskInspect.fixed.revision}
                  </span>
                </div>
                <div>
                  <small>当前 Goal 契约状态</small>
                  <span>
                    rev {taskInspect.current_goal.revision} ·{' '}
                    {goalStateLabel(taskInspect.current_goal.state)}
                  </span>
                </div>
                <div>
                  <small>Issue 身份</small>
                  <span>
                    {taskInspect.issues.length === 0
                      ? '本地草稿（未绑定远端 Issue）'
                      : taskInspect.issues.join(', ')}
                  </span>
                </div>
                <div>
                  <small>当前 Epoch / 交付判定</small>
                  <span>
                    epoch={taskInspect.epoch} · complete={String(taskInspect.complete)}
                  </span>
                </div>
                <div>
                  <small>依赖 Tasks ({taskInspect.fixed.dependencies.length})</small>
                  <div className="tags">
                    <code>
                      {taskInspect.fixed.dependencies.length > 0
                        ? taskInspect.fixed.dependencies.map(d => `#${d}`).join(', ')
                        : '无'}
                    </code>
                    {taskInspect.epoch === 0 && (
                      <button tabIndex={0}
                        type="button"
                        className="outline"
                        disabled={busy}
                        onClick={() => {
                          setDependTargetId('')
                          openForm('addDepend')
                        }}
                      >
                        <Link2 />
                        添加依赖
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <small>需求基线</small>
                  <code title={taskInspect.fixed.spec.baseline.sha}>
                    {taskInspect.fixed.spec.baseline.repository} ·{' '}
                    {taskInspect.fixed.spec.baseline.branch} ·{' '}
                    {shortId(taskInspect.fixed.spec.baseline.sha, 12)}
                  </code>
                </div>
              </div>

              <div className="baseline-recheck">
                <small>按现场基线重新 Inspect（只读校验基线漂移）：</small>
                <div className="tags">
                  <input
                    aria-label="现场分支"
                    value={inspectBranch}
                    onChange={e => setInspectBranch(e.target.value)}
                    placeholder="branch"
                  />
                  <input
                    aria-label="现场 Worktree"
                    value={inspectWorktree}
                    onChange={e => setInspectWorktree(e.target.value)}
                    placeholder="worktree"
                  />
                  <input
                    aria-label="现场 SHA"
                    value={inspectSha}
                    maxLength={40}
                    onChange={e => setInspectSha(e.target.value)}
                    placeholder="40位小写 SHA"
                  />
                  <button tabIndex={0}
                    type="button"
                    className="outline"
                    disabled={busy}
                    onClick={() =>
                      onInspectTask(taskInspect.task, {
                        repository: taskInspect.fixed.spec.baseline.repository,
                        branch: inspectBranch.trim(),
                        worktree: inspectWorktree.trim(),
                        sha: inspectSha.trim().toLowerCase(),
                      })
                    }
                  >
                    核验基线
                  </button>
                </div>
              </div>

              <div className="ownership-box">
                <div className="between">
                  <strong>执行 · 停止 · 所有权 · DB-02 独立状态</strong>
                  <span className="badge warning">
                    requires_new_permit={String(taskInspect.requires_new_permit)}
                  </span>
                </div>
                <small className="ownership-warning">
                  <ShieldAlert /> {ownershipSeparationNote(head)}
                </small>

                {!head ? (
                  <small>尚无执行实例（head=null，epoch=0）。</small>
                ) : (
                  <div className="attempt-status-grid">
                    <div>
                      <small>Dispatch / Instance</small>
                      <code>
                        {head.dispatch} · {head.instance} (attempt {head.attempt}, epoch{' '}
                        {head.epoch}, seq {head.seq})
                      </code>
                    </div>
                    <div>
                      <small>Execution（执行事实）</small>
                      <span
                        className={`badge ${head.execution === 'SUCCEEDED' ? 'teal' : head.execution === 'UNKNOWN' ? 'warning' : 'neutral'}`}
                      >
                        {head.execution}
                      </span>
                    </div>
                    <div>
                      <small>Stop 观察（不等于释放）</small>
                      <span
                        className={`badge ${head.stop === 'STOP_CONFIRMED' ? 'teal' : 'warning'}`}
                      >
                        {head.stop}
                      </span>
                    </div>
                    <div>
                      <small>Ownership（所有权）</small>
                      <span
                        className={`badge ${head.ownership === 'RELEASED' ? 'teal' : 'warning'}`}
                      >
                        {head.ownership}
                      </span>
                    </div>
                    <div>
                      <small>DB-02 三轴独立状态</small>
                      <div className="tags">
                        <span className="badge neutral">execution: {head.status.execution}</span>
                        <span className="badge neutral">review: {head.status.review}</span>
                        <span className="badge neutral">acceptance: {head.status.acceptance}</span>
                      </div>
                    </div>
                    <div>
                      <small>冲突 / 暂停 / 证明 / 释放决定</small>
                      <code>
                        conflict={head.conflict} · pause={head.pause ?? '无'} · proof=
                        {head.proof ?? '无'} · decision={head.decision ?? '无'}
                      </code>
                    </div>
                  </div>
                )}
              </div>

              <div className="checkpoint-box">
                <strong>工程检查点 (Checkpoint)</strong>
                {!taskInspect.checkpoint ? (
                  <small>尚无经过校验的工程检查点。</small>
                ) : (
                  <div className="inspect-grid">
                    {legacyCheckpointNote(taskInspect.checkpoint) && (
                      <small className="ownership-warning">
                        <ShieldAlert /> {legacyCheckpointNote(taskInspect.checkpoint)}
                      </small>
                    )}
                    <div>
                      <small>检查点修订 / 状态</small>
                      <code>
                        rev {taskInspect.checkpoint.revision} ·{' '}
                        {taskInspect.checkpoint.execution}
                      </code>
                    </div>
                    <div>
                      <small>Checkpoint schema / Proof digest</small>
                      <code>
                        schema {taskInspect.checkpoint.schema ?? '未提供'} · proof_digest{' '}
                        {taskInspect.checkpoint.proof_digest
                          ? shortId(taskInspect.checkpoint.proof_digest, 16)
                          : '缺失'}
                      </code>
                    </div>
                    <div>
                      <small>摘要 (SHA-256)</small>
                      <code title={taskInspect.checkpoint.digest}>
                        {shortId(taskInspect.checkpoint.digest, 16)}
                      </code>
                    </div>
                    <div>
                      <small>输出提交 / 接收人 / Access</small>
                      <code>
                        {shortId(taskInspect.checkpoint.work.output, 12)} ·{' '}
                        {taskInspect.checkpoint.work.recipient} ·{' '}
                        {taskInspect.checkpoint.work.access}
                      </code>
                    </div>
                    <div>
                      <small>完成 / 剩余 / 阻塞</small>
                      <span>
                        done={taskInspect.checkpoint.work.done.length} · remaining=
                        {taskInspect.checkpoint.work.remaining.length} · blockers=
                        {taskInspect.checkpoint.work.blockers.length}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="blocks-box">
                <div className="between">
                  <strong>恢复阻塞项 (blocks)</strong>
                  <span className="badge neutral">空 blocks 不授权执行</span>
                </div>
                {taskInspect.blocks.length === 0 ? (
                  <small>当前无结构化阻塞码；仍须外部有效许可（requires_new_permit=true）。</small>
                ) : (
                  <ul className="binding-issues">
                    {taskInspect.blocks.map(b => (
                      <li key={b}>
                        <code>{b}</code>：{describeContinuityBlocker(b)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="lookup-box">
                <strong>派发记录查询 (lookup)</strong>
                {taskInspect.history.length > 0 && (
                  <div className="tags">
                    {taskInspect.history.map(d => (
                      <button tabIndex={0}
                        key={d}
                        type="button"
                        className="outline"
                        disabled={busy}
                        onClick={() => {
                          setDispatchInput(d)
                          onLookupDispatch(d)
                        }}
                      >
                        <Search />
                        {d}
                      </button>
                    ))}
                  </div>
                )}
                <div className="tags">
                  <input
                    aria-label="Dispatch ID"
                    value={dispatchInput}
                    onChange={e => setDispatchInput(e.target.value)}
                    placeholder="输入 dispatch 标识进行 lookup…"
                  />
                  <button tabIndex={0}
                    type="button"
                    className="outline"
                    disabled={busy || !dispatchInput.trim()}
                    onClick={() => onLookupDispatch(dispatchInput.trim())}
                  >
                    查询
                  </button>
                </div>
                {lookupError && (
                  <div role="alert" className="activity-alert">
                    <AlertTriangle /> 查无结果或查询失败，继续保持冻结：{lookupError}
                  </div>
                )}
                {lookupResult && (
                  <div className="lookup-result">
                    <code>
                      {lookupResult.dispatch} · epoch {lookupResult.epoch} · seq {lookupResult.seq}
                    </code>
                    <div className="tags">
                      <span className="badge neutral">exec: {lookupResult.execution}</span>
                      <span className="badge neutral">stop: {lookupResult.stop}</span>
                      <span className="badge neutral">own: {lookupResult.ownership}</span>
                      <span className="badge neutral">
                        DB-02: {lookupResult.status.execution}/{lookupResult.status.review}/
                        {lookupResult.status.acceptance}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {modal && (
        <Dialog
          title={
            modal === 'createGoal'
              ? '新建持久化 Goal'
              : modal === 'reviseGoal'
                ? `修订 Goal #${selectedGoal?.id ?? ''}（保留历史修订）`
                : modal === 'createTask'
                  ? `在 Goal #${selectedGoal?.id ?? ''} 下登记 Task`
                  : `为 Task #${selectedTaskId ?? ''} 添加依赖`
          }
          close={() => closeForm()}
        >
          <form
            className="edit"
            onSubmit={e => {
              e.preventDefault()
              if (modal === 'createGoal' || modal === 'reviseGoal') submitGoalForm()
              else if (modal === 'createTask') submitTaskForm()
              else submitDependForm()
            }}
          >
            {(modal === 'createGoal' || modal === 'reviseGoal') && (
              <>
                {modal === 'reviseGoal' && (
                  <p>
                    修订将递增契约修订号（rev）与版本号（version）。已有 Task 永久引用原契约修订，不会静默改写旧任务范围。
                  </p>
                )}
                <label>
                  目标 (objective)
                  <input
                    required
                    value={objective}
                    onChange={e => setObjective(e.target.value)}
                  />
                </label>
                <label>
                  范围 (scope)
                  <input
                    required
                    value={goalScope}
                    onChange={e => setGoalScope(e.target.value)}
                  />
                </label>
                <label>
                  约束 (constraints)
                  <input
                    required
                    value={constraints}
                    onChange={e => setConstraints(e.target.value)}
                  />
                </label>
                <label>
                  验收标准 (criteria，每行或逗号分隔)
                  <textarea
                    required
                    value={goalCriteriaText}
                    onChange={e => setGoalCriteriaText(e.target.value)}
                  />
                </label>
              </>
            )}

            {modal === 'createTask' && (
              <>
                <label>
                  逻辑键 (logical，仅限 [a-z0-9._-])
                  <input
                    required
                    value={logical}
                    onChange={e => setLogical(e.target.value)}
                    placeholder="m4-ui-task-1"
                  />
                </label>
                <label>
                  任务范围 (scope)
                  <input
                    required
                    value={taskScope}
                    onChange={e => setTaskScope(e.target.value)}
                  />
                </label>
                <label>
                  对应验收项 (criteria，每行或逗号分隔)
                  <input
                    required
                    value={taskCriteriaText}
                    onChange={e => setTaskCriteriaText(e.target.value)}
                  />
                </label>
                <label>
                  基线 Repository
                  <input required value={repo} onChange={e => setRepo(e.target.value)} />
                </label>
                <label>
                  基线 Branch
                  <input required value={branch} onChange={e => setBranch(e.target.value)} />
                </label>
                <label>
                  基线 Worktree
                  <input required value={worktree} onChange={e => setWorktree(e.target.value)} />
                </label>
                <label>
                  基线 Commit SHA（40 位小写十六进制）
                  <input
                    required
                    maxLength={40}
                    value={sha}
                    onChange={e => setSha(e.target.value)}
                  />
                </label>
                <label>
                  所需能力 (capability) / 复杂度 (complexity)
                  <div className="tags">
                    <input
                      required
                      value={capability}
                      onChange={e => setCapability(e.target.value)}
                    />
                    <input
                      required
                      type="number"
                      min={1}
                      max={255}
                      value={complexity}
                      onChange={e => setComplexity(e.target.value)}
                    />
                  </div>
                </label>
                <label>
                  必测项 (tests) / 交付物 (deliverables)
                  <div className="tags">
                    <input
                      required
                      value={testsText}
                      onChange={e => setTestsText(e.target.value)}
                    />
                    <input
                      required
                      value={deliverablesText}
                      onChange={e => setDeliverablesText(e.target.value)}
                    />
                  </div>
                </label>
                <label>
                  源码 / 决策 / 风险 / 前置依赖 Task ID（均为可选）
                  <input
                    value={sourcesText}
                    onChange={e => setSourcesText(e.target.value)}
                    placeholder="sources (逗号分隔)"
                  />
                  <input
                    value={decisionsText}
                    onChange={e => setDecisionsText(e.target.value)}
                    placeholder="decisions (逗号分隔)"
                  />
                  <input
                    value={risksText}
                    onChange={e => setRisksText(e.target.value)}
                    placeholder="risks (逗号分隔)"
                  />
                  <input
                    value={depInput}
                    onChange={e => setDepInput(e.target.value)}
                    placeholder="前置依赖 Task ID，例如 1, 2"
                  />
                </label>
                <div className="tags">
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={riskReview}
                      onChange={e => setRiskReview(e.target.checked)}
                    />
                    需要独立复核 (risk_review)
                  </label>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={humanRequired}
                      onChange={e => setHumanRequired(e.target.checked)}
                    />
                    需要人工验收 (human)
                  </label>
                </div>
              </>
            )}

            {modal === 'addDepend' && (
              <>
                <p>为未锁定（epoch=0）的任务添加前置依赖；后端将拒绝循环依赖与跨项目依赖。</p>
                <label>
                  前置依赖 Task ID
                  <input
                    required
                    value={dependTargetId}
                    onChange={e => setDependTargetId(e.target.value)}
                    placeholder={
                      allProjectTasks
                        .filter(t => t.id !== selectedTaskId)
                        .map(t => `#${t.id}(${t.logical})`)
                        .join(', ') || '输入整数 ID'
                    }
                  />
                </label>
              </>
            )}

            {formError && <div role="alert">{formError}</div>}
            <button tabIndex={0} type="submit" className="primary" disabled={busy}>
              提交
            </button>
          </form>
        </Dialog>
      )}
    </section>
  )
}
