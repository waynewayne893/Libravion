import { antigravityRestriction } from '../antigravityQuota.ts'
import { productForDisplay } from '../productAgents.ts'
import { flashModel, minimaxSubscriptionModel, routable, sameDestination, validDestination } from './model.ts'
import type { AgentCapabilityManifest } from '../agentCapability'
import type { UnifiedSession } from '../unifiedSession'
import { macConnectionWarning } from '../macRuntimeRecovery.ts'
import { currentPreviewRuntime, type PreviewAgent, type PreviewSnapshot } from '../nativePreviewModel.ts'
import type { Agent, Destination, SessionChoice, SendSelection, WorkflowBinding } from './contract'

type Scope = {
  projectId: number
  manifests: readonly AgentCapabilityManifest[]
  sessions: readonly UnifiedSession[]
  snapshot: PreviewSnapshot | null
  host: (agent: Exclude<Agent, 'codex' | 'grok-build'>) => PreviewAgent
  codex: (id: number) => Destination | null
  blocked: (row: UnifiedSession) => string
}

// Navigation may resolve a historical alias. A dispatch may not. Keep the
// raw key on the session so a second host with the same local ID cannot win.
export function historyOnly(projectId: number, sessions: readonly UnifiedSession[]): SessionChoice[] {
  return sessions.filter(row => row.projectId === projectId && !row.lifecycle?.archived &&
    row.agentId === 'grok-build' && row.key === 'cursor-agent:' + row.sourceId)
    .map(row => ({ id: row.sourceId, agent: row.agentId, title: row.title,
      available: false, reason: '旧版会话仅可查看历史记录。' }))
}

export function linkedSession(sessions: readonly SessionChoice[], agent: string | null, id: string | null) {
  if (!agent || !id) return undefined
  const matches = sessions.filter(row => row.id === id && productForDisplay(row.agent) === productForDisplay(agent))
  return matches.length === 1 ? matches[0] : undefined
}

// Consume the host observation only. A positive catalog entry must not
// override a lost grant, process, handshake or connection login. Legacy
// snapshots can omit the newer process fields. Explicit nulls mean unknown.
export function observedPeer(snapshot: PreviewSnapshot | null, key: PreviewAgent) {
  const state = currentPreviewRuntime(snapshot, key)
  // Treat the account host's own recovery warning as a veto, including
  // older peers whose last exit is uncertain even with a cached catalog.
  if (!state || macConnectionWarning(state) || state.safeToStart !== true || state.authState === 'needsLogin' || state.loginAtConnect === false ||
      (state.macLifecycle && 'bindingRevision' in state.macLifecycle &&
        (typeof state.macLifecycle.bindingRevision !== 'string' || !/^[a-f0-9]{16}$/.test(state.macLifecycle.bindingRevision) ||
          state.jobActive === undefined || !state.transport || !state.hello)) ||
      (state.macLifecycle && state.macLifecycle.authorized !== true) ||
      (state.jobActive !== undefined && (!Number.isSafeInteger(state.jobActive) || (state.jobActive ?? 0) < 1)) ||
      (state.transport !== undefined && !state.transport?.trim()) ||
      (state.hello !== undefined && state.hello?.protocolVersion !== 1)) return null
  return state
}

// The workspace can include multiple products in the legacy cursor-agent
// ledger. It cannot provide an unambiguous workflow identity.
export function destinations(scope: Scope): SessionChoice[] {
  const choices: SessionChoice[] = []
  for (const row of scope.sessions) {
    if (row.projectId !== scope.projectId || row.lifecycle?.archived ||
        !routable(row.agentId)) continue
    const { sourceId: id, agentId: agent, title } = row
    const manifests = scope.manifests.filter(item => item.agentId === agent)
    const manifest = manifests.length === 1 ? manifests[0] : undefined
    let unavailable = scope.blocked(row) ||
      (row.status === 'running' || row.status === 'needs_human' || row.lifecycle?.blocked
        ? '请先核对这段会话中未完成的操作。' : '') ||
      (manifest?.executionScope !== 'local' || manifest.availability !== 'ready' || !manifest.capabilities.plainTextChat
        ? manifest?.blockReasonUserCopy || '请先核对该 Agent 的连接、账户和权限。' : '')
    let target: Destination | null = null
    if (!unavailable && agent === 'codex') {
      const local = Number(id)
      if (Number.isSafeInteger(local) && local > 0 && String(local) === id) target = scope.codex(local)
    } else if (!unavailable && agent !== 'codex') {
      const host = scope.host(agent)
      const snapshot = scope.snapshot
      const active = observedPeer(snapshot, host)
      const matches = snapshot?.sessions.filter(s => s.id === id)
      const session = matches?.length === 1 ? matches[0] : null
      if (active?.runtime && !active.sendBlockedReason && active.next && session?.projectId === scope.projectId &&
          session.agent === host && session.nativeSessionId && session.open && session.locked === false &&
          !session.archived && !session.configRecheckNeeded && session.model &&
          session.config?.currentModel === session.model && session.config.currentEffort === session.effort) {
        if (agent === 'antigravity') unavailable = antigravityRestriction(active, session.model, Date.now())
        if (agent === 'minimax-code' && !minimaxSubscriptionModel(session.config, session.model))
          unavailable = '请先在该会话中核对 MiniMax Code 订阅模型。'
        if (agent === 'deepseek-harness') {
          const options = session.config.models?.filter(m => m.value === session.model)
          if (session.flashSelected !== true || session.config.modelConfigId !== 'model' ||
            session.model !== flashModel || options?.length !== 1 ||
            options[0]?.group !== 'deepseek-account' || options[0].name !== 'DeepSeek-V4.1-Flash')
            unavailable = '请在 DeepSeek Account 会话中选择已核实的 V4.1 Flash。'
        }
        if (!unavailable) target = { runtimeId: active.runtime, catalogEpoch: null, model: session.model, effort: session.effort }
      }
    }
    // A legacy row without counts is not evidence of a used or unused
    // thread. Only a pristine lifecycle is eligible for a fresh suggestion.
    const history = row.lifecycle
    const empty = !history ? undefined : history.turns > 0 ? false :
      history.turns === 0 && history.revision === 0 ? true : undefined
    choices.push(validDestination(agent, target) ? { id, agent, title, available: true, reason: '', target,
      ...(empty !== undefined && {empty}) }
      : { id, agent, title, available: false, reason: unavailable || '请在该会话中确认模型并恢复连接。' })
  }
  return choices
}

export function resolveDispatch(projectId: number, selection: SendSelection, choices: readonly SessionChoice[]) {
  const { flow, nodeId, preview } = selection
  if (!routable(preview.agent)) throw new Error('该历史会话不能作为派发目标。')
  const matches = choices.filter(row => row.agent === preview.agent && row.id === preview.sessionId)
  const selected = matches.length === 1 ? matches[0] : null
  const current = selected?.target
  const prior = preview.target
  if (!selected?.available || !prior || !validDestination(preview.agent, current) ||
      !sameDestination(prior, current)) throw new Error('请重新预览当前会话和模型。')
  const binding: WorkflowBinding = { projectId, flow, nodeId, digest: preview.digest }
  if (preview.reviewInputs) {
    if (!preview.digest || selection.reviewedInputs !== preview.digest) throw new Error('请核对本次预览的前置交付和共用资料。')
    binding.reviewedInputs = selection.reviewedInputs
  } else if (selection.reviewedInputs !== undefined) throw new Error('请重新预览当前任务。')
  return { selected, target: current, binding }
}
