// M5-C DSH native Chat-only UI model. Types mirror Rust serde(camelCase) values.
export type DshInstallProbe = {
  cliPath: string | null
  executablePath: string | null
  packageVersion: string | null
  evidenceVersion: string
  versionMatchesEvidence: boolean
  installed?: boolean
  readMethod?: string | null
  state: string
  detail: string
}
export type AcpModelOption = {
  group: string
  groupName: string
  value: string
  name: string
  description?: string | null
}
export type AcpEffortOption = { value: string; name: string; description?: string | null }
export type AcpConfigCatalog = {
  modelConfigId: string | null
  effortConfigId: string | null
  models: AcpModelOption[]
  efforts: AcpEffortOption[]
  currentModel: string | null
  currentEffort: string | null
}
export type DshUsageUpdate = { used: number; size: number }
export type DshChatMessage = {
  id: string
  requestId: string | null
  role: 'user' | 'assistant' | 'system'
  text: string
  state: string
  stopReason: string | null
  stopConfirmed: boolean
  textChunks: number
  usageUpdates: DshUsageUpdate[]
  permissionRequested: boolean
  note: string | null
}
export type DshChatSession = {
  id: string
  runtimeId: string
  nativeSessionId: string | null
  title: string
  agentKind: string
  fixture: boolean
  cwd: string | null
  selectedModel: string | null
  selectedEffort: string | null
  messages: DshChatMessage[]
}
export type DshNativeSnapshot = {
  schema: number
  sessions: DshChatSession[]
  fixtureCatalog: AcpConfigCatalog
  productionLiveAdmitted: boolean
  fixtureAvailable?: boolean
  unavailableReason?: string | null
}
export type DshNativeStatus = {
  probe: DshInstallProbe
  evidenceVersion: string
  liveAdmitted: boolean
  liveBlockedReason: string
  adapterCapabilities: unknown
  fixtureCatalog: AcpConfigCatalog
  fixtureOnly: boolean
}

export function dshAdmissionView(status: DshNativeStatus): { label: string; tone: 'teal' | 'warning' | 'neutral'; detail: string } {
  if (status.liveAdmitted) return { label: '已准入', tone: 'teal', detail: 'live ACP 连接已获授权' }
  const failure: Record<string, string> = {
    not_found: '未安装或路径不存在', permission_denied: '安装目录权限不足',
    cli_missing: '未发现 ACP CLI', unknown_version: '无法识别版本',
    archive_corrupt: '安装归档损坏', archive_unreadable: '安装归档读取失败',
  }
  if (failure[status.probe.state]) return { label: failure[status.probe.state]!, tone: 'warning', detail: status.probe.detail }
  if (status.probe.versionMatchesEvidence) {
    return { label: '未准入', tone: 'warning', detail: status.liveBlockedReason }
  }
  return { label: '未准入 · 版本漂移/证据不足', tone: 'warning', detail: status.probe.detail }
}
export function dshEvidenceLine(status: DshNativeStatus): string {
  const observed = status.probe.packageVersion ?? '未发现'
  return `证据版本 ${status.evidenceVersion} · 本机 DSH ${observed} · ${status.probe.state}`
}
export function dshModelLabel(option: Pick<AcpModelOption, 'groupName' | 'name' | 'value'>): string {
  return `${option.groupName} · ${option.name} [${option.value}]`
}
export function dshUsageText(message: DshChatMessage): string | null {
  const latest = message.usageUpdates[message.usageUpdates.length - 1]
  return latest ? `ACP usage_update: used ${latest.used} / size ${latest.size}（非账单）` : null
}
export function dshFixtureNotice(session: DshChatSession): string {
  return session.fixture
    ? '离线合成 fixture — 不连接 DSH 进程、不调用 Provider；不代表真实 GUI 或生产准入。'
    : '未准入/不可发送：本版本只显示离线 fixture。'
}
