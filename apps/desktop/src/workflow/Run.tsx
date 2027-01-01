import { linkedSession } from './destination'
import { consecutive } from './events'
import { useEffect, useRef, useState } from 'react'
import { currentIntent, reviewIntent } from './reviewIntent'
import { projectState } from './observation'
import { conversationText } from '../conversationText'
import type { Flow, WorkflowEvent, WorkflowPanelProps } from './contract'
import type { Draft } from './Editor'
import { earlierEvents, type Mutation } from './host'
import { agentName, limits, reference } from './model'
import { Evidence, NodeDetail } from './NodeDetail'
import { CitedText, LocalDetails } from './Materials'
import { NodePicker, Stamp, Status } from './Parts'
import { ShareMethod } from './SharedMethods'
import { scopes } from './MethodLibrary'
import { EnergyPanel } from './EnergyPanel'
import { BudgetPanel } from './ProjectBudget'
import { TopologyGraph } from './TopologyGraph'
import { useRun, type RunProps } from './useRun'

type Edit = { onEdit: (draft: Draft) => void }
type Control = Flow['controls'][number]

function Controls({ flow, disabled, change, onEdit, allowDelete }: Edit & {
  allowDelete: boolean
  flow: Flow
  disabled: boolean
  change: (request: Mutation) => void
}) {
  const [confirm, setConfirm] = useState<Control | null>(null)
  const { definition, state } = flow
  const draft = state === 'draft'
  const enough = definition.policy.maxAgentTurns >= definition.nodes.filter(node => node.kind === 'agent').length
  const can = (action: Control) => !disabled && flow.controls.includes(action)
  function control(action: Control) {
    if (can(action)) change({ op: 'control', flow: reference(flow), action })
  }

  function copy() {
    const name = Array.from(definition.name).slice(0, limits.name - 5).join('') + ' · 副本'
    onEdit({ prior: null, reasons: ['只复用工作流定义。新草稿的 Agent 轮次预算已归零。'],
      definition: { ...definition, name, policy: { ...definition.policy, maxAgentTurns: 0 } } })
  }

  return <div className="wf-stack">
    <div className="lr-toolbar">
      {draft && <>
        <button tabIndex={0} type="button" className="wf-primary" disabled={!can('start') || !enough} onClick={() => control('start')}>启动工作流</button>
        <button tabIndex={0} type="button" disabled={disabled}
          onClick={() => onEdit({ definition, prior: reference(flow), reasons: [] })}>编辑草稿</button>
      </>}
      {state === 'active' && <button tabIndex={0} type="button" disabled={!can('pause')} onClick={() => control('pause')}>暂停</button>}
      {state === 'paused' && <button tabIndex={0} type="button" className="wf-primary" disabled={!can('resume')} onClick={() => control('resume')}>继续运行</button>}
      {['active', 'paused', 'failed', 'stopping', 'unknown'].includes(state) &&
        <button tabIndex={0} type="button" className="wf-danger" disabled={!can('stop')} onClick={() => setConfirm('stop')}>停止工作流</button>}
      <button tabIndex={0} type="button" disabled={disabled || state === 'unknown'} onClick={copy}>复制为草稿</button>
      {draft && allowDelete && <button tabIndex={0} type="button" className="wf-danger" disabled={!can('delete')} onClick={() => setConfirm('delete')}>删除草稿</button>}
    </div>
    {draft && <small>{!enough ? 'Agent 轮次少于节点数，请编辑草稿并调整预算。' :
      '启动后保留预算和依赖。满足条件的本地快照会自动生成，Agent 任务需逐次确认。'}</small>}
    {state === 'active' && <small>暂停只阻止后续调度，不会中断已发出的请求。</small>}
    {state === 'paused' && <small>流程已暂停，已发出的请求仍可能运行。核对节点后手动继续。</small>}
    {state === 'unknown' && <p className="wf-note">有请求的结果尚未确认，请选择状态未知的节点核对。即使停止派发，也需等所有在途请求有回执后才会显示已停止。</p>}
    {state === 'stopping' && <p className="wf-note">正在等待已发出请求的回执。请到关联会话取消或核对。</p>}
    {confirm && <div className="wf-note wf-stack">
      <p>{confirm === 'delete' ? '删除此草稿后无法恢复。' :
        '将停止整个工作流的新派发。已发出的请求仍可能消耗额度，请到关联会话取消或核对。'}</p>
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={() => setConfirm(null)}>取消</button>
        <button tabIndex={0} type="button" className="wf-danger" disabled={!can(confirm)}
          onClick={() => control(confirm)}>{confirm === 'delete' ? '确认删除草稿' : '确认停止工作流'}</button>
      </div>
    </div>}
  </div>
}

