import { AgentLogo } from './AgentLogo'
import { selectSession } from './performanceMetrics'
import { memo, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronRight, Ellipsis, Folder, MessageSquare, Plus } from 'lucide-react'
import { AGENT_DISPLAY_NAMES } from './agentCapability'
import { canRenameSession } from './sessionLifecycle'
import { sessionBranches } from './projectSessionTreeModel'
import { SESSION_STATUS_LABELS, type UnifiedSession } from './unifiedSession'
import type { SearchProject } from './sessionSearch'
import './projectSessionTree.css'

type Props = {
  projects: readonly SearchProject[]
  sessions: readonly UnifiedSession[]
  activeKey: string | null
  activeProjectId: number | null
  highlightProject?: boolean
  onSelectProject: (id: number | null) => void
  onSelectSession: (session: UnifiedSession) => void
  onManage: (session: UnifiedSession) => void
}

const dot = { running: 'is-running', needs_human: 'is-warning', idle: 'is-idle', error: 'is-danger' }

type LeafProps = {
  session: UnifiedSession
  label: string
  isActive: boolean
  available: boolean
  selectedRef: RefObject<HTMLButtonElement | null>
  onSelect: (session: UnifiedSession) => void
  onManage: (session: UnifiedSession) => void
}

// The shell keeps a one-second clock, so the whole tree is reconciled every
// second. A session row only depends on its own record, so a memoized row
// keeps a long list out of the clock's path.
const SessionLeaf = memo(function SessionLeaf({
  session, label, isActive, available, selectedRef, onSelect, onManage,
}: LeafProps) {
  const agent = AGENT_DISPLAY_NAMES[session.agentId]
  const status = SESSION_STATUS_LABELS[session.status]
  return (
    <div className="session-leaf">
      <button tabIndex={0} type="button" ref={isActive ? selectedRef : undefined}
        className={'alpha2-session-row' + (isActive ? ' is-active' : '')}
        aria-label={agent + ' ' + label + '（' + status + '）'}
        aria-current={isActive} disabled={!available}
        onClick={() => {
          if (!isActive) selectSession(session.key)
          onSelect(session)
        }} title={label}>
        <span className={'agent-badge agent-badge-sm agent-badge-' + session.agentId} aria-hidden="true">
          <AgentLogo id={session.agentId} />
        </span>
        <bdi className="alpha2-session-title">{label}</bdi>
        <span className={'status-dot ' + dot[session.status]} aria-hidden="true" title={status} />
      </button>
      <button tabIndex={0} className="icon" type="button" aria-label={'管理会话 ' + label + ' · ' + agent}
        title={canRenameSession(session) ? '重命名、移动或归档' : '移动或归档'} disabled={!available} onClick={() => onManage(session)}><Ellipsis /></button>
    </div>
  )
})

type RowsProps = Omit<LeafProps, 'session' | 'label' | 'isActive'> & {
  rows: ReturnType<typeof sessionBranches>[number]['rows']
  activeKey: string | null
}

// Project heading callbacks can change on every clock tick. Keep those
// callbacks on the heading so an unchanged list skips even the row map.
const SessionRows = memo(function SessionRows({
  rows, activeKey, available, selectedRef, onSelect, onManage,
}: RowsProps) {
  return rows.map(({ session, label }) => (
    <SessionLeaf key={session.key} session={session} label={label}
      isActive={session.key === activeKey} available={available}
      selectedRef={selectedRef} onSelect={onSelect} onManage={onManage} />
  ))
})

export function ProjectSessionTree({ projects, sessions, activeKey, activeProjectId, highlightProject = true, onSelectProject, onSelectSession, onManage }: Props) {
  const id = useId()
  const branches = useMemo(() => sessionBranches(projects, sessions), [projects, sessions])
  const active = useMemo(() => activeKey === null ? undefined : sessions.find(item => item.key === activeKey),
    [sessions, activeKey])
  const owner = active ? active.projectId : activeProjectId
  const archived = branches.filter(branch => branch.archived === true)
  const archivedOwner = archived.some(branch => branch.id === owner)
  const [archiveOpen, setArchiveOpen] = useState(archivedOwner)
  const [expanded, setExpanded] = useState(() => new Set([null, owner]))
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    setExpanded(previous => previous.has(owner) ? previous : new Set(previous).add(owner))
    if (archivedOwner) setArchiveOpen(true)
  }, [owner, activeKey, archivedOwner])
  const visible = expanded.has(owner) && (!archivedOwner || archiveOpen)
  useEffect(() => {
    if (visible) selected.current?.scrollIntoView?.({ block: 'nearest' })
  }, [activeKey, owner, visible])

  function renderBranch({ id: projectId, name, rows, available }: typeof branches[number]) {
    const open = expanded.has(projectId)
    const current = highlightProject && activeProjectId === projectId
    const region = id + '-' + String(projectId)
    function choose() {
      setExpanded(prev => new Set(prev).add(projectId))
      onSelectProject(projectId)
    }
    return (
      <section key={region} className="session-branch" aria-label={name}>
        <div className="session-branch-head">
          <button tabIndex={0} type="button" className="icon" aria-expanded={open} aria-controls={region}
            aria-label={(open ? '折叠' : '展开') + name}
            onClick={() => setExpanded(prev => {
              const next = new Set(prev)
              if (open) next.delete(projectId)
              else next.add(projectId)
              return next
            })}>
            {open ? <ChevronDown /> : <ChevronRight />}
          </button>
          <button tabIndex={0} type="button" className={'alpha2-project-row' + (current ? ' is-active' : '')}
            disabled={!available} aria-current={current} onClick={choose} title={name}>
            {projectId === null ? <MessageSquare size={13} /> : <Folder size={13} />}
            <bdi className="alpha2-session-title">{name}</bdi>
          </button>
          {projectId !== null && available && (
            <button tabIndex={0} type="button" className="icon" aria-label={'在' + name + '中新建会话'} title="在项目中新建会话" onClick={choose}>
              <Plus />
            </button>
          )}
        </div>
        <div className="session-branch-list" id={region} hidden={!open}>
          {open && !rows.length && <p className="alpha2-side-empty">暂无会话</p>}
          {open && <SessionRows rows={rows} activeKey={activeKey} available={available}
            selectedRef={selected} onSelect={onSelectSession} onManage={onManage} />}
        </div>
      </section>
    )
  }

  return <>
    {branches.filter(branch => !branch.archived).map(renderBranch)}
    {archived.length > 0 && <div className="project-archive-group">
      <button tabIndex={0} type="button" className="alpha2-project-row"
        aria-expanded={archiveOpen} aria-controls={id + '-archived-projects'}
        onClick={() => setArchiveOpen(value => !value)}>
        {archiveOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>已归档项目</span>
        <span className="project-archive-count">{archived.length}</span>
      </button>
      <div id={id + '-archived-projects'} hidden={!archiveOpen}>
        {archiveOpen && archived.map(renderBranch)}
      </div>
    </div>}
  </>
}
