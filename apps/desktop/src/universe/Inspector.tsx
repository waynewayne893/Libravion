// The detail panel of the selection.
//
// It shows what the host knows about the selected instance or route. A field
// without host evidence stays empty instead of being guessed. The panel is
// read as a cockpit: the state of the instance is in the head, the live
// facts are on the first screen, and the settings that rarely change are
// folded away at the bottom.

import { useEffect, useRef, useState } from 'react'
import { AgentLogo } from '../AgentLogo'
import { roleNames, type Role } from '../workflow/contract.ts'
import type { EnergyFrame } from '../workflow/energy.ts'
import type { Space, SpaceWorkflowBinding } from './model.ts'
import type { UniverseRuntime } from './store.ts'
import type { PlanetStatus, RouteStatus } from './model.ts'
import {
  routeKindLabels,
  routeStatusLabels,
  spaceStatusFromPlanets,
  spaceStatusLabels,
} from './model.ts'
import {
  flowControlLabels,
  nodeActionLabels,
  type PlanetDetails,
  type WorkflowSummary,
} from './adapters/workflow.ts'
import { productForDisplay } from '../productAgents.ts'
import { ConfirmAction } from './ConfirmAction.tsx'
import { EnergyCard, type EnergyEvidence } from './EnergyCard.tsx'
import type { SharedPublicationSummary } from './SharedContext.tsx'
import {
  branchOptions,
  canReconcileResult,
  excerptSources,
  followUpLabel,
  hasEnergyEvidence,
  isStructuralRoute,
  readEnergyEvidence,
  lockLabel,
  lockedBranch,
  nodeKindLabel,
  parallelState,
  podStatusLabel,
  sortTraceEvents,
  UNKNOWN,
  traceFields,
  traceTime,
  type BranchInfo,
  type ExcerptPublication,
  type FollowUpInfo,
  type LockInfo,
  type ExecutionIdentity,
  type PodStatus,
  type TracedEvent,
} from './podView.ts'
import type { NodeChoice, WorkflowNodeProjection } from './adapters/workflowProjection.ts'

const ROLES = Object.keys(roleNames) as Role[]

// The controls that change the run in a way that cannot be undone. They
// ask before they act.
const HIGH_IMPACT_CONTROLS = new Set(['start', 'resume', 'stop', 'delete'])

// The runs of a project are two kinds: the ones that are running now and
// the ones that are history. A person must not take a finished run for the
// current one.
const CURRENT_RUN_STATES = new Set(['active', 'stopping', 'paused', 'draft'])

// The actions that accept a result. They ask once, and they carry no
// reason: the result is the reason.
const ACCEPT_ACTIONS = new Set(['accept', 'approve'])

// The actions that turn a result down. The contract asks them to say why.
const REASON_ACTIONS = new Set(['reject', 'revoke', 'rework'])

type DetailedPlanet = PlanetDetails & { energy?: EnergyEvidence | null }

// The optional shapes a host may attach to a node: the identity of the run,
// the publication of an excerpt, the options of a human branch, the lock of
// an attempt nobody can read and the follow-up a human may still add.
type TracedNode = WorkflowNodeProjection & {
  publicationCount?: number | null
  attempt?: number | null
  requestId?: string | null
  execution?: ExecutionIdentity | null
  publication?: ExcerptPublication | null
  branch?: BranchInfo | null
  lock?: LockInfo | null
  followUp?: FollowUpInfo | null
  canTakeOver?: boolean | undefined
  continuedFrom?: unknown
  decision?: { kind: string; reason?: string | undefined } | null | undefined
  rejectionReason?: string | null | undefined
  publicationSummary?: SharedPublicationSummary | undefined
  localFileCount?: number | undefined
  citationSources?: readonly { sourceId: string; sourceAttempt: number }[] | undefined
  delivery?: { sourceId: string; sourceAttempt: number; files: readonly { name: string; bytes: number; sha256: string }[] } | undefined
}

export type PreparedRejection = {
  readonly projectId: number
  readonly flowId: number
  readonly revision: number
  readonly nodeId: string
  readonly title: string
  readonly attempt: number
  readonly agent: string | null
  readonly reason: string
  cancel: () => void
  confirm: (current: () => boolean) => Promise<unknown>
}

export type InspectorProps = {
  // The energy of the project, as the host read it. The slot of this
  // instance's product comes from it when the instance itself carried none.
  projectEnergy?: EnergyFrame | undefined
  runtime: UniverseRuntime
  space: Space
  projectId: number | null
  statuses: Record<string, PlanetStatus>
  routeStatuses: Record<string, RouteStatus>
  // The workflow nodes the host reported, keyed by the instance.
  nodes: Record<string, WorkflowNodeProjection>
  // The workflows of the project a space may be bound to.
  flows: WorkflowSummary[]
  choices: NodeChoice[]
  onBindNode: (id: string, nodeId: string | null) => void
  // The details the host reported, keyed by the instance.
  details: Record<string, PlanetDetails>
  // The controls the host offers for the whole run.
  controls: string[]
  sessionAction?: ((node: WorkflowNodeProjection) => (() => void) | undefined) | undefined
  // The run view shows the same details without the fields to change them.
  readOnly?: boolean | undefined
  // The host decides which action a node accepts. The space only forwards
  // the request; it never performs the action itself.
  // The version of the action: a new one asks again.
  actionVersion?: string | undefined
  // A reason travels with the request when the contract asks for one. It is
  // the last argument, so the scope the host passes keeps its place.
  onRequestAction?: ((planetId: string, action: string, scope?: unknown, reason?: string) => void) | undefined
  onPrepareRejection?: ((planetId: string, reason: string) => Promise<PreparedRejection>) | undefined
  onTakeOverNode?: ((planetId: string) => void) | undefined
  // The same for the controls of the whole run.
  onRequestControl?: ((control: string) => void) | undefined
  onBindWorkflow: (workflow: SpaceWorkflowBinding | null) => void
  onRenamePlanet: (id: string, name: string) => void
  onSetRole: (id: string, role: Role | null) => void
  onSetGoal: (id: string, goal: string) => void
  onSetWorkingDirectory: (id: string, workingDirectory: string) => void
  onRemovePlanet: (id: string) => void
  onRemoveRoute: (id: string) => void
}

