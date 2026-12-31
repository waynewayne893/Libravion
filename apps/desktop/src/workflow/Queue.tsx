import { isLegacyGrok } from '../productAgents.ts'
import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { conversationText } from '../conversationText'
import { agents, type Agent, type NodeKind, type NodeState, type RunState } from './contract'
import { problem } from './host'
import { agentName, kinds } from './model'
import { Status, Stamp } from './Parts'

type Item = {
  flowId: number; revision: number; flow: string; flowState: RunState; nodeId: string; title: string
  executionPhase?: 'dispatched' | 'running'
  state: NodeState; attempt: number; kind: NodeKind; priority: number; agent: Agent | null; remaining: number; expiresAt: number
}
type Snapshot = { projectId: number; at: number; paused: boolean; unavailable?: number; items: Item[] }
const numeric = (value: number) => Number.isSafeInteger(value) && value >= 0

async function read(projectId: number) {
  const q = await invoke<Snapshot>('workflow_request', { projectId, request: { op: 'queue' } })
  const seen = new Set<string>()
  if (q?.projectId !== projectId || !numeric(q.at) || typeof q.paused !== 'boolean' || !Array.isArray(q.items)) throw Error()
  if (q.unavailable !== undefined && !numeric(q.unavailable)) throw Error()
  for (const item of q.items) {
    const id = item.flowId + '/' + item.nodeId
    if (seen.has(id) || ![item.flowId, item.revision, item.attempt, item.priority, item.remaining, item.expiresAt].every(numeric) ||
      !item.flowId || !item.revision || item.priority > 9 || !Object.hasOwn(kinds, item.kind) ||
      (item.agent !== null && !agents.includes(item.agent) && !isLegacyGrok(item.agent)) || !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(item.nodeId) ||
      !['active','paused','unknown','failed','stopping'].includes(item.flowState) ||
      !['pending','submitted', 'waiting','running','unknown','failed','blocked'].includes(item.state) ||
      (item.executionPhase !== undefined && (item.kind !== 'agent' || !item.agent || !item.attempt ||
        item.state !== 'running' || !['dispatched', 'running'].includes(item.executionPhase))) ||
      ![item.title, item.flow].every(s => typeof s === 'string' && !!s.trim() && conversationText(s) === s)) throw Error()
    seen.add(id)
  }
  return q
}

type Props = { projectId: number; open: (id: number, node: string) => void }
export function Queue({ projectId, open }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    setBusy(true)
    setError('')
    setSnapshot(null)
    read(projectId).then(q => { if (current) setSnapshot(q) })
      .catch(e => { if (current) setError(problem(e, '队列读取失败，请核对项目后重试。')) })
      .finally(() => { if (current) setBusy(false) })
    return () => { current = false }
  }, [projectId, revision])

  return <section className="lr-card wf-stack" aria-label="本项目任务队列">
    <div className="wf-line">
      <strong>未结清的节点{snapshot && ' · ' + snapshot.items.length}</strong>
      <button tabIndex={0} type="button" disabled={busy} onClick={() => refresh(v => v + 1)}>刷新队列</button>
    </div>
    {busy && <small role="status">正在核对任务…</small>}
    {error && <p className="wf-error" role="alert">{error}</p>}
    {snapshot && <>
      {snapshot.paused && <p className="wf-note">所有项目已暂停派发。</p>}
      <small>截至 <Stamp time={snapshot.at} />。先列出状态未知与在途请求，同一组按优先级从高到低。打开只读取详情。</small>
      {!!snapshot.unavailable && <p role="status" className="wf-error">另有 {snapshot.unavailable} 条工作流无法核对，未计入队列。未结请求仍受保护。</p>}
      {!snapshot.items.length && !snapshot.unavailable && <p>本项目没有未结清的节点。</p>}
      {snapshot.items.map(i => <button tabIndex={0} key={i.flowId + '/' + i.nodeId} type="button" className="lr-row"
        onClick={() => open(i.flowId, i.nodeId)}>
        <span className="wf-field">
          <strong>{i.title}</strong>
          <small>{i.flow} · #{i.flowId} · 优先级 {i.priority} · {i.agent ? agentName(i.agent) : kinds[i.kind]}</small>
          <small>{i.remaining ? '等待 ' + i.remaining + ' 个上游 · ' : ''}截止 <Stamp time={i.expiresAt} /></small>
        </span>
        <span className="wf-field"><Status state={i.state} execution={i.executionPhase && { phase: i.executionPhase }} approval={i.kind === 'approval'} />
          {i.flowState !== 'active' && i.flowState !== i.state && <small>流程 <Status state={i.flowState} /></small>}</span>
      </button>)}
    </>}
  </section>
}
