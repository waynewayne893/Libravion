import { useMemo } from 'react'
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
export function deriveSessions(input: SessionDerivationInput, nowMs: number): DerivedSessions {
  const unifiedCodex = codexSessionsToUnified({
    sessions: input.codexSessions,
    turns: input.codexTurns,
    selectedSessionId: input.selectedSessionId,
    activityState: input.activityState,
    busy: input.codexBusy,
    submittingSessionId: input.submittingSessionId,
    projectId: input.projectId,
  })
  const unifiedHost = previewSessionsToUnified(
    input.previewSnapshot, input.previewStream, input.previewTimings,
  )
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
  const allSessions = [...codexSessions, ...unifiedHost]
  const unifiedSessions = allSessions.filter(item => !item.lifecycle?.archived)
  const archivedSessions = allSessions.filter(item => item.lifecycle?.archived)
  const sessionGroups = groupUnifiedSessions(unifiedSessions, nowMs)
  return { codexSessions, allSessions, unifiedSessions, archivedSessions, sessionGroups }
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
  return useMemo(() => deriveSessions(input, Date.now()), [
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
}
