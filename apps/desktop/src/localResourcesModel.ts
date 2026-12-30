export const sources = {
  shared: '共享目录',
  codex: 'Codex',
  deepseek: 'DeepSeek Harness',
  cursor: 'Grok Build（旧版）',
  antigravity: 'Antigravity',
  claude: 'Claude',
} as const

export type LocalResource = {
  id: string
  revision: string
  kind: 'skill' | 'mcp'
  source: keyof typeof sources
  name: string
  bytes: number
  modifiedAt: number | null
}
export type ResourceInventory = { items: LocalResource[]; partial: boolean }
export type ResourceFilter = 'all' | 'skill' | 'mcp' | 'favorite' | 'hidden'
export type ResourceMark = 'favorite' | 'hidden'
export type ResourcePreferences = ReadonlyMap<string, ResourceMark>
export type ProjectResource = Pick<LocalResource, 'id' | 'revision'> & { serverId: string | null }
export type McpServer = {
  id: string
  name: string
  transport: 'command' | 'endpoint' | 'unknown'
  disabled: boolean | null
  tools: string[]
  excludedTools: string[]
}
export type ResourcePreview = Pick<LocalResource, 'id' | 'revision'> & (
  | { kind: 'skill'; name: string; description: string }
  | { kind: 'mcp'; servers: McpServer[]; partial: boolean }
)
const validId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function safeName(value: string) {
  return /^[a-z0-9\u4e00-\u9fff][a-z0-9_.\u4e00-\u9fff-]{0,47}$/i.test(value) &&
    !value.includes('..') && value.split(/[._-]/).every(part => part.length <= 24) &&
    !/sk-|gh[oprsu]_|github_pat_|xox|eyj|akia|bearer|token|secret|password|credential|api[-_]?key|glpat-|hf_|ya29\.|密码|密钥|令牌|凭据|system[-_]reminder/i.test(value)
}

function safeDescription(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && new TextEncoder().encode(value).length <= 2048 &&
    !/[\p{Cc}\p{Cf}@<>\\={}$\u2028\u2029]/u.test(value) &&
    !/:\/\/|file:|~\/|\.\.\/|(?:^|[^a-z0-9_+-])\/|[a-z0-9_+/-]{32}|(?:^|[^a-z0-9])sk-/i.test(value) &&
    !/gh[oprsu]_|github_pat_|xox|eyj|akia|bearer|password|secret|credential|authorization|api[-_]?key|access_token|token\s*:|private key|system[-_]reminder|glpat-|hf_|ya29\.|密码|密钥|令牌|凭据/i.test(value)
}

function toolNames(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && new Set(value).size === value.length &&
    value.every(name => typeof name === 'string' && safeName(name))
}

// A reply belongs to exactly one request. Reject extensions to the public
// projection rather than accidentally rendering or caching extra host fields.
export function parseResourcePreview(value: unknown, item: LocalResource): ResourcePreview | null {
  const { id, revision, kind } = item
  if (!isObject(value) || Object.keys(value).length !== 5 || value.id !== id ||
      value.revision !== revision || value.kind !== kind) return null
  if (kind === 'skill') {
    const { name, description } = value
    return typeof name === 'string' && safeName(name) && safeDescription(description)
      ? { id, revision, kind, name, description } : null
  }
  if (typeof value.partial !== 'boolean' || !Array.isArray(value.servers) || value.servers.length > 64) return null
  const servers: McpServer[] = []
  for (const raw of value.servers) {
    if (!isObject(raw) || Object.keys(raw).length !== 6) return null
    const { id: serverId, name, transport, disabled, tools, excludedTools } = raw
    if (!validId(serverId) || typeof name !== 'string' || !safeName(name) ||
      servers.some(server => server.id === serverId || server.name === name) ||
      (transport !== 'command' && transport !== 'endpoint' && transport !== 'unknown') ||
      !(disabled === null || typeof disabled === 'boolean') ||
      !toolNames(tools) || !toolNames(excludedTools) || tools.some(name => excludedTools.includes(name))) return null
    servers.push({ id: serverId, name, transport, disabled, tools: [...tools], excludedTools: [...excludedTools] })
  }
  return { id, revision, kind, servers, partial: value.partial }
}

export function parseProjectResources(value: unknown, projectId: number): ProjectResource[] | null {
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !isObject(value) ||
      Object.keys(value).length !== 2 || value.projectId !== projectId ||
      !Array.isArray(value.items) || value.items.length > 768) return null
  const keys = new Set<string>()
  const items: ProjectResource[] = []
  for (const row of value.items) {
    if (!isObject(row) || Object.keys(row).length !== 3) return null
    const { id, revision, serverId } = row
    if (!validId(id) || !validId(revision) || !(serverId === null || validId(serverId))) return null
    const key = id + (serverId ?? '')
    if (keys.has(key)) return null
    keys.add(key)
    items.push({ id, revision, serverId })
  }
  return items
}