type HistoryProps = Pick<WorkflowPanelProps, 'sessions' | 'onOpenSession'> & { flow: Flow; selected: string; disabled: boolean }

function History({ flow, selected, sessions, onOpenSession, disabled }: HistoryProps) {
  const [onlyNode, setOnlyNode] = useState(false)
  const [limit, setLimit] = useState(10)
  const [older, setOlder] = useState<WorkflowEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const lock = useRef(false)
  const continuous = consecutive(flow.events)
  const all = continuous ? [...older,...flow.events].reverse() : [...flow.events].sort((a,b) => b.seq-a.seq)
  const events = all.filter(e => !onlyNode || e.nodeId === selected)
  const before = continuous ? older[0]?.seq ?? flow.events[0]?.seq ?? 1 : 1
  async function more() {
    if (disabled || lock.current || before <= 1) return
    lock.current = true
    setLoading(true)
    setFailed(false)
    try {
      const page = await earlierEvents(flow.projectId,reference(flow),before)
      setOlder(previous => [...page.events,...previous])
      setLimit(n => n + 20)
    } catch {
      setFailed(true)
    } finally {
      lock.current = false
      setLoading(false)
    }
  }
  return <section className="wf-stack" aria-label="事件记录">
    <div className="wf-line">
      <strong>最近事件 · {events.length}</strong>
      <label className="wf-check">
        <input type="checkbox" checked={onlyNode} onChange={e => setOnlyNode(e.target.checked)} />仅当前节点
      </label>
    </div>
    {!events.length && <p className="lr-empty">{before > 1 ? '已读取的记录中暂无匹配事件。' : '暂无事件记录。'}</p>}
    {events.slice(0, limit).map(event => {
      const node = flow.definition.nodes.find(n => n.id === event.nodeId)
      const session = linkedSession(sessions, event.agent, event.sessionId ?? null)
      return <div className="wf-event" key={event.seq}>
        <div className="wf-line">
          <small>#{event.seq} · <Stamp time={event.time} /> · {node?.title ?? event.nodeId ?? '工作流'}
            {event.agent && ' · ' + agentName(event.agent)}{event.attempt > 0 && ' · 第 ' + event.attempt + ' 次'}</small>
          <Status state={event.state} approval={node?.kind === 'approval'} />
        </div>
        <p>{conversationText(event.label)}</p>
        {event.methodOrigin && <small>起始星座 · 第 {event.methodOrigin.edition} 版 · {event.methodOrigin.id.slice(0, 8)}</small>}
        {event.rejectionReason && <p className="wf-text">驳回原因 · {conversationText(event.rejectionReason)}</p>}
        {event.result && !event.rejectionReason && <details>
          <summary>查看本次结果</summary>
          <p className="wf-text">{conversationText(event.result)}</p>
          {event.citations && <CitedText items={event.citations} />}
          {event.localFiles && <LocalDetails files={event.localFiles} scope={JSON.stringify([flow.projectId,flow.id,flow.revision,event.seq])} />}
        </details>}
        {event.requestId && <small>请求 <code>{event.requestId}</code></small>}
        {event.sessionId && <div className="wf-line">
          <small>会话 {event.sessionId}</small>
          <button tabIndex={0} type="button" disabled={!session} onClick={() => session && onOpenSession(session.agent, session.id)}>
            打开当时的会话
          </button>
        </div>}
        {event.evidence.length > 0 && <Evidence items={event.evidence} />}
      </div>
    })}
    {!continuous && <small role="alert">事件序号不连续，已停用翻页。请刷新工作流。</small>}
    {failed && <small role="alert">无法核对更早的事件，请刷新工作流后重试。</small>}
    {events.length > limit
      ? <button tabIndex={0} type="button" onClick={() => setLimit(limit + 20)}>查看更早记录</button>
      : before > 1 && <button tabIndex={0} type="button" disabled={disabled || loading}
          onClick={more}>{loading ? '正在读取事件…' : '读取更早事件'}</button>}
  </section>
}

