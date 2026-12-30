import Split from 'split.js'
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from 'react'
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
import { AGENT_DISPLAY_NAMES } from '../agentCapability'
import { ConsoleView } from './ConsoleView'
import { Documents } from './Documents'
import { Attachments } from './Attachments'
import { Browser } from './Browser'
import { layout, movePanel, quote, type Mode, type Launch, type Panel, type Tool } from './model'
import './studio.css'

let serial = 0
type Props = {
  previewOnly?: boolean
  project: number | null
  projectName: string | undefined
  append: (text: string) => boolean
  workflow: () => void
  resources: () => void
}
export default function Studio({
  previewOnly = false,
  project,
  projectName,
  append,
  workflow,
  resources,
}: Props) {
  const [prefs, setPrefs] = useState(() => (previewOnly ? { ...layout(), mode: 'chat' as const } : layout()))
  const { mode, width, vertical } = prefs
  const [full, setFull] = useState(false)
  const [panels, setPanels] = useState<Panel[]>([])
  const [active, setActive] = useState(0)
  const [second, setSecond] = useState(0)
  const [notice, setNotice] = useState('')
  const [live, setLive] = useState<Set<number>>(new Set())
  const [cloud, setCloud] = useState(false)
  const [repo, setRepo] = useState(() => {
    try {
      return localStorage.getItem('libravion.github.lastRepo') ?? ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    if (/^[\w.-]+\/[\w.-]+$/.test(repo))
      try {
        localStorage.setItem('libravion.github.lastRepo', repo)
      } catch {}
  }, [repo])
  const [branch, setBranch] = useState('main')
  const [task, setTask] = useState('')
  const [space, setSpace] = useState('')
  const [remote, setRemote] = useState('')
  const [env, setEnv] = useState('')
  const [dsh, setDsh] = useState('')
  const [ssh, setSsh] = useState('')
  const [useProject, setProject] = useState(true)
  const picker = useRef<HTMLInputElement>(null)
  const directory = useRef<HTMLInputElement>(null)
  const drag = useRef(0)
  const bound = useProject ? project : null
  const panes = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (mode === 'chat' || !active || !second || !panes.current) return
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
        })
        return el
      },
    })
    return () => split.destroy()
  }, [mode, active, second, panels, vertical, full])
  const host = document.querySelector('.alpha2-body')
  const track = useCallback(
    (id: number, running: boolean) =>
      setLive((prev) => {
        if (prev.has(id) === running) return prev
        const next = new Set(prev)
        if (running) next.add(id)
        else next.delete(id)
        return next
      }),
    [],
  )
  useEffect(() => {
    if (previewOnly) return
    try {
      localStorage.setItem('libravion.studio', JSON.stringify(prefs))
    } catch {}
  }, [prefs, previewOnly])
  const switchView = (value: Mode) => {
    setFull(false)
    setPrefs((p) => ({ ...p, mode: value }))
    if (value === 'terminal' && panels.find((x) => x.id === active)?.kind !== 'terminal') {
      setActive(panels.find((x) => x.kind === 'terminal')?.id ?? 0)
      setCloud(false)
    }
  }
  const open = (panel: Omit<Panel, 'id'>) => {
    const id = ++serial
    if (panel.kind === 'terminal') track(id, true)
    setPanels((prev) => [...prev, { ...panel, id }])
    setActive(id)
    setNotice('')
    if (mode === 'chat' || panel.kind !== 'terminal') switchView('split')
  }
  const launch = (title: string, options: Launch) =>
    open({ title, kind: 'terminal', project: options.project, launch: options })
  const run = (title: string, tool: Tool, extra: Partial<Launch> = {}) =>
    launch(title, { tool, project: bound, ...extra })
  const home = (remote = false) => {
    setActive(0)
    setNotice('')
    setSecond(0)
    setCloud(remote)
    if (mode === 'chat') switchView('split')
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
        id: ++serial,
        title: files.length === 1 ? files[0]!.name : files.length + ' 个附件',
        project: bound,
        files,
      }
      setPanels((prev) => [...prev, panel])
      setActive(panel.id)
      setSecond(0)
      setFull(false)
      setPrefs((p) => ({ ...p, mode: 'split' }))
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
    if (!append(quote(title, text))) {
      setNotice('请先打开可输入的会话，并确保引用与草稿合计不超过 10,000 字。')
      return
    }
    setNotice('已加入草稿，请检查后发送')
    switchView('split')
  }
  function close(p: Panel) {
    if (live.has(p.id)) {
      setNotice(p.kind === 'terminal' ? '请先停止终端，待退出后再关闭' : '请先保存文件或完成当前操作')
      return
    }
    if (p.kind === 'web')
      void invoke('browser_control', { id: p.id, action: 'close' }).catch((e) => setNotice(String(e)))
    setPanels((prev) => prev.filter((x) => x !== p))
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
          {project ? (
            <label>
              <input type="checkbox" checked={useProject} onChange={(e) => setProject(e.target.checked)} />
              使用项目目录 · {projectName}
            </label>
          ) : (
            <p>独立会话使用临时目录，退出后清除。需要保留文件时请先打开项目。</p>
          )}
          <div className="studio-agents">
            {productAgentIds.map((id) => (
              <button tabIndex={0} key={id} onClick={() => run(AGENT_DISPLAY_NAMES[id], id)}>
                <AgentLogo id={id} />
                {AGENT_DISPLAY_NAMES[id]}
                <small>{id === 'grok-build' ? 'Cursor 运行时' : 'CLI'}</small>
              </button>
            ))}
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
        <>
          <h3>云端会话</h3>
          <p>通过官方 CLI 选择工作环境并提交。后台执行和恢复取决于供应商回执。此处不会自动重发。</p>
          <div className="studio-row">
            <input
              value={env}
              onChange={(e) => setEnv(e.target.value)}
              placeholder="已保存的环境 ID（可选）"
              aria-label="Codex Cloud 环境"
            />
            <button
              tabIndex={0}
              onClick={() => run('Codex Cloud', 'codex-cloud', { target: env, project: null })}
            >
              Codex Cloud
            </button>
          </div>
          <div className="studio-row">
            <input
              value={remote}
              onChange={(e) => setRemote(e.target.value)}
              placeholder="远程项目 ID（可选）"
              aria-label="Antigravity 项目"
            />
            <button
              tabIndex={0}
              onClick={() => run('Antigravity Remote', 'remote', { target: remote, project: null })}
            >
              Antigravity Remote
            </button>
          </div>
          <div className="studio-row">
            <input
              placeholder="已有 Codespace 名称"
              aria-label="Codespace 名称"
              value={space}
              onChange={(e) => setSpace(e.target.value)}
            />
            <button
              tabIndex={0}
              disabled={!space}
              onClick={() => run('Codespaces', 'codespace', { target: space, project: null })}
            >
              连接 Codespace…
            </button>
          </div>
          <p>连接可能唤醒已停止的实例并消耗额度，请先确认费用。</p>
          <h3>GitHub</h3>
          <div className="studio-row">
            <input
              placeholder="owner/repository"
              aria-label="GitHub 仓库"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            />
            <button
              tabIndex={0}
              disabled={!/^[\w.-]+\/[\w.-]+$/.test(repo)}
              onClick={() => browse('https://github.com/' + repo)}
            >
              前往仓库
            </button>
          </div>
          <div className="studio-row">
            {buttons(
              [
                ['pr', 'PR'],
                ['issues', 'Issue'],
                ['runs', '后台任务与 CI'],
              ],
              { repo, project: null },
            )}
          </div>
          <div className="studio-row">
            <input aria-label="GitHub 分支" value={branch} onChange={(e) => setBranch(e.target.value)} />
            <input
              placeholder="工作流文件或运行编号"
              aria-label="工作流或编号"
              value={task}
              onChange={(e) => setTask(e.target.value)}
            />
          </div>
          <div className="studio-row">
            <button
              tabIndex={0}
              disabled={!repo || (!task.endsWith('.yml') && !task.endsWith('.yaml'))}
              onClick={() => run('提交 Actions', 'workflow', { repo, branch, target: task, project: null })}
            >
              提交工作流…
            </button>
            <button
              tabIndex={0}
              disabled={!repo || !/^\d+$/.test(task)}
              onClick={() => run('运行日志', 'log', { repo, target: task, project: null })}
            >
              查看日志
            </button>
          </div>
          <p>
            仅提交已有的手动工作流，可能消耗 GitHub 额度。重新打开后可用仓库名查询任务，再按运行编号读取日志。
          </p>
        </>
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
                    width: Math.min(1400, Math.max(320, s.width + (e.key === 'ArrowLeft' ? 24 : -24))),
                  }))
              }}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  const right = host.getBoundingClientRect().right
                  setPrefs((s) => ({
                    ...s,
                    width: Math.max(320, Math.min(1400, Math.round(right - e.clientX))),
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
                  draggable
                  onDragStart={(e) => {
                    drag.current = p.id
                    e.dataTransfer.setData('text/plain', String(p.id))
                  }}
                  onDragEnd={() => {
                    drag.current = 0
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    const from = drag.current
                    setPanels((prev) => movePanel(prev, from, p.id))
                  }}
                >
                  <button
                    tabIndex={0}
                    aria-pressed={p.id === active}
                    onClick={() => {
                      setActive(p.id)
                      if (second === p.id)
                        setSecond(panels.find((t) => t.id === active)?.kind === 'terminal' ? active : 0)
                    }}
                  >
                    {live.has(p.id) ? '• ' : ''}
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
            <div ref={panes} className={'studio-panes' + (vertical ? ' vertical' : '')}>
              {!active &&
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
                  hidden={
                    p.id !== active &&
                    !(p.id === second && panels.find((t) => t.id === active)?.kind === 'terminal')
                  }
                >
                  {p.kind === 'terminal' ? (
                    <ConsoleView panel={p} reference={reference} onLive={track} />
                  ) : p.kind === 'web' ? (
                    <Browser panel={p} reference={reference} />
                  ) : p.kind === 'file' ? (
                    <Documents panel={p} reference={reference} dirty={track} />
                  ) : (
                    <Attachments panel={p} reference={reference} {...(previewOnly ? {} : { launch })} />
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
