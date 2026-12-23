import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { MessageSquare, Plus, ShieldCheck } from 'lucide-react'
import mark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import type { AgentCapabilityManifest } from './agentCapability'
import { UnifiedSessionView } from './UnifiedSessionView'
import type { UnifiedMessage } from './unifiedSession'
import './macChat.css'

type Installation = { path: string; version?: string; arch?: string; sha?: string; package?: string; team?: boolean; current?: boolean; ancestors?: boolean; error?: string }
type SessionState = 'local_history' | 'live_ephemeral' | 'ended_unresumable'
type Session = {
  id: number
  generation: number
  sessionState?: SessionState
  ephemeral?: boolean
  resumable?: boolean
  turns: {prompt: string; reply: string | null; status: string}[]
}
type Status = {
  synthetic: boolean; approved: boolean; connected: boolean; rejected: boolean; fingerprint?: string
  ephemeralOnly?: boolean; codexHomeIsolated?: boolean; credentialsStore?: string; authMethod?: string; ordinaryUsageGate?: string
  installations: Installation[]; sessions: Session[]; locked: boolean; generation: number
}
type Progress = { request: string | null; text: string }
const call = <T = Status,>(op: string, args: Record<string, unknown> = {}) => invoke<T>('mac_chat', {op, ...args})
const title = (s: Session) => s.turns[0]?.prompt.slice(0, 30) || '新会话 ' + s.id
const sessionLabel = (s: Session | undefined, connected: boolean, gen?: number) => {
  if (!s) return ''
  const state = s.sessionState ?? (connected && s.generation === gen ? 'live_ephemeral' : s.turns.length ? 'ended_unresumable' : 'local_history')
  if (state === 'live_ephemeral') return '临时原生会话'
  if (state === 'ended_unresumable') return '已结束 · 不可原生恢复'
  return '本地历史'
}

