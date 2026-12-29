import { useEffect, useRef, useState } from 'react'
import { Terminal } from 'lucide-react'
import { TerminalViewport } from './components/TerminalViewport'
import {
  initialSize, parseStatus, safeInput, terminalError, terminalPort,
  type Session, type TerminalAction, type TerminalInput, type TerminalPort, type View,
} from './humanTerminalProtocol'
import './humanTerminal.css'

const label = {
  ready: '可打开', running: '运行中', stopping: '正在停止', unknown: '待确认',
  offline: '离线工作区', restricted: '尚未开放', unbound: '未绑定目录', elsewhere: '其他项目有未决终端',
} as const

function ExitFacts({ view }: { view: Session }) {
  const { exitCode, signal, groupEmpty } = view.observed
  return <div className="human-terminal-facts" role="status">
    {view.stale && <p>项目目录身份已变化，已停止接收输入。</p>}
    <p>{exitCode !== null ? `终端已退出，退出码 ${exitCode}。` :
      signal !== null ? `终端收到信号 ${signal} 后退出。` : '还没确认终端是否已退出。'}
      {groupEmpty === false ? '还有程序在运行。' :
        groupEmpty === true ? '终端内已没有运行中的程序，其他后台程序的状态还不确定。' : '后台程序的状态还不确定。'}</p>
    {view.residualSeen ? <p>还有程序没结束。请先保存你的工作。</p> :
      view.forkSeen && <p>这次运行里还启动过额外的后台程序。</p>}
    <p>{view.canRecover ? '检测到 Mac 重启过。核对后可以解除限制。请再检查之前改过的文件。' :
      '旧记录会阻止再次打开终端、更换此项目目录和安装更新。保存工作并重启 Mac 后，回到这里核对。'}</p>
  </div>
}

type Props = { projectId: number; port?: TerminalPort }

export function HumanTerminal({ projectId, port = terminalPort }: Props) {
  if (!Number.isSafeInteger(projectId) || projectId <= 0) return null
  return <ProjectTerminal key={projectId} project={projectId} port={port} />
}

