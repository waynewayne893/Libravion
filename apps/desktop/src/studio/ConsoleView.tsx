import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Channel, invoke } from '@tauri-apps/api/core'
import '@xterm/xterm/css/xterm.css'
import type { Panel, Reference } from './model'
import { sessionKey } from './interactions'

type Event = { bytes: number[] } | { exit: number | null }

export { sessionKey }

// The host refits every terminal after the workspace geometry changed.
export const LAYOUT_EVENT = 'libravion:studio-layout'

export function ConsoleView({
  panel,
  reference,
  onLive,
}: {
  panel: Panel
  reference: Reference
  onLive: (id: number, live: boolean) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const runtime = useRef<string | null>(null)
  const refit = useRef<(() => void) | null>(null)
  const [state, setState] = useState('等待原生确认')
  const [live, setLive] = useState(false)
  const [session, setSession] = useState('')
  const [selection, setSelection] = useState('')
  const [failure, setFailure] = useState('')
  // Refit after the split moved, the view changed or the window was resized.
  useEffect(() => {
    const handler = () => refit.current?.()
    window.addEventListener(LAYOUT_EVENT, handler)
    return () => window.removeEventListener(LAYOUT_EVENT, handler)
  }, [])
  useEffect(() => {
    let cancelled = false
    let done = false
    let chain = Promise.resolve()
    const token = (key: string) =>
      getComputedStyle(document.documentElement)
        .getPropertyValue('--lr-studio-' + key)
        .trim()
    const terminal = new Terminal({
      fontSize: 13,
      fontFamily: 'Menlo, monospace',
      scrollback: 5000,
      theme: { background: token('shell'), foreground: token('text'), cursor: token('cursor') },
      cursorBlink: true,
      allowProposedApi: false,
      allowTransparency: false,
    })
    term.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    const el = surface.current!
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 40 && el.clientHeight > 40) fit.fit()
    })
    const dispatch = (message: object) => {
      const id = runtime.current
      if (!id || done) return
      chain = chain
        .then(() => invoke<void>('console_control', { id, ...message }))
        .catch((e) => {
          if (!done) setFailure(String(e))
        })
    }
    const measure = () => {
      if (el.clientWidth <= 40 || el.clientHeight <= 40) return
      fit.fit()
      dispatch({ resize: [terminal.cols, terminal.rows] })
    }
    refit.current = measure
    // StrictMode replays mount effects. Defer dispatch until the committed mount.
    const timer = setTimeout(() => {
      terminal.open(el)
      observer.observe(el)
      terminal.onData((input) => dispatch({ input }))
      terminal.onResize(({ cols, rows }) => dispatch({ resize: [cols, rows] }))
      terminal.onSelectionChange(() => setSelection(terminal.getSelection()))
      const events = new Channel<Event>()
      events.onmessage = (event) => {
        if (cancelled) return
        if ('bytes' in event) terminal.write(Uint8Array.from(event.bytes))
        else {
          done = true
          if (panel.launch?.login) window.dispatchEvent(new Event('libravion:mac-preference'))
          setLive(false)
          setState(event.exit === null ? '退出状态未知' : '已退出 · ' + event.exit)
          onLive(panel.id, false)
        }
      }
      void invoke<string>('launch_console', { request: panel.launch, events }).then(
        (id) => {
          if (done) return
          if (cancelled) {
            void invoke('console_control', { id, stop: true }).catch(() => {})
            return
          }
          runtime.current = id
          setSession(id)
          setLive(true)
          setState('运行中')
          // The panel only counts as running after the native confirmation.
          onLive(panel.id, true)
          fit.fit()
          dispatch({ resize: [terminal.cols, terminal.rows] })
          terminal.focus()
        },
        (e) => {
          if (cancelled) return
          setState(String(e) === 'cancelled' ? '已取消' : String(e))
          setLive(false)
          onLive(panel.id, false)
        },
      )
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
      observer.disconnect()
      refit.current = null
      const id = runtime.current
      runtime.current = null
      // A closed tab must not leave a confirmed terminal running unattended.
      if (id) void invoke('console_control', { id, stop: true }).catch(() => {})
      terminal.dispose()
    }
    // The session survives view changes, tab reordering and split resizing.
  }, [sessionKey(panel), onLive])
  return (
    <div className="studio-console">
      <div className="studio-row">
        <strong>{panel.title}</strong>
        {panel.launch?.login && <span>请在厂商页面登录，结束后在账户页核对状态。</span>}
        {panel.launch?.tool === 'deepseek-harness' && (
          <span>原生单次任务 · 输入后按回车，再按 Ctrl+D 提交。输出含会话编号。</span>
        )}
        <span role="status">{failure || state}</span>
        {session && <span className="studio-process">进程 {session}</span>}
        <button tabIndex={0} disabled={!selection} onClick={() => reference(panel.title, selection)}>
          引用选区
        </button>
        <button tabIndex={0} disabled={!live} onClick={() => term.current?.focus()}>
          接管
        </button>
        <button
          tabIndex={0}
          disabled={!live}
          onClick={() => {
            if (runtime.current)
              void invoke('console_control', { id: runtime.current, stop: true }).then(
                () => setState((s) => (s === '运行中' ? '正在停止' : s)),
                (e) => setFailure(String(e)),
              )
          }}
        >
          停止
        </button>
      </div>
      <div className="studio-screen" ref={surface} />
    </div>
  )
}
