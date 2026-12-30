import Split from 'split.js'
import { useLayoutEffect, useMemo, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke } from '@tauri-apps/api/core'
import {
  Columns2,
  MessagesSquare,
  SquareTerminal,
  Globe,
  Paperclip,
  Files,
  Cloud,
  Plus,
  X,
} from 'lucide-react'
import { AgentLogo } from '../AgentLogo'
import { productAgentIds } from '../productAgents'
import { AGENT_DISPLAY_NAMES, presentAgentStatus, type AgentCapabilityManifest } from '../agentCapability'
import { AGENT_STATUS_WORDS } from '../agentStatusWords.ts'
import { ConsoleView, LAYOUT_EVENT } from './ConsoleView'
import { Documents } from './Documents'
import { Attachments } from './Attachments'
import { Browser } from './Browser'
import { CloudPanel } from './cloud'
import { closeGuard, layout, movePanel, restorePanels, storePanels, unreferencedFiles, type Mode, type Launch, type Panel, type Tool } from './model'
import { clampReference, clampWidth } from './interactions'
import './studio.css'

type Props = {
  previewOnly?: boolean
  /** The same manifests the composer reads, so both surfaces tell one story. */
  manifests?: readonly AgentCapabilityManifest[] | undefined
  project: number | null
  browserScope?: string | undefined
  browserReply?: string | undefined
  projectName: string | undefined
  append: (text: string) => boolean
  workflow: () => void
  resources: () => void
}
/**
 * A tab that came back from a previous run. The tab list is remembered so the
 * person sees what they were working on, but nothing inside a tab survives:
 * a terminal needs the host to bring the session back and an attachment is a
 * file the user picked. Each restored tab says which of the two it is.
 */
function RestoredPanel({ panel, onRestart, onClose }: {
  panel: Panel
  onRestart: () => void
  onClose: () => void
}) {
  if (panel.kind === 'attachment') {
    const names = panel.fileNames ?? []
    return (
      <div className="studio-page">
        <h3>附件不会跨启动保留</h3>
        <p>
          这个标签上次退出前有 {names.length} 个文件
          {names.length ? '：' + names.join('、') : ''}。文件本身没有被保存，请重新拖入或选择。
        </p>
        <button tabIndex={0} onClick={onClose}>关闭这个标签</button>
      </div>
    )
  }
  const copy = panel.kind === 'terminal'
    ? '这个终端在上次退出时还在运行。恢复旧会话要由原生侧按会话编号重开；现在可以重新启动一个同配置的新终端。'
    : panel.kind === 'web'
      ? '这个网页标签来自上次退出。重新打开会回到同一个地址。'
      : '这个文件标签来自上次退出。重新打开会回到项目目录，文件本身没有被保存。'
  const label = panel.kind === 'terminal' ? '重新启动终端'
    : panel.kind === 'web' ? '重新打开网页' : '重新打开项目目录'
  return (
    <div className="studio-page">
      <h3>待重开</h3>
      <p>{copy}</p>
      <button tabIndex={0} onClick={onRestart}>{label}</button>
      <button tabIndex={0} onClick={onClose}>关闭这个标签</button>
    </div>
  )
}

