import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Bell, Cpu, Folder, House, LayoutGrid, Moon, PanelLeft, Plus, Search, Sun, X } from 'lucide-react'
import darkMark from '../../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../../docs/assets/brand/libravion-mark-light.svg'
import { ControlCenter } from '../../src/ControlCenter'
import { Sidebar } from '../../src/Sidebar'
import { Workspace, type Panel } from '../../src/Workspace'
import { Dialog, Compute, Mark, Environment, Mode, Sessions } from '../../src/parts'
import type { Preset, Session, WorkbenchProvider } from '../../src/workbench'

const titles = {
  search: '搜索会话与项目', library: '会话库', settings: '设置', projects: '项目容器',
  configure: '新建独立会话', compute: '算力状态', decisions: '待处理事项', agents: 'Agent Center',
}
function initialTheme() {
  try { return localStorage.getItem('libravion.theme') === 'light' }
  catch { return false }
}

export function App({ provider }: { provider: WorkbenchProvider }) {
  const [data, setData] = useState(() => provider.read())
  const [light, setLight] = useState(initialTheme)
  const [control, setControl] = useState(false)
  const [hidden, setHidden] = useState(() => window.innerWidth <= 1440)
  const [modal, setModal] = useState<Panel | null>(null)
  const [query, setQuery] = useState('')
  const [preset, setPreset] = useState(data.presets[0]!)
  const [project, setProject] = useState('')
  const [tabs, setTabs] = useState(() => data.sessions.slice(0,4).map(s => s.id))
  const [active, setActive] = useState(0)
  const [drafts, setDrafts] = useState<Record<number,string>>({})
  const scroller = useRef<HTMLElement>(null)
  const selected = data.sessions.find(s => s.id === active)
  const topic = drafts[0] ?? ''
  const edit = (key: number, text: string) => setDrafts(prev => ({ ...prev, [key]: text }))
  const theme = light ? '切换至深色主题' : '切换至浅色主题'
  const contains = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase())
  const visible = data.sessions.filter(s => contains([s.title, s.project, s.preset.name].join(' ')))
  const tabSessions = tabs.flatMap(id => data.sessions.filter(s => s.id === id))

  function panel(name: Panel) { setQuery(''); setModal(name) }
  function showView(next: boolean) {
    setControl(next)
    if (window.innerWidth <= 960) setHidden(true)
  }
  function configure(p: Preset) { setPreset(p); panel('configure') }
  function pickProject(name: string) { setProject(name); panel('configure') }
  function open(session: Session) {
    setTabs(prev => prev.includes(session.id) ? prev : [...prev, session.id])
    setActive(session.id)
    setModal(null)
    showView(false)
  }
  function launch() {
    const session = provider.start(preset, project, topic)
    setData(provider.read())
    edit(0, '')
    setProject('')
    open(session)
  }
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    try { localStorage.setItem('libravion.theme', light ? 'light' : 'dark') } catch { /* Session only. */ }
  }, [light])
  useEffect(() => {
    document.title = 'Libravion · ' + (control ? 'Control Center' : 'Workspace')
    scroller.current?.scrollTo(0, 0)
  }, [control, active])
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (modal || !(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return
      const key = event.key.toLowerCase()
      if (event.shiftKey && key === 'm') showView(!control)
      else if (key === 'k') panel('search')
      else if (key === 'n') panel('configure')
      else if (key === ',') panel('settings')
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [control, modal])

  return <div className={'app' + (hidden ? ' collapsed' : '')}>
    <header>
      <div className="brand"><img alt="" src={light ? lightMark : darkMark} />Libravion<code>v0.2</code></div>
      <button className="icon" aria-label="切换侧栏" aria-expanded={!hidden} onClick={() => setHidden(!hidden)}><PanelLeft /></button>
      <nav className="switch" aria-label="工作模式">
        <button aria-pressed={!control} onClick={() => showView(false)}><House />Workspace</button>
        <button aria-pressed={control} onClick={() => showView(true)}><LayoutGrid />Control Center</button>
      </nav>
      <button className="global-search" aria-label="搜索" onClick={() => panel('search')}>
        <Search /><span>搜索会话、项目…</span><kbd>Ctrl+K</kbd></button>
      <button className="notice" onClick={() => panel('decisions')}><Bell />{data.decisions.length} 待处理<i /></button>
      <button className="notice" onClick={() => panel('compute')}><Cpu />算力 · Codex 低</button>
      <button className="icon" aria-label={theme} title={theme} onClick={() => setLight(!light)}>{light ? <Moon /> : <Sun />}</button>
    </header>
    {!hidden && <>
      <button className="scrim" aria-label="收起侧栏" onClick={() => setHidden(true)} />
      <Sidebar {...{data, control, panel, open, pickProject}} home={!selected}
        showHome={() => { setActive(0); showView(control) }} toggleView={() => showView(!control)}
        configure={() => configure(preset)} />
    </>}
    <div className="body">
      {!control && <nav className="tabs" aria-label="会话标签">
        <button className={!selected ? 'active' : ''} onClick={() => setActive(0)}><House />工作台</button>
        {tabSessions.map(s => <div key={s.id} className={active === s.id ? 'active' : ''}>
          <button onClick={() => open(s)} title={s.title}><Mark preset={s.preset} /><span>{s.title}</span></button>
          <button aria-label={'关闭标签 ' + s.title} onClick={() => {
            setTabs(prev => prev.filter(id => id !== s.id))
            if (active === s.id) setActive(0)
          }}><X size={12} /></button>
        </div>)}
        <button aria-label="新增标签" onClick={() => configure(preset)}><Plus /></button>
        <small>独立会话 · 单标签单 Agent</small>
      </nav>}
      <main ref={scroller}>
        {control ? <ControlCenter {...{data, panel}} /> : selected ?
          <section className="conversation">
            <div className="tags"><Mark preset={selected.preset} /><strong>{selected.preset.name}</strong>
              <Environment preset={selected.preset} /><Mode preset={selected.preset} /></div>
            <h1>{selected.title}</h1>
            <p>{selected.project || '未关联项目'} · 仅模拟会话，不向外部发送内容，不执行命令。</p>
            <div className="history" aria-live="polite">
              {selected.messages.map((message, i) => <article key={i} className="panel">
                <small>你 · 模拟输入</small><p>{message}</p>
              </article>)}
            </div>
            <form onSubmit={e => {
              e.preventDefault()
              provider.append(active, drafts[active]!)
              setData(provider.read())
              edit(active,'')
            }}>
              <input aria-label="会话草稿" placeholder="输入模拟消息…" value={drafts[active] ?? ''}
                onChange={e => edit(active, e.target.value)} />
              <button className="primary" disabled={!drafts[active]?.trim()}>记录消息<ArrowRight /></button>
            </form>
          </section> :
          <Workspace {...{data, preset, project, setPreset, setProject, configure, open, launch, panel}}
            text={topic} edit={value => edit(0, value)} />}
      </main>
    </div>
    <footer><strong className="badge warning">MOCK DATA · v0.2</strong>
      <span>{control ? 'Control Center' : 'Workspace'} · 共享模拟数据</span>
      <span>打开 {tabs.length} 个独立会话</span><span>Ctrl+Shift+M 切换模式</span>
    </footer>
    {modal && <Dialog title={titles[modal]} close={() => setModal(null)}>
      {modal === 'settings' && <button className="outline" onClick={() => setLight(!light)}>{theme}</button>}
      {modal === 'configure' && <>
        <label>Agent 与运行环境<select value={preset.code} onChange={e => setPreset(data.presets.find(p => p.code === e.target.value)!)}>
          {data.presets.map(p => <option key={p.code} value={p.code}>{p.name} · {p.env} · {p.mode}</option>)}
        </select></label>
        <label>项目（可选）<select value={project} onChange={e => setProject(e.target.value)}>
          <option value="">不关联项目</option>{data.projects.map(p => <option key={p.name}>{p.name}</option>)}
        </select></label>
        <label>会话目标<textarea value={topic} onChange={e => edit(0,e.target.value)} placeholder="输入目标，或直接启动空白会话" /></label>
        <button className="primary" onClick={launch}>启动模拟会话<ArrowRight /></button>
      </>}
      {(modal === 'library' || modal === 'search') && <>
        <input aria-label="筛选会话" placeholder="输入会话、项目名或 Agent…" value={query} onChange={e => setQuery(e.target.value)} />
        <Sessions items={visible} open={open} />
      </>}
      {(modal === 'projects' || modal === 'search') && data.projects.filter(p => contains(p.name)).map(p =>
        <button className="outline" key={p.name} onClick={() => pickProject(p.name)}><Folder />{p.name}<ArrowRight /></button>)}
      {modal === 'agents' && data.presets.map(p => <div className="tags" key={p.code}>
        <Mark preset={p} />{p.name}<Environment preset={p} /><Mode preset={p} /></div>)}
      {modal === 'compute' && <Compute data={data} />}
      {modal === 'decisions' && data.decisions.map(d => <div className="stack" key={d.id}>
        <strong>{d.id} · {d.title}</strong><small>{d.detail} · {d.state}</small></div>)}
      <small>MOCK DATA · 仅供本地体验，不会触发真实操作。</small>
    </Dialog>}
  </div>
}
