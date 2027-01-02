// Read-only 4-state onboarding model mirroring Rust `mac_environment::onboarding::agent_onboarding_status`.
export type OnboardingAction =
  | 'install'
  | 'rebind'
  | 'authorize'
  | 'login'
  | 'connect'
  | 'ready'
  | 'recover_exit'

export type AgentOnboardingItem = {
  agent: string
  installed: boolean
  authenticated: boolean | null
  protocolCompatible: boolean | null
  connected: boolean
  rebindRequired: boolean
  version: string | null
  nextAction: OnboardingAction
  detail: string
}

const VALID_ACTIONS = new Set<OnboardingAction>([
  'install',
  'rebind',
  'authorize',
  'login',
  'connect',
  'ready',
  'recover_exit',
])

export function onboardingActionLabel(action: OnboardingAction): string {
  switch (action) {
    case 'install': return '需安装'
    case 'rebind': return '需重新绑定'
    case 'authorize': return '待运行授权'
    case 'login': return '需登录'
    case 'connect': return '可连接'
    case 'ready': return '已就绪'
    case 'recover_exit': return '待核对退出'
  }
}

export function parseAgentOnboardingSnapshot(raw: unknown): AgentOnboardingItem[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const agents = (raw as { agents?: unknown }).agents
  if (!Array.isArray(agents)) return []
  const items: AgentOnboardingItem[] = []
  for (const row of agents) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const r = row as Record<string, unknown>
    if (typeof r.agent !== 'string' || !r.agent) continue
    if (typeof r.installed !== 'boolean' || typeof r.connected !== 'boolean') continue
    if (typeof r.nextAction !== 'string' || !VALID_ACTIONS.has(r.nextAction as OnboardingAction)) continue
    items.push({
      agent: r.agent,
      installed: r.installed,
      authenticated: typeof r.authenticated === 'boolean' ? r.authenticated : null,
      protocolCompatible: typeof r.protocolCompatible === 'boolean' ? r.protocolCompatible : null,
      connected: r.connected,
      rebindRequired: r.rebindRequired === true,
      version: typeof r.version === 'string' && r.version.trim() ? r.version : null,
      nextAction: r.nextAction as OnboardingAction,
      detail: typeof r.detail === 'string' ? r.detail : '',
    })
  }
  return items
}
