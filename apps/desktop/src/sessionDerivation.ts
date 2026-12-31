import { useLayoutEffect, useMemo, useRef } from 'react'
import { sameProjection } from './sameProjection'
import {
  codexSessionsToUnified,
  groupUnifiedSessions,
  previewSessionsToUnified,
  type CodexSessionInput,
  type CodexTurnInput,
  type UnifiedSession,
  type UnifiedSessionGroup,
} from './unifiedSession'
import type { PreviewSnapshot } from './nativePreviewModel'
import type { PreviewActivityTiming } from './stateContract'
import type { RuntimeActivityState } from './runtime'

/** A send, cancel or preflight problem attached to one Codex session. */
export type CodexIssue =
  | { kind: 'send'; request: string; submission: import('./unifiedSession').CodexSubmission }
  | { kind: 'cancel' | 'preflight'; request: string | null; detail?: string }

/** Stable empty inputs. A fresh literal would invalidate the memo on every render. */
export const NO_CODEX_SESSIONS: readonly CodexSessionInput[] = []
export const NO_CODEX_TURNS: readonly CodexTurnInput[] = []

export type PreviewStreamInput = Parameters<typeof previewSessionsToUnified>[1]

export type SessionDerivationInput = {
  codexSessions: readonly CodexSessionInput[]
  codexTurns: readonly CodexTurnInput[]
  selectedSessionId: number | null
  activityState: RuntimeActivityState
  codexBusy: boolean
  submittingSessionId: number | null
  projectId: number | null
  previewSnapshot: PreviewSnapshot | null
  previewStream: PreviewStreamInput
  previewTimings: readonly PreviewActivityTiming[]
  activityOrigin: (CodexSessionInput & { projectId: number | null }) | null
  codexIssues: Readonly<Record<number, CodexIssue | null>>
}

export type DerivedSessions = {
  codexSessions: UnifiedSession[]
  allSessions: UnifiedSession[]
  unifiedSessions: UnifiedSession[]
  archivedSessions: UnifiedSession[]
  sessionGroups: UnifiedSessionGroup[]
}

/**
 * One pure pass over the workspace, preview and runtime evidence. The result
 * is the same list the shell renders; nothing here reads a clock, a host or
 * a mutable store.
 */
export function deriveSessions(input: SessionDerivationInput, nowMs: number, previous?: DerivedSessions): DerivedSessions {
  return combineSessions(input, nowMs, projectHost(input), previous)
}

type HostRows = {
  sessions: PreviewSnapshot['sessions']
  timings: SessionDerivationInput['previewTimings']
  rows: UnifiedSession[]
}

// Loading a page replaces exactly one immutable host record. Re-project
// changed and reordered records, and always recompute on any stream or
// timing change. Only a completed render can provide the previous inputs.
function projectHost(input: SessionDerivationInput, last?: HostRows): UnifiedSession[] {
  const { previewSnapshot: snapshot, previewStream: stream, previewTimings: timings } = input
  if (!last || !snapshot || stream || last.timings !== timings) {
    return previewSessionsToUnified(snapshot, stream, timings)
  }
  const changed = snapshot.sessions.filter((s, i) => s !== last.sessions[i])
  if (!changed.length && snapshot.sessions.length === last.sessions.length) return last.rows
  const updates = previewSessionsToUnified({ ...snapshot, sessions: changed }, null, timings)
  let index = 0
  return snapshot.sessions.map((s, i) => s === last.sessions[i] ? last.rows[i]! : updates[index++]!)
}

