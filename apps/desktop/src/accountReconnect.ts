import { isPreviewSnapshot, type PreviewAgent, type PreviewAgentState, type PreviewSnapshot } from './nativePreviewModel.ts'

export type ReconnectResult = 'connected' | 'busy' | 'disconnectUnknown' | 'connectUnknown'
type Run = (operation: { op: 'disconnect' | 'connect'; agent: PreviewAgent }) => Promise<PreviewSnapshot | null>

function observedAgent(snapshot: PreviewSnapshot | null, agent: PreviewAgent) {
  if (!isPreviewSnapshot(snapshot) || snapshot.schema !== 1 || snapshot.noProviderMode !== false || snapshot.closed !== false ||
      snapshot.storeError !== null || snapshot.sessions.some(session => session.agent === agent &&
        (session.locked || session.history.some(turn => turn.state === 'pending' || turn.state === 'unknown')))) return null
  const state = snapshot.agents[agent]
  if (!state || state.connecting !== false || state.blocked !== false || state.safeToStart !== true ||
      state.install?.available !== true) return null
  if (agent === 'antigravity' && (state.install.isolation as { safe?: boolean } | undefined)?.safe !== true) return null
  if (state.macLifecycle && (state.macLifecycle.authorized !== true ||
      (state.connected ? state.macLifecycle.phase !== 'connected' : !['idle', 'failed'].includes(state.macLifecycle.phase)))) return null
  if (agent === 'cursor-agent') return null
  return state
}

// Never transfer an in-flight reconnect to a different account profile or
// release. These hints can veto a retry, never grant runtime permission.
function sameBinding(before: PreviewAgentState, after: PreviewAgentState) {
  return before.install.cliKind === after.install.cliKind &&
    before.install.verifiedCliVersion === after.install.verifiedCliVersion &&
    Boolean(before.macLifecycle) === Boolean(after.macLifecycle) &&
    before.macLifecycle?.profile === after.macLifecycle?.profile &&
    before.macLifecycle?.approvedVersion === after.macLifecycle?.approvedVersion
}

export function confirmedPreviewDisconnect(snapshot: unknown, agent: PreviewAgent): boolean {
  if (!isPreviewSnapshot(snapshot) || snapshot.schema !== 1 || snapshot.closed !== false ||
      snapshot.noProviderMode !== false || snapshot.storeError !== null) return false
  const state = snapshot.agents[agent]
  return state?.manualDisconnect === true && state.connected === false && state.connecting === false &&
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
  if (before.connected && initial?.sessions.some(s => s.agent === agent && s.open)) return 'busy'
  let stopped = before
  if (before.connected === true) {
    if (!before.runtime || !before.transport) return 'disconnectUnknown'
    const result = await run({ op: 'disconnect', agent }).catch(() => null)
    const next = observedAgent(result, agent)
    if (!next || !confirmedPreviewDisconnect(result, agent) || !sameBinding(before, next)) {
      return 'disconnectUnknown'
    }
    stopped = next
  }
  if (signal.aborted || stopped.connected !== false || stopped.runtime !== null || stopped.transport !== null ||
      stopped.jobActive !== null || stopped.next !== null) return 'disconnectUnknown'
  const connected = observedAgent(await run({ op: 'connect', agent }).catch(() => null), agent)
  if (signal.aborted || connected?.connected !== true || !connected.runtime || !connected.transport ||
      connected.runtime === before.runtime || connected.transport === before.transport ||
      connected.manualDisconnect !== false || !sameBinding(before, connected)) return 'connectUnknown'
  return 'connected'
}
