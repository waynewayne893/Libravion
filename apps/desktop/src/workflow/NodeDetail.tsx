import { githubKind } from './evidence'
import { linkedSession } from './destination'
import { useState } from 'react'
import { conversationText } from '../conversationText'
import type { Action, Agent, Citation, Flow, HandoffMaterial, NodeRun, NodeSpec, SendSelection, WorkflowPanelProps } from './contract'
import { roleNames, outputNames } from './contract'
import { FollowUp, Replanning } from './Governance'
import { RequirementLine, RouteOptions } from './EnergyPanel'
import { InputSources, SelectionList } from './ProjectNotes'
import { Handoff } from './Handoff'
import { CitedText, LocalDetails, MaterialDetails, FileReviewContext, useFileReview, SelectCitations, SelectLocalFiles, SelectMaterial, type LocalEvidence } from './Materials'
import { citationsMatch, originalLines, selectedText, validLocalFiles, validMaterial } from './material'
import type { Mutation } from './host'
import type { ReviewIntent } from './reviewIntent'
import { publicationView } from './publication'
import { canPublish, directRecipients, requestLock } from './observation'
import { canTakeOver, earlierSelections, verificationFiles, sharedAgentInput, agentName, executor, lengthOf, limits, lines, linkHint, linkProblem, reference } from './model'
import { AgentSelect, InputScope, Stamp, Status, TextField } from './Parts'

type Args = Pick<WorkflowPanelProps, 'onOpenSession' | 'sessions' | 'energy'> & {
  flow: Flow
  node: NodeSpec
  run: NodeRun
  disabled: boolean
  pending: boolean
  checkingBudget?: boolean
  review?: ReviewIntent | undefined
  change: (request: Mutation) => void
  send: (selection: SendSelection) => void
  choose: (id: string) => void
}

export function Evidence({ items }: { items: string[] }) {
  return <ul className="wf-evidence">{items.map((item, index) => {
    const kind = githubKind(item)
    return <li key={index}>
      {kind && <small>{kind} · 未核验远端状态　</small>}
      <code>{conversationText(item)}</code>
    </li>
  })}</ul>
}

function Isolation({ flow, run, disabled, change }: Pick<Args, 'flow' | 'run' | 'disabled' | 'change'>) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [proof, setProof] = useState('')
  const requestId = run.requestId
  const evidence = lines(proof.split('\n'))
  const invalid = linkProblem(evidence)
  if (!requestId || run.isolated === undefined) return null
  if (run.isolated) return <p>已保留隔离记录。此流程不再派发，原请求仍待核对。请勿在其他会话重复执行。</p>
  if (!open) return <button tabIndex={0} type="button" disabled={disabled} onClick={() => setOpen(true)}>无法核对，记录并隔离</button>
  return <div className="wf-stack">
    <p>确认后本流程不能再派发。不会取消其他在途请求，也不会释放会话、返还预算或解除更新限制。</p>
    <p>请留存原始数据。仅在核对原会话和对应请求后再查结果，勿重复执行。</p>
    <TextField label="无法核对的原因" value={reason} onChange={setReason} disabled={disabled} rows={2} limit={512} />
    <TextField label="核对证据（可选）" value={proof} onChange={setProof} disabled={disabled} rows={2} hint={linkHint} />
    {invalid && <small className="wf-error">{invalid}</small>}
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={disabled} onClick={() => setOpen(false)}>返回</button>
      <button tabIndex={0} type="button" disabled={disabled || !reason.trim() || !!invalid || lengthOf(reason) > 512}
        onClick={() => change({ op: 'isolate', flow: reference(flow), nodeId: run.id, requestId, reason: reason.trim(), evidence })}>确认隔离并停止后续派发</button>
    </div>
  </div>
}

