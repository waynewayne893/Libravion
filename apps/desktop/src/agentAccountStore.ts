// In-memory home of the last Codex account read. The Agent & Account tab is
// unmounted whenever another settings tab is shown, so the snapshot lives here
// to survive tab switches. It is never persisted: an app restart starts
// unread, and a stale snapshot is labelled by its own timestamp.

import type { CodexAccountSnapshot } from './agentAccountModel'

let snapshot: CodexAccountSnapshot | null = null
const listeners = new Set<() => void>()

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
