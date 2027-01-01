import { isPreviewSnapshot, type PreviewAgent, type PreviewAgentState, type PreviewSnapshot } from './nativePreviewModel.ts'

export type ReconnectResult = 'connected' | 'busy' | 'disconnectUnknown' | 'connectUnknown'
type Run = (operation: { op: 'disconnect' | 'connect'; agent: PreviewAgent }) => Promise<PreviewSnapshot | null>

// A cancelled or unknown turn can be older than the compact history window.
// The host projects locked over the entire ledger. Treat unfamiliar receipts
// as unresolved, even when the current UI cannot render them.
function unsettled(snapshot: PreviewSnapshot, agent: PreviewAgent) {
  return snapshot.sessions.some(session => session.agent === agent &&
    (session.locked !== false || typeof session.open !== 'boolean' ||
      session.history.some(turn => turn?.state !== 'completed' && turn?.state !== 'notSent')))
}

function revision(state: PreviewAgentState) {
  const grant = state.macLifecycle
  if (grant == null) return undefined
  if (typeof grant !== 'object') return null
  if (!('bindingRevision' in grant)) return undefined
  if (grant.profile !== 'isolated' && grant.profile !== 'personal') return null
  const key = grant.bindingRevision
  return typeof key === 'string' && /^[a-f0-9]{16}$/.test(key) ? key : null
}

function observedAgent(snapshot: PreviewSnapshot | null, agent: PreviewAgent) {
  if (!isPreviewSnapshot(snapshot) || snapshot.schema !== 1 || snapshot.noProviderMode !== false || snapshot.closed !== false ||
      snapshot.storeError !== null || unsettled(snapshot, agent)) return null
  const state = snapshot.agents[agent]
  if (!state || state.connecting !== false || state.blocked !== false || state.safeToStart !== true ||
      state.install?.available !== true) return null
  const current = revision(state)
  if (current === null || (current && state.install.kind !== agent)) return null
  if (agent === 'antigravity' && (state.install.isolation as { safe?: boolean } | undefined)?.safe !== true) return null
  if (state.macLifecycle && (state.macLifecycle.authorized !== true ||
      (state.connected ? state.macLifecycle.phase !== 'connected' : !['idle', 'failed'].includes(state.macLifecycle.phase)))) return null
  if (agent === 'cursor-agent') return null
  return state
}

// A status bit can outlive its child. Older snapshots did not include
// every field. Missing evidence from a revision-aware host is never enough.
export function previewLinkProblem(state?: PreviewAgentState): string | null {
  if (state?.connected !== true) return null
  const liveGrant = state.macLifecycle
  const current = revision(state)
  if (current === null || (liveGrant && (liveGrant.phase !== 'connected' || liveGrant.authorized !== true)) ||
      (current && (state.blocked !== false || state.connecting !== false ||
        state.safeToStart !== true || state.install?.available !== true))) {
    return '原连接的运行授权或进程状态已变化，请先核对原连接。'
  }
  if ((state.jobActive !== undefined || current) &&
      (!Number.isSafeInteger(state.jobActive) || (state.jobActive ?? 0) < 1)) {
    return '未确认原进程仍在运行。请先核对退出状态，不会重发消息。'
  }
  const hello = state.hello
  const requireProtocol = current !== undefined || hello?.protocolVersion !== undefined ||
    (state.jobActive !== undefined && hello !== undefined)
  if (hello === null || (requireProtocol && hello?.protocolVersion !== 1)) {
    return '未确认兼容的 ACP 握手。请检查官方客户端版本并重新连接。'
  }
  if (current && state.install?.kind === 'antigravity') {
    const version = (state.install.isolation as { verifiedCliVersion?: unknown } | undefined)?.verifiedCliVersion
    if (typeof version !== 'string' || !version || version !== liveGrant?.approvedVersion ||
        hello?.agentName !== 'Antigravity ACP Server' || hello.agentVersion !== version) {
      return 'Antigravity 返回的产品或版本与本机核验记录不一致，请重新核验原程序。'
    }
  }
  if ([state.runtime, state.transport].some(id => (id !== undefined || current) &&
      (typeof id !== 'string' || !id.trim()))) {
    return '未取得当前运行时和连接标识，请重新核对连接。'
  }
  return null
}