export default function Studio({
  previewOnly = false,
  manifests,
  project,
  projectName,
  browserScope,
  browserReply,
  append,
  workflow,
  resources,
}: Props) {
  const [prefs, setPrefs] = useState(() => (previewOnly ? { ...layout(), mode: 'chat' as const } : layout()))
  const { mode, width, vertical } = prefs
  const [full, setFull] = useState(false)
  // The tab list survives an application restart; what is inside a tab does not.
  const restored = useMemo<Panel[]>(() => (previewOnly ? [] : restorePanels()), [previewOnly])
  const [panels, setPanels] = useState<Panel[]>(restored)
  const [active, setActive] = useState(restored[0]?.id ?? 0)
  // A restored tab already owns an id, so a new tab must not take it.
  const serial = useRef(restored.reduce((max, panel) => Math.max(max, panel.id), 0))
  const [second, setSecond] = useState(0)
  const [notice, setNotice] = useState('')
  const [live, setLive] = useState<Set<number>>(new Set())
  const [dirty, setDirty] = useState<Set<number>>(new Set())
  // Files that an attachment tab still holds but that never reached the draft.
  const [referenced, setReferenced] = useState<Map<number, Set<string>>>(new Map())
  const [drag, setDrag] = useState(0)
  const [dropAt, setDropAt] = useState(0)
  const [closing, setClosing] = useState<Panel | null>(null)
  // Each view remembers its own selection, so switching a view back and forth
  // never moves the running tab of another view.
  const [memory, setMemory] = useState<Record<Mode, number>>({ chat: 0, split: 0, terminal: 0 })
  const [cloud, setCloud] = useState(false)
  const [dsh, setDsh] = useState('')
  const [ssh, setSsh] = useState('')
  const [useProject, setProject] = useState(true)
  const picker = useRef<HTMLInputElement>(null)
  const directory = useRef<HTMLInputElement>(null)
  const bound = useProject ? project : null
  const panes = useRef<HTMLDivElement>(null)

  const announceLayout = useCallback(() => {
    const send = () => window.dispatchEvent(new Event(LAYOUT_EVENT))
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(send)
    else send()
  }, [])

  const activePanel = panels.find((p) => p.id === active)
  // The terminal view falls back to a terminal tab without moving the
  // selection of the other views.
  const primary =
    mode === 'terminal' && activePanel?.kind !== 'terminal'
      ? (panels.find((p) => p.kind === 'terminal')?.id ?? active)
      : active
  const showSecond = !!second && second !== primary && panels.find((p) => p.id === primary)?.kind === 'terminal'
  // The order of the visible panes in the document decides which one the
  // divider sizes. The split is rebuilt when that order changes.
  const visiblePanes = panels
    .filter((p) => p.id === primary || (showSecond && p.id === second))
    .map((p) => p.id)
    .join(',')

  useLayoutEffect(() => {
    if (mode === 'chat' || !primary || !showSecond || !panes.current) return
    const pair = Array.from(panes.current.querySelectorAll<HTMLElement>('.studio-pane:not([hidden])'))
    if (pair.length !== 2) return
    const key = vertical ? 'libravion.term.vertical' : 'libravion.term.horizontal'
    let ratio = 50
    try {
      const saved = Number(localStorage.getItem(key))
      if (saved >= 15 && saved <= 85) ratio = saved
    } catch {}
    const split = Split(pair, {
      direction: vertical ? 'vertical' : 'horizontal',
      sizes: [ratio, 100 - ratio],
      minSize: 100,
      gutterSize: 7,
      snapOffset: 0,
      onDragEnd: (sizes) => {
        try {
          localStorage.setItem(key, String(sizes[0]))
        } catch {}
        announceLayout()
      },
      gutter: (_, direction) => {
        const el = document.createElement('div')
        el.className = 'studio-divider ' + direction
        el.setAttribute('role', 'separator')
        el.setAttribute('aria-label', '调整终端分屏')
        el.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical')
        el.tabIndex = 0
        el.addEventListener('keydown', (event) => {
          const keys = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
          const sign = keys.indexOf(event.key)
          if (sign < 0) return
          event.preventDefault()
          const current = split.getSizes()[0] ?? 50
          const value = Math.max(15, Math.min(85, current + (sign ? 5 : -5)))
          split.setSizes([value, 100 - value])
          try {
            localStorage.setItem(key, String(value))
          } catch {}
          announceLayout()
        })
        el.addEventListener('dblclick', () => {
          split.setSizes([50, 50])
          try {
            localStorage.setItem(key, '50')
          } catch {}
          announceLayout()
        })
        return el
      },
    })
    announceLayout()
    return () => split.destroy()
  }, [mode, primary, second, vertical, full, visiblePanes, announceLayout])

  const host = document.querySelector('.alpha2-body')
  const track = useCallback((id: number, running: boolean) => {
    setLive((prev) => {
      if (prev.has(id) === running) return prev
      const next = new Set(prev)
      if (running) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const markReferenced = useCallback((id: number, name: string) => {
    setReferenced((prev) => {
      const next = new Map(prev)
      const files = new Set(next.get(id) ?? [])
      files.add(name)
      next.set(id, files)
      return next
    })
  }, [])
  // An attachment that was never quoted into the draft is work the tab holds
  // and nobody else can see. Closing the tab would drop it without a word.
  const unreferenced = (p: Panel) => unreferencedFiles(p, referenced.get(p.id)).length
  const markDirty = useCallback((id: number, active: boolean) => {
    setDirty((prev) => {
      if (prev.has(id) === active) return prev
      const next = new Set(prev)
      if (active) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  useEffect(() => {
    if (previewOnly) return
    try {
      localStorage.setItem('libravion.studio', JSON.stringify(prefs))
    } catch {}
  }, [prefs, previewOnly])
  useEffect(() => {
    if (previewOnly) return
    storePanels(panels)
  }, [panels, previewOnly])
  // A narrow window must not leave a workspace that is wider than the window.
  useEffect(() => {
    const onResize = () => {
      setPrefs((p) => ({ ...p, width: clampWidth(p.width, window.innerWidth) }))
      announceLayout()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [announceLayout])
  const switchView = (value: Mode, target?: number) => {
    setFull(false)
    setPrefs((p) => ({ ...p, mode: value }))
    const next = { ...memory, [mode]: active }
    let id = target ?? next[value]
    if (value === 'terminal') {
      const candidate = panels.find((x) => x.id === id)
      if (!candidate || candidate.kind !== 'terminal') {
        const first = panels.find((x) => x.kind === 'terminal')
        if (first) id = first.id
      }
    }
    next[value] = id
    setMemory(next)
    if (id) setActive(id)
  }
  const select = (id: number) => {
    setActive(id)
    setMemory((m) => ({ ...m, [mode]: id }))
  }
  const open = (panel: Omit<Panel, 'id'>) => {
    const id = ++serial.current
    setPanels((prev) => [...prev, { ...panel, id }])
    setNotice('')
    if (mode === 'chat' || panel.kind !== 'terminal') switchView('split', id)
    else select(id)
  }
  const launch = (title: string, options: Launch) =>
    open({ title, kind: 'terminal', project: options.project, launch: options })
  const run = (title: string, tool: Tool, extra: Partial<Launch> = {}) =>
    launch(title, { tool, project: bound, ...extra })
  const home = (remote = false) => {
    setNotice('')
    setSecond(0)
    setCloud(remote)
    setMemory((m) => ({ ...m, [mode]: 0, split: 0 }))
    setActive(0)
    setPrefs((p) => (p.mode === 'chat' ? { ...p, mode: 'split' } : p))
  }
  useEffect(() => {
    if (previewOnly) return
    function requestLogin(e: Event) {
      const value = (e as CustomEvent).detail
      const isolatedLogin = value?.isolatedLogin === true && value?.agent === 'minimax-code'
      const agent = isolatedLogin ? value.agent : value
      if (!productAgentIds.includes(agent) || agent === 'deepseek-harness') return
      const title = AGENT_DISPLAY_NAMES[agent as keyof typeof AGENT_DISPLAY_NAMES]
      launch(title + (isolatedLogin ? ' · 隔离登录' : ' · 登录'), { tool: agent, login: true, isolatedLogin, project: null })
      switchView('split')
    }
    window.addEventListener('libravion:login-cli', requestLogin)
    return () => window.removeEventListener('libravion:login-cli', requestLogin)
  })
  const attach = useCallback(
    (input: FileList) => {
      const files = Array.from(input).filter(
        (f) =>
          (!previewOnly || !f.webkitRelativePath) &&
          !(f.webkitRelativePath || f.name).split('/').some((n) => n.startsWith('.') || n === 'node_modules'),
      )
      if (!files.length || files.length > 500) {
        setPrefs((s) => ({ ...s, mode: 'split' }))
        setNotice('请选取 1 至 500 个非隐藏文件')
        return
      }
      const panel: Panel = {
        kind: 'attachment',
        id: ++serial.current,
        title: files.length === 1 ? files[0]!.name : files.length + ' 个附件',
        project: bound,
        files,
      }
      setPanels((prev) => [...prev, panel])
      setNotice('')
      setSecond(0)
      setFull(false)
      setPrefs((p) => ({ ...p, mode: 'split' }))
      setMemory((m) => ({ ...m, split: panel.id }))
      setActive(panel.id)
    },
    [bound, previewOnly],
  )
  useEffect(() => {
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length || (e.target as Element)?.closest?.('.studio-console')) return
      e.preventDefault()
      attach(e.dataTransfer.files)
    }
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const paste = (e: ClipboardEvent) => {
      if (
        e.clipboardData?.files.length &&
        (e.target as Element)?.closest?.('.alpha2-composer, .pending-composer')
      ) {
        e.preventDefault()
        attach(e.clipboardData.files)
      }
    }
    const chat = () => switchView('chat')
    window.addEventListener('drop', drop)
    window.addEventListener('dragover', over)
    window.addEventListener('paste', paste)
    window.addEventListener('libravion:show-chat', chat)
    return () => {
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragover', over)
      window.removeEventListener('paste', paste)
      window.removeEventListener('libravion:show-chat', chat)
    }
  }, [attach])
  const reference = (title: string, text: string) => {
    const prepared = clampReference(title, text)
    if (!append(prepared.text)) {
      setNotice('请先打开可输入的会话，并确保引用与草稿合计不超过 10,000 字。')
      return
    }
    setNotice(
      prepared.dropped
        ? '已加入草稿（已截断 ' + prepared.dropped.toLocaleString('zh-CN') + ' 字），请检查后发送'
        : '已加入草稿，请检查后发送',
    )
    switchView('split')
  }
  function close(p: Panel) {
    const guard = closeGuard(p, {
      live: live.has(p.id),
      dirty: dirty.has(p.id),
      referenced: referenced.get(p.id),
    })
    if (guard === 'live') {
      setNotice(p.kind === 'terminal' ? '请先停止终端，待退出后再关闭' : '请先保存文件或完成当前操作')
      return
    }
    if (guard === 'dirty' || guard === 'unreferenced') {
      // Unsaved work is only dropped after an explicit answer.
      setClosing(p)
      return
    }
    if (p.kind === 'web')
      void invoke('browser_control', { id: p.id, action: 'close' }).catch((e) => setNotice(String(e)))
    setPanels((prev) => prev.filter((x) => x !== p))
    setReferenced((prev) => {
      if (!prev.has(p.id)) return prev
      const next = new Map(prev)
      next.delete(p.id)
      return next
    })
    if (second === p.id) setSecond(0)
    if (active === p.id) setActive(0)
  }
  const split = (vert: boolean) => {
    const other = panels.find((p) => p.kind === 'terminal' && p.id !== active)
    if (!other) {
      setNotice('先打开两个终端，再选择分屏方向。')
      return
    }
    setSecond(other.id)
    setPrefs((p) => ({ ...p, vertical: vert }))
  }
  const browse = (url?: string) =>
    open({ kind: 'web', title: '浏览器', project: null, ...(url ? { url } : {}) })
  const views = [
    ['chat', '对话', MessagesSquare],
    ['split', '分屏', Columns2],
    ['terminal', '终端', SquareTerminal],
  ] as const
  const buttons = (opts: [Tool, string][], shared: Partial<Launch> = {}) =>
    opts.map(([tool, title]) => (
      <button tabIndex={0} key={tool} onClick={() => run(title, tool, shared)}>
        {title}
      </button>
    ))
  const launcher = (
    <div className="studio-page">
      <div className="studio-row">
        <button tabIndex={0} aria-pressed={!cloud} onClick={() => setCloud(false)}>
          本机与 Agent
        </button>
        <button tabIndex={0} aria-pressed={cloud} onClick={() => setCloud(true)}>
          云端与 GitHub
        </button>
      </div>
      {!cloud ? (
        <>
          <h3>原生终端</h3>
          <p>使用各客户端已有的本机身份和权限。请在原生界面核对账户、模型和计费，确认后再提交。</p>
          <p>这里启动的是各客户端的本机命令行；输入框旁的 Agent 选择器决定的是跟谁说话，是两件事。</p>
          {project ? (
            <label>
              <input type="checkbox" checked={useProject} onChange={(e) => setProject(e.target.checked)} />
              使用项目目录 · {projectName}
            </label>
          ) : (
            <p>独立会话使用临时目录，退出后清除。需要保留文件时请先打开项目。</p>
          )}
          <div className="studio-agents">
            {productAgentIds.map((id) => {
              const manifest = manifests?.find(item => item.agentId === id)
              const status = manifest ? presentAgentStatus(manifest) : null
              // A gate the host closed keeps the command line closed too.
              const blocked = status?.tone === 'is-blocked'
              const runtime = id === 'grok-build' ? 'Cursor 运行时' : 'CLI'
              const note = status && status.label !== AGENT_STATUS_WORDS.chatReady
                ? runtime + ' · ' + status.label
                : runtime
              return (
                <button tabIndex={0} key={id} disabled={blocked}
                  title={blocked ? status?.reason ?? undefined : undefined}
                  onClick={() => run(AGENT_DISPLAY_NAMES[id], id)}>
                  <AgentLogo id={id} />
                  {AGENT_DISPLAY_NAMES[id]}
                  <small>{note}</small>
                </button>
              )
            })}
            <button tabIndex={0} onClick={() => run('Shell', 'shell')}>
              <SquareTerminal size={18} />
              系统终端
            </button>
          </div>
          <div className="studio-row">
            {buttons(
              [
                ['codex', '恢复 Codex'],
                ['minimax-code', '恢复 MiniMax'],
                ['antigravity', '继续 Antigravity'],
                ['grok-build', '恢复 Grok 运行时'],
              ],
              { resume: true },
            )}
          </div>
          <div className="studio-row">
            <input
              value={dsh}
              aria-label="DeepSeek 会话编号"
              placeholder="DeepSeek 会话编号"
              onChange={(e) => setDsh(e.target.value)}
            />
            <button
              tabIndex={0}
              disabled={!dsh}
              onClick={() => run('DeepSeek Harness', 'deepseek-harness', { target: dsh })}
            >
              继续 DeepSeek
            </button>
          </div>
          <h3>项目与工具</h3>
          <div className="studio-row">
            <button
              tabIndex={0}
              onClick={() => {
                switchView('chat')
                resources()
              }}
            >
              Skill 与 MCP
            </button>
            {buttons([
              ['mcp', 'Antigravity MCP'],
              ['plugins', '插件'],
              ['conversations', '原生会话记录'],
            ])}
          </div>
          {project && (
            <div className="studio-row">
              {buttons(
                [
                  ['branches', '分支与提交'],
                  ['changes', '工作区差异'],
                  ['worktrees', 'Worktree'],
                ],
                { project },
              )}
            </div>
          )}
          <div className="studio-row">
            <input
              placeholder="SSH 主机别名"
              aria-label="SSH 主机"
              value={ssh}
              onChange={(e) => setSsh(e.target.value)}
            />
            <button
              tabIndex={0}
              disabled={!ssh}
              onClick={() => run('SSH', 'ssh', { target: ssh, project: null })}
            >
              连接 SSH
            </button>
          </div>
        </>
      ) : (
        <CloudPanel project={bound} launch={launch} reference={reference} />
      )}
    </div>
  )
  return (
    <>
      <nav className="studio-nav" aria-label="工作视角">
        {views
          .filter(([value]) => !previewOnly || value !== 'terminal')
          .map(([value, label, Icon]) => (
            <button tabIndex={0} key={value} aria-pressed={mode === value} onClick={() => switchView(value)}>
              <Icon size={15} />
              {label}
            </button>
          ))}
        <i />
        {!previewOnly && (
          <>
            <button tabIndex={0} onClick={() => home(true)}>
              <Cloud size={15} />
              云端
            </button>
            <button tabIndex={0} onClick={() => browse()}>
              <Globe size={15} />
              浏览器
            </button>
            <button tabIndex={0} onClick={() => open({ kind: 'file', title: '文件', project })}>
              <Files size={15} />
              文件
            </button>
          </>
        )}
        <button tabIndex={0} onClick={() => picker.current?.click()}>
          <Paperclip size={15} />
          附件
        </button>
        {!previewOnly && (
          <>
            <button tabIndex={0} onClick={() => directory.current?.click()}>
              文件夹
            </button>
            <button
              tabIndex={0}
              onClick={() => {
                switchView('chat')
                workflow()
              }}
              disabled={!project}
              title="打开当前项目的工作流"
            >
              工作流
            </button>
          </>
        )}
        <input
          ref={picker}
          hidden
          multiple
          type="file"
          onChange={(e) => {
            if (e.target.files?.length) attach(e.target.files)
            e.target.value = ''
          }}
        />
        <input
          ref={(e) => {
            directory.current = e
            if (!previewOnly) e?.setAttribute('webkitdirectory', '')
          }}
          hidden
          multiple
          type="file"
          onChange={(e) => {
            if (e.target.files?.length) attach(e.target.files)
            e.target.value = ''
          }}
        />
      </nav>
      {host &&
        createPortal(
          <aside
            aria-label="工作空间"
            hidden={mode === 'chat'}
            className={'studio ' + (full || mode === 'terminal' ? 'wide' : '')}
            style={{ width }}
          >
            <div
              role="separator"
              aria-label="调整工作空间宽度"
              aria-orientation="vertical"
              tabIndex={0}
              className="studio-grab"
              onKeyDown={(e) => {
                if (['ArrowLeft', 'ArrowRight'].includes(e.key))
                  setPrefs((s) => ({
                    ...s,
                    width: clampWidth(s.width + (e.key === 'ArrowLeft' ? 24 : -24), window.innerWidth),
                  }))
              }}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  const right = host.getBoundingClientRect().right
                  setPrefs((s) => ({
                    ...s,
                    width: clampWidth(right - e.clientX, window.innerWidth),
                  }))
                }
              }}
            />
            <div className="studio-tabs">
              <button tabIndex={0} onClick={() => home()} aria-label="新建工作标签" aria-pressed={!active}>
                <Plus size={16} />
                新建
              </button>
              {panels.map((p) => (
                <div
                  key={p.id}
                  className={
                    'studio-tab' +
                    (drag === p.id ? ' dragging' : '') +
                    (dropAt === p.id && drag && drag !== p.id ? ' drop' : '')
                  }
                  draggable
                  title="拖动调整顺序，或按 Alt + 左右方向键移动"
                  onDragStart={(e) => {
                    setDrag(p.id)
                    e.dataTransfer.setData('text/plain', String(p.id))
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragEnd={() => {
                    setDrag(0)
                    setDropAt(0)
                  }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dropAt !== p.id) setDropAt(p.id)
                  }}
                  onDragLeave={() => {
                    if (dropAt === p.id) setDropAt(0)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const raw = e.dataTransfer.getData('text/plain')
                    const from = raw ? Number(raw) : drag
                    setPanels((prev) => movePanel(prev, from, p.id))
                    setDrag(0)
                    setDropAt(0)
                  }}
                >
                  <button
                    tabIndex={0}
                    aria-pressed={p.id === active}
                    title={p.restored ? '待重开 · ' + p.title : p.title}
                    onClick={() => {
                      select(p.id)
                      if (second === p.id)
                        setSecond(panels.find((t) => t.id === active)?.kind === 'terminal' ? active : 0)
                    }}
                    onKeyDown={(e) => {
                      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                      e.preventDefault()
                      const index = panels.findIndex((x) => x.id === p.id)
                      const neighbour = panels[index + (e.key === 'ArrowLeft' ? -1 : 1)]
                      if (neighbour) setPanels((prev) => movePanel(prev, p.id, neighbour.id))
                    }}
                  >
                    {live.has(p.id) ? '• ' : ''}
                    {dirty.has(p.id) ? '✎ ' : ''}
                    {unreferenced(p) > 0 ? '⇡ ' : ''}
                    {p.restored ? '↻ ' : ''}
                    {p.title}
                  </button>
                  <button tabIndex={0} aria-label={'关闭 ' + p.title} onClick={() => close(p)}>
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
            <div className="studio-row studio-options">
              {panels.find((p) => p.id === active)?.kind === 'terminal' && (
                <>
                  <button tabIndex={0} onClick={() => split(false)}>
                    左右分屏
                  </button>
                  <button tabIndex={0} onClick={() => split(true)}>
                    上下分屏
                  </button>
                  {!!second && (
                    <button tabIndex={0} onClick={() => setSecond(0)}>
                      单屏
                    </button>
                  )}
                </>
              )}
              {mode !== 'terminal' && (
                <button tabIndex={0} onClick={() => setFull(!full)}>
                  {full ? '还原' : '全屏'}
                </button>
              )}
              <button tabIndex={0} onClick={() => switchView('chat')}>
                收起
              </button>
            </div>
            {notice && (
              <button tabIndex={0} className="studio-notice" role="status" onClick={() => setNotice('')}>
                {notice}
              </button>
            )}
            {closing && (
              <div className="studio-confirm" role="alertdialog" aria-label="确认关闭标签">
                <span>
                  {closing.kind === 'attachment' && unreferenced(closing) > 0
                    ? `「${closing.title}」里还有 ${unreferenced(closing)} 个附件没有加入对话，关闭会丢失它们。`
                    : `「${closing.title}」有未保存的修改，关闭会丢失这些修改。`}
                </span>
                <button
                  tabIndex={0}
                  onClick={() => {
                    const target = closing
                    setClosing(null)
                    setPanels((prev) => prev.filter((x) => x !== target))
                    setReferenced((prev) => {
                      if (!prev.has(target.id)) return prev
                      const next = new Map(prev)
                      next.delete(target.id)
                      return next
                    })
                    if (second === target.id) setSecond(0)
                    if (active === target.id) setActive(0)
                  }}
                >
                  放弃并关闭
                </button>
                <button tabIndex={0} onClick={() => setClosing(null)}>
                  {closing.kind === 'attachment' ? '继续查看' : '继续编辑'}
                </button>
              </div>
            )}
            <div ref={panes} className={'studio-panes' + (vertical ? ' vertical' : '')}>
              {!primary &&
                (previewOnly ? (
                  <div className="studio-page">
                    <h3>本地附件预览</h3>
                    <p>
                      拖入文件、在输入框中粘贴截图或选择附件。可预览图片、文本、PDF 文本层、DOCX
                      正文和表格，并将摘录加入草稿。
                    </p>
                    <button tabIndex={0} onClick={() => picker.current?.click()}>
                      选择文件
                    </button>
                    <p>只读映像中不会启动终端、连接账户或访问项目目录。</p>
                  </div>
                ) : (
                  launcher
                ))}
              {panels.map((p) => (
                <section
                  className="studio-pane"
                  key={p.id}
                  hidden={p.id !== primary && !(showSecond && p.id === second)}
                >
                  {p.restored ? (
                    <RestoredPanel panel={p}
                      onRestart={() => setPanels((prev) =>
                        prev.map((item) => item.id === p.id ? { ...item, restored: false } : item))}
                      onClose={() => close(p)} />
                  ) : p.kind === 'terminal' ? (
                    <ConsoleView panel={p} reference={reference} onLive={track} />
                  ) : p.kind === 'web' ? (
                    <Browser panel={p} reference={reference} scope={browserScope} reply={browserReply} />
                  ) : p.kind === 'file' ? (
                    <Documents panel={p} reference={reference} dirty={markDirty} />
                  ) : (
                    <Attachments panel={p} reference={reference}
                      onReferenced={(name) => markReferenced(p.id, name)}
                      {...(previewOnly ? {} : { launch })} />
                  )}
                </section>
              ))}
            </div>
          </aside>,
          host,
        )}
    </>
  )
}
