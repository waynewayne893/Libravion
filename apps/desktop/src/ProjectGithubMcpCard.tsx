import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'

const OFFICIAL_ISSUES_READONLY_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/issues/readonly'
const ISSUE_LIST_TOOL = 'list_issues'
const LOCAL_FIXTURE_SOURCE = 'local_fixture' as const
const LIVE_SOURCE = 'github_mcp' as const

type GithubMcpBinding = { projectId: number; repository: string; readOnlyEnabled: boolean; updatedAtMs: number }
type IssueRow = { number: number; title: string; state: string; author: string | null; labels: string[]; updatedAt: string | null }
type IssueList = {
  source: typeof LOCAL_FIXTURE_SOURCE | typeof LIVE_SOURCE
  live: boolean
  notice: string
  repository: string
  endpoint: string
  issues: IssueRow[]
  totalCount: number | null
}

// Same canonical form as the host gate: owner/repo, lower case, github.com only.
function normalizeRepository(value: string): string | null {
  const raw = value.trim()
  if (!raw || raw.length > 300 || /[\s\u0000-\u001f\u007f]/.test(raw)) return null
  let rest = raw
  const lower = raw.toLowerCase()
  for (const prefix of ['https://github.com/', 'http://github.com/', 'github.com/']) {
    if (lower.startsWith(prefix)) {
      rest = raw.slice(prefix.length)
      break
    }
  }
  if (rest.toLowerCase().startsWith('git@github.com:')) rest = rest.slice('git@github.com:'.length)
  rest = rest.replace(/\/+$/, '')
  if (rest.endsWith('.git')) rest = rest.slice(0, -4)
  const parts = rest.split('/')
  if (parts.length !== 2) return null
  const owner = parts[0]!
  const repo = parts[1]!
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)) return null
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..') return null
  return (owner + '/' + repo).toLowerCase()
}

function errorDetail(error: unknown): string {
  if (typeof error === 'string' && error.trim()) return error.trim()
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  return ''
}

function parseBinding(value: unknown, projectId: number): GithubMcpBinding | null {
  if (value === null) return null
  if (!value || typeof value !== 'object') throw new Error('invalid github mcp binding')
  const item = value as Record<string, unknown>
  if (
    item.projectId !== projectId ||
    typeof item.repository !== 'string' ||
    normalizeRepository(item.repository) !== item.repository ||
    typeof item.readOnlyEnabled !== 'boolean' ||
    typeof item.updatedAtMs !== 'number' ||
    !Number.isFinite(item.updatedAtMs) ||
    item.updatedAtMs < 0
  ) {
    throw new Error('invalid github mcp binding')
  }
  return {
    projectId,
    repository: item.repository,
    readOnlyEnabled: item.readOnlyEnabled,
    updatedAtMs: item.updatedAtMs,
  }
}

function parseIssue(value: unknown): IssueRow {
  if (!value || typeof value !== 'object') throw new Error('invalid issue row')
  const item = value as Record<string, unknown>
  if (
    typeof item.number !== 'number' ||
    !Number.isSafeInteger(item.number) ||
    item.number <= 0 ||
    typeof item.title !== 'string' ||
    typeof item.state !== 'string' ||
    (item.author !== null && typeof item.author !== 'string') ||
    !Array.isArray(item.labels) ||
    !item.labels.every(label => typeof label === 'string') ||
    (item.updatedAt !== null && typeof item.updatedAt !== 'string')
  ) {
    throw new Error('invalid issue row')
  }
  return {
    number: item.number,
    title: item.title,
    state: item.state,
    author: item.author as string | null,
    labels: item.labels as string[],
    updatedAt: item.updatedAt as string | null,
  }
}

function parseIssueList(value: unknown, repository: string): IssueList {
  if (!value || typeof value !== 'object') throw new Error('invalid issue list')
  const item = value as Record<string, unknown>
  const source = item.source
  if (
    (source !== LOCAL_FIXTURE_SOURCE && source !== LIVE_SOURCE) ||
    item.live !== (source === LIVE_SOURCE) ||
    item.repository !== repository ||
    item.endpoint !== OFFICIAL_ISSUES_READONLY_ENDPOINT ||
    typeof item.notice !== 'string' ||
    !Array.isArray(item.issues) ||
    !(item.totalCount === null || (typeof item.totalCount === 'number' && Number.isSafeInteger(item.totalCount) && item.totalCount >= 0))
  ) {
    throw new Error('invalid issue list')
  }
  return {
    source,
    live: source === LIVE_SOURCE,
    notice: item.notice,
    repository,
    endpoint: OFFICIAL_ISSUES_READONLY_ENDPOINT,
    issues: item.issues.map(parseIssue),
    totalCount: item.totalCount as number | null,
  }
}

