import { useEffect, useRef, useState } from 'react'
import type { Agent, DispatchPreview, Flow, NodeSpec, SendSelection, SessionChoice } from './contract'
import { preview, problem } from './host'
import { canPreview, currentSlot, matching, matchesSlot, signal, status, type EnergyFrame, type EnergySlot, type Sample } from './energy'
import { useObservedTime } from './EnergyPanel'
import { agentName, needsNewSession, reference, routable, sharedAgentInput, validDestination } from './model'

type Props = {
  flow: Flow
  node: NodeSpec
  sessions: readonly SessionChoice[]
  energy?: EnergyFrame | undefined
  send: (selection: SendSelection) => void
  disabled: boolean
}

function Review({ flow, node, session, send, subscription, sample, observed }: Pick<Props, 'flow' | 'node' | 'send'> & {
  session: SessionChoice; subscription: EnergySlot | undefined
  sample: Sample | undefined; observed: ReturnType<typeof status>
}) {
  const current = () => {
    const now = Date.now()
    return status(sample,now) === observed && canPreview(observed) &&
      (session.agent !== 'minimax-code' || !!subscription && currentSlot(subscription,now).ready)
  }
  const [result, setResult] = useState<DispatchPreview | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const paired = !!node.blindPeer || flow.definition.nodes.some(n => n.blindPeer === node.id)
  const needsReview = paired || node.dependsOn.length > 0 || !!node.projectNotes?.length
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const expires = useRef(0)

  // A token is single use and expires five minutes after host issuance.
  // The host independently checks its clock and the exact session stamp.
  function expire() {
    setResult(null)
    setReviewed(false)
    setConfirmed(false)
    setError('本次预览已过期，请重新预览。')
  }
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(expire, Math.max(0, expires.current - Date.now()))
    return () => clearTimeout(timer)
  }, [result])

  async function inspect() {
    if (lock.current) return
    if (!current()) return expire()
    lock.current = true
    expires.current = Date.now() + 300_000
    setBusy(true)
    setError('')
    try {
      setReviewed(false)
      const next = await preview(flow.projectId, reference(flow), node.id, session.id, session.agent, session.target)
      if (!current()) return expire()
      if (next.projectBudget?.stamp !== flow.projectBudget?.stamp) throw new Error('Project budget changed')
      if (!!next.reviewInputs !== needsReview || !!next.sharedAgentInput !== sharedAgentInput(flow.definition.nodes, node)) throw new Error('Mismatched source review')
      setResult(next)
    } catch (e) {
      setError(problem(e, '无法安全展示本次交接，请核对工作流和目标会话。'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  function confirm() {
    if (!result || !confirmed || (needsReview && !reviewed) || lock.current || !expires.current) return
    if (!current() || Date.now() >= expires.current) return expire()
    expires.current = 0
    setConfirmed(false)
    setResult(null)
    send({ flow: reference(flow), nodeId: node.id, preview: result,
      ...(needsReview && { reviewedInputs: result.digest }) })
  }

  if (!result) return <>
    <button tabIndex={0} type="button" disabled={busy} onClick={inspect}>{busy ? '正在读取…' : '预览交接内容'}</button>
    {error && <p role="alert" className="wf-error">{error}</p>}
  </>
  return <div className="wf-note wf-stack">
    <strong>发送全文 · {agentName(result.agent)} · {session.title}（{result.sessionId}）</strong>
    {session.target && <span>模型 · {session.target.model}{session.target.effort && ' · ' + session.target.effort}</span>}
    {result.projectBudget?.limits && <small>本轮将占用项目第 {result.projectBudget.usedAgentTurns + 1} / {result.projectBudget.limits.maxAgentTurns} 轮。
      登记后即计入用量，失败和未知不返还。</small>}
    <pre className="wf-text" dir="auto">{result.prompt}</pre>
    <small>请在 5 分钟内确认。目标会话可能已有历史记录，本轮可能消耗账户额度。</small>
    {result.sharedAgentInput && <p>该复算与另一方共用上游 Agent 的资料。共同结论不能算两份独立证据。</p>}
    {needsReview && <label className="wf-check">
      <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
      {paired ? '我已核对共用资料、前置结果和外部文件，未发现另一方的答案。软件无法替我检查外部文件。'
        : node.projectNotes?.length ? '我已核对项目资料、前置结果和证据，确认可以发送给本次任务。'
          : '我已检查前置结果及证据，确认可以交给本次任务使用。'}
    </label>}
    <label className="wf-check">
      <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
      我已核对目标会话、上下文和上游交付，授权发送这一轮
    </label>
    <div className="lr-toolbar">
      <button tabIndex={0} type="button" onClick={() => { setConfirmed(false); setReviewed(false); setResult(null) }}>取消交接</button>
      <button tabIndex={0} type="button" className="wf-primary" disabled={!confirmed || (needsReview && !reviewed)} onClick={confirm}>确认发送一轮</button>
    </div>
  </div>
}

export function Handoff({ flow, node, sessions, send, disabled, energy }: Props) {
  const [choice, setChoice] = useState('')
  const agent: Agent | null = node.agent
  const matches = agent && routable(agent) ? sessions.filter(session => session.agent === agent) : []
  const selected = matches.filter(session => session.id === choice)
  const target = selected.length === 1 ? selected[0] : undefined
  const mini = agent === 'minimax-code'
  const frame = energy?.projectId === flow.projectId ? energy : undefined
  const now = useObservedTime(frame)
  const slots = frame?.slots.filter(s => s.agent === agent)
  const subscription = slots?.length === 1 ? currentSlot(slots[0]!,now) : undefined
  // Legacy hosts without a frame still rely on native preview checks.
  // An explicit mismatch is not equivalent to absent evidence.
  const bound = (!energy && !mini) || (target?.target && matchesSlot(subscription,target.target))
  const fresh = needsNewSession(flow.definition.nodes,node)
  const used = fresh && target?.empty === false
  const sample = target?.target ? matching(subscription,target.target) : undefined
  const observed = status(sample,now)
  const ready = !used && canPreview(observed) && bound && target?.available && validDestination(target.agent, target.target)
  const exhausted = flow.usedAgentTurns >= flow.definition.policy.maxAgentTurns
  const hint = !agent ? '请先指派执行 Agent。'
    : !routable(agent) ? '旧版会话仅可查看历史记录，请选择可派发的执行者。'
    : exhausted ? '本流程的 Agent 轮次已用尽。'
    : !matches.length ? '请先在本项目创建对应 Agent 的会话。'
    : !choice ? '选择已有会话后可预览实际发送内容。'
    : !target ? '目标会话已变化，请重新选择。'
    : !target.available ? target.reason || '此会话暂时不可用，请检查连接与额度。'
    : used ? '复核或独立复算须使用本项目的全新会话。请选择其他会话。'
    : !bound && mini ? '请先在「Agent 与账户」重新核对 MiniMax Code 的订阅、运行时和模型。'
    : !bound ? '当前项目的运行时或模型无法核对。请刷新账户状态并重新选择会话。'
    : observed === 'stale' ? '请先核对系统时间并刷新该模型的额度，或手动选择其他会话。'
    : observed === 'restricted' ? '请刷新额度或手动选择其他会话。'
    : !ready ? '请在该会话中重新核对运行时和模型。'
    : fresh && target.empty === undefined ? '复核或独立复算须使用全新会话，预览时由原生宿主核对。' : ''

  return <div className="wf-stack">
    <label>交接到本项目会话
      <select disabled={disabled || !matches.length || exhausted} value={choice}
        onChange={e => setChoice(e.target.value)}>
        <option value="">请选择会话</option>
        {matches.map(item => <option key={item.id} value={item.id}>
          {item.title}（{item.id}）{!item.available ? ' · 暂不可用' : fresh && item.empty === false ? ' · 已有对话' : ''}
        </option>)}
      </select>
    </label>
    {hint && <small>{hint}</small>}
    {target?.available && bound && !used && <small>本次会话 · {sample && sample.group + ' · '}{signal[observed]}
      {canPreview(observed) && ' · 发送前请核对账户和费用。'}</small>}
    {ready && !disabled && !exhausted
      ? <Review key={JSON.stringify([flow.projectId, flow.id, flow.revision, flow.projectBudget?.stamp, node.id, target.agent, target.id, target.title, target.target,
          target.empty, subscription?.subscriptionCheckedAt, observed, sample])}
          flow={flow} node={node} session={target} subscription={subscription} sample={sample} observed={observed} send={send} />
      : <button tabIndex={0} type="button" disabled>预览交接内容</button>}
  </div>
}
