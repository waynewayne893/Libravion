import { ArrowRight, ChevronDown, Folder, SlidersHorizontal } from 'lucide-react'
import { Compute, Environment, Mark, Mode, Sessions } from './parts'
import type { Preset, Session, Snapshot } from './workbench'

export type Panel = 'library' | 'search' | 'settings' | 'configure' | 'projects' | 'compute' | 'decisions' | 'agents'
interface HomeProps {
  data: Snapshot
  preset: Preset
  project: string
  setPreset: (p: Preset) => void
  setProject: (name: string) => void
  configure: (preset: Preset) => void
  panel: (name: Panel) => void
  open: (s: Session) => void
  launch: () => void
  text: string
  edit: (value: string) => void
}

export function Workspace({ data, preset, project, setPreset, setProject, configure,
  open, launch, text, edit, panel }: HomeProps) {
  return <div className="workspace">
    <div className="between intro">
      <div><h1>直接开始一个独立会话</h1>
        <p>无需先建项目、无需绑定 GitHub；每个会话独立持有 Agent、运行环境与模型配置。</p></div>
      <button tabIndex={0} className="outline" onClick={() => configure(preset)}><SlidersHorizontal />自定义新会话</button>
    </div>
    <div className="composer panel">
      <textarea value={text} onChange={e => edit(e.target.value)} aria-label="会话目标"
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            launch()
          }
        }} placeholder="输入目标、粘贴资料链接，或按回车使用预设启动新标签页…" />
      <div className="actions">
        <label className="picker outline"><Mark preset={preset} />{preset.name}<ChevronDown size={12} />
          <select aria-label="选择 Agent" value={preset.code}
            onChange={e => setPreset(data.presets.find(p => p.code === e.target.value)!)}>
            {data.presets.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
        <Environment preset={preset} /><Mode preset={preset} />
        <label className="picker project-picker"><Folder />{project || '不关联项目'}<ChevronDown size={12} />
          <select aria-label="关联项目" value={project} onChange={e => setProject(e.target.value)}>
            <option value="">不关联项目</option>
            {data.projects.map(p => <option key={p.name}>{p.name}</option>)}
          </select>
        </label>
        <button tabIndex={0} className="primary" onClick={launch}>在新标签页启动<ArrowRight /></button>
      </div>
    </div>

    <div className="presets">
      {data.presets.map(p => <button tabIndex={0} className="panel" key={p.code} onClick={() => configure(p)}>
        <span className="between"><Mark preset={p} /><Environment preset={p} /></span>
        <strong>{p.label} · {p.name}</strong><small>{p.description}</small>
      </button>)}
    </div>

    <div className="home-grid">
      <section>
        <div className="section-title"><h2>最近会话（跨项目与独立会话）</h2>
          <button tabIndex={0} onClick={() => panel('library')}>打开全部 {data.sessions.length} 条 <ArrowRight /></button>
        </div>
        <Sessions items={data.sessions.slice(0, 5)} open={open} />
      </section>
      <aside>
        <div className="section-title"><h2>待处理事项</h2>
          <button tabIndex={0} onClick={() => panel('decisions')}>前往裁决 <ArrowRight /></button></div>
        <div className="panel pending">{data.decisions.map((item, i) =>
          <button tabIndex={0} key={item.id} onClick={() => panel('decisions')}>
            <span className="between"><strong>{item.title}</strong><span className={'badge ' + (i ? 'warning' : 'teal')}>{item.state}</span></span>
            <small>{item.detail}</small>
          </button>)}</div>
        <div className="section-title"><h2>简要算力状态</h2>
          <button tabIndex={0} onClick={() => panel('compute')}>详情 <ArrowRight /></button></div>
        <Compute data={data} />
      </aside>
    </div>

    <div className="section-title"><h2>项目容器（可选 · 不区分行业模板）</h2>
      <button tabIndex={0} onClick={() => panel('projects')}>全部项目 <ArrowRight /></button></div>
    <div className="projects">{data.projects.map(p =>
      <button tabIndex={0} className="panel" key={p.name} onClick={() => { setProject(p.name); configure(preset) }}>
        <span className="between"><strong><Folder />{p.name}</strong><small>{p.note}</small></span>
        <small>{data.sessions.filter(s => s.project === p.name).length} 个会话 · {p.resources.length} 项资源</small>
        <span className="tags">{p.resources.map(r => <span key={r} className="badge">{r}</span>)}</span>
      </button>)}</div>
  </div>
}
