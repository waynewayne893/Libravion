import { useEffect, useRef, useState } from 'react'
import type { BudgetChange, ProjectBudget } from './contract'
import { problem, projectBudget, setBudget } from './host'
import { Stamp } from './Parts'

function Usage({ value: b }: { value: ProjectBudget }) {
  return <div className="wf-stack">
    <small>项目累计 {b.usedAgentTurns}{b.limits && ' / ' + b.limits.maxAgentTurns} 轮 · 在途 {b.outstanding}
      {b.limits && ' / ' + b.limits.parallel}（含待核对 {b.unknown}）</small>
    {b.blocked && <small className="wf-error" role="status">{b.blocked}</small>}
  </div>
}

export function BudgetPanel({ projectId, snapshot, unavailable, onApplying, onChange, disabled }: {
  projectId: number; snapshot?: ProjectBudget | null; unavailable?: boolean; disabled: boolean
  onApplying?: () => void; onChange?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [budget, update] = useState<ProjectBudget>()
  const [turns, setTurns] = useState('')
  const [slots, setSlots] = useState('1')
  const [pending, confirm] = useState<BudgetChange>()
  const [error, fail] = useState('')
  const [busy, work] = useState(false)
  const [saved, notice] = useState(false)
  const id = useRef(0)
  const lock = useRef(false)
  useEffect(() => () => { id.current++ }, [projectId])

  // No parent on the project list. Within a run, null means the last
  // checked flow had no project ceiling. Usage can change without a new
  // policy revision, even when the selected workflow is paused.
  function differs(value: ProjectBudget) {
    return unavailable || (snapshot !== undefined &&
      snapshot?.stamp !== (value.limits ? value.stamp : undefined))
  }

  async function readOrApply(request?: BudgetChange) {
    if (lock.current || disabled || (request && (!budget || differs(budget)))) return
    lock.current = true
    const token = ++id.current
    setOpen(true)
    work(true)
    fail('')
    notice(false)
    confirm(undefined)
    try {
      if (request) onApplying?.()
      const next = request && budget ? await setBudget(projectId, budget, request) : await projectBudget(projectId)
      if (token !== id.current) return
      update(next)
      setTurns(next.limits?.maxAgentTurns.toString() ?? '')
      setSlots(String(next.limits?.parallel ?? 1))
      notice(!!request)
      if (request || differs(next)) onChange?.()
    } catch (e) {
      if (token !== id.current) return
      update(undefined)
      fail(problem(e, '未能确认项目预算。请刷新后核对，避免重复提交。'))
      // An IPC error does not prove the change was rolled back.
      onChange?.()
    } finally {
      if (token === id.current) {
        work(false)
        lock.current = false
      }
    }
  }

  const limits = budget?.limits
  const maxAgentTurns = Number(turns)
  const parallel = Number(slots)
  const valid = /^\d+$/.test(turns) && Number.isSafeInteger(maxAgentTurns) && maxAgentTurns <= 4294967295 &&
    Number.isInteger(parallel) && parallel >= 1 && parallel <= 4
  const unchanged = limits?.maxAgentTurns === maxAgentTurns && limits.parallel === parallel
  const blocked = busy || disabled
  const stale = budget && differs(budget)

  return <div className="wf-stack">
    {!open && snapshot && <Usage value={snapshot} />}
    <div className="lr-toolbar">
      <button tabIndex={0} type="button" aria-expanded={open} disabled={blocked}
        onClick={() => open ? setOpen(false) : readOrApply()}>{open ? '收起项目预算' : '项目工作流预算'}</button>
      {open && <button tabIndex={0} type="button" disabled={blocked} onClick={() => readOrApply()}>刷新预算</button>}
    </div>
    {open && <section className="wf-note wf-stack" aria-label="项目预算设置">
      <strong>本项目所有工作流</strong>
      <small>只统计工作流登记的 Agent 请求，包含既往、失败和待核对的轮次，不按厂商重置。普通聊天另计。项目上限与流程上限同时生效，不授权付费。</small>
      {busy && <small role="status">正在核对预算…</small>}
      {error && <small role="alert" className="wf-error">{error}</small>}
      {!busy && budget && <>
        <Usage value={budget} />
        <small>{limits ? '已设置项目总上限' : '当前仅按各工作流限制'}
          {budget.updatedAt !== null && <> · 版本 {budget.revision} · <Stamp time={budget.updatedAt} /></>}</small>
        {saved && <small role="status">项目预算已更新。原有派发预览已失效，在途任务请继续核对。</small>}
        {stale && <small role="alert">项目预算或用量有变化，请刷新预算。</small>}
        {!pending ? <>
          <div className="wf-fields">
            <label>项目累计轮次上限
              <input aria-label="项目累计轮次上限" type="number" min={0} step={1} max={4294967295} value={turns}
                onChange={e => { setTurns(e.target.value); notice(false) }} disabled={blocked} />
            </label>
            <label>项目并发上限
              <select aria-label="项目并发上限" value={slots} disabled={blocked} onChange={e => { setSlots(e.target.value); notice(false) }}>
                {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <div className="lr-toolbar">
            <button tabIndex={0} type="button" disabled={blocked || !!stale || !valid || unchanged}
              onClick={() => confirm({ kind: 'limit', maxAgentTurns, parallel })}>核对新上限</button>
            {limits && <button tabIndex={0} type="button" disabled={blocked || !!stale}
              onClick={() => confirm({ kind: 'remove' })}>移除项目上限</button>}
          </div>
        </> : <>
          <p>{pending.kind === 'limit' ? '累计最多 ' + pending.maxAgentTurns + ' 轮，剩余 ' +
            Math.max(0, pending.maxAgentTurns - budget.usedAgentTurns) + ' 轮，同时最多 ' + pending.parallel + ' 个请求。' :
            '移除本项目合计上限。各工作流的轮次和并发上限仍然生效。'}已发送的请求不会因此取消。</p>
          <div className="lr-toolbar">
            <button tabIndex={0} type="button" disabled={blocked} onClick={() => confirm(undefined)}>返回修改</button>
            <button tabIndex={0} type="button" disabled={blocked || !!stale} onClick={() => readOrApply(pending)}>
              {pending.kind === 'limit' ? '确认项目预算' : '确认移除项目上限'}</button>
          </div>
        </>}
      </>}
    </section>}
  </div>
}
