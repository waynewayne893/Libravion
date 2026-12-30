import { ProjectGithubNote } from './ProjectGithubNote'
import { conversationText } from './conversationText'
import { GithubEvidenceLookup, GithubEvidenceResult, GithubReference, checkEvidence, draftLabel,
  type EvidenceTarget, type EvidenceCheck } from './ProjectGithubEvidence'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'

const OFFICIAL_ISSUES_READONLY_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/issues/readonly'
const OFFICIAL_PULL_REQUESTS_READONLY_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/pull_requests/readonly'
const OFFICIAL_REPOS_READONLY_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/repos/readonly'
const LIVE_SOURCE = 'github_mcp' as const
const TOOL = {
  repository: 'search_repositories',
  issues: 'list_issues',
  pullRequests: 'list_pull_requests',
  branches: 'list_branches',
  commits: 'list_commits',
} as const
type ResultResource = 'repository' | 'issues' | 'pullRequests' | 'branches' | 'commits'

const ENDPOINTS: Record<ResultResource, string> = {
  repository: OFFICIAL_REPOS_READONLY_ENDPOINT,
  issues: OFFICIAL_ISSUES_READONLY_ENDPOINT,
  pullRequests: OFFICIAL_PULL_REQUESTS_READONLY_ENDPOINT,
  branches: OFFICIAL_REPOS_READONLY_ENDPOINT,
  commits: OFFICIAL_REPOS_READONLY_ENDPOINT,
}
const RESOURCE_TITLES: Record<ResultResource, string> = {
  repository: 'GitHub 仓库信息',
  issues: 'GitHub Issue 列表',
  pullRequests: 'GitHub Pull Request 列表',
  branches: 'GitHub 分支列表',
  commits: 'GitHub 提交列表',
}
const BUTTON_LABELS: Record<ResultResource, string> = {
  repository: '查看仓库信息',
  issues: '查看 Issue 列表',
  pullRequests: '查看 Pull Request',
  branches: '查看分支',
  commits: '查看提交',
}
const LOADING_LABELS: Record<ResultResource, string> = {
  repository: '正在读取仓库信息…',
  issues: '正在读取 Issue…',
  pullRequests: '正在读取 PR…',
  branches: '正在读取分支…',
  commits: '正在读取提交…',
}
const RESOURCE_ORDER: readonly ResultResource[] = ['repository', 'issues', 'pullRequests', 'branches', 'commits']

type GithubMcpBinding = { projectId: number; repository: string; readOnlyEnabled: boolean; updatedAtMs: number }
type IssueRow = { number: number; title: string; state: string; author: string | null; labels: string[]; updatedAt: string | null }
type IssueList = {
  source: typeof LIVE_SOURCE; live: true; notice: string; repository: string; endpoint: string
  issues: IssueRow[]; totalCount: number | null
}
type RepositoryInfo = {
  fullName: string; description: string | null; defaultBranch: string | null
  private: boolean | null; archived: boolean | null; updatedAt: string | null; openIssuesCount: number | null
}
type RepositoryView = {
  source: typeof LIVE_SOURCE; live: true; notice: string; repository: string; endpoint: string
  repositoryInfo: RepositoryInfo
}
type PullRequestRow = { number: number; title: string; state: string; draft: boolean | null; author: string | null; updatedAt: string | null }
type PullRequestList = {
  source: typeof LIVE_SOURCE; live: true; notice: string; repository: string; endpoint: string
  pullRequests: PullRequestRow[]
}
type BranchRow = { name: string; sha: string; protected: boolean | null }
type BranchList = {
  source: typeof LIVE_SOURCE; live: true; notice: string; repository: string; endpoint: string
  branches: BranchRow[]
}
type CommitRow = { sha: string; message: string; authorName: string | null; authoredAt: string | null }
type CommitList = {
  source: typeof LIVE_SOURCE; live: true; notice: string; repository: string; endpoint: string
  commits: CommitRow[]
}
export type LoadedResult =
  | { resource: 'repository'; data: RepositoryView }
  | { resource: 'issues'; data: IssueList }
  | { resource: 'pullRequests'; data: PullRequestList }
  | { resource: 'branches'; data: BranchList }
  | { resource: 'commits'; data: CommitList }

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

