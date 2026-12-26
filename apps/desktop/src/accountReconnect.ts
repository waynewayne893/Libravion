import { cursorDiscovery } from './agentAccountModel.ts'
import { isPreviewSnapshot, type PreviewAgent, type PreviewSnapshot } from './nativePreviewModel.ts'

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
  if (agent === 'cursor-agent' && !cursorDiscovery(state.install).product) return null
  return state
}

// An initial disconnected snapshot needs no stop request. After an explicit
// disconnect, the host sets manualDisconnect only after stop_job succeeded.
// Never infer that outcome from an exception, a missing agent or a late reply.
export async function reconnectPreviewAccount(agent: PreviewAgent, initial: PreviewSnapshot | null,
  run: Run, signal: AbortSignal): Promise<ReconnectResult> {
  const before = observedAgent(initial, agent)
  if (!before || signal.aborted) return 'disconnectUnknown'
  let stopped = before
  if (before.connected === true) {
    if (!before.runtime || !before.transport) return 'disconnectUnknown'
    const result = await run({ op: 'disconnect', agent }).catch(() => null)
    const next = observedAgent(result, agent)
    if (!next || next.manualDisconnect !== true || next.install.cliKind !== before.install.cliKind) {
      return 'disconnectUnknown'
    }
    stopped = next
  }
  if (signal.aborted || stopped.connected !== false || stopped.runtime !== null || stopped.transport !== null ||
      stopped.jobActive !== null || stopped.next !== null) return 'disconnectUnknown'
  const connected = observedAgent(await run({ op: 'connect', agent }).catch(() => null), agent)
  if (signal.aborted || connected?.connected !== true || !connected.runtime || !connected.transport ||
      connected.runtime === before.runtime || connected.transport === before.transport ||
      connected.manualDisconnect !== false) return 'connectUnknown'
  return 'connected'
}
