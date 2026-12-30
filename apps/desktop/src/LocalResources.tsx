import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Search, Star, EyeOff, Eye, RefreshCw, FileText, Plug } from 'lucide-react'
import { McpRecovery } from './LocalMcpCheck'
import { LocalResourcePreview } from './LocalResourcesPreview'
import { ProjectChoices, useProjectChoices, type Project } from './LocalResourcesProject'
import {
  filterResources, parseLocalResources, preferenceKey, readPreferences, sources, toggleResourceMark,
  type LocalResource, type ResourceFilter, type ResourceInventory, type ResourceMark, type ResourcePreferences,
  type ResourcePreview,
} from './localResourcesModel'
import './localResources.css'

const filters: [ResourceFilter, string][] = [
  ['all', '全部'], ['skill', 'Skills'], ['mcp', 'MCP 配置'], ['favorite', '收藏'], ['hidden', '已隐藏'],
]

function RevealResource({ item, label }: { item: LocalResource; label: string }) {
  const mounted = useRef(false)
  const busy = useRef(false)
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'shown'>('idle')
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  async function reveal() {
    if (!mounted.current || busy.current) return
    busy.current = true
    setState('busy')
    let shown = false
    try {
      shown = await invoke<unknown>('reveal_local_resource', { id: item.id, revision: item.revision }) === true
    } catch { /* never expose native paths or errors */ }
    if (mounted.current) setState(shown ? 'shown' : 'failed')
    busy.current = false
  }
  return <>
    <button tabIndex={0} type="button" className="control-chip" aria-label={'在 Finder 中显示 ' + label}
      disabled={state === 'busy'} onClick={reveal}>
      {state === 'busy' ? '正在核对…' : '在 Finder 中显示'}
    </button>
    {state === 'failed' && <p role="status">未能定位该文件。文件可能已变更，请重新扫描后再试。</p>}
    {state === 'shown' && <p role="status">已在 Finder 中选中。</p>}
  </>
}

export function LocalResources({ macHost, noProviderMode, projects = [], activeProjectId = null }: {
  macHost: boolean
  noProviderMode: boolean | null
  projects?: readonly Project[]
  activeProjectId?: number | null
}) {
  const permitted = macHost && noProviderMode === false
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<ResourceInventory | null>()
  const [target, setTarget] = useState<number | null>()
  const eligible = projects.filter(row => Number.isSafeInteger(row.id) && row.id > 0)
  const project = eligible.find(row => row.id === (target === undefined ? activeProjectId : target)) ?? null
  const [preferences, setPreferences] = useState(readPreferences)
  const [temporary, setTemporary] = useState(false)
  useEffect(() => {
    setResult(undefined)
    if (!permitted) return
    let current = true
    const timer = setTimeout(() => {
      current = false
      setResult(null)
    }, 15_000)
    invoke<unknown>('local_resources_snapshot').then(value => {
      if (current) setResult(parseLocalResources(value))
    }).catch(() => { if (current) setResult(null) }).finally(() => clearTimeout(timer))
    return () => { current = false; clearTimeout(timer) }
  }, [permitted, revision])

  function mark(id: string, kind: ResourceMark) {
    if (!permitted || !result?.items.some(item => item.id === id)) return
    const next = toggleResourceMark(preferences, id, kind)
    setPreferences(next)
    try {
      // Names, file information and search terms never enter browser storage.
      localStorage.setItem(preferenceKey, JSON.stringify(Array.from(next)))
      setTemporary(false)
    } catch { setTemporary(true) }
  }
  return (
    <section className="workbench-page alpha2-settings-section local-resources" aria-label="本地资源库">
      <div className="local-resource-header">
        <h2>本地资源库</h2>
        {permitted && <button tabIndex={0} type="button" className="control-chip" disabled={result === undefined}
          onClick={() => { setResult(undefined); setRevision(n => n + 1) }}>
          <RefreshCw size={14} aria-hidden="true" />重新扫描
        </button>}
      </div>
      {!permitted ? <p role="status">{!macHost ? '此版本仅支持在 Mac 上检查本地资源。'
        : noProviderMode === null ? '正在确认本机权限。' : '离线模式下暂停扫描本地资源。'}</p>
        : result === undefined ? <p role="status">正在检查常用资源目录…</p>
        : result === null ? <p role="status">扫描未完成，请稍后重新扫描。</p>
        : <ResourceCatalog key={String(project?.id) + '.' + revision}
            result={result} projects={eligible} project={project} activeProjectId={activeProjectId} onProject={setTarget}
            preferences={preferences} mark={mark} temporary={temporary} />}
      {permitted && <details className="local-selected-rows">
        <summary>本地 MCP 退出核对</summary>
        <p>如果检查意外中断，可在这里核对上次退出。仅核对进程记录，不会启动或停止程序。</p>
        <McpRecovery />
      </details>}
    </section>
  )
}

