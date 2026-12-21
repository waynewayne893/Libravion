// In-memory home of the last Codex account read and multi-agent native auth
// snapshot. The Agent & Account tab is unmounted whenever another settings tab
// is shown, so snapshots live here to survive tab switches. Nothing is
// persisted: an app restart starts unread, and opening the tab never triggers
// an IPC call.

import type { AgentAuthSnapshot, CodexAccountSnapshot } from './agentAccountModel'

let snapshot: CodexAccountSnapshot | null = null
let authSnapshot: AgentAuthSnapshot | null = null
const listeners = new Set<() => void>()
const authListeners = new Set<() => void>()

export function peekCodexSnapshot(): CodexAccountSnapshot | null {
  return snapshot
}

export function subscribeCodexSnapshot(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function commitCodexSnapshot(next: CodexAccountSnapshot | null): void {
  snapshot = next
  for (const listener of [...listeners]) listener()
}

export function peekAgentAuth(): AgentAuthSnapshot | null {
  return authSnapshot
}

export function subscribeAgentAuth(listener: () => void): () => void {
  authListeners.add(listener)
  return () => {
    authListeners.delete(listener)
  }
}

export function commitAgentAuth(next: AgentAuthSnapshot | null): void {
  // Status polling may resolve after a newer cancellation or login.
  if (next?.revision != null && authSnapshot?.revision != null && next.revision <= authSnapshot.revision) return
  const readback = next?.codexReadback
  if (readback && readback.connection === 'connected' && readback.account.type === 'chatgpt' &&
      (snapshot === null || (readback.readAt ?? 0) > (snapshot.readAt ?? 0) ||
       (readback.readAt === snapshot.readAt && authSnapshot?.agents.codex?.flow.state === 'waiting'))) {
    commitCodexSnapshot(readback)
  }
  authSnapshot = next
  for (const listener of [...authListeners]) listener()
}
