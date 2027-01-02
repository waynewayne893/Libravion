import { useLayoutEffect, useRef, useState } from 'react'
import { reviewTemplate, type CollaborationTemplate, type Step } from '../workflow/collaboration.ts'
import { roleNames } from '../workflow/contract.ts'
import { lengthOf, limits } from '../workflow/model.ts'
import { collaborationCard, collaborationWire, type ConstellationTemplate } from './templates.ts'

export type CollaborationActions = {
  onCapture?: (() => Promise<CollaborationTemplate | undefined>) | undefined
  onDraft?: ((template: CollaborationTemplate, goal: string) => void) | undefined
}

function requirement({ task }: Step) {
  switch(task.kind) {
    case 'approval': return '人工审批 · 核对成果与依据'
    case 'checkpoint': return '本地快照 · 核对项目计数'
    case 'human': return { input:'人工输入 · 确认使用范围', handoff:'人工交接 · 选择必要摘录',
      synthesis:'人工汇总 · 标注依据和分歧' }[task.purpose]
    case 'agent': return roleNames[task.role] + (task.needs === 'freshText' ? ' · 全新文本会话' : ' · 文本会话') +
      (task.blindPeer !== undefined ? ' · 与第 ' + (task.blindPeer + 1) + ' 项独立复算' : '')
  }
}

function Structure({ template }: { template: CollaborationTemplate }) {
  const { steps, policy } = template.collaboration
  return <>
    <p>至少需要 {steps.filter(s=>s.task.kind === 'agent').length} 轮 · 并发上限 {policy.parallel} · {policy.ttlMinutes} 分钟</p>
    <ol>
      {steps.map((s,i) => <li key={i}>
        {requirement(s)}
        <small>{s.dependsOn.length ? ' · 等待 ' + s.dependsOn.map(j=>j+1).join('、') : ' · 使用新目标'}</small>
      </li>)}
    </ol>
    <p>输入只来自新目标和你在新项目确认的材料。先查看各项交付和验收标准，再决定是否保存草稿。</p>
  </>
}

type Props = CollaborationActions & {
  templates: ConstellationTemplate[]
  save: (card: ConstellationTemplate) => void
  remove: (id:string) => void
  output: (card: ConstellationTemplate) => void
}

export function CollaborationCards({templates, save, remove, output, onDraft, onCapture}: Props) {
  const [goal, setGoal] = useState('')
  const [preview, show] = useState<CollaborationTemplate>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(false)
  const latest = useRef(save)
  useLayoutEffect(() => { latest.current = save })
  useLayoutEffect(() => { alive.current=true; return () => { alive.current=false } }, [])
  const [starter] = useState(() => ({ ...collaborationCard(reviewTemplate(),'review-v2'),
    name:'双 Agent · 交接与复核', builtin:true }))
  async function capture(confirm:boolean) {
    if (!onCapture || busy) return
    setBusy(true)
    setError('')
    try {
      const next=await onCapture()
      if (!alive.current) return
      if (!next || confirm && JSON.stringify(next) !== JSON.stringify(preview))
        throw new Error()
      if (!confirm) show(next)
      else {
        latest.current(collaborationCard(next))
        show(undefined)
      }
    } catch {
      if (alive.current) {
        setError('无法核对已验收的完整结构，请检查最终审批、当前版本和原始回执。')
        show(undefined)
      }
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  return <section className="uni-tpl-group uni-collaboration" aria-label="协作星座">
    <h4>协作星座 · v2</h4>
    <p className="uni-cc-muted">只复用角色、任务关系与验收要求。初始 0 轮，不带入指派、原文、会话或授权，不开启重试、委派、工具或额外计费。</p>
    {onCapture && <div className="uni-tpl-card">
      {!preview ? <button tabIndex={0} type="button" className="uni-button" disabled={busy}
        onClick={() => void capture(false)}>提取已验收结构</button> :
        <>
          <strong>仅保留以下协作结构</strong>
          <Structure template={preview} />
          <div className="uni-tpl-actions">
            <button tabIndex={0} type="button" className="uni-button" disabled={busy} onClick={() => show(undefined)}>放弃提取</button>
            <button tabIndex={0} type="button" className="uni-button is-primary" disabled={busy}
              onClick={() => void capture(true)}>确认保存协作星座</button>
          </div>
        </>}
    </div>}
    {error && <p role="alert">{error}</p>}
    {onDraft ? <label className="uni-field">本次项目目标
      <textarea aria-label="星座协作目标" rows={2} value={goal} onChange={e=>setGoal(e.target.value)}
        placeholder="为新草稿填写目标，不写入模板" />
    </label> : <p className="uni-cc-muted">请在当前项目的协作空间里审阅新草稿。</p>}
    {lengthOf(goal) > limits.goal && <small>目标最多 {limits.goal} 字。</small>}
    {[starter,...templates].map((card,i) => {
      const template=collaborationWire(card)
      return <details className="uni-tpl-card" key={card.id}>
        <summary>{card.builtin ? '内置' : '已保存 ' + i} · {card.name}</summary>
        <Structure template={template} />
        <div className="uni-tpl-actions">
          {onDraft && <button tabIndex={0} type="button" className="uni-button is-primary"
            disabled={!goal.trim() || lengthOf(goal) > limits.goal || busy}
            onClick={()=>onDraft(template,goal.trim())}>审阅协作草稿</button>}
          <button tabIndex={0} type="button" className="uni-button" disabled={busy} onClick={()=>output(card)}>导出结构</button>
          {!card.builtin && <button tabIndex={0} type="button" className="uni-button" disabled={busy}
            onClick={()=>remove(card.id)}>删除结构</button>}
        </div>
      </details>
    })}
  </section>
}