export function ProjectGithubMcpCard({ projectId }: { projectId: number | null }) {
  if (projectId === null || !Number.isSafeInteger(projectId) || projectId <= 0) return null
  // Different project means a different selection lifetime, including A → B → A.
  return <ProjectGithubMcpSelection key={projectId} projectId={projectId} />
}

function ProjectGithubMcpSelection({ projectId }: { projectId: number }) {
  const [binding, setBinding] = useState<GithubMcpBinding | null>(null)
  const [repositoryInput, setRepositoryInput] = useState('')
  const [known, setKnown] = useState(false)
  const [operation, setOperation] = useState<'read' | 'save' | 'enable' | 'disable' | 'list' | null>('read')
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<IssueList | null>(null)
  const alive = useRef(false)
  const busy = useRef(true)
  const epoch = useRef(0)

  function begin(next: 'save' | 'enable' | 'disable' | 'list') {
    const token = ++epoch.current
    busy.current = true
    setOperation(next)
    setError('')
    return token
  }

  function settle(token: number) {
    if (!alive.current || epoch.current !== token) return
    busy.current = false
    setOperation(null)
  }

  useEffect(() => {
    alive.current = true
    const token = ++epoch.current
    busy.current = true
    setOperation('read')
    setError('')
    setIssues(null)
    setBinding(null)
    setRepositoryInput('')
    setKnown(false)
    void invoke<unknown>('read_project_github_mcp', { projectId })
      .then(value => {
        if (!alive.current || epoch.current !== token) return
        try {
          const parsed = parseBinding(value, projectId)
          setBinding(parsed)
          setRepositoryInput(parsed?.repository ?? '')
          setKnown(true)
        } catch {
          setError('未能读取 GitHub MCP 绑定。')
        }
      })
      .catch(() => {
        if (!alive.current || epoch.current !== token) return
        setError('未能读取 GitHub MCP 绑定。')
      })
      .finally(() => {
        if (!alive.current || epoch.current !== token) return
        busy.current = false
        setOperation(null)
      })
    return () => { alive.current = false; epoch.current += 1 }
  }, [projectId])

  const normalizedInput = normalizeRepository(repositoryInput)
  const savedMatchesInput = binding !== null && normalizedInput === binding.repository
  const canSave = operation === null && normalizedInput !== null && normalizedInput !== binding?.repository
  const canToggle = operation === null && binding !== null && savedMatchesInput
  const canList = operation === null && binding?.readOnlyEnabled === true && savedMatchesInput

  async function saveRepository() {
    if (!alive.current || busy.current || !canSave) return
    const token = begin('save')
    try {
      const next = parseBinding(
        await invoke<unknown>('set_project_github_repository', { projectId, repository: repositoryInput }),
        projectId,
      )
      if (!next) throw new Error('invalid github mcp binding')
      if (!alive.current || epoch.current !== token) return
      setBinding(next)
      setRepositoryInput(next.repository)
      setIssues(null)
      setKnown(true)
    } catch (cause) {
      if (!alive.current || epoch.current !== token) return
      setError(errorDetail(cause) || '未能保存 GitHub 仓库。')
    } finally {
      settle(token)
    }
  }

  async function toggleEnabled() {
    if (!alive.current || busy.current || !binding || !savedMatchesInput) return
    const nextEnabled = !binding.readOnlyEnabled
    const token = begin(nextEnabled ? 'enable' : 'disable')
    try {
      const next = parseBinding(
        await invoke<unknown>('set_project_github_mcp_enabled', {
          projectId,
          repository: binding.repository,
          enabled: nextEnabled,
        }),
        projectId,
      )
      if (!next) throw new Error('invalid github mcp binding')
      if (!alive.current || epoch.current !== token) return
      setBinding(next)
      setIssues(null)
    } catch (cause) {
      if (!alive.current || epoch.current !== token) return
      setError(errorDetail(cause) || '未能更新 GitHub MCP 只读开关。')
    } finally {
      settle(token)
    }
  }

  async function loadIssues() {
    if (!alive.current || busy.current || !binding || !binding.readOnlyEnabled || !savedMatchesInput) return
    const token = begin('list')
    try {
      const [owner, repo] = binding.repository.split('/')
      const value = await invoke<unknown>('github_mcp_call', {
        request: {
          projectId,
          repository: binding.repository,
          tool: ISSUE_LIST_TOOL,
          arguments: { owner, repo },
        },
      })
      if (!alive.current || epoch.current !== token) return
      setIssues(parseIssueList(value, binding.repository))
    } catch (cause) {
      if (!alive.current || epoch.current !== token) return
      setIssues(null)
      setError(errorDetail(cause) || '未能读取 Issue 列表。')
    } finally {
      settle(token)
    }
  }

  function updateRepository(value: string) {
    setRepositoryInput(value)
    setError('')
    setIssues(null)
  }

  return (
    <section className="alpha2-card alpha2-github-card" aria-label="项目 GitHub MCP 只读入口">
      <div className="alpha2-card-row">
        <div>
          <strong>GitHub MCP · Issue 只读入口</strong>
          <small>官方 GitHub MCP 的 issues 只读工具集；手动绑定并开启，默认关闭。首版只允许 list_issues。</small>
          <small>绑定仓库不等于 GitHub 授权。宿主在每次调用前核对项目、绑定仓库与工具白名单。</small>
          <small>
            {operation === 'read'
              ? '正在读取 GitHub MCP 状态…'
              : binding
                ? (binding.readOnlyEnabled
                    ? '已绑定 ' + binding.repository + ' · 已开启只读（仅 list_issues）'
                    : '已绑定 ' + binding.repository + ' · 尚未开启（默认关闭）')
                : known ? '尚未绑定 GitHub 仓库。' : 'GitHub MCP 状态暂未确认。'}
          </small>
        </div>
        {binding && (
          <span className={'control-chip ' + (binding.readOnlyEnabled ? 'is-ready' : 'is-idle')}>
            {binding.readOnlyEnabled ? '只读已开启' : '只读未开启'}
          </span>
        )}
      </div>

      <div className="alpha2-github-form">
        <label htmlFor={'github-repo-' + projectId}>GitHub 仓库（owner/repo）</label>
        <input
          id={'github-repo-' + projectId}
          aria-label="GitHub 仓库 owner/repo"
          placeholder="owner/repo"
          value={repositoryInput}
          disabled={operation !== null}
          spellCheck={false}
          autoComplete="off"
          onChange={event => updateRepository(event.target.value)}
        />
        <button type="button" className="control-chip" disabled={!canSave} onClick={() => void saveRepository()}>
          {operation === 'save' ? '正在保存…' : '保存仓库'}
        </button>
      </div>
      <small className="alpha2-github-hint">输入 owner/repo，或 github.com 仓库地址。更换仓库会关闭之前的只读开关。</small>

      <div className="alpha2-card-row">
        <div>
          <strong>手动开启只读</strong>
          <small>关闭时不会发出任何 GitHub MCP 调用。已保存的绑定：{binding?.repository ?? '未绑定'}</small>
          {binding && !savedMatchesInput && <small>仓库输入已更改，先保存仓库再开启。</small>}
        </div>
        <div className="alpha2-activity-actions">
          <button
            type="button"
            className="control-chip"
            aria-pressed={binding?.readOnlyEnabled ?? false}
            disabled={!canToggle}
            onClick={() => void toggleEnabled()}
          >
            {operation === 'enable'
              ? '正在开启…'
              : operation === 'disable'
                ? '正在关闭…'
                : binding?.readOnlyEnabled ? '关闭只读' : '开启只读'}
          </button>
          <button type="button" className="control-chip" disabled={!canList} onClick={() => void loadIssues()}>
            {operation === 'list' ? '正在读取…' : '查看 Issue 列表'}
          </button>
        </div>
      </div>
      <small className="alpha2-github-hint">读取时宿主使用本机 GitHub CLI 登录（gh auth login）访问官方 GitHub MCP 远程只读端点；凭据仅在宿主内存中使用，不进入前端或日志，不写入 GitHub。</small>

      {error && <p className="alpha2-github-error" role="status">{error}</p>}

      {issues && binding?.readOnlyEnabled && savedMatchesInput && (
        <section className="alpha2-github-issues" aria-label={issues.live ? 'GitHub Issue 列表' : '本地合成 Issue 列表'}>
          <div className="alpha2-card-row">
            <div>
              <strong>{issues.live ? 'GitHub Issue 列表' : '本地合成 Issue 列表'} · {issues.repository}</strong>
              <small>{issues.notice}</small>
            </div>
            <span className={'control-chip ' + (issues.live ? 'is-ready' : 'is-idle')}>
              {issues.live ? 'GitHub MCP · 实时只读' : '本地样例 · 非实时'}
            </span>
          </div>
          {issues.issues.length === 0 ? (
            <p className="alpha2-github-hint">{issues.live ? '该仓库没有返回 Issue。' : '本地样例没有 Issue。'}</p>
          ) : (
            <ol>
              {issues.issues.map(issue => (
                <li key={issue.number}>
                  <div>
                    <strong>#{issue.number} {issue.title}</strong>
                    <small>
                      {issue.state}
                      {issue.author ? ' · ' + issue.author : ''}
                      {issue.labels.length ? ' · ' + issue.labels.join(', ') : ''}
                    </small>
                    {issue.updatedAt && <small>更新于 {issue.updatedAt}</small>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </section>
  )
}