function PublishResult({ flow, run, disabled, change }: Pick<Args, 'flow' | 'run' | 'disabled' | 'change'>) {
  const [selection, setSelection] = useState('')
  const excerpt = selection.trim()
  const blocked = disabled || flow.suspended || conversationText(run.result) !== run.result
  const valid = excerpt && lengthOf(excerpt) <= limits.result && run.result.includes(excerpt)
  return <div className="wf-stack">
    <details>
      <summary>存入项目资料</summary>
      <div className="wf-stack">
        <small>只保存选中的连续原文，供本项目其他任务按需引用。不会发送给 Agent。修订或删除资料后，已引用的版本失效。</small>
        <textarea readOnly aria-label="已验收原文，选中要保存的部分" rows={4} value={conversationText(run.result)}
          disabled={blocked} onSelect={e => {
            setSelection(selectedText(run.result,e.currentTarget).trim())
          }} />
        <TextField label="项目成果摘录" rows={3} value={selection} onChange={v => setSelection(originalLines(run.result,v))} disabled={blocked} limit={limits.result} />
        {excerpt && !valid && <small className="wf-error">请选取已验收成果中的连续原文。</small>}
        <button tabIndex={0} type="button" disabled={blocked || !valid}
          onClick={() => change({ op: 'publish', flow: reference(flow), nodeId: run.id, excerpt })}>确认存入项目资料</button>
      </div>
    </details>
  </div>
}