export function Inspector({
  runtime,
  space,
  projectId,
  statuses,
  routeStatuses,
  nodes,
  projectEnergy,
  flows,
  choices,
  onBindNode,
  details,
  controls,
  readOnly = false,
  sessionAction,
  onRequestAction,
  onPrepareRejection,
  onTakeOverNode,
  actionVersion,
  onRequestControl,
  onBindWorkflow,
  onRenamePlanet,
  onSetRole,
  onSetGoal,
  onSetWorkingDirectory,
  onRemovePlanet,
  onRemoveRoute,
}: InspectorProps) {
  // The settings that rarely change are folded away, so the live facts of
  // the instance stay on the first screen.
  const [configOpen, setConfigOpen] = useState(false)
  // The chain of the excerpt, opened by the reader.
  const [citationOpen, setCitationOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [preparedReject, setPreparedReject] = useState<PreparedRejection | null>(null)
  const [rejectBusy, setRejectBusy] = useState(false)
  const [rejectError, setRejectError] = useState('')
  const [rejectLocked, setRejectLocked] = useState(false)
  const aliveRef = useRef(true)
  const preparedRef = useRef<PreparedRejection | null>(null)
  const currentPlanetRef = useRef<string | null>(runtime.selectedPlanetId)
  const currentReasonRef = useRef('')
  preparedRef.current = preparedReject
  currentPlanetRef.current = runtime.selectedPlanetId
  currentReasonRef.current = rejectReason.trim()
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      preparedRef.current?.cancel()
    }
  }, [])
  useEffect(() => {
    preparedRef.current?.cancel()
    setPreparedReject(null)
    setRejectReason('')
    setRejectError('')
    setRejectLocked(false)
    setRejectBusy(false)
  }, [runtime.selectedPlanetId, actionVersion])
  const planet = space.planets.find((item) => item.id === runtime.selectedPlanetId)
  const route = space.routes.find((item) => item.id === runtime.selectedRouteId)
  const node = planet ? nodes[planet.id] : undefined
  // The runs of the project, in two groups: the ones running now and the
  // ones that are history.
  const currentFlows = flows.filter((flow) => CURRENT_RUN_STATES.has(flow.state))
  const pastFlows = flows.filter((flow) => !CURRENT_RUN_STATES.has(flow.state))
  if (!planet && !route) {
    return (
      <aside className="universe-inspector" aria-label="详情">
        <section className="uni-detail">
          <h3>{space.name}</h3>
          <dl>
            <dt>工作流</dt>
            <dd>
              <select
                aria-label="绑定工作流"
                disabled={readOnly || projectId === null || projectId !== space.projectId || (!space.workflow && !flows.some(flow => !flow.unavailable))}
                value={space.workflow ? String(space.workflow.flowId) : ''}
                onChange={(event) => {
                  const id = Number(event.target.value)
                  if (!id) {
                    onBindWorkflow(null)
                    return
                  }
                  if (projectId === null || projectId !== space.projectId ||
                      !flows.some(flow => flow.id === id && !flow.unavailable)) return
                  onBindWorkflow({ projectId, flowId: id })
                }}
              >
                <option value="">不绑定</option>
                {space.workflow && !flows.some(flow => flow.id === space.workflow?.flowId) &&
                  <option value={space.workflow.flowId} disabled>未找到已绑定的工作流</option>}
                {currentFlows.length > 0 && (
                  <optgroup label="当前运行">
                    {currentFlows.map((flow) => (
                      <option key={flow.id} value={flow.id} disabled={flow.unavailable}>
                        {flow.name}（{flow.state}）
                      </option>
                    ))}
                  </optgroup>
                )}
                {pastFlows.length > 0 && (
                  <optgroup label="历史运行">
                    {pastFlows.map((flow) => (
                      <option key={flow.id} value={flow.id} disabled={flow.unavailable}>
                        {flow.name}（{flow.state}）
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </dd>
            <dt>空间状态</dt>
            <dd>{spaceStatusLabels[spaceStatusFromPlanets(statuses, space.planets.map((item) => item.id))]}</dd>
            <dt>实例</dt>
            <dd>{space.planets.length}</dd>
            <dt>连线</dt>
            <dd>{space.routes.length}</dd>
            {controls.length > 0 && (
              <>
                <dt>运行控制</dt>
                <dd>
                  <span className="uni-detail-actions">
                    {controls.map((control) => {
                      const label = flowControlLabels[control] ?? control
                      if (!HIGH_IMPACT_CONTROLS.has(control)) {
                        return (
                          <button
                            key={control}
                            tabIndex={0}
                            type="button"
                            className="uni-button"
                            disabled={!onRequestControl}
                            title={onRequestControl ? undefined : '宿主没有提供这个操作的接口。'}
                            onClick={() => onRequestControl?.(control)}
                          >
                            {label}
                          </button>
                        )
                      }
                      return (
                        <ConfirmAction
                          key={actionVersion + '/' + control}
                          label={label}
                          question={'确认' + label + '？'}
                          disabled={!onRequestControl}
                          disabledReason="宿主没有提供这个操作的接口。"
                          onConfirm={() => onRequestControl?.(control)}
                        />
                      )
                    })}
                  </span>
                </dd>
              </>
            )}
          </dl>
          {flows.length === 0 && (
            <p className="uni-detail-muted">宿主没有报告可绑定的工作流。</p>
          )}
          <p className="uni-detail-muted">选择一个实例或连线查看详情。</p>
        </section>
      </aside>
    )
  }
  const session = node?.sessionId
  const open = node && session ? sessionAction?.(node) : undefined
  const compatible = choices.filter(choice => !choice.agent || productForDisplay(choice.agent) === planet?.agent)
  const detail = planet ? details[planet.id] : undefined
  // A route shows what it carries and what happened around it: the results
  // of the side it comes from and the events of both sides.
  const routeOutputs = route && routeStatuses[route.id] !== 'planned' ? (details[route.sourcePlanetId]?.outputs ?? []) : []
  const routeEvents = route && routeStatuses[route.id] !== 'planned'
    ? [
        ...(details[route.sourcePlanetId]?.events ?? []),
        ...(details[route.targetPlanetId]?.events ?? []),
      ].slice(0, 6)
    : []
  const status = statuses[planet?.id ?? ''] ?? 'unknown'
  // The host reports the node state itself: a result that waits for an
  // acceptance is not a run that waits for the next step. Only the state
  // the projection flattened is refined — the contract keeps its own value,
  // and every other status is the host's own verdict.
  const podStatus: PodStatus =
    status === 'awaiting' && node?.state === 'submitted' ? 'submitted' : (status as PodStatus)
  const roleLabel = planet?.role ? roleNames[planet.role] : '未设定角色'
  // The model the host observed wins; the one in the space is only a note.
  const modelLabel = node?.execution?.model ?? (planet?.model ? '备注 ' + planet.model : '宿主未报告模型')
  // The optional shapes the host may report. Every one of them is read as it
  // comes: a field that is missing says so and offers nothing.
  const extended = (node ?? {}) as TracedNode
  const publication = extended.publication ?? null
  const branch = extended.branch ?? null
  const lock = extended.lock ?? null
  const followUp = extended.followUp ?? null
  const sources = excerptSources(publication)
  // The chain of the excerpt: the node it came from and the nodes that
  // carry it. Both are what the host reported; nothing is guessed.
  const citation = (() => {
    const raw = publication?.source ?? null
    const source = raw
      ? space.planets.find((item) => item.nodeId === raw || item.id === raw)?.name ?? raw
      : null
    const entryId = publication?.entryId ?? null
    const citing = entryId
      ? space.planets
          .filter((item) => (details[item.id]?.inputs ?? []).some((input) => input.id === entryId))
          .map((item) => item.name)
      : []
    return { source, citing }
  })()
  const locked = lockedBranch(branch)
  const branchChoices = branchOptions(branch)
  // The identity of the run, as far as the host reported it.
  const execution = extended.execution ?? null
  const phase = execution && typeof execution.phase === 'string' ? execution.phase : null
  const trace = traceFields({
    attempt: extended.attempt ?? null,
    requestId: extended.requestId ?? null,
    runtimeId: execution?.runtimeId ?? null,
    sessionId: extended.sessionId ?? null,
  })
  const events = sortTraceEvents(((detail as DetailedPlanet | undefined)?.events ?? []) as TracedEvent[])
  // The energy evidence, when the host reported any. The node carries it —
  // the command centre reads it from there — and the details are the
  // fallback for a host that reports it per instance.
  //
  // An explicit null on the node wins: the host said there is none, so the
  // view must not fall back to the details and show evidence the node
  // projection denies.
  const nodeEnergy = (node as { energy?: EnergyEvidence | null } | undefined)?.energy
  const energy =
    nodeEnergy !== undefined
      ? readEnergyEvidence(node)
      : (detail as DetailedPlanet | undefined)?.energy ?? null
  // The shared rule, so both surfaces agree on what counts as evidence.
  const hasEnergy = hasEnergyEvidence(energy)
  // The slot of this instance's product in the project frame, when the host
  // reported one. The instance's own evidence comes first.
  const frameSlots = (projectEnergy?.slots ?? []).filter((slot) => slot.agent === planet?.agent)
  // The one line a folded block shows. It says what the host measured, or
  // that it measured nothing — never a row of "the host did not report it".
  const traceSummary =
    '执行追溯 · 尝试 ' +
    (typeof extended.attempt === 'number' ? '#' + extended.attempt : '未报告') +
    (extended.requestId ? ' · 请求 ' + extended.requestId : '')
  const energySummary = hasEnergy
    ? '算力 · ' +
      (energy?.capability ?? energy?.model ?? '宿主未报告') +
      (energy?.quota?.state ? ' · ' + energy.quota.state : '')
    : '算力 · 暂无观测'
  // A result that waits for a human: the excerpt, the evidence and the
  // structured actions stand together.
  const awaitingReview = podStatus === 'submitted' || podStatus === 'awaiting'
  const allowed = detail?.allowed ?? []
  const canPublish = allowed.includes('publish')
  const canRevoke = allowed.includes('revoke')
  const reviewActions = allowed.filter(
    (action) => ACCEPT_ACTIONS.has(action) || REASON_ACTIONS.has(action),
  )
  const canReconcile = canReconcileResult({ status: podStatus, allowed })
  // The actions of a result live in the review area; the rest stays here.
  const genericActions = awaitingReview
    ? allowed.filter((action) => !ACCEPT_ACTIONS.has(action) && !REASON_ACTIONS.has(action))
    : allowed
  const excerpt = (detail?.outputs ?? []).filter((output) => output.kind === 'result')
  const evidenceChips = [
    ...(detail?.outputs ?? [])
      .filter((output) => output.kind === 'evidence')
      .map((output) => ({ id: output.id, label: output.label })),
    ...(detail?.inputs ?? [])
      .filter((input) => input.kind === 'link')
      .map((input) => ({ id: input.id, label: input.label })),
  ]
  return (
    <aside className="universe-inspector" aria-label="详情">
      {planet && (
        <section className="uni-detail uni-cockpit">
          <header className="uni-cockpit-head">
            <span className="uni-cockpit-badge">
              <AgentLogo id={planet.agent} />
            </span>
            <span className="uni-cockpit-ident">
              <strong>{planet.name}</strong>
              <small>
                {roleLabel} · {modelLabel}
              </small>
            </span>
            <span className="uni-cockpit-status" data-status={status}>
              {podStatusLabel({
                status: podStatus,
                phase,
                executionObserved: !!node?.execution,
                nodeState: node?.state,
              })}
            </span>
          </header>
          <div className="uni-cockpit-actions">
            <button
              tabIndex={0}
              type="button"
              className="uni-button is-primary"
              disabled={!open}
              title={
                open
                  ? undefined
                  : !session
                    ? '这个实例还没有连接会话。'
                    : !sessionAction
                      ? '宿主还没有提供打开这个会话的入口。'
                      : '当前项目中没有可唯一匹配的会话。'
              }
              onClick={() => open && open()}
            >
              打开会话
            </button>
            {node?.execution && <span className="uni-cockpit-meta">
              {node.execution.phase === 'dispatched' ? '已派发 · 等待宿主进度' :
                node.execution.phase === 'accepted' ? '已验收' : node.execution.protocol}
              {' · 实例 ' + node.execution.instanceId.slice(0, 10) + ' · 第 ' + node.attempt + ' 次'}
            </span>}
            {session && (
              <code className="uni-cockpit-session">{session}</code>
            )}
            {detail && (detail.quota || (detail.tools && detail.tools.length > 0)) && (
              <span className="uni-cockpit-meta">
                {detail.quota ? detail.quota.label + ' · ' + detail.quota.state : ''}
                {detail.quota && detail.tools && detail.tools.length > 0 ? ' · ' : ''}
                {detail.tools && detail.tools.length > 0 ? detail.tools.join('、') : ''}
              </span>
            )}
          </div>
          <div className="uni-cockpit-blocks">
            {/* The trace and the evidence are folded: one line each, and the
                detail only when a person asks for it. */}


            <section className="uni-detail-block">
              <h4>人工干预动作</h4>
              {genericActions.length > 0 ? (
                <span className="uni-detail-actions">
                  {genericActions.map((action) => {
                    const label = nodeActionLabels[action] ?? action
                    return (
                      <ConfirmAction
                        key={actionVersion + '/' + planet.id + '/' + node?.id + '/' + action}
                        label={label}
                        question={'打开「' + label + '」任务面板？'}
                        done="正在核对任务"
                        disabled={!onRequestAction}
                        disabledReason="宿主没有提供这个操作的接口。"
                        onConfirm={() => onRequestAction?.(planet.id, action)}
                      />
                    )
                  })}
                </span>
              ) : (
                <p className="uni-detail-muted">
                  {awaitingReview
                    ? '这个成果的动作在下面的验收区。'
                    : !detail
                      ? '宿主没有报告这个节点，所以没有可做的动作。'
                      : '宿主没有开放这个节点的操作。'}
                </p>
              )}
            </section>
            {awaitingReview && (
              <section className="uni-detail-block uni-review">
                <h4>成果验收</h4>
                {(extended.decision || extended.rejectionReason) && (
                  <p className="uni-detail-muted" aria-label="验收决定记录">
                    {extended.decision ? (
                      <span>
                        当前决定：
                        {extended.decision.kind === 'rejected'
                          ? '已驳回'
                          : extended.decision.kind === 'accepted' || extended.decision.kind === 'approved'
                            ? '已接受'
                            : '待复核'}
                      </span>
                    ) : null}
                    {(extended.rejectionReason || extended.decision?.reason) && (
                      <span>
                        {extended.decision ? ' · ' : ''}驳回原因：
                        {extended.rejectionReason || extended.decision?.reason}
                      </span>
                    )}
                  </p>
                )}
                {excerpt.length > 0 ? (
                  <div className="uni-review-excerpt">
                    {excerpt.map((output) => (
                      <p key={output.id}>{output.label}</p>
                    ))}
                  </div>
                ) : (
                  <p className="uni-detail-muted">宿主未报告成果原文。</p>
                )}
                {evidenceChips.length > 0 && (
                  <div className="uni-review-evidence">
                    {evidenceChips.map((chip) => (
                      <span className="uni-chip" key={chip.id}>
                        {chip.label}
                      </span>
                    ))}
                  </div>
                )}
                {reviewActions.length > 0 ? (
                  <span className="uni-detail-actions">
                    {reviewActions.map((action) => {
                      const label = nodeActionLabels[action] ?? action
                      if (action === 'reject' && onPrepareRejection) {
                        return (
                          <div key={action + '/inline'} className="uni-inline-reject" aria-label="画布内联驳回">
                            {!preparedReject ? (
                              <>
                                <input
                                  type="text"
                                  aria-label="驳回原因"
                                  placeholder="填写本次驳回原因"
                                  disabled={rejectBusy || rejectLocked}
                                  value={rejectReason}
                                  onChange={(event) => {
                                    if (preparedRef.current) {
                                      preparedRef.current.cancel()
                                      setPreparedReject(null)
                                    }
                                    setRejectError('')
                                    setRejectReason(event.target.value)
                                  }}
                                />
                                <button
                                  tabIndex={0}
                                  type="button"
                                  className="uni-button"
                                  disabled={rejectBusy || rejectLocked || !rejectReason.trim()}
                                  onClick={async () => {
                                    const reason = rejectReason.trim()
                                    if (!reason || rejectBusy || rejectLocked) return
                                    const targetPlanetId = planet.id
                                    setRejectBusy(true)
                                    setRejectError('')
                                    try {
                                      const handle = await onPrepareRejection(targetPlanetId, reason)
                                      if (!aliveRef.current || currentPlanetRef.current !== targetPlanetId || currentReasonRef.current !== reason) {
                                        handle.cancel()
                                        return
                                      }
                                      setPreparedReject(handle)
                                    } catch (err) {
                                      if (aliveRef.current) {
                                        setRejectError(err instanceof Error ? err.message : String(err))
                                      }
                                    } finally {
                                      if (aliveRef.current) setRejectBusy(false)
                                    }
                                  }}
                                >
                                  {rejectBusy ? '正在核对…' : '准备驳回'}
                                </button>
                              </>
                            ) : (
                              <div className="uni-inline-reject-confirm">
                                <p className="uni-detail-muted">
                                  待驳回：{preparedReject.title} · 第 {preparedReject.attempt} 次 · 原因「{preparedReject.reason}」
                                </p>
                                <button
                                  tabIndex={0}
                                  type="button"
                                  className="uni-button is-primary"
                                  disabled={rejectBusy || rejectLocked}
                                  onClick={async () => {
                                    const handle = preparedReject
                                    setRejectBusy(true)
                                    setRejectError('')
                                    try {
                                      await handle.confirm(
                                        () =>
                                          aliveRef.current &&
                                          currentPlanetRef.current === planet.id &&
                                          currentReasonRef.current === handle.reason,
                                      )
                                      if (aliveRef.current) {
                                        setPreparedReject(null)
                                        setRejectReason('')
                                      }
                                    } catch (err) {
                                      if (aliveRef.current) {
                                        setPreparedReject(null)
                                        setRejectLocked(true)
                                        setRejectError(err instanceof Error ? err.message : String(err))
                                      }
                                    } finally {
                                      if (aliveRef.current) setRejectBusy(false)
                                    }
                                  }}
                                >
                                  {rejectBusy ? '正在提交…' : '确认驳回'}
                                </button>
                                <button
                                  tabIndex={0}
                                  type="button"
                                  className="uni-button"
                                  disabled={rejectBusy}
                                  onClick={() => {
                                    preparedRef.current?.cancel()
                                    setPreparedReject(null)
                                    setRejectError('')
                                  }}
                                >
                                  取消
                                </button>
                              </div>
                            )}
                            {rejectError && (
                              <p className="uni-reject-error" role="alert">
                                {rejectError}
                              </p>
                            )}
                          </div>
                        )
                      }
                      const needsReason = REASON_ACTIONS.has(action)
                      return (
                        <ConfirmAction
                          key={action}
                          label={label}
                          question={
                            needsReason
                              ? '确认「' + label + '」？原因会随请求交给宿主。'
                              : '确认「' + label + '」？'
                          }
                          reason={
                            needsReason
                              ? { label: '原因', placeholder: '写下这次决定的原因' }
                              : undefined
                          }
                          disabled={!onRequestAction}
                          disabledReason="宿主没有提供这个操作的接口。"
                          onConfirm={(reason) => onRequestAction?.(planet.id, action, undefined, reason)}
                        />
                      )
                    })}
                  </span>
                ) : (
                  <p className="uni-detail-muted">宿主没有开放这个成果的验收动作。</p>
                )}
              </section>
            )}



            {branchChoices.length > 0 && (
              <section className="uni-detail-block uni-branch">
                <h4>人工分支</h4>
                <p className="uni-detail-muted">
                  {locked
                    ? '当前锁定：' + locked.label
                    : '尚未选路：由人在任务面板里决定走哪一条。'}
                </p>
                <div className="uni-review-evidence">
                  {branchChoices.map((option) => (
                    <span
                      className={'uni-chip' + (option.locked ? ' is-locked' : '')}
                      key={option.id}
                    >
                      {option.label}
                      {option.locked ? ' · 已锁定' : ''}
                    </span>
                  ))}
                </div>
              </section>
            )}
            {lock && (
              <section className="uni-detail-block uni-lock">
                <h4>持锁对账</h4>
                <p className="uni-lock-line">{lockLabel(lock)}</p>
                <p className="uni-detail-muted">
                  原请求仍在占用：这里不是空闲，也不能自动重发。
                </p>
                {allowed.length > 0 && (
                  <span className="uni-detail-actions">
                    {allowed.includes('reconcile') && (
                      <ConfirmAction
                        label="核实原请求"
                        question="核实这条原请求？它仍在占用。"
                        onConfirm={() => onRequestAction?.(planet.id, 'reconcile')}
                      />
                    )}
                    {allowed.includes('correct') && (
                      <ConfirmAction
                        label="补查"
                        question="补查这条原请求的结果？"
                        onConfirm={() => onRequestAction?.(planet.id, 'correct')}
                      />
                    )}
                    {allowed.includes('complete') && (
                      <ConfirmAction
                        label="手动继续"
                        question="手动把这条请求记为完成？"
                        onConfirm={() => onRequestAction?.(planet.id, 'complete')}
                      />
                    )}
                  </span>
                )}
              </section>
            )}
            {(extended.canTakeOver || status === 'failed' || allowed.includes('retry') || allowed.includes('assign') || Boolean(extended.continuedFrom)) && (
              <section className="uni-detail-block uni-takeover" aria-label="异常接棒与单步恢复">
                <h4>异常接棒与单步恢复</h4>
                {Boolean(extended.continuedFrom) && (
                  <p className="uni-detail-muted">该步骤已由人工接管，已剥离旧 Agent 星球绑定。</p>
                )}
                <span className="uni-detail-actions">
                  {extended.canTakeOver && (
                    <ConfirmAction
                      key={actionVersion + '/' + planet.id + '/takeOver'}
                      label="人工接管继续"
                      question="暂停当前自动化步骤并由人工接管？原星球绑定会被剥离。"
                      done="已提交接管请求"
                      disabled={!onTakeOverNode}
                      disabledReason="宿主没有提供人工接管接口。"
                      onConfirm={() => onTakeOverNode?.(planet.id)}
                    />
                  )}
                  {(allowed.includes('assign') || allowed.includes('retry')) && (
                    <button
                      tabIndex={0}
                      type="button"
                      className="uni-button"
                      disabled={!onRequestAction}
                      title={onRequestAction ? undefined : '宿主没有提供单步恢复接口。'}
                      onClick={() => onRequestAction?.(planet.id, allowed.includes('assign') ? 'assign' : 'retry')}
                    >
                      选择其他 Agent 接棒
                    </button>
                  )}
                </span>
              </section>
            )}
            {(status as PodStatus) === 'unknown' && canReconcile && (
              <section className="uni-detail-block uni-reconcile">
                <h4>待对账</h4>
                <p className="uni-detail-muted">
                  宿主没有报告这个实例的结果。未知结果不会被自动重发：先核实，再决定。
                </p>
                <span className="uni-detail-actions">
                  <button
                    tabIndex={0}
                    type="button"
                    className="uni-button"
                    disabled={!onRequestAction}
                    title={onRequestAction ? undefined : '宿主没有提供这个操作的接口。'}
                    onClick={() => onRequestAction?.(planet.id, 'reconcile')}
                  >
                    核实对账
                  </button>
                </span>
              </section>
            )}
            {followUp && (
              <p className="uni-detail-muted">补查待办：{followUpLabel(followUp)}</p>
            )}
            {route && isStructuralRoute(route.kind) && (
              <section className="uni-detail-block uni-fork">
                <h4>{route.kind === 'parallel' ? '并行分叉' : '人工分支'}</h4>
                <p className="uni-detail-muted">
                  {parallelState({
                    sourceStatus: (statuses[route.sourcePlanetId] ?? 'unknown') as PodStatus,
                    targetStatus: (statuses[route.targetPlanetId] ?? 'unknown') as PodStatus,
                  }).text}
                </p>
                {parallelState({
                  sourceStatus: (statuses[route.sourcePlanetId] ?? 'unknown') as PodStatus,
                  targetStatus: (statuses[route.targetPlanetId] ?? 'unknown') as PodStatus,
                }).held && (
                  <p className="uni-detail-muted">
                    其中一端仍持锁：不能当成空闲，也不能自动重发。
                  </p>
                )}
              </section>
            )}




            {((status as PodStatus) === 'done' ||
              extended.publicationCount !== undefined ||
              extended.publicationSummary !== undefined ||
              typeof extended.localFileCount === 'number' ||
              Boolean(extended.citationSources?.length) ||
              Boolean(extended.delivery?.files?.length)) && (
              <section className="uni-detail-block uni-excerpt" aria-label="成果摘录与核验">
                <h4>成果摘录</h4>
                <div className="uni-review-excerpt">
                  {excerpt.length > 0 ? (
                    excerpt.map((output) => <p key={output.id}>{output.label}</p>)
                  ) : (
                    <p className="uni-detail-muted">宿主未报告成果原文。</p>
                  )}
                </div>
                <div className="uni-review-evidence">
                  {sources.map((source) => (
                    <button
                      key={source.key}
                      tabIndex={0}
                      type="button"
                      className="uni-chip is-citation"
                      aria-expanded={citationOpen}
                      onClick={() => setCitationOpen((value) => !value)}
                    >
                      {source.label} {source.value}
                    </button>
                  ))}
                </div>
                {citationOpen && (
                  <p className="uni-citation">
                    来源节点 · {citation.source ?? UNKNOWN} → 引用节点 ·{' '}
                    {citation.citing.length > 0 ? citation.citing.join('、') : UNKNOWN}
                  </p>
                )}
                {extended.citationSources && extended.citationSources.length > 0 && (
                  <p className="uni-citation" aria-label="多 Agent 引用来源">
                    引用来源：
                    {extended.citationSources
                      .map((src) => src.sourceId + '（第 ' + src.sourceAttempt + ' 次）')
                      .join('、')}
                  </p>
                )}
                {typeof extended.localFileCount === 'number' && extended.localFileCount > 0 && (
                  <p className="uni-detail-muted">
                    <span className="uni-chip is-badge">
                      本地文件核验 · {extended.localFileCount} 份
                    </span>
                  </p>
                )}
                {extended.delivery && extended.delivery.files.length > 0 && (
                  <div className="uni-review-evidence" aria-label="交付文件摘要">
                    {extended.delivery.files.map((file) => (
                      <span className="uni-chip" key={file.name + '-' + file.sha256}>
                        {file.name} · {file.bytes}B · {file.sha256.slice(0, 10)}
                      </span>
                    ))}
                  </div>
                )}
                <p className="uni-detail-muted">
                  <span className="uni-chip is-badge">
                    状态 {podStatusLabel({ status: status as PodStatus })}
                  </span>
                  {extended.publicationSummary ? (
                    <>
                      <span className="uni-chip is-badge">
                        {extended.publicationSummary.sourceState === 'accepted' ? '来源已验收' : '来源已失效'}
                      </span>
                      <span className="uni-chip is-badge" data-pub-state="current">
                        当前 {extended.publicationSummary.count}
                      </span>
                      <span className="uni-chip is-badge" data-pub-state="superseded">
                        已修订 {extended.publicationSummary.supersededCount}
                      </span>
                      <span className="uni-chip is-badge" data-pub-state="withdrawn">
                        已撤回 {extended.publicationSummary.withdrawnCount}
                      </span>
                      <span className="uni-chip is-badge">
                        {extended.publicationSummary.canWithdraw ? '可撤回' : '不可撤回'}
                      </span>
                    </>
                  ) : (
                    <>
                      {typeof extended.publicationCount === 'number' && (
                        <span className="uni-chip is-badge">已发布摘录 {extended.publicationCount} 份</span>
                      )}
                      <span className="uni-chip is-badge">权限/撤回状态：宿主未报告</span>
                    </>
                  )}
                </p>
                {extended.publicationSummary && extended.publicationSummary.items.length > 0 && (
                  <div className="uni-review-evidence" aria-label="摘录版本清单">
                    {extended.publicationSummary.items.map((item) => (
                      <span className="uni-chip" key={item.entryId} data-pub-state={item.state}>
                        {item.entryId.slice(0, 8)} · v{item.version} ·{' '}
                        {item.state === 'current' ? '当前' : item.state === 'superseded' ? '已修订' : '已撤回'}
                      </span>
                    ))}
                  </div>
                )}
                {(canPublish || canRevoke) && (
                  <span className="uni-detail-actions">
                    {canPublish && (
                      <ConfirmAction
                        label="发布摘录"
                        question="把这段成果发布为项目共享摘录？"
                        done="已转交发布"
                        disabled={!onRequestAction}
                        disabledReason="宿主没有提供这个操作的接口。"
                        onConfirm={() => onRequestAction?.(planet.id, 'publish')}
                      />
                    )}
                    {canRevoke && (
                      <ConfirmAction
                        label="逐级撤销"
                        question="撤销这段摘录？原因会随请求交给宿主。"
                        reason={{ label: '原因', placeholder: '写下这次撤销的原因' }}
                        done={null}
                        disabled={!onRequestAction}
                        disabledReason="宿主没有提供这个操作的接口。"
                        onConfirm={(reason) => onRequestAction?.(planet.id, 'revoke', undefined, reason)}
                      />
                    )}
                  </span>
                )}
              </section>
            )}
            <section className="uni-detail-block">
              <h4>输出成果</h4>
              {detail && detail.outputs.length > 0 ? (
                <ul className="uni-detail-list">
                  {detail.outputs.map((output) => (
                    <li key={output.id}>{output.label}</li>
                  ))}
                </ul>
              ) : (
                <p className="uni-detail-muted">宿主未报告输出成果。</p>
              )}
            </section>
            <section className="uni-detail-block">
              <h4>输入资料</h4>
              {detail && detail.inputs.length > 0 ? (
                <ul className="uni-detail-list">
                  {detail.inputs.map((input) => (
                    <li key={input.id}>
                      {input.label}
                      <span className="uni-detail-muted">
                        {' · '}
                        {input.kind === 'note' ? '笔记' : '引用'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="uni-detail-muted">宿主未报告输入资料。</p>
              )}
            </section>
            <section className="uni-detail-block">
              <h4>最近运行事件</h4>
              {events.length > 0 ? (
                <ol className="uni-detail-list uni-event-list">
                  {events.map((event, index) => (
                    <li key={event.id ?? 'event-' + index}>
                      <span className="uni-event-time">{traceTime(event.at)}</span>
                      {event.label}
                      <span className="uni-detail-muted"> · {event.state}</span>
                      {event.evidence && event.evidence.length > 0 && (
                        <span className="uni-event-evidence">
                          {event.evidence.map((item) => (
                            <span className="uni-chip" key={item}>
                              {item}
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="uni-detail-muted">宿主未报告运行事件。</p>
              )}
            </section>
            <details className="uni-detail-block uni-fold">
              <summary className="uni-fold-summary">{traceSummary}</summary>
              <div className="uni-trace-row">
                {trace.map((field) => (
                  <span className="uni-trace-field" key={field.key}>
                    <span className="uni-trace-key">{field.label}</span>
                    <span className="uni-trace-value">{field.value}</span>
                  </span>
                ))}
              </div>
            </details>
            <details className="uni-detail-block uni-fold">
              <summary className="uni-fold-summary">{energySummary}</summary>
              {hasEnergy && (
                <EnergyCard
                  agent={planet.agent}
                  model={energy?.model ?? null}
                  capability={energy?.capability ?? null}
                  quota={{ ...(detail?.quota ?? {}), ...(energy?.quota ?? {}) }}
                  budget={energy?.budget ?? null}
                  stats={energy?.stats ?? null}
                  suggestion={energy?.suggestion ?? null}
                  slots={energy?.slots ?? (frameSlots.length > 0 ? frameSlots : null)}
                  candidates={energy?.candidates ?? null}
                />
              )}
            </details>
          </div>
          <section className="uni-cockpit-config">
            <button
              tabIndex={0}
              type="button"
              className="uni-cockpit-config-toggle"
              aria-expanded={configOpen}
              onClick={() => setConfigOpen((value) => !value)}
            >
              节点配置
              <span className="uni-cockpit-config-caret">{configOpen ? '▴' : '▾'}</span>
            </button>
            {configOpen && (
              <div className="uni-cockpit-config-body">
                <label className="uni-field">
                  名称
                  <input
                    readOnly={readOnly}
                    value={planet.name}
                    onChange={(event) => onRenamePlanet(planet.id, event.target.value)}
                  />
                </label>
                <label className="uni-field">
                  角色
                  <select
                    aria-label="角色"
                    disabled={readOnly}
                    value={planet.role ?? ''}
                    onChange={(event) =>
                      onSetRole(planet.id, event.target.value ? (event.target.value as Role) : null)
                    }
                  >
                    <option value="">未设定</option>
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {roleNames[role]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="uni-field">
                  任务目标
                  <textarea
                    rows={3}
                    readOnly={readOnly}
                    value={planet.goal ?? ''}
                    placeholder="这个实例要产出什么"
                    onChange={(event) => onSetGoal(planet.id, event.target.value)}
                  />
                </label>
                <label className="uni-field">
                  工作目录
                  <input
                    readOnly={readOnly}
                    value={planet.workingDirectory ?? ''}
                    placeholder="宿主未报告工作目录"
                    onChange={(event) => onSetWorkingDirectory(planet.id, event.target.value)}
                  />
                </label>
                {space.workflow && !readOnly && (
                  <label className="uni-field">
                    关联工作流节点
                    <select
                      aria-label="关联工作流节点"
                      value={planet.nodeId ?? ''}
                      disabled={!planet.nodeId && compatible.length === 0}
                      onChange={(event) => onBindNode(planet.id, event.target.value || null)}
                    >
                      <option value="">未关联</option>
                      {planet.nodeId &&
                        !compatible.some((item) => item.id === planet.nodeId) && (
                          <option value={planet.nodeId} disabled>节点不可用</option>
                        )}
                      {compatible.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title} · {nodeKindLabel(item.kind)} · {item.id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {node && (
                  <p className="uni-detail-muted">
                    工作流节点：{node.title} · {node.state}
                    {node.detail ? ' · ' + node.detail : ''}
                  </p>
                )}
                {!node && planet.nodeId && (
                  <p className="uni-detail-muted">
                    工作流节点：{planet.nodeId} · 宿主没有报告这个节点。
                  </p>
                )}
                {!readOnly && (
                  <ConfirmAction
                    label="删除实例"
                    question="删除这个实例？它与它的连线都会离开这个空间。"
                    done={null}
                    onConfirm={() => onRemovePlanet(planet.id)}
                  />
                )}
              </div>
            )}
          </section>
        </section>
      )}
      {route && (
        <section className="uni-detail">
          <h3>连线</h3>
          <dl>
            <dt>类型</dt>
            <dd>{routeKindLabels[route.kind]}</dd>
            <dt>来源</dt>
            <dd>{space.planets.find((item) => item.id === route.sourcePlanetId)?.name ?? '未知实例'}</dd>
            <dt>目标</dt>
            <dd>{space.planets.find((item) => item.id === route.targetPlanetId)?.name ?? '未知实例'}</dd>
            <dt>状态</dt>
            <dd>{routeStatusLabels[routeStatuses[route.id] ?? 'planned']}</dd>
            <dt>传递内容</dt>
            <dd>
              {route.label ? (
                route.label
              ) : (
                <span className="uni-detail-muted">这条连线没有写明传递什么。</span>
              )}
            </dd>
            <dt>成果引用</dt>
            <dd>
              {routeOutputs.length > 0 ? (
                <ul className="uni-detail-list">
                  {routeOutputs.map((output) => (
                    <li key={output.id}>{output.label}</li>
                  ))}
                </ul>
              ) : (
                <span className="uni-detail-muted">宿主未报告成果引用。</span>
              )}
            </dd>
            <dt>执行记录</dt>
            <dd>
              {routeEvents.length > 0 ? (
                <ol className="uni-detail-list">
                  {routeEvents.map((event) => (
                    <li key={event.id}>
                      {event.label}
                      <span className="uni-detail-muted"> · {event.state}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <span className="uni-detail-muted">宿主未报告执行记录。</span>
              )}
            </dd>
          </dl>
          {!readOnly && (
            <ConfirmAction
              label="删除连线"
              question="删除这条连线？"
              done={null}
              onConfirm={() => onRemoveRoute(route.id)}
            />
          )}
        </section>
      )}
    </aside>
  )
}
