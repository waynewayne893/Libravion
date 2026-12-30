import { provider } from './providers/driver'
import { useEffect, useRef, useState } from 'react'
import type { AcpConfigCatalog, DshUsageUpdate } from './dshNativeModel'

type Outcome = { text: string; stopReason: string; businessResult: string; usageUpdates: DshUsageUpdate[] }
type Session = {
  id: string; session: string; open: boolean; locked: boolean; config: AcpConfigCatalog | null
  history: { state: 'notSent' | 'unknown' | 'receipt' | 'confirmed'; request: string; prompt: string; outcome: Outcome | null; cancelRegistered: boolean }[]
}
type Snapshot = {
  admitted: boolean; connected: boolean; reason?: string; runtime: string; transport: string
  sessions: Session[]; next: string; remaining: number
}
export type WindowsDshOperation = Operation
type Operation =
  | { op: 'status' | 'connect' | 'disconnect' | 'list' | 'new' }
  | { op: 'resume' | 'reconcile'; id: string }
  | { op: 'select'; id: string; key: string; value: string }
  | { op: 'send'; id: string; request: string; text: string }
  | { op: 'cancel'; id: string; request: string }
type Frame = {
  runtime: string; transport: string; id: string; session: string; request: string
  rpc: number; message: string | null; sequence: number; kind: string; payload: unknown
}
function ipc(request: Operation, receive: (frame: Frame) => void = () => {}) {
  return provider.windowsDsh<Snapshot, Frame>(request, receive)
}
const labels: Record<string, string> = {
  notSent: '未发送 · 未扣额度', registered: '请求已登记', delta: '正在回复', usage: '正在回复', terminal: '收到原生终态，正在保存',
  committed: '已保存', cancelRegistered: '取消已登记，等待原生终态', unknown: 'UNKNOWN · 禁止重发',
}
const results: Record<string, string> = {
  text: '文本回复', empty: '空回复', truncated: '回复截断', refused: '拒绝', cancelled: '已取消',
}
export function DshLive() {
  const [view, setView] = useState<Snapshot>()
  const [selected, select] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [stream, setStream] = useState<{ text: string; phase: string; usage: DshUsageUpdate | undefined }>()
  const [cancelling, setCancelling] = useState(false)
  const generation = useRef(0)
  const active = view?.sessions.find(s => s.id === selected)
  const config = active?.config
  const enabled = !!view?.admitted && view.connected && !busy
  const ready = enabled && active?.open && !active.locked && !!config
  const transcript = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = transcript.current
    if (box) box.scrollTop = box.scrollHeight
  }, [stream, active])
  const draft = drafts[selected] ?? ''

  async function run(action: Operation) {
    const token = ++generation.current
    setBusy(true)
    setError('')
    setStream(undefined)
    setCancelling(false)
    let sequence = 0
    let rpc: number | undefined
    let message: string | null = null
    let finished = false
    try {
      const next = await ipc(action, e => {
        if (finished || token !== generation.current || action.op !== 'send' ||
            e.runtime !== view?.runtime || e.transport !== view?.transport ||
            e.id !== action.id || e.session !== active?.session || e.request !== action.request ||
            e.sequence !== sequence + 1 || (rpc !== undefined && e.rpc !== rpc) ||
            (message && e.message && message !== e.message)) return
        rpc = e.rpc
        message ??= e.message
        sequence++
        setStream(s => ({
          text: (s?.text ?? '') + (e.kind === 'delta' && typeof e.payload === 'string' ? e.payload : ''),
          phase: labels[e.kind] ?? '处理中',
          usage: e.kind === 'usage' ? e.payload as DshUsageUpdate : s?.usage,
        }))
      })
      finished = true
      if (token !== generation.current) return
      if (action.op === 'disconnect') {
        const status = await ipc({ op: 'status' })
        if (token === generation.current) setView(status)
      } else {
        setView(next)
        if (action.op === 'new') select(next.sessions.find(s => !view?.sessions.some(old => old.id === s.id))?.id ?? '')
        if (action.op === 'send') setDrafts(d => ({ ...d, [action.id]: '' }))
      }
    } catch (e) {
      if (token !== generation.current) return
      setError(String(e))
      if (action.op !== 'status') {
        try {
          const status = await ipc({ op: 'status' })
          if (token === generation.current) setView(status)
        } catch { if (token === generation.current) setView(undefined) }
      }
    } finally {
      finished = true
      if (token === generation.current) { setStream(undefined); setBusy(false) }
    }
  }
  useEffect(() => {
    void run({ op: 'status' })
    return () => { generation.current++ }
  }, [])
  async function cancel() {
    if (!view || !active || cancelling) return
    const token = generation.current
    setError('')
    setCancelling(true)
    try { await ipc({ op: 'cancel', id: active.id, request: view.next }) }
    catch (e) {
      if (token === generation.current) {
        setCancelling(false)
        setError(`取消失败 · ${String(e)}`)
      }
    }
  }
  return <section aria-label="DeepSeek Account 实时会话">
    <div className="between">
      <strong>DeepSeek Account · {view?.connected ? ready && view.remaining ? '已连接 · 会话可用' : '已连接' : '未连接'}</strong>
      <div className="tags">
        <button tabIndex={0} className="outline" disabled={busy} onClick={() => void run({ op: 'status' })}>检查准入</button>
        <button tabIndex={0} className="primary" disabled={busy || (!view?.connected && !view?.admitted)}
          onClick={() => void run({ op: view?.connected ? 'disconnect' : 'connect' })}>
          {view?.connected ? '断开 DSH' : '连接 DSH'}
        </button>
        <button tabIndex={0} className="outline" disabled={!enabled} onClick={() => void run({ op: 'new' })}>新建 DSH 会话</button>
        <button tabIndex={0} className="outline" disabled={!enabled} onClick={() => void run({ op: 'list' })}>核对会话列表</button>
      </div>
    </div>
    {view?.reason && <p role="status">{view.reason}</p>}
    {error && <p role="alert">{error}</p>}
    {view?.connected && <small>本次授权剩余 {view.remaining} 次 · 取消登记、原生终态和进程退出均不能证明远端已完全停止</small>}
    <div className="tags">
      {view?.sessions.map(s => <button tabIndex={0} key={s.id} className="outline" aria-pressed={s.id === selected}
        disabled={busy} onClick={() => { select(s.id); setError('') }}>{s.session}{s.locked ? ' · UNKNOWN' : s.open ? '' : ' · 待恢复'}</button>)}
    </div>
    {active && view && <>
      <div className="tags">
        <button tabIndex={0} className="outline" disabled={!enabled || active.open || active.locked}
          onClick={() => void run({ op: 'resume', id: selected })}>恢复原会话</button>
        <button tabIndex={0} className="outline" disabled={!enabled || !active.locked}
          onClick={() => void run({ op: 'reconcile', id: selected })}>只读核对原生会话</button>
        {config && <>
          <label>账户模型 <select disabled={!ready} value={config.currentModel ?? ''}
            onChange={e => void run({ op: 'select', id: selected, key: config.modelConfigId!, value: e.target.value })}>
            {config.models.map(m => <option key={m.value} value={m.value}>{m.name}</option>)}
          </select></label>
          {config.effortConfigId && <label>思考强度 <select disabled={!ready} value={config.currentEffort ?? ''}
            onChange={e => void run({ op: 'select', id: selected, key: config.effortConfigId!, value: e.target.value })}>
            {config.efforts.map(m => <option key={m.value} value={m.value}>{m.name}</option>)}
          </select></label>}
        </>}
      </div>
      <div className="dsh-native-messages" ref={transcript}>
        {active.history.map(t => <article key={t.request}>
          <small>你</small><div>{t.prompt}</div>
          <small>DSH · {t.cancelRegistered && '取消已登记 · '}{t.outcome ? `${results[t.outcome.businessResult] ?? t.outcome.businessResult} · ${t.outcome.stopReason} · 已保存`
            : t.state === 'notSent' ? '未发送 · 未扣额度' : t.state === 'receipt' ? '已收到回执 · 待核对' : 'UNKNOWN · 禁止重发'}</small>
          <div>{t.outcome?.text}</div>
        </article>)}
        {stream && <article aria-live="polite">
          <small>{stream.phase} {stream.usage && ' · 上下文 ' + stream.usage.used + ' / ' + stream.usage.size}</small>
          <div>{stream.text}</div>
        </article>}
      </div>
      <div className="compose panel">
        <textarea aria-label="DSH 实时消息" placeholder="向 DeepSeek Account 发送文本" disabled={!ready} value={draft}
          onChange={e => setDrafts({ ...drafts, [selected]: e.target.value })} />
        <div className="actions">
          <button tabIndex={0} className="primary" disabled={!ready || !draft.trim() || !view.remaining || new TextEncoder().encode(draft).length > 32768}
            onClick={() => void run({ op: 'send', id: selected, text: draft, request: view.next })}>发送消息</button>
          <button tabIndex={0} className="outline" disabled={!stream || cancelling} onClick={() => void cancel()}>取消本轮</button>
        </div>
      </div>
    </>}
  </section>
}
