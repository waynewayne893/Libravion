import { parseContextUsage, type ContextUsage } from './providers/contextUsage'
// Session projection for the ACP driver.
//
// The host owns the local DeepSeek Harness and Antigravity processes, the
// session ledger and the safety gates. This module only observes and drives it;
// it never changes a gate, never approves a permission request and never
// triggers a quota read for an agent whose gate is not proven.

import {
  acceptPreviewStreamFrame,
  previewStreamDisablesCancel,
  previewStreamObservedStage,
  previewStreamPhase,
  previewStreamProgress,
  type ActivityStage,
  type PreviewActivityTiming,
  type PreviewStreamProgress,
} from './stateContract.ts'
import type { PreviewExpectedSelection } from './previewPolicy'
import { provider } from './providers/driver'
import { knownHistory, prependPage, resolvePoll } from './previewPolling'
import { measureLocal } from './performanceMetrics'
import type { WorkflowBinding } from './workflow/contract'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  isPreviewSnapshot,
  matchesPreviewTurn,
  previewPermissionDenied,
  previewPlan,
  previewReasoningChunks,
  previewToolEvents,
  type PreviewPlan,
  type PreviewToolEvent,
  resolveCancelReceipt,
  type PreviewAgent,
  type PreviewSession,
  type PreviewSnapshot,
  type PreviewStreamEvent,
} from './nativePreviewModel'

export type PreviewOperation =
  | { op: 'status'; knownHistory?: string[]; recent?: boolean }
  | { op: 'autoStart'; recent?: boolean }
  | { op: 'historyPage'; tag: string; before: number }
  | { op: 'connect'; agent: PreviewAgent }
  | { op: 'disconnect'; agent: PreviewAgent }
  | { op: 'reconcileExit'; agent: PreviewAgent; ticket: string }
  | { op: 'new'; agent: PreviewAgent }
  | { op: 'newInProject'; agent: PreviewAgent; projectId: number }
  | { op: 'list'; agent: PreviewAgent }
  | { op: 'renameLocalSession'; agent: PreviewAgent; edit: {
      id: string; name: string; expectedTitle: string
      expectedProjectId: number | null; expectedTurns: number; expectedRevision: number
    } }
  | ({ op: 'sessionLifecycle'; agent: PreviewAgent; id: string } & import('./sessionLifecycle').LifecycleChange)
  | { op: 'resume'; agent: PreviewAgent; id: string }
  | { op: 'reconcile'; agent: PreviewAgent; id: string; request: string }
  | { op: 'recheckConfig'; agent: PreviewAgent; id: string }
  | { op: 'select'; agent: PreviewAgent; id: string; key: string; value: string }
  | { op: 'send'; agent: PreviewAgent; id: string; request: string; text: string; selection: PreviewExpectedSelection; workflow?: WorkflowBinding }
  | { op: 'cancel'; agent: PreviewAgent; id: string; request: string }
  | { op: 'quota'; agent: PreviewAgent; expectedRuntime: string }

export type PreviewStream = {
  contextUsage?: ContextUsage | null
  permissionDenied?: boolean
  plan?: PreviewPlan | null
  reasoningChunks?: number | undefined
  toolEvents?: PreviewToolEvent[] | undefined
  agent: PreviewAgent
  runtime: string
  nativeSession: string
  id: string
  request: string
  text: string
  phase: string
  observedStage: ActivityStage
  startedAt: number
  /** True once the host registered a cancel request. It is not a stop proof. */
  cancelRegistered: boolean
}

export type PreviewHost = {
  snapshot: PreviewSnapshot | null
  loading: boolean
  busy: boolean
  error: string
  stream: PreviewStream | null
  canCancel: () => boolean
  timings: readonly PreviewActivityTiming[]
  refresh: () => Promise<void>
  loadEarlier: (session: PreviewSession) => Promise<boolean>
  run: (operation: PreviewOperation) => Promise<PreviewSnapshot | null>
  cancel: (agent: PreviewAgent, id: string, request: string) => Promise<boolean>
  /** The last host error, readable synchronously by the caller. */
  pendingRequest: (id: string) => string | undefined
  notSentRef: { current: boolean }
  lastErrorRef: { current: string }
}

function previewIpc<T = PreviewSnapshot>(
  request: PreviewOperation,
  receive: (frame: PreviewStreamEvent) => void = () => {},
): Promise<T> {
  return provider.acp<T>(request, receive)
}

type Pending = Pick<PreviewStream, 'agent' | 'id' | 'request' | 'runtime' | 'nativeSession'> &
  { session: PreviewSession; prompt: string }