function initialSelection(flow: Flow) {
  return flow.nodes.find(n => n.state === 'unknown') ?? flow.nodes.find(n => n.state === 'failed') ??
    flow.nodes.find(n => n.state === 'submitted' || n.state === 'waiting' || n.state === 'running') ?? flow.nodes[0]!
}

export function Run(props: RunProps & Edit & {
  selectedNode?: string | undefined
  requestedAction?: string | undefined
  requestedReason?: string | undefined
  onMap?: (flow: Flow) => void
}) {
  const { flow, reading, writing, readError, error, awaiting, pending, refresh, change, dispatch,
    checkingBudget, applyingBudget, refreshBudget, disabled } = useRun(props)
  const [selection, choose] = useState(props.selectedNode ?? '')
  const [intent, discard] = useState(() => reviewIntent(props.initial, props.selectedNode, props.requestedAction, props.requestedReason))
  const review = props.visible && !readError && !error && flow?.projectId === props.projectId &&
    flow.id === props.id ? currentIntent(intent, flow, selection) : undefined
  // Never repopulate a discarded comment after a node switch, new receipt
  // or failed observation, even when the user returns to the first node.
  useEffect(() => { if (intent && !review) discard(undefined) }, [intent, review])
  const [viewMode, setViewMode] = useState<'list' | 'topology'>('list')
  const run = flow && (flow.nodes.find(n => n.id === selection) ?? initialSelection(flow))
  const node = flow?.definition.nodes.find(n => n.id === run?.id)
  const policy = flow?.definition.policy
  const progress = flow && projectState(flow)

  return <div className="wf-stack">
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={writing} onClick={props.onBack}>{props.onMap ? '返回空间' : '返回列表'}</button>
      {props.onMap && flow && <button tabIndex={0} type="button" disabled={disabled} onClick={() => props.onMap?.(flow)}
        title="保留原布局，按已指派的 Agent 与真实依赖建立新空间">按任务新建空间</button>}
      <button tabIndex={0} type="button" disabled={reading} onClick={refresh}>刷新状态</button>
    </div>
    {readError && <p className="wf-error" role="alert">{readError}{flow && ' 下方为上次读取的记录。'}</p>}
    {error && <p className="wf-error" role="alert">{error} 请刷新状态并核对记录。</p>}
    {(!flow && reading || writing || awaiting) && <small role="status">
      {writing ? '正在提交操作…' : awaiting ? '正在等待派发回执…' : '正在读取工作流…'}
    </small>}
    {flow && run && node && policy && progress && <>
      <div className="lr-page-head">
        <div className="wf-line"><strong>{flow.name}</strong><Status state={flow.state} /></div>
        <small>#{flow.id} · 版本 {flow.revision} · 更新于 <Stamp time={flow.updatedAt} /></small>
        <p className="wf-text">{flow.definition.goal}</p>
        {flow.methodUse && <div className="wf-stack">
          <small>起始星座 · 第 {flow.methodUse.edition} 版
            {flow.methodUse.structure !== 'unavailable' && ' · ' + (flow.methodUse.scope ? scopes[flow.methodUse.scope] : '通用协作')}
            {' · '}{flow.methodUse.id.slice(0,8)}</small>
          <small>{flow.methodUse.structure === 'unavailable' ? '原分享当前无法核对。保留本项目记录。' :
            (flow.methodUse.structure === 'matching' ? '当前协作结构与起始版本一致。' : '当前协作结构已改动。') +
            '仅比较角色、依赖、并发和交付类型。目标、输入、指派及验收以本项目为准。'}</small>
        </div>}
      </div>
      <div className="lr-card wf-stack">
        <div className="wf-line">
          <strong>已完成 {progress.completed} / {progress.total} 个节点</strong>
          {progress.lastEvent && <small>最近记录 #{progress.lastEvent}</small>}
          <span>Agent 已用 {flow.usedAgentTurns} / {policy.maxAgentTurns} 轮</span>
        </div>
        <small>Agent 并发上限 {policy.parallel} · 每节点重试上限 {policy.maxRetries} · 最多 {policy.maxDepth} 层
          {' · '}{flow.expiresAt === null ? '时限 ' + policy.ttlMinutes + ' 分钟' : <>截止 <Stamp time={flow.expiresAt} /></>}</small>
        {flow.suspended && <p className="wf-note" role="status">已暂停所有项目的工作流派发。请从「活动」核对在途请求，再解除全局暂停。</p>}
        {flow.budgetUnavailable && <p className="wf-error" role="alert">项目预算无法核对，已阻止派发。仍可停止和核对请求。</p>}
        {flow.executionUnavailable && <p className="wf-error" role="alert">执行身份无法核对，已暂停新派发和成果验收。原请求仍可停止和核对。</p>}
        {flow.publicationsUnavailable && <p className="wf-note" role="status">项目摘录记录无法核对，暂时无法保存新摘录。</p>}
        {flow.requirementsUnavailable && <p className="wf-note">分配偏好不能核对，本次忽略偏好。重新保存草稿将替换原偏好。</p>}
        <EnergyPanel energy={props.energy} projectId={flow.projectId} />
        <BudgetPanel key={'budget-' + flow.projectId} projectId={flow.projectId} disabled={disabled || checkingBudget}
          snapshot={flow.projectBudget ?? null} unavailable={!!flow.budgetUnavailable}
          onApplying={applyingBudget} onChange={refreshBudget} />
        <ShareMethod key={'method-' + flow.revision} flow={flow} disabled={disabled || !props.visible} />
        <Controls key={flow.revision} allowDelete={!props.onMap} flow={flow} disabled={disabled} change={change} onEdit={props.onEdit} />
      </div>
      <div className="wf-line" role="group" aria-label="节点视图切换">
        <button tabIndex={0} type="button" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>列表视图</button>
        <button tabIndex={0} type="button" aria-pressed={viewMode === 'topology'} onClick={() => setViewMode('topology')}>拓扑图</button>
      </div>
      {viewMode === 'topology' && (
        <TopologyGraph nodes={flow.definition.nodes} runs={flow.nodes} selected={run.id} choose={choose} />
      )}
      <div className="wf-columns">
        {viewMode === 'list' && (
          <NodePicker nodes={flow.definition.nodes} runs={flow.nodes} selected={run.id} choose={choose} />
        )}
        <NodeDetail review={review} energy={props.energy} flow={flow} node={node} run={run} pending={pending.has(run.id)}
          disabled={disabled || !props.visible} sessions={props.sessions} onOpenSession={props.onOpenSession}
          checkingBudget={checkingBudget} choose={choose} send={dispatch} change={change} />
      </div>
      <History key={JSON.stringify([flow.projectId,flow.id,flow.revision])} flow={flow} selected={run.id}
        disabled={!props.visible || !!readError || writing || flow.projectId !== props.projectId || flow.id !== props.id}
        sessions={props.sessions} onOpenSession={props.onOpenSession} />
    </>}
  </div>
}