// IPC failures can include internal paths or a transport's response. Render
// only fixed messages for recognized host codes, even on older clients.
const failures = new Map([
  ['invalid_repository', '请输入有效的 GitHub 仓库名（owner/repo）。'],
  ['not_bound', '请先保存 GitHub 仓库。'],
  ['project_not_found', '项目已移除，请重新选择。'],
  ['project_not_selected', '当前项目已变化，请返回目标项目。'],
  ['repository_mismatch', '目标仓库与项目绑定的仓库不一致，请重新核对。'],
  ['grant_changed', '读取期间授权已变化。请核对仓库，重新读取。'],
  ['not_enabled', '请先为当前仓库开启只读访问。'],
  ['github_auth_unavailable', '未能确认 GitHub CLI 登录。请先在本机完成 GitHub 官方登录。'],
  ['github_mcp_protocol', 'GitHub 未确认兼容的工具协议。本次未取得结果。'],
  ['discovery_incomplete', '未能核对完整工具列表，未调用工具。'],
  ['tool_unavailable', '当前 GitHub 只读端点没有提供所选工具，未调用工具。'],
  ['transport_error', 'GitHub MCP 调用未返回有效结果。请核对权限和请求范围。'],
  ['github_mcp_network_error', '无法连接 GitHub MCP。请检查网络后重试。'],
  ['github_mcp_http_error', 'GitHub 拒绝了本次请求。请检查仓库权限与登录状态。'],
  ['invalid_response', 'GitHub 返回的数据不完整或无法识别。'],
  ['repository_not_found', '未找到该仓库，请确认名称与访问权限。'],
  ['cancelled', '已取消本次读取。'],
  ['busy', '工作区忙，请稍后重试。'],
  ['offline', '当前为离线模式，无法读取 GitHub。'],
])

function errorDetail(error: unknown): string {
  const value = typeof error === 'string' ? error
    : error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : ''
  const code = /\(([a-z_]+)\)$/.exec(value)?.[1] ?? value
  return failures.get(code) ?? ''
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
    !Number.isSafeInteger(item.updatedAtMs) ||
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

// Screen again at the WebView boundary, including older host responses.
function displayField(value: string, multiline = false): string {
  if (value.length > (multiline ? 8192 : 2048)
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u2028-\u202e\u2060-\u206f\ufeff]/.test(value)
    || (!multiline && /[\r\n\t]/.test(value))
    || /gh[oprsu]_|github_pat_|bearer\s|sk-(?:proj|ant)-|system[-_]reminder|(?:token|password|secret|cookie|api[_-]?key)["']?\s*[:=]/i.test(value)
    || conversationText(value) !== value) return '〔内容已隐藏〕'
  return value
}

function distinctRows<T>(rows: T[], key: (row: T) => string | number): T[] {
  if (rows.length > 100 || new Set(rows.map(key)).size !== rows.length) throw new Error('invalid row set')
  return rows
}

function publicState(value: string) {
  return /^(?:open|closed)$/i.test(value) ? value : 'UNKNOWN'
}

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error('invalid text field')
  return displayField(value)
}
function boolOrNull(value: unknown): boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'boolean') throw new Error('invalid boolean field')
  return value
}
function countOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('invalid count')
  return value
}
function isSha(value: unknown): value is string {
  return typeof value === 'string' && !/^0+$/.test(value) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value)
}

function parseLiveEnvelope(value: unknown, resource: ResultResource, repository: string): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Error('invalid github read result')
  const item = value as Record<string, unknown>
  if (
    item.source !== LIVE_SOURCE || item.live !== true ||
    item.repository !== repository || item.endpoint !== ENDPOINTS[resource] ||
    typeof item.notice !== 'string'
  ) {
    throw new Error('invalid github read envelope')
  }
  return item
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
    title: displayField(item.title),
    state: publicState(item.state),
    author: textOrNull(item.author),
    labels: item.labels.slice(0, 100).map(label => displayField(label)),
    updatedAt: textOrNull(item.updatedAt),
  }
}