function ProjectTerminal({ project, port }: { project: number; port: TerminalPort }) {
  const [view, setView] = useState<View | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [stopping, setStopping] = useState(false)
  const stopped = useRef(false)
  const last = useRef<View | null>(null)
  const epoch = useRef(0)
  const live = useRef(false)
  const sending = useRef(false)
  const reading = useRef(false)
  const output = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  const run = view && 'request' in view ? view : null
  const active = run?.phase === 'running' || run?.phase === 'stopping'
  const canInput = run?.phase === 'running' && !locked && !stopping && !busy

  async function status(manual = false) {
    if (!live.current || reading.current) return
    const generation = epoch.current
    reading.current = true
    try {
      const prior = last.current
      const cursor = prior && 'cursor' in prior ? prior.cursor : null
      const raw = await port(project, { op: 'status', cursor })
      if (!live.current || generation !== epoch.current) return
      const value = parseStatus(raw, project, prior)
      if (!('request' in value) || !prior || !('request' in prior) || value.request !== prior.request) {
        setDraft('')
        follow.current = true
      }
      setView(value)
      last.current = value
      if (manual) {
        setLocked(false)
        setError('')
      }
    } catch {
      if (live.current && generation === epoch.current) {
        setLocked(true)
        setError('无法核对终端状态，已暂停输入。请刷新。')
      }
    } finally {
      if (generation === epoch.current) reading.current = false
    }
  }

  useEffect(() => {
    live.current = true
    void status()
    return () => {
      epoch.current++
      live.current = false
      reading.current = false
    }
  }, [project, port])

  useEffect(() => {
    if (!active || locked) return
    const timer = setInterval(() => { if (!sending.current) void status() }, expanded ? 150 : 1200)
    return () => clearInterval(timer)
  }, [active, expanded, locked, port])

  useEffect(() => {
    const log = output.current
    if (log && follow.current) log.scrollTop = log.scrollHeight
  }, [run?.text, expanded])

  // Mutating calls are sent only from explicit Human events. A late receipt
  // cannot cross project boundaries or undo a newer stop. Never retry a send.
  async function perform(action: Exclude<TerminalAction, { op: 'status' }>) {
    const stop = action.op === 'stop'
    if (!live.current || stopped.current || (!stop && (locked || sending.current))) return
    const generation = ++epoch.current
    reading.current = false
    sending.current = true
    setBusy(true)
    setError('')
    if (stop) {
      stopped.current = true
      setStopping(true)
    }
    try {
      await port(project, action)
      if (!live.current || generation !== epoch.current) return
      if (action.op === 'input' && action.input.kind === 'line') setDraft('')
    } catch (err) {
      if (!live.current || generation !== epoch.current) return
      setError(terminalError(err))
      if (err !== 'cancelled' && err !== 'invalidInput') {
        setLocked(true)
        setDraft('')
      }
    } finally {
      if (live.current && generation === epoch.current) {
        await status()
        if (live.current && generation === epoch.current) {
          sending.current = false
          setBusy(false)
          if (stop) {
            setStopping(false)
            stopped.current = false
          }
        }
      }
    }
  }

  function send(item: TerminalInput) {
    if (!canInput || !run) return
    if (item.kind === 'line' && !safeInput(item.text)) {
      setError(terminalError('invalidInput'))
      return
    }
    void perform({ op: 'input', serial: run.serial, request: run.request, input: item })
  }

  function fit() {
    const el = output.current
    if (!el) return
    const style = getComputedStyle(el)
    send(initialSize(el.clientWidth, el.clientHeight, parseFloat(style.fontSize) || 13,
      parseFloat(style.lineHeight) || 20))
  }

  return <section className="alpha2-card human-terminal" aria-label="本地终端">
    <div className="alpha2-card-row">
      <button tabIndex={0} type="button" className="human-terminal-toggle" aria-expanded={expanded} onClick={() => {
        setExpanded(!expanded)
        if (!expanded && !busy) void status(true)
      }}><Terminal size={16} /> 本地终端 <small>{view ? label[view.phase] : '核对状态'}</small></button>
      {active && <button tabIndex={0} type="button" className="outline" disabled={stopping || run.phase === 'stopping'}
        onClick={() => void perform({ op: 'stop', request: run.request })}>停止终端</button>}
    </div>
    {expanded && <>
      {view?.phase === 'offline' && <p>离线工作区不会启动本地终端。</p>}
      {view?.phase === 'restricted' && <p>此版本尚未获准启动 Mac 终端。连接 Agent 不会开放此权限。</p>}
      {view?.phase === 'unbound' && <p>请先在「本地文件夹」中选择本人的项目目录，然后刷新。</p>}
      {view?.phase === 'elsewhere' && <p>请先回到原项目停止终端或核对未决记录。</p>}
      {(view?.phase === 'ready' || active) && <p>
        仅供本人操作。命令以你的 Mac 用户权限运行，没有沙箱，可离开项目、修改文件或访问网络。请勿输入凭据。
      </p>}
      {view?.phase === 'ready' && <>
        <p>初始目录 <bdi>{view.cwd}</bdi></p>
        <button tabIndex={0} type="button" className="outline" disabled={busy || locked}
          onClick={() => void perform({ op: 'open', bound: view.bound })}>打开本地终端</button>
      </>}
      {run && (active || !!run.text) && <TerminalViewport
        text={run.text}
        cols={run.cols}
        rows={run.rows}
        follow={follow.current}
        onFollowChange={next => { follow.current = next }}
        logRef={output}
        ariaLabel="本地终端输出"
      />}
      {run?.phase === 'running' && <>
        <form onSubmit={event => {
          event.preventDefault()
          if (event.nativeEvent.isTrusted) send({ kind: 'line', text: draft })
        }}>
          <input aria-label="输入一行" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false}
            disabled={!canInput} value={draft} maxLength={2048} placeholder="输入一行，按回车后确认"
            onChange={event => setDraft(event.currentTarget.value)}
            onDrop={event => event.preventDefault()}
            onPaste={event => {
              const value = event.clipboardData.getData('text/plain')
              if (!safeInput(value)) {
                event.preventDefault()
                setError(/[\r\n]/u.test(value) ? '请逐行检查并输入，已拦截多行粘贴。' : terminalError('invalidInput'))
              }
            }}
            onKeyDown={event => {
              if (!event.nativeEvent.isTrusted || event.nativeEvent.isComposing || event.metaKey ||
                  event.altKey || !event.ctrlKey) return
              if (event.key.toLowerCase() === 'c') {
                event.preventDefault()
                send({ kind: 'interrupt' })
              } else if (event.key.toLowerCase() === 'd') {
                event.preventDefault()
                send({ kind: 'key', key: 'eof' })
              }
            }} />
          <button tabIndex={0} type="submit" className="outline" disabled={!canInput}>确认发送</button>
        </form>
        <div className="human-terminal-actions">
          <button tabIndex={0} type="button" disabled={!canInput} onClick={() => send({ kind: 'interrupt' })}>Ctrl+C</button>
          <button tabIndex={0} type="button" disabled={!canInput} onClick={() => send({ kind: 'key', key: 'eof' })}>Ctrl+D</button>
          <button tabIndex={0} type="button" disabled={!canInput} onClick={() => send({ kind: 'key', key: 'backspace' })}>退格</button>
          <button tabIndex={0} type="button" disabled={!canInput} onClick={() => send({ kind: 'key', key: 'clearLine' })}>Ctrl+U</button>
          <button tabIndex={0} type="button" disabled={!canInput} onClick={fit}>适应面板大小</button>
          <small>{run.cols} × {run.rows}</small>
        </div>
        <small>按键直接送往前台程序。只显示最近的纯文本行，未换行的输出可能延后显示。收起面板不会停止终端。</small>
      </>}
      {run?.phase === 'unknown' && <ExitFacts view={run} />}
      {run?.canRecover && <button tabIndex={0} type="button" className="outline" disabled={busy || locked}
        onClick={() => void perform({ op: 'recover', request: run.request })}>核对系统重启</button>}
      {error && <p role="alert">{error}</p>}
      <div className="human-terminal-actions">
        <button tabIndex={0} type="button" className="outline" disabled={busy} onClick={() => void status(true)}>刷新终端</button>
      </div>
    </>}
  </section>
}
