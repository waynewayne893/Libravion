import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { FileDiff, RefreshCw, Terminal, X } from 'lucide-react'
import type { AccountAgentId } from './agentAccountModel'
import type { HarnessCapabilityState } from './harness'
import { Tier1aHostSurface } from './Tier1aHostSurface'
import { pageScrollProps, useScrollSurface } from './useOverflowFocus'
import './engineering.css'

type Scope = { session: number; project: number }
type Change = { path: string; diff: string; kind: 'add' | 'delete' | 'update' }
type Tool = {
  id: string
  kind: 'command' | 'read' | 'fileChange'
  command: string | null
  changes: Change[]
  output: string
  exitCode: number | null
  status: 'inProgress' | 'completed' | 'declined' | 'failed'
  decision: 'accept' | 'decline' | 'cleared' | null
}
type Task = Scope & {
  request: string
  phase: 'preparing' | 'running' | 'unknown' | 'completed' | 'stopped' | 'reconciled'
  approval?: { item: string; digest: string; seconds: number }
  stop?: string
  result?: string
  terminal?: string | null
  archived?: boolean
  cwd?: string
  tools: Tool[]
}
type Snapshot = {
  provider: AccountAgentId
  admitted: boolean
  folder: { canonicalPath: string; boundAtMs: number; projectId: number } | null
  task: Task | null
  background: (Scope & { phase: Task['phase']; waiting: boolean }) | null
}
type Action = ({ op: 'snapshot' } & Scope)
  | ({ op: 'openTerminal'; bound: number; request: string } & Scope)
  | { op: 'input'; request: string; input: TerminalInput }
  | ({ op: 'start'; request: string; model: string; effort: string | null; bound: number; prompt: string } & Scope)
  | { op: 'stop'; request: string }
  | ({ op: 'reconcile'; request: string } & Scope)
  | { op: 'decide'; request: string; item: string; digest: string; allow: boolean }

type TerminalInput = { kind: 'line'; text: string } | { kind: 'interrupt' } | { kind: 'resize'; cols: number; rows: number }

function HumanTerminal({ task, disabled, send }: {
  task: Task; disabled: boolean; send: (input: TerminalInput) => void
}) {
  const [line, setLine] = useState('')
  const log = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [task.terminal])
  return <section>
    <h3>人工终端 · Windows cmd</h3>
    <pre ref={log} dir="ltr" role="log">{task.terminal}</pre>
    {task.phase === 'running' && <>
      <p>只读沙箱 · 最长 5 分钟。输入与回显可能包含敏感信息，请勿输入凭据。</p>
      <form onSubmit={e => {
        e.preventDefault()
        if (disabled) return
        send({ kind: 'line', text: line })
        setLine('')
      }}>
        <input aria-label="终端输入" autoComplete="off" spellCheck={false} maxLength={512}
          value={line} onChange={e => setLine(e.target.value)} disabled={disabled}/>
        <button tabIndex={0} disabled={disabled}>发送一行</button>
        <button tabIndex={0} type="button" disabled={disabled} onClick={() => send({ kind: 'interrupt' })}>Ctrl+C</button>
        <button tabIndex={0} type="button" disabled={disabled} onClick={() => send({ kind: 'resize', cols: 60, rows: 24 })}>60 × 24</button>
      </form>
    </>}
  </section>
}

// New adapters implement this boundary, never raw shell or file IPC.
export interface EngineeringPort {
  provider: AccountAgentId
  snapshot: (scope: Scope) => Promise<Snapshot>
  send: (action: Exclude<Action, { op: 'snapshot' }>) => Promise<void>
}
const codex: EngineeringPort = {
  provider: 'codex',
  snapshot: scope => invoke('engineering', { action: { op: 'snapshot', ...scope } }),
  send: action => invoke('engineering', { action }),
}
const status = {
  preparing: '准备中', running: '运行中', unknown: '结果待核对', completed: '已完成',
  stopped: '已停止', reconciled: '原生轮次已核对', inProgress: '进行中', declined: '已拒绝', failed: '执行失败',
}
const title = { command: 'Shell 命令', read: '读取文件', fileChange: '文件变更' }
function ToolCard({ tool }: { tool: Tool }) {
  return <article className="eng-tool">
    <header>{tool.command ? <Terminal size={15} /> : <FileDiff size={15} />}
      <strong>{title[tool.kind]}</strong><span>{tool.kind === 'fileChange' && tool.status === 'completed'
        ? '原生端报告完成，文件待核对' : status[tool.status]}</span>
      {tool.exitCode != null && <span>退出码 {tool.exitCode}</span>}
    </header>
    {tool.decision && <small>{tool.decision === 'accept' ? '已选择允许一次' :
      tool.decision === 'decline' ? '已拒绝或过期' : '请求已撤回'}</small>}
    {tool.command && <pre dir="ltr">{tool.command}</pre>}
    {tool.changes.map(file => <section key={file.path}>
      <bdi>{{ add: '新增', delete: '删除', update: '修改' }[file.kind]} · {file.path}</bdi>
      <pre dir="ltr">{file.diff.split('\n').map((line, n) =>
        <span key={n} className={line.startsWith('+') ? 'eng-add' : line.startsWith('-') ? 'eng-remove' : ''}>{line}{'\n'}</span>)}</pre>
    </section>)}
  </article>
}

