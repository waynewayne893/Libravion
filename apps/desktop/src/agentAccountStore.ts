// In-memory home of the last Codex account read and multi-agent native auth
// snapshot. The Agent & Account tab is unmounted whenever another settings tab
// is shown, so snapshots live here to survive tab switches. Nothing is
// persisted: an app restart starts unread, and opening the tab never triggers
// an IPC call.

import type { AgentAuthSnapshot, CodexAccountSnapshot } from './agentAccountModel'

let snapshot: CodexAccountSnapshot | null = null
let authSnapshot: AgentAuthSnapshot | null = null
// Object identity alone cannot detect an invalidation while a first read
// is pending (both snapshots can be null).
let codexGeneration = 0
let retiredAttempt = 0
let quotaRetiredThrough: number | null = null
export function accountGeneration() { return codexGeneration }

export function invalidateCodexAccount(): void {
  codexGeneration++
  if (authSnapshot) {
    const agents = { ...authSnapshot.agents }
    const codex = agents.codex
    if (codex && !['waiting', 'cancelling'].includes(codex.flow.state)) {
      retiredAttempt = Math.max(retiredAttempt, authSnapshot.codexAttempt ?? 0)
      delete agents.codex
    }
    authSnapshot = { ...authSnapshot, agents, codexReadback: null }
    for (const listener of [...authListeners]) listener()
  }
  commitCodexSnapshot(null)
}

// An adverse rolling update is not a logout. Invalidate pending reads
// and cached spending data, keeping identity, catalog and login flow.
export function invalidateCodexQuota(): void {
  codexGeneration++
  const flow = authSnapshot?.agents.codex?.flow.state
  if (flow !== 'waiting' && flow !== 'cancelling') {
    quotaRetiredThrough = Math.max(quotaRetiredThrough ?? 0, authSnapshot?.codexAttempt ?? 0)
  }
  if (authSnapshot?.codexReadback) {
    authSnapshot = { ...authSnapshot, codexReadback: null }
    for (const listener of [...authListeners]) listener()
  }
  if (!snapshot || snapshot.account.type !== 'chatgpt') return
  const failure = { kind: 'quotaChanged', code: null }
  commitCodexSnapshot({
    ...snapshot,
    quota: {
      status: 'notRead', ordinaryUsageAllowed: null,
      resetCreditsAvailable: null, buckets: [], failure,
    },
    usage: {
      status: 'notRead', lifetimeTokens: null, peakDailyTokens: null,
      longestRunningTurnSec: null, currentStreakDays: null, longestStreakDays: null, failure,
    },
  })
}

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
  if (!next) {
    retiredAttempt = 0
    quotaRetiredThrough = null
  }
  if (next && quotaRetiredThrough !== null && (next.codexAttempt ?? 0) <= quotaRetiredThrough) {
    next = { ...next, codexReadback: null }
  }
  if (next && retiredAttempt && (!next.codexAttempt || next.codexAttempt <= retiredAttempt)) {
    const agents = { ...next.agents }
    delete agents.codex
    next = { ...next, agents, codexReadback: null }
  }
  const readback = next?.codexReadback
  if (readback && readback.connection === 'connected' && readback.account.type === 'chatgpt' &&
      (snapshot === null || (readback.readAt ?? 0) > (snapshot.readAt ?? 0) ||
       (readback.readAt === snapshot.readAt && authSnapshot?.agents.codex?.flow.state === 'waiting'))) {
    commitCodexSnapshot(readback)
  }
  authSnapshot = next
  for (const listener of [...authListeners]) listener()
}
