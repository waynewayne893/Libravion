import { ArrowRight, BookOpen, Boxes, Cpu, Folder, Home, LayoutDashboard, ListChecks, Plus, Settings2, Users } from 'lucide-react'
import { Mark } from './parts'
import type { Session, Snapshot } from './workbench'
import type { Panel } from './Workspace'

interface Props {
  data: Snapshot
  control: boolean
  home: boolean
  open: (s: Session) => void
  pickProject: (name: string) => void
  showHome: () => void
  toggleView: () => void
  panel: (name: Panel) => void
  configure: () => void
}

export function Sidebar({ data, control, home, open, pickProject, showHome, toggleView, panel, configure }: Props) {
  return <aside className="sidebar">
    <nav aria-label="侧栏">
      {control ? <>
        <h3>CONTROL</h3>
        <button tabIndex={0} className="active" onClick={showHome}><LayoutDashboard />Command Center</button>
        <button tabIndex={0} onClick={() => panel('projects')}><Folder />Project Workspace</button>
        <h3>EXEC &amp; GOVERNANCE</h3>
        <button tabIndex={0} onClick={() => panel('decisions')}><ListChecks />Decision Center <small>{data.decisions.length}</small></button>
        <h3>INFRASTRUCTURE</h3>
        <button tabIndex={0} onClick={() => panel('agents')}><Users />Agent Center</button>
        <button tabIndex={0} onClick={() => panel('compute')}><Cpu />Compute Center</button>
      </> : <>
        <button tabIndex={0} className="primary" onClick={configure}><Plus size={17} />新建会话 <kbd>Ctrl+N</kbd></button>
        <button tabIndex={0} className={home ? 'active' : ''} onClick={showHome}><Home />Workspace 主页</button>
        <button tabIndex={0} onClick={() => panel('library')}><BookOpen />会话库 <small>{data.sessions.length}</small></button>
        <h3>最近会话</h3>
        {data.sessions.slice(0,5).map(s => <button tabIndex={0} className="recent" key={s.id} onClick={() => open(s)}>
          <Mark preset={s.preset} /><span className="stack"><span title={s.title}>{s.title}</span>
          <small>{s.project || '未关联项目'} · {s.preset.env}</small></span>
        </button>)}
        <h3>项目（可选）</h3>
        {data.projects.map(p => <button tabIndex={0} key={p.name} onClick={() => pickProject(p.name)}>
          <Folder />{p.name}<small>{data.sessions.filter(s => s.project === p.name).length}</small>
        </button>)}
      </>}
    </nav>
    <div className="side-bottom">
      <button tabIndex={0} className="outline" onClick={toggleView}><Boxes />
        <span className="stack"><strong>{control ? 'Workspace' : 'Control Center'}</strong>
          <small>{control ? '返回会话工作台' : '高级编排 · 证据 · 算力'}</small></span><ArrowRight />
      </button>
      <button tabIndex={0} onClick={() => panel('settings')}><Settings2 />设置 <small>Web · v0.2</small></button>
    </div>
  </aside>
}
