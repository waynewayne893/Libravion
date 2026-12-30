import { AgentLogo } from './AgentLogo'
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CornerDownLeft, Folder, Search, X } from 'lucide-react'
import { createProjectSearch } from './projectSearch'
import { createSessionSearch, type SearchProject } from './sessionSearch'
import type { UnifiedSession } from './unifiedSession'
import './sessionSearch.css'

export type SessionSearchDialogProps = {
  sessions: readonly UnifiedSession[]
  projects: readonly SearchProject[]
  onSelectSession: (session: UnifiedSession) => void
  onSelectProject?: (projectId: number) => void
  onClose: () => void
}

const BATCH = 40

/** Mount while search is open. The host owns navigation to the selected project or session. */
export function SessionSearchDialog({ sessions, projects, onSelectSession, onSelectProject, onClose }: SessionSearchDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const selectedRow = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [byProject, setByProject] = useState(false)
  const projectMode = byProject && !!onSelectProject
  const label = projectMode ? '搜索项目' : '搜索会话'
  const [activeKey, setActiveKey] = useState<string>()
  const [limit, setLimit] = useState(BATCH)
  const search = useMemo(() => projectMode ? createProjectSearch(projects) : createSessionSearch(sessions, projects),
    [projectMode, sessions, projects])
  const agents = useMemo(() => new Map(sessions.map(s => [s.key, s.agentId])), [sessions])
  const hits = useMemo(() => search(query), [search, query])
  const total = useMemo(() => projectMode ? search('').length : sessions.length, [projectMode, search, sessions])
  const currentKey = activeKey ?? hits[0]?.key
  const activeIndex = hits.findIndex(hit => hit.key === currentKey)
  const active = hits[activeIndex]
  const visible = Math.max(limit, activeIndex + 1)

  useLayoutEffect(() => {
    const node = dialog.current
    if (!node) return
    node.showModal()
    input.current?.focus()
    return () => node.close()
  }, [])

  // Pin even the initial result by identity. A refresh must not redirect Enter to another row.
  useLayoutEffect(() => {
    if (activeKey === undefined && currentKey !== undefined) {
      setActiveKey(currentKey)
      return
    }
    selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [activeKey, currentKey, activeIndex, query])

  function switchMode(project: boolean) {
    if (composing.current || project === projectMode) return
    setByProject(project)
    setActiveKey(undefined)
    setLimit(BATCH)
    input.current?.focus()
  }

  function select(key: string) {
    if (composing.current) return
    const hit = hits.find(item => item.key === key)
    if (!hit) return
    if ('projectId' in hit) {
      if (!onSelectProject) return
      onSelectProject(hit.projectId)
    } else {
      const session = sessions.find(item => item.key === key)
      if (!session) return
      onSelectSession(session)
    }
    onClose()
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (active && !event.repeat && event.currentTarget.value === query) select(active.key)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const next = event.key === 'ArrowDown' ? activeIndex + 1 : Math.max(0, activeIndex - 1)
    const hit = hits[next]
    if (!hit) return
    if (next >= visible) setLimit(visible + BATCH)
    setActiveKey(hit.key)
  }

  return (
    <dialog
      ref={dialog}
      className="session-search"
      aria-label={label}
      aria-modal="true"
      onCancel={event => {
        event.preventDefault()
        if (!composing.current) onClose()
      }}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={event => event.stopPropagation()}
    >
      <div className="session-search-head">
        <Search aria-hidden="true" />
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={active ? listId + '-' + activeIndex : undefined}
          aria-describedby={listId + '-summary'}
          autoComplete="off"
          spellCheck={false}
          placeholder={projectMode ? '项目名称，含已归档项目' : '标题、项目或 Agent'}
          value={query}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onChange={event => {
            setQuery(event.target.value)
            setActiveKey(undefined)
            setLimit(BATCH)
          }}
          onKeyDown={navigate}
        />
        <button tabIndex={0} type="button" className="icon" aria-label="关闭搜索" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      {onSelectProject && <div className="session-search-scope" role="group" aria-label="查找范围">
        <button tabIndex={0} type="button" aria-pressed={!projectMode} onClick={() => switchMode(false)}>会话</button>
        <button tabIndex={0} type="button" aria-pressed={projectMode} onClick={() => switchMode(true)}>项目</button>
      </div>}
      <div id={listId + '-summary'} className="session-search-summary" role="status">
        <span>
          {hits.length > 0 && !active ? '列表已更新，请重新选择' : projectMode ? '项目，含已归档' : '已加载的会话'}
          {active && !query && ' · 空格分隔关键词'}
        </span>
        <span>{query.trim() ? hits.length + ' / ' : ''}{total} 条</span>
      </div>
      <div
        id={listId}
        className="session-search-list"
        role="listbox"
        aria-label={projectMode ? '项目搜索结果' : '会话搜索结果'}
        onScroll={({ currentTarget: list }) => {
          if (visible < hits.length && list.scrollHeight - list.scrollTop - list.clientHeight < 80) {
            setLimit(visible + BATCH)
          }
        }}
      >
        {hits.slice(0, visible).map((hit, index) => (
          <div
            key={hit.key}
            ref={index === activeIndex ? selectedRow : null}
            id={listId + '-' + index}
            role="option"
            aria-selected={index === activeIndex}
            aria-posinset={index + 1}
            aria-setsize={hits.length}
            className="session-search-row"
            onMouseDown={event => event.preventDefault()}
            onClick={() => select(hit.key)}
          >
            <span className="agent-badge agent-badge-lg" aria-hidden="true">
              {'projectId' in hit ? <Folder size={16} /> : agents.has(hit.key) ? <AgentLogo id={agents.get(hit.key)!} /> : null}
            </span>
            <span className="session-search-copy">
              <span>
                <bdi title={hit.title}>{hit.title}</bdi>
                {'duplicateNumber' in hit && hit.duplicateNumber && <span>同名 {hit.duplicateNumber}</span>}
              </span>
              {'projectId' in hit
                ? <span>{hit.archived ? '已归档项目' : '项目'}</span>
                : <span><bdi title={hit.project}>{hit.project}</bdi><span>{hit.agent}</span></span>}
            </span>
            {index === activeIndex && <CornerDownLeft aria-hidden="true" />}
          </div>
        ))}
      </div>
      {hits.length === 0 && (
        <p className="session-search-empty">
          {projectMode
            ? projects.length ? '没有匹配的项目。试试更短的关键词。' : '没有已加载的项目。'
            : sessions.length ? '没有匹配的会话。试试更短的关键词。' : '没有已加载的会话。新建会话后，可按标题、项目或 Agent 查找。'}
        </p>
      )}
      <div className="session-search-keys">
        {hits.length > 0 && <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>}
        {active && <span><kbd>Enter</kbd> 打开</span>}
        <span><kbd>Esc</kbd> 关闭</span>
      </div>
    </dialog>
  )
}