// Never transfer an in-flight reconnect to a different account profile or
// release. These hints can veto a retry, never grant runtime permission.
function sameBinding(before: PreviewAgentState, after: PreviewAgentState) {
  const agyVersion = (state: PreviewAgentState) =>
    (state.install.isolation as { verifiedCliVersion?: unknown } | undefined)?.verifiedCliVersion
  return revision(before) === revision(after) && agyVersion(before) === agyVersion(after) &&
    before.install.kind === after.install.kind && before.install.version === after.install.version &&
    before.install.verifiedProduct === after.install.verifiedProduct &&
    before.install.cliKind === after.install.cliKind &&
    before.install.verifiedCliVersion === after.install.verifiedCliVersion &&
    Boolean(before.macLifecycle) === Boolean(after.macLifecycle) &&
    before.macLifecycle?.profile === after.macLifecycle?.profile &&
    before.macLifecycle?.approvedVersion === after.macLifecycle?.approvedVersion
}

export function confirmedPreviewDisconnect(snapshot: unknown, agent: PreviewAgent): boolean {
  if (!isPreviewSnapshot(snapshot) || snapshot.schema !== 1 || snapshot.closed !== false ||
      snapshot.noProviderMode !== false || snapshot.storeError !== null) return false
  const state = snapshot.agents[agent]
  if (unsettled(snapshot, agent) || snapshot.sessions.some(s => s.agent === agent && s.open)) return false
  return state?.manualDisconnect === true && state.connected === false && state.connecting === false &&
    state.blocked === false && state.hello == null && revision(state) !== null &&
    state.runtime === null && state.transport === null && state.jobActive === null && state.next === null &&
    (!state.macLifecycle || ['idle', 'failed'].includes(state.macLifecycle.phase))
}

// An initial disconnected snapshot needs no stop request. After an explicit
// disconnect, the host sets manualDisconnect only after stop_job succeeded.
// Never infer that outcome from an exception, a missing agent or a late reply.
export async function reconnectPreviewAccount(agent: PreviewAgent, initial: PreviewSnapshot | null,
  run: Run, signal: AbortSignal): Promise<ReconnectResult> {
  const before = observedAgent(initial, agent)
  if (!before || signal.aborted) return 'disconnectUnknown'
  if (initial?.sessions.some(s => s.agent === agent && s.open)) return 'busy'
  const attempt = async (op: 'disconnect' | 'connect') => {
    try { return await run({ op, agent }) } catch { return null }
  }
  let stopped = before
  if (before.connected === true) {
    if (!before.runtime || !before.transport || previewLinkProblem(before)) return 'disconnectUnknown'
    const result = await attempt('disconnect')
    const next = observedAgent(result, agent)
    if (!next || !confirmedPreviewDisconnect(result, agent) || !sameBinding(before, next)) {
      return 'disconnectUnknown'
    }
    stopped = next
  }
  if (signal.aborted || stopped.connected !== false || stopped.hello != null ||
      stopped.runtime !== null || stopped.transport !== null ||
      stopped.jobActive !== null || stopped.next !== null) return 'disconnectUnknown'
  const reply = await attempt('connect')
  const connected = observedAgent(reply, agent)
  if (signal.aborted || connected?.connected !== true || !connected.runtime || !connected.transport ||
      connected.runtime === before.runtime || connected.transport === before.transport ||
      connected.manualDisconnect !== false || !sameBinding(before, connected) ||
      connected.jobActive === undefined || previewLinkProblem(connected) ||
      reply?.sessions.some(s => s.agent === agent && s.open)) return 'connectUnknown'
  return 'connected'
}