function parseIssueList(value: unknown, repository: string): IssueList {
  const item = parseLiveEnvelope(value, 'issues', repository)
  if (
    !Array.isArray(item.issues) ||
    !(item.totalCount === null || (typeof item.totalCount === 'number' && Number.isSafeInteger(item.totalCount) && item.totalCount >= 0))
  ) {
    throw new Error('invalid issue list')
  }
  return {
    source: LIVE_SOURCE,
    live: true,
    notice: displayField(item.notice as string),
    repository,
    endpoint: ENDPOINTS.issues,
    issues: distinctRows(item.issues.map(parseIssue), row => row.number),
    totalCount: item.totalCount as number | null,
  }
}

function parseRepositoryView(value: unknown, repository: string): RepositoryView {
  const item = parseLiveEnvelope(value, 'repository', repository)
  if (!item.repositoryInfo || typeof item.repositoryInfo !== 'object') throw new Error('invalid repository info')
  const info = item.repositoryInfo as Record<string, unknown>
  if (typeof info.fullName !== 'string' || info.fullName !== repository) throw new Error('repository mismatch')
  return {
    source: LIVE_SOURCE, live: true, notice: displayField(item.notice as string), repository, endpoint: ENDPOINTS.repository,
    repositoryInfo: {
      fullName: info.fullName,
      description: textOrNull(info.description),
      defaultBranch: textOrNull(info.defaultBranch),
      private: boolOrNull(info.private),
      archived: boolOrNull(info.archived),
      updatedAt: textOrNull(info.updatedAt),
      openIssuesCount: countOrNull(info.openIssuesCount),
    },
  }
}

function parsePullRequestRow(value: unknown): PullRequestRow {
  if (!value || typeof value !== 'object') throw new Error('invalid pull request row')
  const item = value as Record<string, unknown>
  if (
    typeof item.number !== 'number' || !Number.isSafeInteger(item.number) || item.number <= 0 ||
    typeof item.title !== 'string' || typeof item.state !== 'string' || (item.draft !== null && typeof item.draft !== 'boolean') ||
    (item.author !== null && typeof item.author !== 'string') ||
    (item.updatedAt !== null && typeof item.updatedAt !== 'string')
  ) {
    throw new Error('invalid pull request row')
  }
  return {
    number: item.number, title: displayField(item.title), state: publicState(item.state), draft: item.draft,
    author: textOrNull(item.author), updatedAt: textOrNull(item.updatedAt),
  }
}

function parsePullRequestList(value: unknown, repository: string): PullRequestList {
  const item = parseLiveEnvelope(value, 'pullRequests', repository)
  if (!Array.isArray(item.pullRequests)) throw new Error('invalid pull request list')
  return {
    source: LIVE_SOURCE, live: true, notice: displayField(item.notice as string), repository,
    endpoint: ENDPOINTS.pullRequests, pullRequests: distinctRows(item.pullRequests.map(parsePullRequestRow), row => row.number),
  }
}

function parseBranchRow(value: unknown): BranchRow {
  if (!value || typeof value !== 'object') throw new Error('invalid branch row')
  const item = value as Record<string, unknown>
  if (typeof item.name !== 'string' || !item.name || !isSha(item.sha) || (item.protected !== null && typeof item.protected !== 'boolean')) {
    throw new Error('invalid branch row')
  }
  if (displayField(item.name) !== item.name) throw new Error('invalid branch')
  return { name: item.name, sha: item.sha.toLowerCase(), protected: item.protected }
}

function parseBranchList(value: unknown, repository: string): BranchList {
  const item = parseLiveEnvelope(value, 'branches', repository)
  if (!Array.isArray(item.branches)) throw new Error('invalid branch list')
  return {
    source: LIVE_SOURCE, live: true, notice: displayField(item.notice as string), repository,
    endpoint: ENDPOINTS.branches, branches: distinctRows(item.branches.map(parseBranchRow), row => row.name),
  }
}

function parseCommitRow(value: unknown): CommitRow {
  if (!value || typeof value !== 'object') throw new Error('invalid commit row')
  const item = value as Record<string, unknown>
  if (
    !isSha(item.sha) || typeof item.message !== 'string' ||
    (item.authorName !== null && typeof item.authorName !== 'string') ||
    (item.authoredAt !== null && typeof item.authoredAt !== 'string')
  ) {
    throw new Error('invalid commit row')
  }
  return {
    sha: item.sha.toLowerCase(), message: displayField(item.message, true),
    authorName: textOrNull(item.authorName), authoredAt: textOrNull(item.authoredAt),
  }
}