function evidence(next: PreviewSnapshot, pending: Pending) {
  const session = next.sessions.find(s => s.agent === pending.agent && s.id === pending.id)
  const turn = session?.history.at(-1)
  const state = next.agents[pending.agent]
  if (next.storeError || !state || state.next === pending.request || !session || session.locked !== false ||
      session.nativeSessionId !== pending.nativeSession || turn?.request !== pending.request ||
      turn.prompt !== pending.prompt) return null
  if (turn.state === 'notSent' && turn.outcome === null) return 'notSent'
  const result = turn.outcome
  return turn.state === 'completed' && result?.runtimeId === pending.runtime &&
    result.sessionId === pending.nativeSession && result.requestId === pending.request
    ? 'completed' : null
}

export function usePreviewHost(
  onRecovered?: (session: PreviewSession, request: string) => void,
  recent = false,
): PreviewHost {
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stream, setStream] = useState<PreviewStream | null>(null)
  const streamRef = useRef<PreviewStream | null>(null)
  const [timings, setTimings] = useState<PreviewActivityTiming[]>([])
  const generation = useRef(0)
  const busyRef = useRef(false)
  // Ownership of the single-flight gate is independent of the snapshot
  // generation. A newer read must be able to ignore an old snapshot without
  // leaving the only send slot (and its stream) permanently busy.
  const flightRef = useRef<symbol | null>(null)
  const snapshotRef = useRef<PreviewSnapshot | null>(null)
  const cancelAvailable = useRef(false)
  const notSentRef = useRef(false)
  const lastErrorRef = useRef('')

  // Keep the original binding independent of the host snapshot. A failed
  // invoke can leave the last visible snapshot predating registration.
  const pending = useRef(new Map<string, Pending>())
  const commit = useCallback((incoming: PreviewSnapshot) => {
    if (!isPreviewSnapshot(incoming)) return
    const next = { ...incoming, sessions: [...incoming.sessions] }
    for (const [id, item] of pending.current) {
      const result = evidence(next, item)
      if (result) {
        if (result === 'completed') onRecovered?.(item.session, item.request)
        pending.current.delete(id)
        continue
      }
      const index = next.sessions.findIndex(s => s.id === id && s.agent === item.agent)
      const current = next.sessions[index]
      const base = current?.nativeSessionId === item.nativeSession ? current : item.session
      const locked = { ...base, locked: true, history: [...item.session.history, {
        request: item.request, prompt: item.prompt, state: 'unknown', outcome: null,
        cancelRegistered: false, reconciled: false,
      }] }
      if (index === -1) next.sessions.push(locked)
      else next.sessions[index] = locked
    }
    snapshotRef.current = next
    setSnapshot(next)
  }, [onRecovered])

  // A page has no authority to replace agent or lifecycle state. Discard
  // late replies on any intervening host change, even after a switch back.
  const loadEarlier = useCallback(async (session: PreviewSession) => {
    const base = snapshotRef.current
    if (busyRef.current || pending.current.size || !base || base.closed || base.storeError ||
        !session.historyOffset || !session.historyTag || !base.sessions.includes(session)) return false
    const token = generation.current
    try {
      const page = await previewIpc<unknown>({ op: 'historyPage', tag: session.historyTag, before: session.historyOffset })
      if (token !== generation.current || snapshotRef.current !== base || busyRef.current) return false
      const merged = prependPage(session, page)
      if (!merged) return false
      generation.current++
      commit({ ...base, sessions: base.sessions.map(s => s === session ? merged : s) })
      return true
    } catch { return false }
  }, [commit])

  const refresh = useCallback(async () => {
    if (busyRef.current) return
    const token = ++generation.current
    try {
      const next = await previewIpc({ op: 'status' })
      if (token === generation.current) commit(next)
    } catch (e) {
      if (token === generation.current) setError(String(e))
    }
  }, [commit])

  const run = useCallback(
    async (operation: PreviewOperation): Promise<PreviewSnapshot | null> => {
      if (busyRef.current) return null
      // A slow read must not take the send slot or replace a newer snapshot.
      if (operation.op === 'reconcile') {
        const token = ++generation.current
        try {
          const next = await previewIpc(operation)
          if (token !== generation.current || !isPreviewSnapshot(next)) return null
          commit(next)
          return snapshotRef.current
        } catch (e) {
          if (token === generation.current) setError(String(e))
          return null
        }
      }
      const token = ++generation.current
      busyRef.current = true
      const flight = Symbol('preview-flight')
      flightRef.current = flight
      setBusy(true)
      setError('')
      notSentRef.current = false
      let finished = false
      let attempt: Pending | undefined
      let notSent = false
      let registered = false
      try {
        let receive = (_frame: PreviewStreamEvent) => {}
        if (operation.op === 'send') {
          // The host mints "next" from its runtime ID and turn count. Capture
          // the same connection and native session before opening the channel.
          const source = snapshotRef.current
          const state = source?.agents[operation.agent]
          const session = source?.sessions.find(item =>
            item.agent === operation.agent && item.id === operation.id)
          if (!state?.runtime || !state.transport || state.next !== operation.request ||
              !session?.nativeSessionId || session.archived || session.locked || pending.current.has(session.id)) return null
          const currentStream: PreviewStream = {
            agent: operation.agent,
            runtime: state.runtime,
            nativeSession: session.nativeSessionId,
            id: operation.id,
            request: operation.request,
            text: '',
            phase: '正在提交，尚未收到回执',
            observedStage: 'submitting',
            startedAt: Date.now(),
            cancelRegistered: false,
          }
          attempt = { ...currentStream, session, prompt: operation.text }
          streamRef.current = currentStream
          cancelAvailable.current = true
          setStream(currentStream)
          let streamProgress: PreviewStreamProgress = previewStreamProgress()
          receive = frame => {
            if (finished || token !== generation.current) return
            if (frame.agent !== operation.agent || frame.runtime !== currentStream.runtime ||
                frame.transport !== state.transport || frame.nativeSession !== currentStream.nativeSession) return
            if (frame.session !== operation.id) return
            if (frame.request !== operation.request) return
            const verdict = acceptPreviewStreamFrame(streamProgress, frame)
            if (!verdict.accepted) return
            streamProgress = verdict.progress
            registered = true
            if (frame.kind === 'notSent') notSent = true
            if (previewStreamDisablesCancel(frame.kind)) cancelAvailable.current = false
            const denied = previewPermissionDenied(frame)
            const plan = previewPlan(frame)
            const reasoningChunks = previewReasoningChunks(frame)
            const toolEvents = previewToolEvents(frame)
            const metaOnly = denied || plan !== undefined || reasoningChunks !== undefined || toolEvents !== undefined
            setStream(current =>
              current &&
              current.agent === operation.agent &&
              current.id === operation.id &&
              current.request === operation.request
                ? {
                    ...current,
                    contextUsage: frame.kind === 'usage' ? parseContextUsage(frame.payload) : current.contextUsage ?? null,
                    text: current.text + (frame.kind === 'delta' && typeof frame.payload === 'string' ? frame.payload : ''),
                    permissionDenied: denied || current.permissionDenied === true,
                    plan: plan === undefined ? current.plan ?? null : plan,
                    reasoningChunks: reasoningChunks === undefined ? current.reasoningChunks : reasoningChunks,
                    toolEvents: toolEvents === undefined ? current.toolEvents : toolEvents,
                    phase: denied ? '已拒绝工具权限请求' : (plan !== undefined || reasoningChunks !== undefined || toolEvents !== undefined) ? current.phase : previewStreamPhase(frame.kind),
                    observedStage: metaOnly ? current.observedStage :
                      previewStreamObservedStage(frame.kind, frame.payload) ?? current.observedStage,
                    cancelRegistered:
                      current.cancelRegistered || frame.kind === 'cancelRegistered',
                  }
                : current,
            )
          }
        }
        const next = await previewIpc<unknown>(operation, receive)
        finished = true
        if (token !== generation.current) return null
        if (attempt && !registered && next && typeof next === 'object' && 'notSent' in next &&
            matchesPreviewTurn(next.notSent as Pending, attempt)) {
          notSent = true
          if ('reason' in next) lastErrorRef.current = String(next.reason)
          return null
        }
        if (!isPreviewSnapshot(next)) return null
        if (attempt) {
          const observed = streamRef.current
          if (!observed || !matchesPreviewTurn(observed, attempt)) return null
          const result = evidence(next, attempt)
          if (result !== 'completed') {
            notSent = result === 'notSent'
            if (!notSent) pending.current.set(attempt.id, attempt)
            commit(next)
            attempt = undefined
            return null
          }
          const sample = { agent: observed.agent, id: observed.id, request: observed.request,
            startedAt: observed.startedAt, finishedAt: Date.now() }
          attempt = undefined
          setTimings(previous => [sample, ...previous].slice(0, 64))
        }
        commit(next)
        return next
      } catch (e) {
        finished = true
        lastErrorRef.current = String(e)
        if (token === generation.current) setError(String(e))
        return null
      } finally {
        finished = true
        if (flightRef.current === flight) {
          flightRef.current = null
          notSentRef.current = notSent
          if (attempt && !notSent && snapshotRef.current) {
            pending.current.set(attempt.id, attempt)
            commit(snapshotRef.current)
          }
          busyRef.current = false
          setBusy(false)
          cancelAvailable.current = false
          streamRef.current = null
          setStream(null)
        }
      }
    },
    [commit],
  )

  // A cancel request must always reach the host, even while a turn is running.
  // It bypasses the single flight gate on purpose: a busy workspace must not make
  // a running turn unstoppable. The host answers with a registered cancel,
  // which is not a proof that the turn stopped.
  const cancel = useCallback(
    async (agent: PreviewAgent, id: string, request: string): Promise<boolean> => {
      const target = { agent, id, request }
      const owner = streamRef.current
      if (!owner || !matchesPreviewTurn(owner, target)) return false
      if (!cancelAvailable.current) return true
      cancelAvailable.current = false
      const token = generation.current
      try {
        // The host answers a cancel with a receipt (`queued`, `stopConfirmed`),
        // not with a workspace snapshot. Committing that receipt would replace
        // the whole snapshot and lose every agent, session and gate report.
        // The status is re-read instead; the receipt only drives the UI.
        const receipt = await previewIpc<unknown>({ op: 'cancel', agent, id, request })
        if (token !== generation.current || !matchesPreviewTurn(streamRef.current, target)) return true
        if (!receipt || typeof receipt !== 'object' || !('queued' in receipt) || receipt.queued !== true) {
          throw new Error('Missing cancellation receipt')
        }
        setStream(current =>
          current && matchesPreviewTurn(current, target)
            ? {
                ...current,
                phase: previewStreamPhase('cancelRegistered'),
                cancelRegistered: true,
                observedStage: 'cancelling',
              }
            : current,
        )
        // Status takes the host's workspace lock and can wait until the
        // prompt finishes. Its failure cannot undo a registered cancellation.
        const next = await previewIpc({ op: 'status' }).catch(() => null)
        if (token === generation.current && streamRef.current === owner) {
          const resolved = resolveCancelReceipt(receipt, next)
          if (resolved?.agents[agent]?.runtime === owner.runtime &&
              resolved.sessions.some(item => item.agent === agent && item.id === id &&
                item.nativeSessionId === owner.nativeSession)) commit(resolved)
        }
        return true
      } catch (e) {
        if (token !== generation.current || streamRef.current !== owner) return true
        cancelAvailable.current = true
        // The raw host reason stays in the diagnostics channel; the default
        // interface only learns that the request did not arrive.
        lastErrorRef.current = String(e)
        setError('取消请求未送达，请查看开发者诊断。')
        return false
      }
    },
    [commit],
  )

  // Opening the workbench initializes every configured, safe-to-start agent
  // exactly once. The backend call is idempotent and never sends a turn.
  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      try {
        const token = generation.current
        const initial = await previewIpc({ op: 'status', ...(recent && { recent }) })
        if (cancelled || token !== generation.current) return
        commit(initial)
        const started = await previewIpc({ op: 'autoStart', ...(recent && { recent }) })
        if (cancelled || token !== generation.current) return
        commit(started)
      } catch (e) {
        if (!cancelled) setError(String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void boot()
    return () => {
      cancelled = true
      generation.current += 1
    }
  }, [commit, recent])

  // Observation is available during updates. A separate request can only
  // recover host-confirmed idle exits, never resume a session or replay a turn.
  useEffect(() => {
    if (loading) return
    let disposed = false
    // A slow runtime check may take longer than one tick. Keep only one
    // observation (including its optional recovery) in flight.
    let observing = false
    const timer = window.setInterval(() => {
      if (disposed || busyRef.current || observing) return
      observing = true
      // An unchanged observation cannot invalidate a revision-bound page.
      // Only a new projection or a real recovery attempt supersedes it.
      let token = generation.current
      const current = () => !disposed && !busyRef.current && token === generation.current
      const started = performance.now()
      const base = snapshotRef.current
      const tags = pending.current.size ? [] : knownHistory(base)
      void previewIpc<unknown>(tags.length ? { op: 'status', knownHistory: tags } : { op: 'status' })
        .then(async response => {
          if (!current()) return
          const partial = base && tags.length ? resolvePoll(base, response) : response
          const next = partial === null && tags.length ? await previewIpc({ op: 'status' }) : partial
          if (!current() || !isPreviewSnapshot(next)) return
          if (next !== base) {
            token = ++generation.current
            commit(next)
          }
          measureLocal('status', started)
          if (next.reconnectPending !== true || next.closed || next.noProviderMode ||
              next.storeError || pending.current.size || !current()) return
          if (next === base) token = ++generation.current
          const recovered = await provider.reconnectLost<PreviewSnapshot>()
          if (current()) commit(recovered)
        })
        .catch(() => {})
        .finally(() => { observing = false })
    }, 3000)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [loading, commit])

  return { snapshot, loading, busy, error, stream, canCancel: () => cancelAvailable.current,
    timings, refresh, loadEarlier, run, cancel, notSentRef, lastErrorRef,
    pendingRequest: id => pending.current.get(id)?.request }
}