function combineSessions(input: SessionDerivationInput, nowMs: number, unifiedHost: UnifiedSession[],
  previous?: DerivedSessions): DerivedSessions {
  const unifiedCodex = codexSessionsToUnified({
    sessions: input.codexSessions,
    turns: input.codexTurns,
    selectedSessionId: input.selectedSessionId,
    activityState: input.activityState,
    busy: input.codexBusy,
    submittingSessionId: input.submittingSessionId,
    projectId: input.projectId,
  })
  // Older workspace snapshots only list the currently selected project.
  // Keep the last locally launched Codex turn visible by its captured origin,
  // using the same runtime events and exact cancellation binding as the sidebar.
  const origin = input.activityOrigin
  const backgroundCodex = origin &&
    !unifiedCodex.some(item => item.sourceId === String(origin.id))
    ? codexSessionsToUnified({
        sessions: [origin],
        turns: [],
        selectedSessionId: null,
        activityState: input.activityState,
        busy: false,
        submittingSessionId: input.submittingSessionId,
        projectId: origin.projectId,
      }).filter(item => item.activity !== undefined || input.codexIssues[Number(item.sourceId)]?.kind === 'send')
    : []
  // An unverified send keeps the session under review until the owning
  // editor validates its full receipt. A matching id alone cannot settle it.
  const codexSessions = [...unifiedCodex, ...backgroundCodex].map((item): UnifiedSession => {
    const problem = input.codexIssues[Number(item.sourceId)]
    if (problem?.kind === 'preflight' && problem.request && item.status !== 'needs_human') {
      return { ...item, activity: { stage: 'notSent', requestId: problem.request, startedAt: null, finishedAt: null } }
    }
    if (problem?.kind !== 'send') return item
    const requestId = item.activity?.requestId === problem.request ? problem.request : null
    return { ...item, status: 'needs_human',
      activity: { stage: 'unknown', requestId, startedAt: null, finishedAt: null } }
  })
  // Loading older turns changes the evidence, often without changing any
  // sidebar fields. Compare the complete projection after deriving it.
  const allSessions = stableRows([...codexSessions, ...unifiedHost], previous?.allSessions)
  const unchanged = previous && allSessions === previous.allSessions
  const unifiedSessions = unchanged ? previous.unifiedSessions : allSessions.filter(item => !item.lifecycle?.archived)
  const archivedSessions = unchanged ? previous.archivedSessions : allSessions.filter(item => item.lifecycle?.archived)
  // Re-evaluate the local day even for identical records. Only keep the
  // previous groups when the labels, item order and records still match.
  const grouped = groupUnifiedSessions(unifiedSessions, nowMs)
  const sessionGroups = unchanged && sameProjection(previous.sessionGroups, grouped)
    ? previous.sessionGroups : grouped
  return { codexSessions, allSessions, unifiedSessions, archivedSessions, sessionGroups }
}

function stableRows(next: UnifiedSession[], previous?: UnifiedSession[]): UnifiedSession[] {
  if (!previous) return next
  let changed = next.length !== previous.length
  for (let i = 0; i < next.length; i++) {
    const old = previous[i]
    if (old && sameProjection(old, next[i])) next[i] = old
    else changed = true
  }
  return changed ? next : previous
}

/** The local calendar day. The session groups are day buckets. */
export function dayKey(nowMs: number): string {
  return new Date(nowMs).toDateString()
}

/**
 * The shell keeps a one-second clock, so it re-renders every second. The
 * session lists only change when their evidence changes, so they are derived
 * once per change instead of once per second. The grouping buckets are
 * calendar days, so the day is part of the memo key.
 */
export function useDerivedSessions(input: SessionDerivationInput): DerivedSessions {
  const day = dayKey(Date.now())
  const committed = useRef<{ derived: DerivedSessions; host?: HostRows } | undefined>(undefined)
  const result = useMemo(() => {
    const rows = projectHost(input, committed.current?.host)
    const derived = combineSessions(input, Date.now(), rows, committed.current?.derived)
    if (input.previewStream || !input.previewSnapshot) return { derived }
    return { derived, host: { rows, sessions: input.previewSnapshot.sessions, timings: input.previewTimings } }
  }, [
    input.codexSessions,
    input.codexTurns,
    input.selectedSessionId,
    input.activityState,
    input.codexBusy,
    input.submittingSessionId,
    input.projectId,
    input.previewSnapshot,
    input.previewStream,
    input.previewTimings,
    input.activityOrigin,
    input.codexIssues,
    day,
  ])
  useLayoutEffect(() => { committed.current = result }, [result])
  return result.derived
}
