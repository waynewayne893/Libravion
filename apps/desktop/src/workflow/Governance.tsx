import { useState } from 'react'
import type { Flow, NodeRun, NodeSpec, SessionChoice } from './contract'
import type { Mutation } from './host'
import { agentName, lengthOf, limits, reference } from './model'
import { TextField } from './Parts'
import { conversationText } from '../conversationText'
import { originalLines, selectedText } from './material'

type Props = {
  flow: Flow
  node: NodeSpec
  run: NodeRun
  disabled: boolean
  change: (request: Mutation) => void
}

export function FollowUp({ flow, run, disabled, change, sessions, back }: Omit<Props, 'node'> & {
  sessions: readonly SessionChoice[]
  back: () => void
}) {
  const [selection, setSelection] = useState('')
  const [reason, setReason] = useState('')
  const [mode, setMode] = useState<'human' | 'auditor'>('human')
  const opt = run.followUp
  const source = flow.nodes.find(n => n.id === opt?.sourceId)
  if (!opt || !source || source.state !== 'done' || !run.allowed.includes('approve') || flow.suspended) return null
  const excerpt = selection.trim()
  const question = reason.trim()
  const candidates = opt.auditors.filter(a => sessions.some(s => s.agent === a && s.available && s.target))
  const canShare = conversationText(source.result) === source.result && !!excerpt && source.result.includes(excerpt)
  const ready = canShare && lengthOf(selection) <= limits.result && question && lengthOf(reason) <= 1000 &&
    (mode === 'human' || candidates.length)
  return <div className="wf-note wf-stack">
    <strong>补查后再审批 · {flow.definition.nodes.find(n => n.id === source.id)?.title}</strong>
    <small>每个审批点可追加一次。原有依赖保留，补查结果提交并验收后才可批准。</small>
    <label>补查方式
      <select aria-label="补查方式" disabled={disabled} value={mode}
        onChange={e => setMode(e.target.value === 'auditor' ? 'auditor' : 'human')}>
        <option value="human">人工补证 · 不消耗 Agent 轮次</option>
        <option value="auditor" disabled={!candidates.length}>追加异厂商复核 · 使用现有轮次</option>
      </select>
    </label>
    {mode === 'auditor' ? <small>可选会话所属 Agent · {candidates.map(agentName).join('、') || '当前不可用'}。
      复核者将收到总目标、补查问题、验收条件和所选原文。仍须指派、选择全新会话并确认发送。</small>
      : !candidates.length && <small>当前没有同时符合轮次、独立性与会话条件的复核候选。</small>}
    <textarea readOnly aria-label="已验收原文，选中要补查的部分" rows={3} value={conversationText(source.result)}
      disabled={disabled} onSelect={e => {
        setSelection(selectedText(source.result,e.currentTarget).trim())
      }} />
    <TextField label="补查摘录" rows={2} value={selection} onChange={v => setSelection(originalLines(source.result,v))} disabled={disabled} limit={limits.result} />
    {excerpt && !canShare && <small className="wf-error">请选取已验收成果中的连续原文。</small>}
    <TextField label="补查问题" rows={3} value={reason} onChange={setReason} disabled={disabled} limit={1000} />
    <div className="lr-toolbar">
      <button tabIndex={0} type="button" onClick={back} disabled={disabled}>返回审批</button>
      <button tabIndex={0} type="button" disabled={disabled || !ready} onClick={() => change({
        op: 'followUp', flow: reference(flow), nodeId: run.id, sourceId: source.id, mode, question, excerpt,
      })}>{mode === 'human' ? '确认追加人工补证' : '确认追加独立复核'}</button>
    </div>
  </div>
}

export function Replanning({ flow, node, run, change, disabled }: Props) {
  const [confirm, setConfirm] = useState('')
  const title = (id: string) => flow.definition.nodes.find(n => n.id === id)?.title ?? id
  if (flow.suspended || !run.proposals?.length && !run.rework?.length) return null
  return <div className="wf-stack">
    {run.proposals?.map(p => <section key={p.digest} className="wf-note wf-stack">
      <strong>待确认的补充任务 · {conversationText(p.child.title)}</strong>
      <p>{conversationText(p.child.goal)}</p>
      <small>验收条件 · {conversationText(p.child.acceptance)}</small>
      <p>插入「{title(p.before)}」之前，保留原有依赖。占用已有轮次，仍需单独指派和确认发送。忽略建议即可继续原计划。</p>
      <button tabIndex={0} disabled={disabled} type="button" onClick={() => change({ op: 'delegate', flow: reference(flow),
        parent: node.id, before: p.before, digest: p.digest })}>接受并添加任务</button>
    </section>)}
    {run.allowed.includes('rework') && run.rework?.map(r => <details key={r.source}>
      <summary>退回「{title(r.source)}」整改</summary>
      <div className="wf-stack">
        <p>以下节点需要重新完成和审批。已用轮次不退回，以前的结果保留在事件中。</p>
        <p>{r.affected.map(title).join('、')}</p>
        <button tabIndex={0} type="button" disabled={disabled} onClick={() => setConfirm(r.source)}>退回整改</button>
        {confirm === r.source && <div className="lr-toolbar">
          <button tabIndex={0} type="button" onClick={() => setConfirm('')}>取消退回</button>
          <button tabIndex={0} type="button" disabled={disabled} onClick={() => change({ op: 'node', flow: reference(flow),
            nodeId: node.id, action: 'rework', text: r.source, agent: null, evidence: [] })}>确认退回并暂停</button>
        </div>}
      </div>
    </details>)}
  </div>
}
