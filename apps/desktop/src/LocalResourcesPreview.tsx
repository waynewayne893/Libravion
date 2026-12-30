import { useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { parseResourcePreview, sources, type LocalResource, type ResourcePreview } from './localResourcesModel'
import { LocalMcpCheck } from './LocalMcpCheck'
import { McpImport, ProjectChoice, type useProjectChoices } from './LocalResourcesProject'

const transport = { command: '本地命令', endpoint: '服务地址', unknown: '连接方式未知' }

function previewFailure(code: unknown) {
  switch (code) {
    case 'private': return '没有可安全显示的公开名称和说明。可在 Finder 中核对原文件。'
    case 'changed': return '此文件已变更或已移除，请重新扫描。'
    case 'limit': return '此配置超过 256 KB，无法预览。'
    case 'unsupported': return '未识别可安全读取的 mcpServers 配置，请核对文件格式。'
    default: return '无法安全预览。请核对文件权限或重新扫描。'
  }
}

export function LocalResourcePreview({ item, label, preview, onPreview, choices, activeProjectId }: {
  activeProjectId: number | null
  item: LocalResource
  label: string
  preview: ResourcePreview | undefined
  onPreview: (next: ResourcePreview | null) => void
  choices: ReturnType<typeof useProjectChoices>
}) {
  const active = useRef(false)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  const { id, revision } = item
  async function inspect() {
    if (!active.current || pending.current) return
    if (preview) return onPreview(null)
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const value = await invoke<unknown>('local_resource_request', { request: { op: 'preview', id, revision } })
      if (!active.current) return
      const parsed = parseResourcePreview(value, item)
      if (parsed) onPreview(parsed)
      else setError(previewFailure(null))
    } catch (cause) {
      if (active.current) setError(previewFailure(cause))
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }

  const action = preview ? '清除预览' : item.kind === 'skill' ? '预览公开说明' : '查看服务器与工具'
  return <>
    <button tabIndex={0} type="button" className="control-chip" disabled={busy} onClick={inspect}
      aria-label={action + ' ' + label} aria-expanded={!!preview}>{busy ? '正在核对…' : action}</button>
    {error && <p role="status">{error}</p>}
    {preview?.kind === 'skill' && <div className="local-public-preview">
      <strong>{preview.name}</strong>
      <p>{preview.description}</p>
      <p>{item.source === 'shared' ? '共享 Skill，可在支持资源交接的会话中选用。'
        : item.source === 'claude' || item.source === 'cursor' ? '专属 Skill，当前接入不支持附加到会话。'
        : '专属 Skill，仅供 ' + sources[item.source] + ' 会话选用。'}</p>
      <ProjectChoice choices={choices} item={{ id, revision, serverId: null }} label={label} />
    </div>}
    {preview?.kind === 'mcp' && <div className="local-mcp-preview">
      {preview.partial && <p role="status">部分服务器或工具名无法安全列出，结果不完整。</p>}
      {preview.servers.length === 0 ? <p>没有可显示的服务器。</p>
        : <p>以下为配置声明。预览不启动服务，实际工具需另行核对。</p>}
      <McpImport choices={choices} file={item} preview={preview} />
      {preview.servers.map(server => {
        const disabled = server.disabled === true
        const state = disabled ? '配置已停用' : server.disabled === false ? '配置已启用' : '配置未注明开关'
        return <div className="local-public-preview" key={server.id}>
          <strong>{server.name}</strong>
          <p>{transport[server.transport]} · {state} · 运行状态未知</p>
          <p>{disabled || server.transport === 'unknown' ? '暂不可选入' : '可引用声明'} · 未授予 Agent 调用权限</p>
          <p>{server.tools.length ? '声明工具　' + server.tools.join('、') : '未列出工具名称'}</p>
          {server.excludedTools.length > 0 && <p>排除工具　{server.excludedTools.join('、')}</p>}
          {!disabled && server.transport !== 'unknown' &&
            <ProjectChoice choices={choices} item={{ id, revision, serverId: server.id }}
              label={label + ' · ' + server.name} />}
          {!disabled && !preview.partial && item.source === 'codex' && server.transport === 'command' &&
            choices.project && choices.items?.some(mark => mark.id === id && mark.serverId === server.id &&
              mark.revision === revision) &&
            (choices.project.id === activeProjectId
              ? <LocalMcpCheck key={choices.project.id + revision + server.id} projectId={choices.project.id}
                  item={{ id, revision, serverId: server.id }} server={server} busy={choices.busy} />
              : <p>请先切换到此项目，再核对工具列表。</p>)}
        </div>
      })}
    </div>}
  </>
}
