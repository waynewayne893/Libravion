import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Ellipsis, Folder, MessageSquare, Plus } from 'lucide-react'
import { AGENT_BADGE_CODES, AGENT_DISPLAY_NAMES } from './agentCapability'
import { sessionBranches } from './projectSessionTreeModel'
import { SESSION_STATUS_LABELS, type UnifiedSession } from './unifiedSession'
import type { SearchProject } from './sessionSearch'
import './projectSessionTree.css'

type Props = {
  projects: readonly SearchProject[]
  sessions: readonly UnifiedSession[]
  activeKey: string | null
  activeProjectId: number | null
  onSelectProject: (id: number | null) => void
  onSelectSession: (session: UnifiedSession) => void
  onManage: (session: UnifiedSession) => void
}

const dot = { running: 'is-running', needs_human: 'is-warning', idle: 'is-idle', error: 'is-danger' }

export function ProjectSessionTree({ projects, sessions, activeKey, activeProjectId, onSelectProject, onSelectSession, onManage }: Props) {
  const id = useId()
  const branches = useMemo(() => sessionBranches(projects, sessions), [projects, sessions])
  const active = sessions.find(item => item.key === activeKey)
  const owner = active ? active.projectId : activeProjectId
  const [expanded, setExpanded] = useState(() => new Set([null, owner]))
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    setExpanded(previous => previous.has(owner) ? previous : new Set(previous).add(owner))
  }, [owner, activeKey])
  const visible = expanded.has(owner)
  useEffect(() => {
    if (visible) selected.current?.scrollIntoView?.({ block: 'nearest' })
  }, [activeKey, owner, visible])

  return branches.map(({ id: projectId, name, rows, available }) => {
    const open = expanded.has(projectId)
    const current = activeProjectId === projectId
    const region = id + '-' + String(projectId)
    function choose() {
      setExpanded(prev => new Set(prev).add(projectId))
      onSelectProject(projectId)
    }
    return (
      <section key={region} className="session-branch" aria-label={name}>
        <div className="session-branch-head">
          <button type="button" className="icon" aria-expanded={open} aria-controls={region}
            aria-label={(open ? '折叠' : '展开') + name}
            onClick={() => setExpanded(prev => {
              const next = new Set(prev)
              if (open) next.delete(projectId)
              else next.add(projectId)
              return next
            })}>
            {open ? <ChevronDown /> : <ChevronRight />}
          </button>
          <button type="button" className={'alpha2-project-row' + (current ? ' is-active' : '')}
            disabled={!available} aria-current={current} onClick={choose} title={name}>
            {projectId === null ? <MessageSquare size={13} /> : <Folder size={13} />}
            <bdi className="alpha2-session-title">{name}</bdi>
          </button>
          {projectId !== null && available && (
            <button type="button" className="icon" aria-label={'在' + name + '中新建会话'} title="在项目中新建会话" onClick={choose}>
              <Plus />
            </button>
          )}
        </div>
        <div className="session-branch-list" id={region} hidden={!open}>
          {open && !rows.length && <p className="alpha2-side-empty">暂无会话</p>}
          {open && rows.map(({ session, label }) => (
            <div key={session.key} className="session-leaf">
              <button type="button" ref={session.key === activeKey ? selected : null}
                className={'alpha2-session-row' + (session.key === activeKey ? ' is-active' : '')}
                aria-current={session.key === activeKey} disabled={!available}
                onClick={() => onSelectSession(session)} title={label}>
                <span className={'agent-badge agent-badge-sm agent-badge-' + session.agentId} aria-hidden="true">
                  {AGENT_BADGE_CODES[session.agentId]}
                </span>
                <span className="sr-only">{AGENT_DISPLAY_NAMES[session.agentId]} </span>
                <bdi className="alpha2-session-title">{label}</bdi>
                <span className={'status-dot ' + dot[session.status]} aria-hidden="true" title={SESSION_STATUS_LABELS[session.status]} />
                <span className="sr-only">（{SESSION_STATUS_LABELS[session.status]}）</span>
              </button>
              <button className="icon" type="button" aria-label={'管理会话 ' + label + ' · ' + AGENT_DISPLAY_NAMES[session.agentId]}
                title="移动或归档" disabled={!available} onClick={() => onManage(session)}><Ellipsis /></button>
            </div>
          ))}
        </div>
      </section>
    )
  })
}