export function MacChat() {
  const [state, setState] = useState<Status>()
  const [selected, select] = useState<number>()
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [stream, setStream] = useState<Progress>()
  const [stopping, setStopping] = useState(false)
  const gate = useRef(false)
  const session = state?.sessions.find(s => s.id === selected)
  const locked = !!state?.locked
  const connected = !!state?.connected && !locked
  const editable = connected && session?.generation === state?.generation && session?.sessionState !== 'ended_unresumable'
  const currentSessionBadge = sessionLabel(session, connected, state?.generation)
  const synthetic = !!state?.synthetic
  const manifest: AgentCapabilityManifest = {
    agentId: 'codex', displayName: synthetic ? 'Codex · 合成测试' : 'Codex', badgeCode: 'CX',
    executionScope: 'local', availability: connected ? 'ready' : 'blocked_by_gate',
    models: synthetic ? [{id:'plain',label:'合成文本',supportsThinkingEffort:false,thinkingLevels:[],effortOptions:[]}] : [],
    capabilities: {plainTextChat:connected,attachments:false,workspaceWriteAdmitted:false,cloudRelayAdmitted:false,autoDispatchAdmitted:false,quotaReporting:'disabled_by_gate'},
  }

  async function run(op: string, args?: Record<string,unknown>) {
    if (gate.current) return
    gate.current = true
    setBusy(true)
    setNotice('')
    if (op === 'send') {setPending(draft); setDraft(''); setStream(undefined)}
    try {
      const result = await call(op, args)
      setState(result)
      if (op === 'new' || result.locked) {select(result.sessions[0]?.id); setDraft('')}
    } catch (e) {
      setNotice(String(e))
      try { setState(await call('status')) } catch { setState(undefined) }
    } finally {
      setPending(''); setStream(undefined); setStopping(false); setBusy(false)
      gate.current = false
    }
  }
  useEffect(() => { void run('status') }, [])
  useEffect(() => {
    if (!connected || busy) return
    let live = true
    const timer = window.setInterval(async () => {
      if (gate.current) return
      const health = await call<{connected:boolean}>('health').catch(() => null)
      if (live && !gate.current && !health?.connected) void run('status')
    }, 1200)
    return () => { live = false; clearInterval(timer) }
  }, [connected, busy])
  useEffect(() => {
    if (!pending) return
    let live = true
    let timer: number
    async function read() {
      try {
        const current = await call<Progress>('progress')
        if (live) setStream(current)
      } catch { if (live) setNotice('暂时无法读取进度') }
      if (live) timer = window.setTimeout(read, 85)
    }
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [pending])
  function stop() {
    if (!stream?.request || stopping) return
    setStopping(true)
    void call('stop', {request:stream.request}).catch(() => {
      setStopping(false); setNotice('未确认中断，请等待本轮结果。')
    })
  }
  const messages: UnifiedMessage[] = []
  for (const turn of session?.turns ?? []) {
    messages.push({id:String(messages.length),role:'user',text:turn.prompt,state:'normal'})
    const answer = turn.reply ?? (turn.status==='interrupted' ? '本轮已中断' : turn.status==='failed' ? '本轮失败' : '')
    if (answer) messages.push({id:String(messages.length),role:'assistant',text:answer,state:'normal'})
  }
  if (pending) messages.push({id:'pending',role:'user',text:pending,state:'normal'})
  const unknown = session?.turns.some(t => t.status==='UNKNOWN')
  const status = locked ? '运行资源已隔离' : connected ? '已连接' : state?.rejected ? '已拒绝' :
    state?.approved ? '已批准，未连接' : !state ? '尚未核验' : synthetic ? '等待批准' : '真实连接未开放'
  return <div className="alpha2 mac-chat">
    <aside className="alpha2-sidebar">
      <div className="alpha2-brand"><span className="alpha2-brand-button"><img src={mark} alt=""/>Libravion</span></div>
      <div className="alpha2-side-actions">
        <button className="primary alpha2-new-session" disabled={busy || !connected} onClick={()=>run('new')}><Plus size={16}/>新建会话</button>
        <button className="control-chip" disabled={busy} onClick={()=>{select(undefined); setDraft('')}}><ShieldCheck size={15}/>连接与准入</button>
      </div>
      <div className="alpha2-side-scroll"><section className="alpha2-side-section">
        <h2 className="alpha2-side-label">会话记录</h2>
        {state?.sessions.map(s=><button key={s.id} disabled={busy} className={'alpha2-session-row'+(s.id===selected?' is-active':'')}
          onClick={()=>{select(s.id); setDraft('')}}><MessageSquare size={14}/><span className="alpha2-session-title">{title(s)}</span>
          <span className={'mac-session-tag '+(s.sessionState==='live_ephemeral'?'is-live':'is-ended')}>{s.sessionState==='live_ephemeral'?'临时':'不可恢复'}</span></button>)}
      </section></div>
      <small className="mac-limits">仅限 Codex 文本对话。其他 Agent、工程、终端与更新不可用。</small>
    </aside>
    <main className="alpha2-main">
      <header className="alpha2-topbar"><strong className="alpha2-topbar-title">{session ? title(session) : '连接与准入'}</strong>
        <span role="status">{session ? currentSessionBadge + ' · ' : ''}{synthetic ? '隔离合成环境' : 'Codex'} · {status}</span></header>
      {locked && <div className="alpha2-inline alpha2-inline-warn" role="alert">上次运行未确认安全退出。连接和发送已锁定，重开应用不会清除隔离。</div>}
      {session ? <UnifiedSessionView key={session.id} manifest={manifest} agentId="codex" title={title(session)}
        modelId="plain" thinking="" onModelChange={()=>{}} onThinkingChange={()=>{}} messages={messages}
        draft={draft} onDraftChange={setDraft} disabled={!editable || busy} canSend={editable && !!draft.trim() && !busy}
        onSend={()=>run('send',{session:session.id,text:draft})} streaming={!!pending} streamingText={pending?stream?.text??'':null}
        onStop={stop} cancelPending={stopping} stopReady={!!stream?.request}
        unknownOutcome={unknown?{detail:'原请求已冻结，请保留记录。'}:null}
        sendHint={editable?'当前临时原生会话支持多轮对话（隔离合成测试）；关闭或重开应用后不可原生恢复。':'历史记录只读：原临时原生线程已结束且不可原生恢复，不会自动重发。'} notice={notice}/>
        : <div className="alpha2-content"><section className="mac-review">
          <h1>Codex 对话</h1>
          <p>{synthetic?'当前使用隔离的合成程序。请核对指纹，批准后可连接并新建会话。':'真实连接已禁用。尚未确认工具限制、辅助进程范围和账户目录独占。'}</p>
          {state && !state.installations.length && <p>没有找到受支持的原生安装。</p>}
          {state?.installations.map(i=><details key={i.path} open={synthetic || state.installations.length===1}>
            <summary>{i.version || (synthetic?'合成程序':'待核验')} · {i.arch} · {i.path.startsWith('/Library/Application Support/Libravion/')?'受保护目录':i.path.startsWith('/Applications/')?'应用程序':synthetic?'测试目录':'桌面'}</summary>
            <code>{i.path}</code>
            {i.error ? <p>{i.error}</p> : <>
              {!synthetic && <p>{i.team?'OpenAI 团队签名通过':'团队签名未确认'} · {i.current?'证书匹配':'指定证书未匹配'} · {i.ancestors?'路径检查通过':'祖先目录待核验'}</p>}
              {i.sha && <code>程序 SHA256 · {i.sha}</code>}
              <code>清单 SHA256 · {i.package}</code></>}
          </details>)}
          <div className="alpha2-session-actions">
            <button disabled={!synthetic||busy||locked||connected||state?.approved} onClick={()=>run('approve',{fingerprint:state?.fingerprint})}>批准此指纹</button>
            <button disabled={!state||busy||locked||connected} onClick={()=>run('reject')}>拒绝</button>
            <button className="primary" disabled={!state?.approved||busy||locked||connected} onClick={()=>run('connect')}>连接</button>
            {connected && <button className="primary" disabled={busy} onClick={()=>run('new')}>开始对话</button>}
          </div>
          {busy && <p>正在核验，请稍候…</p>}
          {notice && <p role="alert">{notice}</p>}
        </section></div>}
    </main>
  </div>
}