function Actions({ flow, node, run, energy, disabled, pending, checkingBudget, sessions, send, change, review, checkingFiles }: Args & { checkingFiles: boolean }) {
  const [note, setNote] = useState(review?.reason ?? '')
  const [declining, setDeclining] = useState(review?.action === 'reject' && node.kind === 'approval')
  const [proof, setProof] = useState('')
  const [draft, setFeedback] = useState<string | null>(null)
  const feedback = draft ?? node.context
  const changed = feedback.trim() !== node.context.trim()
  const [agent, setAgent] = useState(node.agent)
  const [stop, setStop] = useState(review?.action === 'revoke')
  const allowed = (action: Action) => run.allowed.includes(action)
  const unknown = run.state === 'unknown'
  const reviewable = !!run.result.trim() && conversationText(run.result) === run.result && lengthOf(run.result) <= limits.result
  const blocked = run.routes?.filter(r => !!r.blocked).map(r => r.agent) ?? []
  const evidence = lines(proof.split('\n'))
  const invalid = linkProblem(evidence)
  const invalidNote = !!invalid || lengthOf(note) > limits.result
  const direct = node.dependsOn.length === 1 && flow.definition.nodes.find(n => n.id === node.dependsOn[0])
  const source = direct && direct.kind === 'agent' && flow.nodes.find(n =>
    n.id === direct.id && n.state === 'done' && conversationText(n.result) === n.result)
  const [original, setOriginal] = useState(true)
  const [material, setMaterial] = useState<HandoffMaterial>()
  const [citations, setCitations] = useState<Citation[]>([])
  const [local, setLocal] = useState<LocalEvidence>()
  const outgoing = local?.files.length ? [note,proof,...citations.map(c => c.excerpt)].join('\n').toLowerCase() : ''
  const repeated = local?.files.some(f => outgoing.includes(f.name.toLowerCase()) || outgoing.includes(f.sha256))
  const badFiles = !!local && (flow.suspended || !!local.pending || !!local.failed || !validLocalFiles(local.files))
  const badCitations = !!citations.length && (flow.suspended || !citationsMatch(flow, node, citations))
  const badMaterial = !!(source && material && !validMaterial(material, source.result))
  const [checking, setChecking] = useState(false)
  function act(action: Exclude<Action, 'dispatch'>, text = '', refs: string[] = [], agent: Agent | null = null) {
    if (disabled || !allowed(action) || (unknown && action !== 'reconcile')) return
    if (action === 'complete' && (badCitations || badFiles)) return
    change({ op: 'node', flow: reference(flow), nodeId: node.id, action, text, evidence: refs, agent,
      ...(action === 'complete' && citations.length > 0 && { citations }),
      ...(action === 'complete' && local && { localFiles:local.files }) })
  }
  const [takeover, setTakeover] = useState<number>()
  const eligible = canTakeOver(flow, node, run)
  const locked = disabled || pending || changed || agent !== node.agent
  if (eligible && takeover === flow.revision) return <div className="wf-note wf-stack">
    <strong>由本人接续「{node.title}」</strong>
    <p>本项将改为人工交付，不再指派 Agent。原任务目标、输出要求、前置条件和最终审批都保留。
      {node.energy && '本项的 Agent 分配偏好会移除。'}</p>
    <p>原请求和决定留在历史中，已用的 {flow.usedAgentTurns} 轮不会退回。确认后先暂停，手动继续后再填写自己的结果。此操作不会发送或批准任何内容。</p>
    <div className="lr-toolbar">
      <button tabIndex={0} type="button" disabled={disabled} onClick={() => setTakeover(undefined)}>保留 Agent 任务</button>
      <button tabIndex={0} type="button" disabled={locked}
        onClick={() => !locked && change({ op: 'takeOver', flow: reference(flow), nodeId: node.id })}>确认接续并暂停</button>
    </div>
  </div>
  if (unknown) return <div className="wf-note wf-stack">
    <p>尚未确认结果，已暂停新的操作。先核对会话和事件，再读取已有请求记录。核对不会重新发送。</p>
    <button tabIndex={0} type="button" disabled={disabled || !allowed('reconcile')} onClick={() => act('reconcile')}>核对请求结果</button>
    <Isolation key={run.requestId} flow={flow} run={run} disabled={disabled || !allowed('reconcile')} change={change} />
  </div>
  if (run.state === 'done' && allowed('revoke')) {
    if (!stop) return <button tabIndex={0} type="button" disabled={disabled} onClick={() => setStop(true)}>撤销批准</button>
    return <div className="wf-note wf-stack">
      <p>撤销将停止整个流程的后续派发，原决定保留。已发送的任务仍须到关联会话核对和停止。</p>
      <TextField label="撤销原因" value={note} onChange={setNote} disabled={disabled} rows={2} limit={512} />
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={() => { setStop(false); setNote('') }}>保留批准</button>
        <button tabIndex={0} type="button" className="wf-danger"
          disabled={disabled || !note.trim() || lengthOf(note) > 512}
          onClick={() => act('revoke', note.trim())}>确认撤销并停止派发</button>
      </div>
    </div>
  }
  if (checking && run.followUp && !flow.suspended && allowed('approve')) {
    return <FollowUp flow={flow} run={run} change={change} disabled={disabled}
      sessions={sessions} back={() => setChecking(false)} />
  }
  if (flow.state === 'unknown') return null
  if (flow.state === 'draft' || flow.state === 'done' || flow.state === 'stopped') return null

  return <div className="wf-stack">
    {run.state === 'submitted' && node.kind === 'agent' && <div className="wf-note wf-stack">
      <p>请对照目标和验收标准核对本轮原文。拒答、占位或未完成的回复应驳回。验收通过后，后续任务可使用这份结果。</p>
      {!reviewable && <p role="alert">无法完整展示原文，已暂停验收。请核对原会话后驳回或停止流程。</p>}
      <TextField label="驳回原因（驳回时必填）" rows={2} value={note} limit={512} onChange={setNote} disabled={disabled} />
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" disabled={disabled || !reviewable || !allowed('accept') || !!note.trim()}
          onClick={() => act('accept', run.result)}>验收通过并解锁后续任务</button>
        <button tabIndex={0} type="button" disabled={disabled || !allowed('reject') || !note.trim() || lengthOf(note) > 512}
          onClick={() => act('reject', note.trim())}>驳回成果</button>
      </div>
      {flow.state === 'paused' && <small>请先继续工作流，再验收成果。</small>}
    </div>}
    {eligible && <button tabIndex={0} type="button" disabled={locked}
      onClick={() => setTakeover(flow.revision)}>改由本人完成</button>}
    {allowed('assign') && <RouteOptions energy={energy} flow={flow} node={node} run={run} sessions={sessions} select={setAgent} disabled={disabled} />}
    {allowed('assign') && node.kind === 'agent' && <div className="wf-fields">
      <AgentSelect value={agent} onChange={setAgent} disabled={disabled} blocked={blocked} />
      <button tabIndex={0} type="button" disabled={disabled || !agent || blocked.includes(agent) || agent === node.agent}
        onClick={() => act('assign', '', [], agent)}>{node.agent ? '确认改派' : '指派 Agent'}</button>
    </div>}
    {allowed('complete') && node.kind === 'human' && <>
      {source && <label className="wf-check">
        <input type="checkbox" checked={original} disabled={disabled}
          onChange={e => { setOriginal(e.target.checked); setNote(''); setMaterial(undefined); setCitations([]); setLocal(undefined) }} />
        从已验收成果选取连续原文（取消勾选可手动整理）
      </label>}
      {source && original && <>
        <small>选取可转交的部分。核对摘录、附加材料和证据后再提交。</small>
        <textarea readOnly aria-label="上游原文，选中要交接的部分" rows={4} value={source.result}
          disabled={disabled} onSelect={e => {
            setNote(selectedText(source.result,e.currentTarget).trim())
          }} />
      </>}
      <TextField label={source && original ? '交接摘录' : '交付结果'} rows={4} value={note}
        onChange={v => setNote(source && original ? originalLines(source.result,v) : v)}
        disabled={disabled} limit={limits.result} />
      {!(source && original) && <SelectCitations flow={flow} node={node} items={citations}
        change={setCitations} disabled={disabled} />}
      {!(source && original) && <SelectLocalFiles draft={local} change={setLocal} disabled={disabled} />}
      {repeated && <small role="alert">交付文字中也包含本地文件名或校验值。下游可收到这段文字，请核对并删除不打算转交的内容。</small>}
      {badFiles && flow.suspended && <small className="wf-error">登记已暂停，请取消登记或等待恢复。</small>}
      {badCitations && <small className="wf-error">{flow.suspended ? '交接暂停，请先取消引用或等待恢复。'
        : '请核对每份引文的来源、连续原文和字数，或取消该项引用。'}</small>}
      <TextField label="交付证据（可选）" rows={2} value={proof} onChange={setProof} disabled={disabled} hint={linkHint} />
      {invalid && <small className="wf-error">{invalid}</small>}
      {source && original && <SelectMaterial source={source.result} value={material} change={setMaterial} disabled={disabled} />}
      {badMaterial && <small className="wf-error">请填写验收要求，核对原始差异与文件引用，同名文件只保留一个。</small>}
      {source && original
        ? <button tabIndex={0} type="button" className="wf-primary"
            disabled={disabled || flow.suspended || !note.trim() || invalidNote || badMaterial || !source.result.includes(note.trim())}
            onClick={() => change({ op: 'handoff', flow: reference(flow), nodeId: node.id,
              sourceId: source.id, excerpt: note.trim(), evidence, ...(material ? { material } : {}) })}>确认交接摘录</button>
        : <button tabIndex={0} type="button" className="wf-primary" disabled={disabled || !note.trim() || invalidNote || badCitations || badFiles}
            onClick={() => act('complete', note.trim(), evidence)}>提交交付结果</button>}
    </>}
    {node.kind === 'approval' && (run.state === 'waiting' || allowed('approve') || allowed('reject')) && <>
      {declining && <small>已带入拒绝原因，请核对后再提交。若要批准，请先清空拒绝原因。</small>}
      <TextField label="审批意见（拒绝时必填）" rows={3} value={note} limit={limits.result} disabled={disabled}
        onChange={value => { setNote(value); if (!value.trim()) setDeclining(false) }} />
      <TextField label="审批证据（可选）" rows={2} value={proof} onChange={setProof} disabled={disabled} hint={linkHint} />
      {invalid && <small className="wf-error">{invalid}</small>}
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" className="wf-primary" disabled={disabled || checkingFiles || declining || invalidNote || !allowed('approve')}
          onClick={() => act('approve', note.trim(), evidence)}>批准</button>
        <button tabIndex={0} type="button" className="wf-danger" disabled={disabled || invalidNote || !note.trim() || !allowed('reject')}
          onClick={() => act('reject', note.trim(), evidence)}>拒绝并记录原因</button>
        {run.followUp && allowed('approve') && !flow.suspended &&
          <button tabIndex={0} type="button" disabled={disabled} onClick={() => setChecking(true)}>需要补查</button>}
      </div>
    </>}
    {node.kind === 'agent' && (allowed('dispatch') || run.state === 'waiting') &&
      <>
        {(changed || agent !== node.agent) && <small>请先保存改派或上下文修改，或恢复原值后再预览。</small>}
        <Handoff flow={flow} node={node} sessions={sessions} energy={energy} send={send}
          disabled={disabled || checkingBudget || pending || changed || agent !== node.agent || !allowed('dispatch')} />
      </>}
    {pending && <small role="status">正在等待会话回执，实际状态以事件记录为准。</small>}
    {allowed('correct') && <details>
      <summary>补充或纠正上下文</summary>
      <div className="wf-stack">
        <TextField label="人工补充内容" rows={3} value={feedback} onChange={setFeedback} disabled={disabled}
          limit={limits.context} hint="替换此节点的上下文，供后续执行参考。留空会清除原有上下文，不影响已交付的结果。" />
        <button tabIndex={0} type="button" disabled={disabled || !changed || lengthOf(feedback) > limits.context}
          onClick={() => act('correct', feedback.trim())}>保存人工补充</button>
      </div>
    </details>}
    {run.state === 'failed' && <div className="wf-stack">
      <small>{allowed('retry') ? '只重试当前节点。重试后请手动继续运行，Agent 任务需要重新预览和确认。' : '当前不能重试，请核对失败原因、重试上限与剩余轮次。'}</small>
      <button tabIndex={0} type="button" disabled={disabled || pending || !allowed('retry')} onClick={() => act('retry')}>重试失败节点</button>
    </div>}
    {allowed('stop') && <div className="wf-stack">
      <button tabIndex={0} type="button" className="wf-danger" disabled={disabled} onClick={() => setStop(true)}>停止所在工作流</button>
      {stop && <div className="wf-note wf-stack">
        <p>停止会影响整个工作流。已发出的请求仍需等待真实回执，请到关联会话取消或核对。</p>
        <div className="lr-toolbar">
          <button tabIndex={0} type="button" onClick={() => setStop(false)}>取消停止</button>
          <button tabIndex={0} type="button" className="wf-danger" disabled={disabled} onClick={() => act('stop')}>确认停止整个流程</button>
        </div>
      </div>}
    </div>}
  </div>
}