function parseCommitList(value: unknown, repository: string): CommitList {
  const item = parseLiveEnvelope(value, 'commits', repository)
  if (!Array.isArray(item.commits)) throw new Error('invalid commit list')
  return {
    source: LIVE_SOURCE, live: true, notice: displayField(item.notice as string), repository,
    endpoint: ENDPOINTS.commits, commits: distinctRows(item.commits.map(parseCommitRow), row => row.sha),
  }
}

function discoveryReceipt(value: unknown, resource: ResultResource, binding: GithubMcpBinding) {
  const receipt = (value as { discovery?: Record<string, unknown> } | null)?.discovery
  if (!receipt || receipt.projectId !== binding.projectId || receipt.revision !== binding.updatedAtMs ||
      receipt.tool !== TOOL[resource] ||
      (receipt.protocol !== '2025-06-18' && receipt.protocol !== '2025-03-26') ||
      typeof receipt.pages !== 'number' || !Number.isInteger(receipt.pages) || receipt.pages < 1 || receipt.pages > 4) {
    throw new Error('invalid GitHub discovery receipt')
  }
  return '已核对工具并调用 ' + TOOL[resource] + ' · MCP ' + receipt.protocol
}

function parseLoadedResult(resource: ResultResource, value: unknown, repository: string): LoadedResult {
  switch (resource) {
    case 'repository': return { resource, data: parseRepositoryView(value, repository) }
    case 'issues': return { resource, data: parseIssueList(value, repository) }
    case 'pullRequests': return { resource, data: parsePullRequestList(value, repository) }
    case 'branches': return { resource, data: parseBranchList(value, repository) }
    case 'commits': return { resource, data: parseCommitList(value, repository) }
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
  const [loadingResource, setLoadingResource] = useState<ResultResource | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ data: LoadedResult | EvidenceCheck; receipt: string } | null>(null)
  const alive = useRef(false)
  const busy = useRef(true)
  const epoch = useRef(0)

  function begin(next: 'save' | 'enable' | 'disable') {
    const token = ++epoch.current
    busy.current = true
    setOperation(next)
    setResult(null)
    setLoadingResource(null)
    setError('')
    return token
  }

  function settle(token: number) {
    if (!alive.current || epoch.current !== token) return
    busy.current = false
    setOperation(null)
    setLoadingResource(null)
  }

  useEffect(() => {
    alive.current = true
    const token = ++epoch.current
    busy.current = true
    setOperation('read')
    setLoadingResource(null)
    setError('')
    setResult(null)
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
  const canRead = operation === null && binding?.readOnlyEnabled === true && savedMatchesInput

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
      setResult(null)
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
      setResult(null)
    } catch (cause) {
      if (!alive.current || epoch.current !== token) return
      setError(errorDetail(cause) || '未能更新 GitHub MCP 只读开关。')
    } finally {
      settle(token)
    }
  }

  async function loadResource(resource: ResultResource, target?: EvidenceTarget) {
    if (!alive.current || busy.current || !binding || !binding.readOnlyEnabled || !savedMatchesInput) return
    const token = ++epoch.current
    busy.current = true
    setOperation('list')
    setLoadingResource(resource)
    setError('')
    setResult(null)
    try {
      const slash = binding.repository.indexOf('/')
      const owner = binding.repository.slice(0, slash)
      const repo = binding.repository.slice(slash + 1)
      const value = await invoke<unknown>('github_mcp_call', {
        expectedRevision: binding.updatedAtMs,
        request: {
          projectId,
          repository: binding.repository,
          tool: TOOL[resource],
          arguments: { owner, repo, ...target?.args },
        },
      })
      if (!alive.current || epoch.current !== token) return
      const loaded = parseLoadedResult(resource, value, binding.repository)
      setResult({ data: target ? checkEvidence(loaded, target) : loaded,
        receipt: discoveryReceipt(value, resource, binding) })
    } catch (cause) {
      if (!alive.current || epoch.current !== token) return
      setResult(null)
      setError(cause instanceof Error ? '未能读取 GitHub 数据。' : (errorDetail(cause) || '未能读取 GitHub 数据。'))
    } finally {
      settle(token)
    }
  }

  function updateRepository(value: string) {
    setRepositoryInput(value)
    setError('')
    setResult(null)
  }

  function renderLoaded(loaded: LoadedResult) {
    switch (loaded.resource) {
      case 'repository': {
        const info = loaded.data.repositoryInfo
        return (
          <section className="alpha2-github-issues" aria-label={RESOURCE_TITLES.repository}>
            <div className="alpha2-card-row"><div>
              <strong>{RESOURCE_TITLES.repository} · {loaded.data.repository}</strong>
              <small>{loaded.data.notice}</small>
            </div><span className="control-chip is-ready">GitHub MCP · 实时只读</span></div>
            <p><strong>{info.fullName}</strong></p>
            {info.description && <p>{info.description}</p>}
            <small>
              {info.defaultBranch ? '默认分支 ' + info.defaultBranch : '默认分支未提供'}
              {' · ' + (info.private === null ? '可见性未提供' : info.private ? '私有仓库' : '公开仓库')}
              {info.archived === null ? '' : info.archived ? ' · 已归档' : ' · 未归档'}
            </small>
            {info.openIssuesCount !== null && <small>未关闭 Issue 数 {info.openIssuesCount}</small>}
            {info.updatedAt && <small>更新于 {info.updatedAt}</small>}
          </section>
        )
      }
      case 'issues': return (
        <section className="alpha2-github-issues" aria-label={RESOURCE_TITLES.issues}>
          <div className="alpha2-card-row"><div>
            <strong>{RESOURCE_TITLES.issues} · {loaded.data.repository}</strong>
            <small>{loaded.data.notice}</small>
          </div><span className="control-chip is-ready">GitHub MCP · 实时只读</span></div>
          {loaded.data.issues.length === 0 ? <p className="alpha2-github-hint">该仓库没有返回 Issue。</p> : (
            <ol>{loaded.data.issues.map(issue => (
              <li key={issue.number}><div>
                <strong>#{issue.number} {issue.title}</strong>
                <small>{issue.state}{issue.author ? ' · ' + issue.author : ''}{issue.labels.length ? ' · ' + issue.labels.join(', ') : ''}</small>
                {issue.updatedAt && <small>更新于 {issue.updatedAt}</small>}
                <GithubReference repository={loaded.data.repository} kind="issues" id={issue.number} />
              </div></li>
            ))}</ol>
          )}
        </section>
      )
      case 'pullRequests': return (
        <section className="alpha2-github-issues" aria-label={RESOURCE_TITLES.pullRequests}>
          <div className="alpha2-card-row"><div>
            <strong>{RESOURCE_TITLES.pullRequests} · {loaded.data.repository}</strong>
            <small>{loaded.data.notice}</small>
          </div><span className="control-chip is-ready">GitHub MCP · 实时只读</span></div>
          {loaded.data.pullRequests.length === 0 ? <p className="alpha2-github-hint">该仓库没有返回 Pull Request。</p> : (
            <ol>{loaded.data.pullRequests.map(pr => (
              <li key={pr.number}><div>
                <strong>#{pr.number} {pr.title}</strong>
                <small>{pr.state} · {draftLabel(pr.draft)}{pr.author ? ' · ' + pr.author : ''}</small>
                {pr.updatedAt && <small>更新于 {pr.updatedAt}</small>}
                <GithubReference repository={loaded.data.repository} kind="pull" id={pr.number} />
              </div></li>
            ))}</ol>
          )}
        </section>
      )
      case 'branches': return (
        <section className="alpha2-github-issues" aria-label={RESOURCE_TITLES.branches}>
          <div className="alpha2-card-row"><div>
            <strong>{RESOURCE_TITLES.branches} · {loaded.data.repository}</strong>
            <small>{loaded.data.notice}</small>
          </div><span className="control-chip is-ready">GitHub MCP · 实时只读</span></div>
          {loaded.data.branches.length === 0 ? <p className="alpha2-github-hint">该仓库没有返回分支。</p> : (
            <ol>{loaded.data.branches.map(branch => (
              <li key={branch.name}><div>
                <strong>{branch.name}</strong>
                <small>{branch.sha.slice(0, 12)} · {branch.protected === null ? '保护状态未知' : branch.protected ? '受保护' : '未受保护'}</small>
                <GithubReference repository={loaded.data.repository} kind="commit" id={branch.sha} />
              </div></li>
            ))}</ol>
          )}
        </section>
      )
      case 'commits': return (
        <section className="alpha2-github-issues" aria-label={RESOURCE_TITLES.commits}>
          <div className="alpha2-card-row"><div>
            <strong>{RESOURCE_TITLES.commits} · {loaded.data.repository}</strong>
            <small>{loaded.data.notice}</small>
          </div><span className="control-chip is-ready">GitHub MCP · 实时只读</span></div>
          {loaded.data.commits.length === 0 ? <p className="alpha2-github-hint">该仓库没有返回提交。</p> : (
            <ol>{loaded.data.commits.map(commit => (
              <li key={commit.sha}><div>
                <strong>{commit.message.split(/\r?\n/, 1)[0]}</strong>
                <small>{commit.sha.slice(0, 12)}{commit.authorName ? ' · ' + commit.authorName : ''}</small>
                {commit.authoredAt && <small>提交于 {commit.authoredAt}</small>}
                <GithubReference repository={loaded.data.repository} kind="commit" id={commit.sha} />
              </div></li>
            ))}</ol>
          )}
        </section>
      )
    }
  }

  return (
    <section className="alpha2-card alpha2-github-card" aria-label="项目 GitHub MCP 只读入口">
      <div className="alpha2-card-row">
        <div>
          <strong>GitHub MCP · 官方只读入口</strong>
          <small>官方 GitHub MCP 的只读工具集；手动绑定并开启，默认关闭。仅开放仓库、Issue、PR、分支、提交读取。</small>
          <small>绑定仓库不等于 GitHub 授权。宿主在每次调用前核对项目、绑定仓库、工具白名单与参数范围。</small>
          <small>
            {operation === 'read'
              ? '正在读取 GitHub MCP 状态…'
              : binding
                ? (binding.readOnlyEnabled
                    ? '已绑定 ' + binding.repository + ' · 已开启只读（仅官方只读工具）'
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
        <button tabIndex={0} type="button" className="control-chip" disabled={!canSave} onClick={() => void saveRepository()}>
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
          <button tabIndex={0}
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
        </div>
      </div>
      <small className="alpha2-github-hint">读取时宿主使用本机 GitHub CLI 登录（gh auth login）访问官方 GitHub MCP 远程只读端点；凭据仅在宿主内存中使用，不进入前端或日志，不写入 GitHub。</small>

      <div className="alpha2-card-row">
        <div>
          <strong>按需实时读取</strong>
          <small>先核对当前端点提供的工具，再调用一次选中的只读工具。不会自动轮询。</small>
        </div>
      </div>
      <div className="alpha2-activity-actions" role="group" aria-label="GitHub 实时只读读取">
        {RESOURCE_ORDER.map(resource => (
          <button tabIndex={0}
            key={resource}
            type="button"
            className="control-chip"
            disabled={!canRead}
            onClick={() => void loadResource(resource)}
          >
            {operation === 'list' && loadingResource === resource ? LOADING_LABELS[resource] : BUTTON_LABELS[resource]}
          </button>
        ))}
      </div>

      {binding && savedMatchesInput &&
        <ProjectGithubNote key={'note:' + binding.repository} binding={binding} disabled={operation !== null}
          match={result && 'target' in result.data && result.data.data ? result.data.target : null} />}
      {binding?.readOnlyEnabled && savedMatchesInput && operation !== 'disable' &&
        <GithubEvidenceLookup key={'lookup:' + binding.repository} repository={binding.repository} disabled={!canRead}
          read={target => void loadResource(target.resource, target)}
          clear={() => { setResult(null); setError('') }} />}
      {error && <p className="alpha2-github-error" role="status">{error}</p>}

      {result && binding?.readOnlyEnabled && savedMatchesInput &&
        <>
          <small className="alpha2-github-hint">{result.receipt}</small>
          {'target' in result.data ? <GithubEvidenceResult check={result.data} /> : renderLoaded(result.data)}
        </>}
    </section>
  )
}