function ResourceCatalog({ result, projects, project, activeProjectId, onProject, preferences, mark, temporary }: {
  result: ResourceInventory
  projects: readonly Project[]
  project: Project | null
  activeProjectId: number | null
  onProject: (id: number | null) => void
  preferences: ResourcePreferences
  mark: (id: string, kind: ResourceMark) => void
  temporary: boolean
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ResourceFilter>('all')
  const [previews, setPreviews] = useState(new Map<string, ResourcePreview>())
  const choices = useProjectChoices(project)
  function cache(id: string, value: ResourcePreview | null) {
    setPreviews(previous => {
      const next = new Map(previous)
      if (value) next.set(id, value)
      else next.delete(id)
      return next
    })
  }
  const shown = filterResources(result.items, preferences, filter, query, previews)
  return <>
    <div className="local-resource-project">
      {projects.length > 0 && <label>
        <span>所属项目</span>
        <select aria-label="资源所属项目" disabled={choices.busy} value={String(project?.id ?? '')}
          onChange={event => onProject(Number(event.currentTarget.value) || null)}>
          <option value="">仅浏览本机资源</option>
          {projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>}
      <ProjectChoices choices={choices} inventory={result.items} previews={previews} preferences={preferences} />
      <p>{project ? '预览后可选入项目。这里仅保存在本机，不修改原文件、不载入对话或启动服务。新建项目会话时，可在“项目上下文”单独选择本次附加的内容。'
        : projects.length ? '可直接预览。选择项目后可保存 Skill 和 MCP 服务器，也可使用 GitHub 只读工具。'
        : '可直接预览本机资源。在侧栏新建项目后，即可保存资源选择。'}</p>
    </div>
    <div className="local-resource-filters" role="group" aria-label="筛选资源">
      {filters.map(([key, label]) => <button tabIndex={0} key={key} type="button" aria-pressed={filter === key}
        onClick={() => setFilter(key)}>{label}</button>)}
    </div>
    <label className="local-resource-search">
      <Search size={15} aria-hidden="true" />
      <input type="search" aria-label="搜索本地资源" placeholder="搜索名称、来源或已预览的说明和工具" value={query} maxLength={96}
        onChange={event => setQuery(event.currentTarget.value)} />
    </label>
    <p role="status">显示 {shown.length} 项{result.partial && ' · 部分目录或文件无法安全列出，结果不完整。'}</p>
    {temporary && <p role="status">无法保存偏好，本次更改仅在当前页面生效。</p>}
    {shown.length === 0 ? <div className="alpha2-card local-resource-empty">
      {query ? <><p>没有匹配的资源。</p>
        <button tabIndex={0} type="button" className="control-link" onClick={() => setQuery('')}>清除搜索</button></>
        : filter === 'favorite' ? <p>暂无收藏。点击资源右侧的星标可将它置顶。</p>
        : filter === 'hidden' ? <p>暂无隐藏的资源。</p>
        : <p>本次扫描没有可显示的资源。可查看下方扫描范围，添加资源后重新扫描。</p>}
    </div> : <ul className="local-resource-list">
      {shown.map(item => {
        const skill = item.kind === 'skill'
        const Icon = skill ? FileText : Plug
        const favorite = preferences.get(item.id) === 'favorite'
        const hidden = preferences.get(item.id) === 'hidden'
        const label = sources[item.source] + ' · ' + item.name
        const count = choices.items?.filter(mark => mark.id === item.id && mark.revision === item.revision).length
        return (
          <li key={item.id}>
            <details>
              <summary>
                <Icon size={16} aria-hidden="true" />
                <span className="local-resource-name" title={item.name}>{item.name}
                  <small>{sources[item.source]} · {skill ? 'Skill' : item.source === 'codex' ? 'MCP 待核对' : 'MCP 配置'}
                    {!!count && (skill ? ' · 本项目已选' : ' · 本项目已选 ' + count + ' 个服务器')}</small>
                </span>
              </summary>
              <div className="local-resource-details">
                <p>{skill ? 'SKILL.md' : '配置文件'} · {item.bytes.toLocaleString('zh-CN')} 字节</p>
                <p>修改时间 {item.modifiedAt ? new Date(item.modifiedAt * 1000).toLocaleString('zh-CN') : '未知'}</p>
                <p>{skill ? '未加载到对话。' : '未连接服务，服务运行状态未知。'}</p>
                {!hidden && <div className="local-resource-actions">
                  <RevealResource key={item.revision} item={item} label={label} />
                  <LocalResourcePreview item={item} label={label} choices={choices} activeProjectId={activeProjectId}
                    preview={previews.get(item.id)} onPreview={next => cache(item.id, next)} />
                </div>}
              </div>
            </details>
            {!hidden && <button tabIndex={0} type="button" className="local-mark" aria-pressed={favorite}
              aria-label={`${favorite ? '取消收藏' : '收藏'} ${label}`} title={favorite ? '取消收藏' : '收藏'}
              onClick={() => mark(item.id, 'favorite')}>
              <Star size={16} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>}
            <button tabIndex={0} type="button" className="local-mark" title={hidden ? '恢复显示' : '隐藏'}
              aria-label={`${hidden ? '恢复显示' : '隐藏'} ${label}`} onClick={() => { cache(item.id, null); mark(item.id, 'hidden') }}>
              {hidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
            </button>
          </li>
        )
      })}
    </ul>}
    <details className="local-resource-scope">
      <summary>扫描范围与权限</summary>
      <p>检查共享目录以及 Codex、Grok Build 旧版、Antigravity 和 Claude 常用目录中的 SKILL.md。
        扫描与预览不会启动服务。已选入当前项目的本地 MCP 可单独确认一次工具核对。</p>
      <p>扫描只检查文件信息。点击预览后，本机只展示 Skill 头部的公开名称与说明，或 MCP 配置声明的服务器、工具名与开关。不会执行脚本或显示命令、服务地址、环境变量。</p>
      <p>搜索包含本页已预览的内容。收藏和隐藏只影响列表。文件变更后请先预览，再更新项目中的引用。更新不会修改原文件或授予工具调用权限。</p>
    </details>
  </>
}
