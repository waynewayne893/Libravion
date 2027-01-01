import { useRef, useState } from 'react'
import { outputNames, roleNames, type LibraryMethod, type LibraryPage, type MethodPattern, type Proposal } from './contract'
import { applyMethod, methodLibrary, problem } from './host'
import { kinds, lengthOf, limits } from './model'
import { Status, TextField } from './Parts'

export const scopes = { software:'软件研发', empirical:'金融实证', research:'学术研究' }

function stepLabel(pattern: MethodPattern, i: number) {
  const step = pattern.template.collaboration.steps[i]!
  const label = step.task.kind === 'agent' ? roleNames[step.task.role] : kinds[step.task.kind]
  return (i + 1) + ' · ' + label
}

export function PatternSummary({ pattern }: { pattern: MethodPattern }) {
  const { steps, policy } = pattern.template.collaboration
  return <div className="wf-stack">
    <small>星座第 {pattern.edition} 版 · {steps.length} 个节点 · 并发上限 {policy.parallel} · 新草稿 0 轮</small>
    {steps.map(({ task, dependsOn }, i) => <small key={i}>
      {stepLabel(pattern, i)}
      {task.kind === 'agent' && task.needs === 'freshText' && ' · 需新会话'}
      {task.kind === 'agent' && task.blindPeer !== undefined && ' · 与第 ' + (task.blindPeer + 1) + ' 项独立复算'}
      {dependsOn.length > 0 && ' · 等待 ' + dependsOn.map(n => n + 1).join('、')}
      {!!pattern.outputs[i]?.length && ' · ' + pattern.outputs[i].map(k => outputNames[k]).join('、')}
    </small>)}
  </div>
}

function UseMethod({ projectId, item, choose }: {
  projectId: number; item: LibraryMethod; choose: (proposal: Proposal) => void
}) {
  const [goal, setGoal] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [step, setStep] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const steps = item.pattern.template.collaboration.steps
  const inputSteps = steps.flatMap(({task}, i) => (task.kind === 'human' || task.kind === 'agent' &&
    task.blindPeer === undefined && !steps.some(s => s.task.kind === 'agent' && s.task.blindPeer === i)) ? [i] : [])
  const valid = goal.trim() && acceptance.trim() && lengthOf(goal) <= limits.goal && lengthOf(acceptance) <= limits.acceptance &&
    (!step || inputSteps.includes(Number(step)) && text.trim() && lengthOf(text) <= limits.context)
  async function create() {
    if (!valid || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      choose(await applyMethod(projectId, item, goal.trim(), acceptance.trim(), step ? { step:Number(step), text:text.trim() } : null))
    } catch (e) {
      setError(problem(e, '无法核对该版星座，请刷新方法库。'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return <fieldset className="wf-stack" disabled={busy}>
    <legend>{item.scope ? scopes[item.scope] : '通用协作'} · {item.origin.id.slice(0, 8)}</legend>
    <small>{item.source ? '来自本项目已验收的流程 #' + item.source.id + ' · 版本 ' + item.source.revision : '本机其他项目 · 已移除原项目内容'}</small>
    <PatternSummary pattern={item.pattern} />
    <p className="wf-text">{item.body}</p>
    {!!item.history.length && <div>
      <small>本项目最近采用这一版的流程</small>
      {item.history.map(run => <div className="wf-line" key={run.id}>
        <small>#{run.id} · 版本 {run.revision}</small><Status state={run.state} />
      </div>)}
    </div>}
    <TextField label="新任务目标" value={goal} onChange={setGoal} rows={2} limit={limits.goal} />
    <TextField label="本次最终验收要求" value={acceptance} onChange={setAcceptance} rows={2} limit={limits.acceptance} />
    {!!inputSteps.length && <label>指定输入节点（可选）
      <select aria-label="指定输入节点" value={step} onChange={e => { setStep(e.target.value); setText('') }}>
        <option value="">在草稿逐项填写</option>
        {inputSteps.map(i => <option key={i} value={i}>{stepLabel(item.pattern, i)}</option>)}
      </select>
    </label>}
    {step && <TextField label="仅此节点的输入" value={text} onChange={setText} rows={3} limit={limits.context} />}
    <button tabIndex={0} type="button" disabled={!valid} onClick={create}>用这版星座新建草稿</button>
    {error && <small role="alert">{error}</small>}
  </fieldset>
}

export function MethodLibrary({ projectId, choose }: { projectId: number; choose: (p: Proposal) => void }) {
  const [page, show] = useState<LibraryPage>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function load(offset = 0) {
    if (busy) return
    setBusy(true)
    setError('')
    try { show(await methodLibrary(projectId, offset)) }
    catch (e) { show(undefined); setError(problem(e, '暂时无法读取星座方法库。')) }
    finally { setBusy(false) }
  }
  return <div className="wf-stack">
    <button tabIndex={0} type="button" aria-expanded={!!page} disabled={busy}
      onClick={() => page ? show(undefined) : load()}>{page ? '收起星座方法库' : '星座方法库'}</button>
    {error && <small role="alert">{error}</small>}
    {page && <>
      {!page.items.length && <p className="lr-empty">暂无已确认的星座。可在最终验收后选择可复用方法，另行确认保留结构。</p>}
      {page.items.map(item => <details key={item.origin.stamp}>
        <summary>{item.scope ? scopes[item.scope] : '通用协作'} · 第 {item.origin.edition} 版 · {item.pattern.outputs.length} 个节点 · {item.origin.id.slice(0, 8)}</summary>
        <UseMethod item={item} projectId={projectId} choose={choose} />
      </details>)}
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" disabled={busy} onClick={() => load()}>刷新星座方法库</button>
        {page.offset > 0 && <button tabIndex={0} type="button" disabled={busy} onClick={() => load(page.offset - 12)}>上一页</button>}
        {page.more && <button tabIndex={0} type="button" disabled={busy} onClick={() => load(page.offset + 12)}>下一页</button>}
      </div>
    </>}
  </div>
}