// Reconstruct the narrow, fixed schema instead of passing raw IPC through.
export function parseLocalResources(value: unknown): ResourceInventory | null {
  if (!isObject(value) || typeof value.partial !== 'boolean' || !Array.isArray(value.items) ||
      value.items.length > 512 || Object.keys(value).length !== 2) return null
  const ids = new Set<string>()
  const items: LocalResource[] = []
  for (const raw of value.items) {
    if (!isObject(raw) || Object.keys(raw).length !== 7) return null
    const { id, revision, name, kind, source, bytes, modifiedAt } = raw
    if (!validId(id) || !validId(revision) || ids.has(id) || typeof name !== 'string' || !safeName(name) ||
        (kind !== 'mcp' && kind !== 'skill') || typeof source !== 'string' || !Object.hasOwn(sources, source) ||
        typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 ||
        !(modifiedAt === null || (typeof modifiedAt === 'number' && Number.isSafeInteger(modifiedAt) &&
          modifiedAt > 0 && modifiedAt <= 253402300799))) return null
    if (kind === 'mcp' && !((source === 'codex' && name === 'config.toml') || (source === 'antigravity' && name === 'mcp_config.json') ||
      ((source === 'cursor' || source === 'claude') && name === 'mcp.json'))) return null
    ids.add(id)
    items.push({ id, revision, kind, name, source: source as keyof typeof sources, bytes, modifiedAt })
  }
  return { items, partial: value.partial }
}

export const preferenceKey = 'libravion.localResources.v1'
export function readPreferences(): ResourcePreferences {
  try { return parseResourcePreferences(localStorage.getItem(preferenceKey)) } catch { return new Map() }
}

export function parseResourcePreferences(raw: string | null): ResourcePreferences {
  const result = new Map<string, ResourceMark>()
  if (!raw || raw.length > 100_000) return result
  try {
    const value: unknown = JSON.parse(raw)
    if (Array.isArray(value)) {
      for (const pair of value.slice(-1024)) {
        if (Array.isArray(pair) && pair.length === 2 && validId(pair[0]) &&
          (pair[1] === 'favorite' || pair[1] === 'hidden')) result.set(pair[0], pair[1])
      }
    }
  } catch { /* Unsupported preferences never grant access or hide all items. */ }
  return result
}

export function toggleResourceMark(previous: ResourcePreferences, id: string, mark: ResourceMark) {
  const next = new Map(previous)
  next.delete(id)
  if (previous.get(id) !== mark && validId(id)) next.set(id, mark)
  return new Map(Array.from(next).slice(-1024))
}

export function filterResources(items: LocalResource[], preferences: ResourcePreferences,
  filter: ResourceFilter, query: string, previews?: ReadonlyMap<string, ResourcePreview>) {
  const needle = query.trim().normalize('NFKC').toLowerCase()
  return items.filter(item => {
    const mark = preferences.get(item.id)
    if ((mark === 'hidden') !== (filter === 'hidden')) return false
    if (filter === 'favorite' && mark !== 'favorite') return false
    if ((filter === 'skill' || filter === 'mcp') && filter !== item.kind) return false
    if (!needle) return true
    const searchable = [item.name, item.kind, sources[item.source]]
    if (item.source === 'cursor') searchable.push('cursor', 'cursor-agent')
    const preview = previews?.get(item.id)
    if (mark !== 'hidden' && preview?.revision === item.revision) {
      if (preview.kind === 'skill') searchable.push(preview.name, preview.description)
      else for (const server of preview.servers) searchable.push(server.name, ...server.tools, ...server.excludedTools)
    }
    return searchable.some(text => text.normalize('NFKC').toLowerCase().includes(needle))
  }).sort((a, b) => Number(preferences.get(b.id) === 'favorite') - Number(preferences.get(a.id) === 'favorite') ||
    a.name.localeCompare(b.name, 'zh-CN') || a.source.localeCompare(b.source))
}

export type McpInventory = { protocol: string; tools: string[]; partial: boolean }

// Observations are one-time receipts. Neither declarations nor a successful
// tools/list carry an active connection, account identity or execution grant.
export function parseMcpInventory(value: unknown, projectId: number, item: ProjectResource, server: McpServer): McpInventory | null {
  if (!isObject(value) || Object.keys(value).length !== 6 || value.projectId !== projectId ||
      !isObject(value.item) || Object.keys(value.item).length !== 3 ||
      !validId(item.id) || !validId(item.revision) || !validId(item.serverId) || item.serverId !== server.id ||
      server.transport !== 'command' || server.disabled === true || value.server !== server.name ||
      value.item.id !== item.id || value.item.revision !== item.revision || value.item.serverId !== server.id ||
      typeof value.protocol !== 'string' || !['2025-06-18', '2025-03-26', '2024-11-05'].includes(value.protocol) ||
      !toolNames(value.tools) || value.tools.some(name => server.excludedTools.includes(name)) ||
      typeof value.partial !== 'boolean') return null
  return { tools: value.tools, partial: value.partial, protocol: value.protocol }
}