type Props = {
  target: (Scope & { model: string; effort: string; name: string; ready: boolean }) | null
  capabilities: HarnessCapabilityState
  port?: EngineeringPort
}

export function EngineeringWorkbench({ target, capabilities, port = codex }: Props) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<{ key: string; view: Snapshot } | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  const [following, setFollowing] = useState<Scope | null>(null)
  const [waiting, setWaiting] = useState(false)
  const lock = useRef(false)
  const [sending, setSending] = useState(false)
  const starting = useRef(false)
  const project = target?.project
  const session = target?.session
  const key = [port.provider, project, session].join('/')
  const view = data?.key === key ? data.view : null
  const task = view?.task
  const active = task?.phase === 'preparing' || task?.phase === 'running'
  const pending = task?.approval
  const capabilitiesReady = capabilities.status === 'ready' && capabilities.capabilities
  const admitted = view?.admitted === true && capabilitiesReady &&
    capabilitiesReady.nativeApproval && capabilitiesReady.engineeringDispatch &&
    capabilitiesReady.fileAccess && capabilitiesReady.tools && capabilitiesReady.strictMediumVerified &&
    ['engineeringReadOnly', 'controlledWorkspaceWrite', 'controlledToolExecution'].every(profile =>
      capabilitiesReady.profiles.some(p => p.profile === profile && p.available))
  const draft = drafts[key] ?? ''
  // The task log of the panel is a scroll surface of its own. The hooks sit
  // above the early return below, or the component would render a different
  // number of hooks from one render to the next.
  const scroll = useRef<HTMLDivElement>(null)
  const scrolls = useScrollSurface(scroll, open)

  useEffect(() => { setOpen(false); setError(''); setData(null) }, [key])
  useEffect(() => {
    if ((!open && !following) || project == null || session == null) return
    let retired = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function read(scope: Scope) {
      try {
        const v = await port.snapshot(scope)
        if (retired) return
        if (v.provider !== port.provider || (v.task && (v.task.project !== scope.project || v.task.session !== scope.session)) ||
          (v.folder && v.folder.projectId !== scope.project)) throw new Error()
        setData({ key, view: v })
        const source = v.background ?? v.task
        if (source?.phase === 'running' || source?.phase === 'preparing' || starting.current) {
          timer = setTimeout(() => void read(scope), 450)
        } else setFollowing(null)
      } catch {
        if (!retired) { setData(null); setError('未取得当前任务状态，请只读核对。') }
      }
    }
    void read({ project, session })
    return () => { retired = true; clearTimeout(timer) }
  }, [key, project, session, open, revision, following, port])

  async function send(action: Exclude<Action, { op: 'snapshot' }>) {
    const start = action.op === 'start' || action.op === 'openTerminal'
    if (start ? starting.current : lock.current) return
    if (start) {
      starting.current = true
      setSending(true)
      setFollowing({ project: action.project, session: action.session })
    } else {
      lock.current = true
      setWaiting(true)
    }
    setError('')
    try {
      await port.send(action)
      if (action.op === 'start') setDrafts(old => old[key] === action.prompt ? { ...old, [key]: '' } : old)
    } catch {
      setError('操作未确认。请核对原任务，系统不会重发。')
    } finally {
      if (start) { starting.current = false; setSending(false) }
      else { lock.current = false; setWaiting(false) }
      refresh(n => n + 1)
    }
  }

  if (!target) return following ? <span className="control-chip is-static">工程 · 会话 {following.session}</span> : null
  const ready = admitted && target.ready && view?.folder && !sending && !active &&
    !view.background && task?.phase !== 'unknown' && !error
  const canStart = ready && !!draft.trim()
  const approvalTool = pending && task.tools.find(t => t.id === pending.item && t.status === 'inProgress')
  return <>
    <button tabIndex={0} type="button" className="control-chip" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Terminal size={14} />{pending || view?.background?.waiting ? '工程待审批' : active || following ? '工程运行中' : '工程'}
    </button>
    {open && <aside className="eng-panel" aria-label="原生工程工作台" onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
    }}>
      <header><strong>工程工作台</strong><span>{target.name} · {target.model}</span>
        <button tabIndex={0} aria-label="只读核对工程任务" onClick={() => { setError(''); refresh(n => n + 1) }}><RefreshCw size={16} /></button>
        <button tabIndex={0} aria-label="收起工程工作台" onClick={() => setOpen(false)}><X size={17} /></button>
      </header>
      <div className="eng-scroll" ref={scroll} {...pageScrollProps(scrolls, '工程工作台记录')}>
        {error && <p role="alert">{error}</p>}
        {view && !admitted && <p className="eng-warning">工程尚未准入。Shell、文件访问和权限批准已禁用，聊天权限保持不变。</p>}
        <Tier1aHostSurface projectId={project ?? null} />
        <small>项目目录</small>
        <div>{view ? view.folder?.canonicalPath ?? '请先在项目中绑定本地目录' : '目录尚未核实'}</div>
        {!active && <button tabIndex={0} type="button" disabled={!ready} onClick={() => {
          if (ready && view?.folder) void send({ op: 'openTerminal', project: target.project, session: target.session,
            request: crypto.randomUUID(), bound: view.folder.boundAtMs })
        }}>打开人工终端 · 只读</button>}
        {view?.background && <p>会话 {view.background.session} · {view.background.waiting ? '等待审批' : status[view.background.phase]}，请返回原会话查看。</p>}
        {task && <>
          <header><strong>{status[task.phase]}</strong><small>请求 {task.request.slice(0, 8)}</small>
            {active && <button tabIndex={0} disabled={task.phase !== 'running' || waiting || !!task.stop}
              onClick={() => void send({ op: 'stop', request: task.request })}>停止任务</button>}
          </header>
          {task.cwd && <p>本次工作目录 · {task.cwd}</p>}
          {task.archived && <p>历史记录仅保留任务标识和状态，输出与补丁未保存。</p>}
          {task.stop && <p>{task.stop === 'stop.confirmed' ? '已确认原生终态与进程树退出' :
            task.stop === 'requested' ? '停止已登记，等待终态' : '停止未证实'}</p>}
          {task.phase === 'unknown' && <p className="eng-warning">结果无法确认，禁止重派。请核对原生记录及工作目录。</p>}
          {task.phase === 'unknown' && task.terminal == null && <button tabIndex={0} disabled={!admitted || waiting} onClick={() => void send({
            op: 'reconcile', request: task.request, session: task.session, project: task.project,
          })}>只读核对原生轮次</button>}
          {pending && approvalTool && <section role="dialog" aria-label="原生权限请求" className="eng-approval">
            <strong>审批本次操作 · 剩余 {pending.seconds} 秒</strong>
            <p>请核对目录及完整内容。允许命令可能超出只读沙箱，超时自动拒绝。</p>
            <ToolCard tool={approvalTool} />
            <footer>{[false, true].map(allow => <button tabIndex={0} key={String(allow)}
              disabled={!admitted || !!task.stop || waiting || !!error}
              onClick={() => void send({ op: 'decide', request: task.request, item: pending.item, digest: pending.digest, allow })}>
              {allow ? '仅允许这一次' : '拒绝'}</button>)}</footer>
          </section>}
          {task.terminal != null ? <HumanTerminal key={task.request} task={task}
            disabled={!admitted || waiting || !!task.stop || !!error}
            send={input => void send({ op: 'input', request: task.request, input })} /> : <>
          <h3>工具调用</h3>
          {task.tools.filter(t => t.kind !== 'fileChange').map(t => <ToolCard key={t.id} tool={t} />)}
          <h3>终端输出</h3>
          <pre role="log" dir="ltr">{task.tools.filter(t => t.output).map(t => t.output).join('\n') || '暂无输出'}</pre>
          <h3>文件变更</h3>
          {task.tools.filter(t => t.kind === 'fileChange').map(t => <ToolCard key={t.id} tool={t} />)}
          </>}
          {task.result && <><h3>执行回复</h3><pre>{task.result}</pre></>}
          <small>工具状态由原生端报告，输出有长度限制。文件落盘情况需另行核对。</small>
        </>}
      </div>
      <footer>
        <textarea aria-label="工程任务说明" disabled={!admitted || sending || active} placeholder="描述本次工程任务"
          value={draft} onChange={e => setDrafts({ ...drafts, [key]: e.target.value })} />
        <button tabIndex={0} disabled={!canStart} onClick={() => {
          if (canStart && view?.folder) void send({ op: 'start', request: crypto.randomUUID(), project: target.project,
            session: target.session, model: target.model, effort: target.effort || null, prompt: draft, bound: view.folder.boundAtMs })
        }}>执行任务</button>
      </footer>
    </aside>}
  </>
}
