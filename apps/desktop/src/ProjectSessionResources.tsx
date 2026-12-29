import { invoke } from '@tauri-apps/api/core'
import {
  parseLocalResources, parseProjectResources, parseResourcePreview, readPreferences, sources,
  type LocalResource, type ProjectResource, type ResourcePreview,
} from './localResourcesModel'
import type { AgentId } from './agentCapability'
import type { SessionResource } from './projectContextModel'

type Row = { file: LocalResource; saved: ProjectResource[]; preview?: ResourcePreview }
export type Catalog = { rows: Row[]; hidden: number; exclusive: number; stale: number; partial: boolean }
type Portion = SessionResource['portion']

// No scan on open. List only the explicitly chosen project. Opening one
// description never implicitly reads the other files or attaches a body.
export async function sessionCatalog(projectId: number, recipient: AgentId, active: () => boolean): Promise<Catalog> {
  try {
    const raw = await invoke<unknown>('local_resource_request', { request: { op: 'list', projectId } })
    const marks = parseProjectResources(raw, projectId)
    if (!active() || !marks) throw new Error()
    const result: Catalog = { rows: [], hidden: 0, exclusive: 0, stale: 0, partial: false }
    const prefs = readPreferences()
    const shown = marks.filter(mark => prefs.get(mark.id) !== 'hidden')
    result.hidden = marks.length - shown.length
    if (!shown.length) return result
    const inventory = parseLocalResources(await invoke<unknown>('local_resources_snapshot'))
    if (!inventory) throw new Error()
    result.partial = inventory.partial
    const files = new Map(inventory.items.map(item => [item.id, item]))
    const groups = new Map<string, Row>()
    for (const mark of shown) {
      const file = files.get(mark.id)
      if (!file || file.revision !== mark.revision || (file.kind === 'mcp') !== (mark.serverId !== null)) {
        result.stale++
        continue
      }
      // Scope is derived from the discovered directory, never from a Skill
      // header or a saved title. The host checks it again before any content.
      if (file.kind === 'skill' && file.source !== 'shared' &&
          !(file.source === 'codex' && recipient === 'codex') &&
          !(file.source === 'deepseek' && recipient === 'deepseek-harness') &&
          !(file.source === 'antigravity' && recipient === 'antigravity')) {
        result.exclusive++
        continue
      }
      const row: Row = groups.get(file.id) ?? { file, saved: [] }
      row.saved.push(mark)
      groups.set(file.id, row)
    }
    result.rows = Array.from(groups.values())
    return result
  } catch {
    throw '无法核对项目资源。请在“本地资源”检查项目选择或重新扫描。'
  }
}

export async function withDetails(catalog: Catalog, file: LocalResource): Promise<Catalog> {
  try {
    const { id, revision } = file
    const response = await invoke<unknown>('local_resource_request', { request: { op: 'preview', id, revision } })
    const preview = parseResourcePreview(response, file)
    if (!preview) throw new Error()
    return { ...catalog, rows: catalog.rows.map(row => row.file === file ? { ...row, preview } : row) }
  } catch {
    throw '无法核对这项资源的公开信息。请在“本地资源”中预览并更新项目版本。'
  }
}

export function ProjectSessionResources({ catalog, selected, busy, onLoad, onDetails, onSelect }: {
  catalog: Catalog | null; selected: SessionResource[]; busy: boolean
  onLoad: () => void; onDetails: (file: LocalResource) => void; onSelect: (next: SessionResource[]) => void
}) {
  function update(item: ProjectResource, portion: Portion | null) {
    if (busy) return
    const remaining = selected.filter(choice => choice.item !== item)
    if (portion && remaining.length >= 4) return
    onSelect(portion ? [...remaining, { item, portion }] : remaining)
  }
  return <section className="pc-session-resources" aria-label="本次会话资源">
    <div className="pc-actions">
      <button type="button" disabled={busy} tabIndex={0} onClick={onLoad}>
        {catalog ? '重新载入并清空选择' : '选择项目 Skill 或 MCP'}
      </button>
      {selected.length > 0 && <button type="button" tabIndex={0} disabled={busy} onClick={() => onSelect([])}>
        清除本次资源（{selected.length}）
      </button>}
    </div>
    {catalog && <>
      <small>仅附加到新会话的首条消息。最多选 4 项，合计 24 KiB。先核对来源，预览后再确认。不会安装 Skill 或启动 MCP。</small>
      {!catalog.rows.length && <p>暂无可选资源。请在设置的“本地资源”中预览并选入这个项目。</p>}
      {!!catalog.stale && <small>{catalog.stale} 项版本变化或无法读取，请在“本地资源”中核对并更新。</small>}
      {!!catalog.exclusive && <small>已略过 {catalog.exclusive} 项其他 Agent 的专属 Skill。可选用共享目录中的 Skill。</small>}
      {!!catalog.hidden && <small>已略过 {catalog.hidden} 项隐藏资源。</small>}
      {catalog.partial && <small>仅显示这次扫描能核对的项目资源。</small>}
      {catalog.rows.map(({ file, saved, preview }) => {
        const label = sources[file.source] + ' · ' + file.name
        return <div key={file.id} className="pc-entry">
          <strong>{label}</strong>
          {!preview && <button type="button" disabled={busy} tabIndex={0}
            onClick={() => onDetails(file)} aria-label={'查看公开信息 ' + label}>查看公开信息</button>}
          {preview?.kind === 'skill' && saved[0] && <>
            <span>{preview.name} · {preview.description}</span>
            <label>本次附加
              <select aria-label={'附加 ' + label} tabIndex={0} disabled={busy}
                value={selected.find(r => r.item === saved[0])?.portion ?? ''}
                onChange={event => {
                  const v = event.target.value
                  update(saved[0]!, v === 'description' || v === 'markdown' ? v : null)
                }}>
                <option value="">不附加</option>
                <option value="description" disabled={selected.length >= 4 && !selected.some(r => r.item === saved[0])}>仅名称和说明</option>
                <option value="markdown" disabled={file.bytes > 32768 || (selected.length >= 4 && !selected.some(r => r.item === saved[0]))}>
                  说明与 Markdown 正文
                </option>
              </select>
            </label>
            <small>正文上限 16 KiB，文件上限 32 KiB。不附加脚本和链接目标。</small>
          </>}
          {preview?.kind === 'mcp' && saved.map(item => {
            const server = preview.servers.find(server => server.id === item.serverId)
            if (!server || server.disabled || server.transport === 'unknown') {
              return <small key={item.serverId}>已选服务不可用或状态无法核对，请回到本地资源检查。</small>
            }
            const checked = selected.some(row => row.item === item)
            return <label key={item.serverId}>
              <input type="checkbox" tabIndex={0} checked={checked} disabled={busy || (!checked && selected.length >= 4)}
                aria-label={'仅附加声明 ' + server.name}
                onChange={event => update(item, event.target.checked ? 'declaration' : null)} />
              仅附加 {server.name} 的声明
              <small>{server.tools.length ? '工具名 · ' + server.tools.join('、') : '未列出工具名'} · 未验证连接，不授予调用权</small>
            </label>
          })}
        </div>
      })}
    </>}
  </section>
}