export function NodeDetail(props: Args) {
  const { flow, node, run, sessions, onOpenSession, choose } = props
  const linked = linkedSession(sessions, node.agent, run.sessionId)
  const lock = requestLock(run)
  const recipients = directRecipients(flow, node.id)
  const selections = earlierSelections(flow, node)
  const localRecords = verificationFiles(flow, node)
  const files = useFileReview(node.kind === 'approval' && run.allowed.includes('approve'))
  const materialScope = JSON.stringify([flow.projectId, flow.id, flow.revision, node.id, run.attempt])
  const { publicationSummary: publication, publicationCount } = publicationView(flow, node, run)
  return <FileReviewContext.Provider value={files.report}><section className="lr-detail wf-stack" aria-label="节点详情">
    <div className="wf-line">
      <strong>{node.title}</strong>
      <Status state={run.state} execution={run.execution} approval={node.kind === 'approval'} />
    </div>
    <small>{node.id} · {executor(node)} · 优先级 {node.priority} · 尝试 {run.attempt} 次</small>
    {node.kind === 'agent' && <small>{roleNames[node.role ?? 'executor']}{node.fallback && ' · 备用 ' + agentName(node.fallback)}
      {(node.blindPeer || flow.definition.nodes.some(n => n.blindPeer === node.id))
        ? ' · 复算两侧使用相同资料，须选择不同服务的新会话。'
        : node.role === 'auditor' ? ' · 请使用新会话，核对提供的结果。服务不同不能证明人员独立。' : ''}</small>}
    {run.continuedFrom && <small>本人接续 · {run.continuedFrom.state === 'waiting'
      ? '原任务尚未发送' : agentName(run.continuedFrom.agent) + ' 第 ' + run.continuedFrom.attempt + ' 次未通过，原记录见历史'}。
      人工交付单独记录。</small>}
    {node.energy && <RequirementLine value={node.energy} />}
    {!!node.outputs?.length && <small>预期交付物 · {node.outputs.map(k => outputNames[k]).join('、')}</small>}
    {run.execution?.attemptOutcome && <small>请求记录 · {{
      running: '在途', unknown: '结果未知，保持锁定', done: '已结算并收到回复', failed: '未形成可提交的回复',
    }[run.execution.attemptOutcome]}</small>}
    {run.decision && <p className="wf-note">人工决定 · {{
      pending: '待核对', approved: '已批准', accepted: '已验收', rejected: '已驳回', revoked: '已撤销',
    }[run.decision.kind]}{'reason' in run.decision && ' · ' + conversationText(run.decision.reason)}</p>}
    {run.detail && (!run.decision || run.decision.kind === 'pending') && <p className="wf-note">{conversationText(run.detail)}</p>}
    <div>
      <strong>目标</strong>
      <p className="wf-text">{node.goal}</p>
    </div>
    <div>
      <strong>验收标准</strong>
      <p className="wf-text">{node.acceptance}</p>
    </div>
    {(node.context || node.links.length > 0 || !!node.projectNotes?.length) && <details>
      <summary>上下文与工程引用</summary>
      {node.context && <p className="wf-text">{conversationText(node.context)}</p>}
      {node.projectNotes?.length ? <div key={materialScope} className="wf-stack">
        <SelectionList projectId={flow.projectId} items={node.projectNotes} />
        <InputSources projectId={flow.projectId} flow={reference(flow)} nodeId={node.id}
          items={node.projectNotes} disabled={props.disabled || props.pending} />
      </div> : null}
      {node.links.length > 0 && <Evidence items={node.links} />}
    </details>}
    {node.dependsOn.length > 0 && <section>
      <strong>上游交付</strong>
      <InputScope nodes={flow.definition.nodes} node={node} />
      {sharedAgentInput(flow.definition.nodes, node) && <p className="wf-note">
        共用上游 Agent 的输入。核对来源时请将共用结论视为同一份证据。</p>}
      {node.dependsOn.map(id => {
        const dep = flow.definition.nodes.find(n => n.id === id)!
        const status = flow.nodes.find(n => n.id === id)!
        return <div key={id} className="wf-upstream">
          <button tabIndex={0} type="button" className="lr-row" onClick={() => choose(id)}>
            <span>{dep.title} · {executor(dep)}</span><Status state={status.state} execution={status.execution} approval={dep.kind === 'approval'} />
          </button>
          {status.state === 'done' && status.result && <p className="wf-text">{conversationText(status.result)}</p>}
          {status.state === 'done' && status.citations && <CitedText items={status.citations} />}
          {status.handoff && <MaterialDetails scope={materialScope} selection={status.handoff} />}
          {status.evidence.length > 0 && <Evidence items={status.evidence} />}
        </div>
      })}
    </section>}
    {localRecords.map(item => <section key={item.id} className="wf-stack">
      <strong>复查本地交付 · {item.title} · 第 {item.attempt} 次</strong>
      <LocalDetails scope={materialScope} files={item.files} />
    </section>)}
    {selections.length > 0 && <section className="wf-stack" aria-label="上游交接文件">
      <strong>复查上游交接材料</strong>
      <small>仅供本机核对。此处显示的文件和摘录不会自动加入后续任务。</small>
      {selections.map(item => <div key={JSON.stringify([flow.projectId, flow.id, flow.revision, node.id, item.id])}>
        <small>{item.title}</small>
        <MaterialDetails scope={materialScope} selection={item.selection} />
      </div>)}
    </section>}
    {((run.result && !(run.decision && 'reason' in run.decision)) || run.evidence.length > 0) && <div>
      <strong>结果与证据</strong>
      {run.result && !(run.decision && 'reason' in run.decision) && <p className="wf-text">{conversationText(run.result)}</p>}
      {run.evidence.length > 0 && <Evidence items={run.evidence} />}
    </div>}
    {run.state === 'done' && run.localFiles && <LocalDetails scope={materialScope} files={run.localFiles} />}
    {run.state === 'done' && run.citations && <CitedText items={run.citations} />}
    {run.handoff && <MaterialDetails scope={materialScope} selection={run.handoff} />}
    {publicationCount && <small>本项目已保存 {publicationCount} 条摘录，使用时会重新核对来源。</small>}
    {publication && <div className="wf-stack">
      <small>摘录仅在本项目中可见。{publication.withdrawnCount > 0 && <>已删除 {publication.withdrawnCount} 条。</>}
        {publication.supersededCount > 0 && <>已修订 {publication.supersededCount} 条，原引用失效。</>}
        {publication.sourceState === 'invalidated' && '源流程验收已失效，不能再交接这些摘录。'}</small>
      {publication.canWithdraw && <small>可在项目资料中删除当前摘录。删除保留历史，无法收回已发送的内容。</small>}
    </div>}
    {canPublish(flow, node, run) &&
      <PublishResult key={JSON.stringify([flow.id, flow.revision, run.id])} {...props} />}
    {run.execution && <div className="wf-stack">
      <small>执行实例 <code>{run.execution.instanceId.slice(0, 12)}</code> · {run.execution.protocol} · {run.execution.model}
        {run.execution.effort && ' · ' + run.execution.effort}</small>
      <small>运行时 <code>{run.execution.runtimeId}</code>
        {run.execution.catalogEpoch !== null && ' · 模型目录版本 ' + run.execution.catalogEpoch}</small>
    </div>}
    {lock && <small>待核对原请求 · 第 {lock.attempt} 次尝试
      {lock.since !== undefined && <> · 登记于 <Stamp time={lock.since} /></>}{lock.isolated && ' · 已隔离'}</small>}
    {run.requestId && <small>请求 <code>{run.requestId}</code></small>}
    {run.sessionId && <div className="wf-line">
      <small>{linked ? agentName(linked.agent) + ' · ' + linked.title : '本项目中未找到关联会话'}（{run.sessionId}）</small>
      <button tabIndex={0} type="button" disabled={!linked} onClick={() => linked && onOpenSession(linked.agent, linked.id)}>打开会话</button>
    </div>}
    {(run.allowed.includes('complete') || run.allowed.includes('approve') || run.allowed.includes('accept')) &&
      <section className="wf-note wf-stack" aria-label="直接接收任务">
        <strong>直接接收任务（{recipients.length}）</strong>
        {recipients.map(r => <small key={r.id}>{r.title}（{r.id}） · {agentName(r.agent)}</small>)}
        {recipients.length === 0
          ? <small>当前没有 Agent 任务直接使用这一步的结果。</small>
          : <small>{node.kind === 'approval' ? '批准意见和证据' : node.kind === 'agent' ? '通过验收的完整回复和证据' : '本次交付和所附材料'}
            将进入{recipients.length > 1 ? '以上每个任务' : '该任务'}的发送预览。{recipients.length > 1 && '请只保留各方都能使用的内容。'}
            此处不会发送。派发前还需逐一核对接收方与会话。</small>}
      </section>}
    <Replanning {...props} key={flow.revision + ':' + node.id} />
    {files.summary}
    <Actions {...props} checkingFiles={files.busy} key={JSON.stringify([flow.projectId, flow.id, props.review?.binding, node.id, node.agent, run.state, run.attempt, node.kind === 'approval' || run.state === 'submitted' ? flow.revision :
      node.kind === 'human' ? [recipients, node.dependsOn.map(id => {
        const parent = flow.nodes.find(n => n.id === id)
        return [id, parent?.attempt, parent?.requestId]
      })] : null])} />
  </section></FileReviewContext.Provider>
}
