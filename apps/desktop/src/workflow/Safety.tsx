import { useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { problem } from './host'
import './panel.css'

type Safety = {
  revision: number
  active: number
  outstanding: number
  unknown: number
  closed: boolean
  cancelRequested: number
}
type Action = 'status' | 'halt' | 'release'
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0

// Only a confirmed, current read may re-open the interlock. A failed status
// lookup never disables the emergency stop.
export function WorkflowSafety() {
  const [gate, setGate] = useState<Safety | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [last, setLast] = useState<Action | null>(null)
  const lock = useRef<Action | null>(null)
  const sequence = useRef(0)
  const releasable = gate?.closed && !gate.active && !gate.outstanding && !busy && !error
  async function request(action: Action) {
    if ((lock.current && !(lock.current === 'status' && action === 'halt')) ||
        (action === 'release' && !releasable)) return
    lock.current = action
    const version = ++sequence.current
    setBusy(true)
    setError('')
    try {
      const result = await invoke<Safety>('workflow_safety', {
        request: action === 'status' ? { action } : { action, revision: gate?.revision ?? 0 },
      })
      if (version !== sequence.current) return
      if (!result || typeof result.closed !== 'boolean' || !valid(result.revision) || !result.revision ||
          ![result.active, result.outstanding, result.unknown, result.cancelRequested].every(valid) ||
          result.unknown > result.outstanding || result.cancelRequested > result.outstanding ||
          (action === 'halt' && !result.closed) || (action === 'release' && result.closed)) throw new Error()
      setGate(result)
      setLast(action)
    } catch (e) {
      if (version !== sequence.current) return
      setGate(null)
      setError(problem(e, '无法核对工作流派发状态，请先刷新并核实各项目的在途请求。'))
    } finally {
      if (version === sequence.current) {
        lock.current = null
        setBusy(false)
      }
    }
  }
  return <div role="group" aria-label="所有项目的工作流" className="workflow-panel">
    <div className="wf-stack">
      <div className="wf-line">
        <strong>所有项目的工作流</strong>
        <button tabIndex={0} type="button" disabled={busy} onClick={() => request('status')}>核对状态</button>
      </div>
      <small>暂停新派发并尝试取消已关联的工作流请求。保留普通对话和终端。</small>
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" className="wf-danger" disabled={busy && lock.current !== 'status'}
          onClick={() => request('halt')}>{gate?.closed ? '再次申请取消在途请求' : '紧急暂停全部工作流'}</button>
        {gate?.closed && <button tabIndex={0} type="button" disabled={!releasable} onClick={() => request('release')}>解除全局暂停</button>}
      </div>
      {error && <p className="wf-error" role="alert">{error}</p>}
      {gate && <div role="status" className="wf-note">
        <p>{gate.closed ? '已禁止工作流派发' : '全局暂停未启用'} · 运行中 {gate.active} · 在途 {gate.outstanding}（含未知 {gate.unknown}）</p>
        {last === 'halt' && <p>本次登记 {gate.cancelRequested} 个取消请求。请到关联会话核对结果。</p>}
        {gate.closed && gate.active > 0 && <p>部分记录未能暂停，请保留数据并检查本地存储。</p>}
        {(gate.closed || last === 'release') && <p>解除后仍需逐个手动继续，不会重发。</p>}
      </div>}
    </div>
  </div>
}
