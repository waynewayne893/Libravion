import { useLayoutEffect, useRef, useState } from 'react'
import { Archive, RotateCcw, X } from 'lucide-react'
import { AGENT_DISPLAY_NAMES } from './agentCapability'
import { lifecycleBlock, type ChangeSession, type LifecycleAction } from './sessionLifecycle'
import { createSessionSearch, type SearchProject } from './sessionSearch'
import type { UnifiedSession } from './unifiedSession'

type Props = {
  target: UnifiedSession | 'archive'
  archived: readonly UnifiedSession[]
  projects: readonly SearchProject[]
  onChange: ChangeSession | undefined
  onClose: () => void
}

export function SessionOrganization({ target, archived, projects, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const lock = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [project, setProject] = useState(target === 'archive' ? null : target.projectId)
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)
  const block = target === 'archive' ? '' : lifecycleBlock(target)
  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])

  async function change(session: UnifiedSession, action: LifecycleAction) {
    if (lock.current || !onChange || lifecycleBlock(session)) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      if (await onChange(session, action, action === 'move' ? project : session.projectId)) {
        onClose()
        return
      }
      setError('未能确认变更。请重新打开列表，核对会话和任务状态后再操作。')
    } catch {
      setError('未能确认保存结果，请刷新会话列表。')
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  const hits = target === 'archive' ? createSessionSearch(archived, projects)(query) : []
  const rows = new Map(archived.map(row => [row.key, row]))
  const title = target === 'archive' ? '已归档' : '管理会话'
  return (
    <dialog ref={dialog} aria-label={title} className="session-organization"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); if (!lock.current) onClose() }}>
      <header>
        <strong>{title}</strong>
        <button type="button" className="icon" aria-label="关闭" disabled={pending} onClick={onClose}><X /></button>
      </header>
      {target === 'archive' ? <>
        <input type="search" aria-label="查找已归档会话" placeholder="标题、项目或 Agent"
          value={query} onChange={event => setQuery(event.target.value)} />
        <div className="session-archive-list">
          {!hits.length && <p>{query ? '未找到匹配的归档会话。' : '还没有归档会话。'}</p>}
          {hits.map(hit => {
            const row = rows.get(hit.key)!
            const reason = lifecycleBlock(row)
            return <div className="session-archive-row" key={hit.key}>
              <div>
                <bdi>{hit.title}{hit.duplicateNumber ? ' · ' + hit.duplicateNumber : ''}</bdi>
                <small>{hit.project} · {hit.agent}</small>
                {reason && <small>{reason}</small>}
              </div>
              <button type="button" className="control-chip" onClick={() => change(row, 'restore')}
                aria-label={'恢复并打开 ' + hit.title} disabled={pending || !onChange || !!reason}>
                <RotateCcw size={14} /> 恢复并打开
              </button>
            </div>
          })}
        </div>
      </> : <>
        <div>
          <bdi>{target.title}</bdi>
          <small>{AGENT_DISPLAY_NAMES[target.agentId]} · {target.projectId === null ? '独立会话' :
            projects.find(p => p.id === target.projectId)?.name ?? '项目暂不可用'}</small>
        </div>
        {block ? <p role="status">{block}</p> : confirming ? <>
          <p>归档后会话将从侧栏隐藏。消息和项目归属都会保留，随时可在「已归档」中恢复。</p>
          <footer>
            <button type="button" className="control-chip" disabled={pending} onClick={() => setConfirming(false)}>取消</button>
            <button type="button" className="primary" disabled={pending || !onChange} onClick={() => change(target, 'archive')}>确认归档</button>
          </footer>
        </> : <>
          <label>移动到
            <select value={project ?? ''} disabled={pending} onChange={event => setProject(event.target.value ? Number(event.target.value) : null)}>
              <option value="">独立会话</option>
              {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <small>只更改会话归属。不会迁移文件、更改运行目录或授予权限。</small>
          <footer>
            <button type="button" className="control-chip" disabled={pending || !onChange} onClick={() => setConfirming(true)}>
              <Archive size={14} /> 归档
            </button>
            <button type="button" className="primary" disabled={pending || !onChange || project === target.projectId}
              onClick={() => change(target, 'move')}>移动</button>
          </footer>
        </>}
      </>}
      {pending && <small role="status">正在保存…</small>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}
