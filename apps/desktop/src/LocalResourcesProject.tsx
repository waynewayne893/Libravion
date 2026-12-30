import { useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ProjectGithubMcpCard } from './ProjectGithubMcpCard'
import {
  parseProjectResources, sources,
  type LocalResource, type ProjectResource, type ResourcePreferences, type ResourcePreview,
} from './localResourcesModel'

export type Project = { id: number; name: string }
type Mutation =
  | { op: 'select' | 'remove'; item: ProjectResource }
  | { op: 'importMcp'; id: string; revision: string; serverIds: string[] }
  | { op: 'update'; item: ProjectResource; expectedRevision: string }

function matches(a: ProjectResource, b: ProjectResource) {
  return a.id === b.id && a.serverId === b.serverId
}

// The caller keys this subtree by project and scan. Never reuse project A's
// controls, cached names or an outstanding write response in project B.
export function useProjectChoices(project: Project | null) {
  const [items, setItems] = useState<ProjectResource[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [unknown, setUnknown] = useState(false)
  const active = useRef(false)
  const epoch = useRef(0)
  const pending = useRef(false)

  async function refresh(change?: Mutation) {
    if (!active.current || pending.current || !project || (change && !items)) return
    const projectId = project.id
    const call = ++epoch.current
    pending.current = true
    setBusy(true)
    setUnknown(false)
    let result: ProjectResource[] | null = null
    try {
      const raw = await invoke<unknown>('local_resource_request', {
        request: { projectId, ...(change ?? { op: 'list' }) },
      })
      result = parseProjectResources(raw, projectId)
      if (result && items && change?.op === 'importMcp') {
        const expected = items.concat(change.serverIds.map(serverId =>
          ({ id: change.id, revision: change.revision, serverId })))
        const rows = result
        if (expected.length !== rows.length || expected.some(item =>
          !rows.some(row => matches(row, item) && row.revision === item.revision))) result = null
      } else if (result && change && change.op !== 'importMcp') {
        const same = result.find(row => matches(row, change.item))
        if (change.op === 'remove' ? same !== undefined : same?.revision !== change.item.revision) result = null
      }
    } catch { /* Save acknowledgement may have been lost. Re-read, never retry a write. */ }
    if (!active.current || call !== epoch.current) return
    pending.current = false
    setBusy(false)
    setItems(result)
    setUnknown(!result)
  }

  useLayoutEffect(() => {
    active.current = true
    if (project) void refresh()
    return () => {
      active.current = false
      pending.current = false
      epoch.current++
    }
  }, [project?.id])

  return { project, items, busy, unknown, refresh }
}

type Choices = ReturnType<typeof useProjectChoices>

// The only portable part is a revision-bound reference. An import never
// writes a provider file or opens a transport. A new project, scan or
// bookmark change discards the review, including detached event handlers.
export function McpImport({ choices, file, preview }: {
  choices: Choices; file: LocalResource; preview: Extract<ResourcePreview, { kind: 'mcp' }>
}) {
  const [picked, setPicked] = useState<string[]>([])
  const [reviewing, setReviewing] = useState(false)
  const { project, items, busy } = choices
  let current = false
  useLayoutEffect(() => {
    current = true
    return () => { current = false }
  })
  useLayoutEffect(() => {
    setPicked([])
    setReviewing(false)
  }, [items, project?.id, file.id, file.revision])
  if (!project || !items || preview.partial || preview.id !== file.id || preview.revision !== file.revision) return null
  const eligible = preview.servers.filter(server => !server.disabled && server.transport !== 'unknown' &&
    !items.some(mark => mark.id === file.id && mark.serverId === server.id))
  if (eligible.length < 2) return null
  const selected = eligible.filter(row => picked.includes(row.id))
  const complete = selected.length > 0 && selected.length === picked.length
  const target = project.name
  return <div className="local-public-preview" role="group" aria-label="迁移 MCP 引用">
    <strong>{sources[file.source]} · 批量选入 {target}</strong>
    <p>只保存所选服务器的版本引用，不复制密钥或厂商配置，不授权连接或调用工具。</p>
    {reviewing ? <>
      <p>确认迁移到 {target} · {selected.map(row => row.name).join('、')}</p>
      <div className="local-resource-actions">
        <button tabIndex={0} type="button" className="control-chip" disabled={busy} onClick={() => {
          if (current && !busy) setReviewing(false)
        }}>返回选择</button>
        <button tabIndex={0} type="button" className="control-chip" disabled={busy || !complete}
          aria-label={'确认迁移 MCP 引用到 ' + target} onClick={() => {
            if (!current || !complete || busy) return
            void choices.refresh({ op: 'importMcp', id: file.id, revision: file.revision,
              serverIds: selected.map(row => row.id) })
          }}>确认保存 {selected.length} 项</button>
      </div>
    </> : <>
      {eligible.map(row => <label key={row.id}>
        <input type="checkbox" disabled={busy} checked={picked.includes(row.id)} aria-label={'迁移引用 ' + row.name}
          onChange={event => {
            if (!current || busy) return
            const checked = event.currentTarget.checked
            setPicked(previous => checked ? [...new Set([...previous, row.id])] : previous.filter(id => id !== row.id))
          }} />
        {row.name}
      </label>)}
      <button tabIndex={0} type="button" className="control-chip" disabled={busy || !complete}
        aria-label="预览迁移引用" onClick={() => { if (current && complete && !busy) setReviewing(true) }}>
        预览迁移引用（{selected.length}）
      </button>
    </>}
  </div>
}

export function ProjectChoice({ choices, item, label, removeOnly = false }: {
  choices: Choices; item: ProjectResource; label: string; removeOnly?: boolean
}) {
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  if (!choices.project || !choices.items) return null
  const existing = choices.items.find(row => matches(row, item))
  if (!existing && removeOnly) return null
  const update = !removeOnly && existing && existing.revision !== item.revision
  const text = !existing ? '选入项目' : update ? '更新项目版本' : '移出项目'
  const projectName = choices.project.name
  return <button tabIndex={0} type="button" className="control-chip" disabled={choices.busy}
    title={text + ' · ' + projectName}
    aria-label={text + ' ' + label} onClick={() => {
      if (!mounted.current) return
      if (update) return choices.refresh({ op: 'update', item, expectedRevision: existing.revision })
      return choices.refresh(existing ? { op: 'remove', item: existing } : { op: 'select', item })
    }}>{text}{!removeOnly && <span className="local-target-name">{projectName}</span>}</button>
}

export function ProjectChoices({ choices, inventory, previews, preferences }: {
  choices: Choices
  inventory: LocalResource[]
  previews: ReadonlyMap<string, ResourcePreview>
  preferences: ResourcePreferences
}) {
  const [github, setGithub] = useState(false)
  const { items, busy, unknown, project } = choices
  if (!project) return null
  const available = new Map(inventory.map(item => [item.id, item]))
  const stale = items?.filter(mark => available.get(mark.id)?.revision !== mark.revision).length ?? 0
  return <div className="local-project-choices">
    <div className="local-project-header">
      {busy && <span role="status">{items ? '正在保存选择…' : '正在读取选择…'}</span>}
      {unknown && <p role="status">未能确认项目选择，请重新读取。如文件有变更，请重新扫描。
        <button tabIndex={0} type="button" className="control-link" onClick={() => choices.refresh()}>重新读取</button>
      </p>}
      {items && !busy && <span role="status">本项目已选 {items.length - stale} 项
        {!!stale && ' · ' + stale + ' 项已变更或无法核对'}</span>}
      <button tabIndex={0} type="button" className="control-chip" aria-expanded={github}
        onClick={() => setGithub(!github)}>GitHub 只读工具</button>
    </div>
    {items && items.length > 0 && <details className="local-selected-rows">
      <summary>管理项目选择</summary>
      {items.map((mark, i) => {
        const item = available.get(mark.id)
        const fresh = item?.revision === mark.revision
        const hidden = preferences.get(mark.id) === 'hidden'
        const preview = fresh && !hidden ? previews.get(mark.id) : undefined
        const server = preview?.kind === 'mcp' && preview.servers.find(s => s.id === mark.serverId)
        const kind = mark.serverId ? 'MCP 服务器' : 'Skill'
        const label = hidden ? '已隐藏的 ' + kind : item
          ? sources[item.source] + ' · ' + (mark.serverId ? (server ? server.name : kind) : item.name)
          : kind
        return <div className="local-selected-choice" key={mark.id + mark.serverId}>
          <span>{i + 1}. {label}
            {!fresh ? <small>原版本无法核对。可预览新版后更新，或移出项目。</small>
              : mark.serverId && !server && !hidden && <small>预览该配置可核对服务器名称。</small>}
          </span>
          <ProjectChoice choices={choices} item={mark} label={'第 ' + (i + 1) + ' 项 ' + label} removeOnly />
        </div>
      })}
    </details>}
    {github && <ProjectGithubMcpCard projectId={project.id} />}
  </div>
}
