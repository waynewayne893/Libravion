import { useRef, useState } from 'react'
import { outputNames, roleNames, type LibraryMethod, type LibraryPage, type MethodParameter, type MethodPattern, type Proposal } from './contract'
import { applyMethod, methodLibrary, problem } from './host'
import { parameterPeer, parameterStep } from './collaboration'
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

type LibraryProps = { projectId: number; choose: (proposal: Proposal) => void; open: (id: number) => void }

function UseMethod({ projectId, item, choose, open }: LibraryProps & { item: LibraryMethod }) {
  const [goal, setGoal] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [step, setStep] = useState('')
  const [values, setValues] = useState<Record<string, { text: string; acceptance: string }>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const { template } = item.pattern
  const inputSteps = template.collaboration.steps.flatMap(({task}, i) =>
    parameterStep(template,i) || task.kind === 'agent' && task.role === 'executor' ? [i] : [])
  const shared = step !== '' && parameterPeer(template,Number(step)) !== undefined
  function optionLabel(index: number) {
    const peer = parameterPeer(template,index)
    const label = stepLabel(item.pattern,index)
    return peer === undefined ? label : label + ' 与 ' + stepLabel(item.pattern,peer) + '（两侧共用）'
  }
  const current = values[step] ?? { text:'', acceptance:'' }
  const parameters: MethodParameter[] = []
  for (const index of inputSteps) {
    const value = values[index]
    if (!value) continue
    const text = value.text.trim()
    const criterion = value.acceptance.trim()
    if (text || criterion) parameters.push({ step:index, ...(text && { text }), ...(criterion && { acceptance:criterion }) })
  }
  const valid = goal.trim() && acceptance.trim() && lengthOf(goal) <= limits.goal && lengthOf(acceptance) <= limits.acceptance &&
    parameters.every(p => lengthOf(p.text ?? '') <= limits.context && lengthOf(p.acceptance ?? '') <= limits.acceptance)
  function update(field: 'text' | 'acceptance', value: string) {
    setValues(previous => ({ ...previous, [step]:{ ...(previous[step] ?? current), [field]:value } }))
  }
  function clear(index: number) {
    setValues(previous => {
      const next = { ...previous }
      delete next[index]
      return next
    })
  }
  async function create() {
    if (!valid || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      // Keep the original single-input request for earlier hosts.
      const fields = parameters.flatMap(p => {
        const peer = parameterPeer(template,p.step)
        return peer === undefined ? [p] : [p,{ ...p,step:peer }]
      })
      const sole = fields.length === 1 ? fields[0] : undefined
      const one = sole?.text && !sole.acceptance ? { step:sole.step, text:sole.text } : null
      choose(await applyMethod(projectId, item, goal.trim(), acceptance.trim(), one, one ? [] : fields))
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
      <small>本项目最近以这一版为起点的流程，可含后续修改</small>
      {item.history.map(run => <div className="wf-line" key={run.id}>
        <button tabIndex={0} type="button" onClick={() => open(run.id)}>查看本项目流程 #{run.id}</button>
        <small>版本 {run.revision}</small><Status state={run.state} />
      </div>)}
    </div>}
    <TextField label="新任务目标" value={goal} onChange={setGoal} rows={2} limit={limits.goal} />
    <TextField label="本次最终验收要求" value={acceptance} onChange={setAcceptance} rows={2} limit={limits.acceptance} />
    {!!inputSteps.length && <label>指定输入节点（可选）
      <select aria-label="指定输入节点" value={step} onChange={e => setStep(e.target.value)}>
        <option value="">选择节点，或稍后在草稿填写</option>
        {inputSteps.map(i => <option key={i} value={i}>{optionLabel(i)}</option>)}
      </select>
    </label>}
    {step && <>
      {shared && <small>这组参数将写入两侧草稿。请仅填写可供两位执行者独立核对的内容，各自发送仍须确认。</small>}
      <TextField label={shared ? '复算两侧共同输入' : '仅此节点的输入'} value={current.text}
        onChange={value => update('text', value)} rows={3} limit={limits.context} />
      <TextField label={shared ? '复算两侧共同验收要求' : '仅此节点的验收要求'} value={current.acceptance}
        onChange={value => update('acceptance', value)} rows={2} limit={limits.acceptance} />
    </>}
    {parameters.length > 0 && <div className="wf-stack">
      <small>切换节点保留以下参数，仅写入本次草稿。整体验收要求另填。</small>
      {parameters.map(p => <div className="wf-line" key={p.step}>
        <button tabIndex={0} type="button" onClick={() => setStep(String(p.step))}>核对 {optionLabel(p.step)}</button>
        <small>{[p.text && '输入', p.acceptance && '验收要求'].filter(Boolean).join('、')}</small>
        <button tabIndex={0} type="button" onClick={() => clear(p.step)}>
          {parameterPeer(template,p.step) === undefined ? '移除第 ' + (p.step+1) + ' 项参数' : '移除两侧参数'}</button>
      </div>)}
    </div>}
    <button tabIndex={0} type="button" disabled={!valid} onClick={create}>用这版星座新建草稿</button>
    {error && <small role="alert">{error}</small>}
  </fieldset>
}

export function MethodLibrary({ projectId, choose, open }: LibraryProps) {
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
        <UseMethod item={item} projectId={projectId} choose={choose} open={open} />
      </details>)}
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" disabled={busy} onClick={() => load()}>刷新星座方法库</button>
        {page.offset > 0 && <button tabIndex={0} type="button" disabled={busy} onClick={() => load(page.offset - 12)}>上一页</button>}
        {page.more && <button tabIndex={0} type="button" disabled={busy} onClick={() => load(page.offset + 12)}>下一页</button>}
      </div>
    </>}
  </div>
}
