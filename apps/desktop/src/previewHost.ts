// Thin client + React hook for the persistent multi-agent host
// (`native_preview_request`).
//
// The host owns the local DeepSeek Harness and Antigravity processes, the
// session ledger and the safety gates. This module only observes and drives it;
// it never changes a gate, never approves a permission request and never
// triggers a quota read for an agent whose gate is not proven.

import type { ActivityStage, PreviewActivityTiming } from './unifiedSession'
import type { PreviewExpectedSelection } from './previewPolicy'
import { Channel, invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  isPreviewSnapshot,
  matchesPreviewTurn,
  resolveCancelReceipt,
  type PreviewAgent,
  type PreviewSnapshot,
  type PreviewStreamEvent,
} from './nativePreviewModel'

export type PreviewOperation =
  | { op: 'status' }
  | { op: 'autoStart' }
  | { op: 'connect'; agent: PreviewAgent }
  | { op: 'disconnect'; agent: PreviewAgent }
  | { op: 'new'; agent: PreviewAgent }
  | { op: 'newInProject'; agent: PreviewAgent; projectId: number }
  | { op: 'list'; agent: PreviewAgent }
  | { op: 'resume'; agent: PreviewAgent; id: string }
  | { op: 'reconcile'; agent: PreviewAgent; id: string }
  | { op: 'recheckConfig'; agent: PreviewAgent; id: string }
  | { op: 'select'; agent: PreviewAgent; id: string; key: string; value: string }
  | { op: 'send'; agent: PreviewAgent; id: string; request: string; text: string; selection: PreviewExpectedSelection }
  | { op: 'cancel'; agent: PreviewAgent; id: string; request: string }
  | { op: 'quota'; agent: PreviewAgent }

export type PreviewStream = {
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
  timings: readonly PreviewActivityTiming[]
  refresh: () => Promise<void>
  run: (operation: PreviewOperation) => Promise<PreviewSnapshot | null>
  cancel: (agent: PreviewAgent, id: string, request: string) => Promise<boolean>
  /** The last host error, readable synchronously by the caller. */
  lastErrorRef: { current: string }
}

/** User facing stream phases. No engineering identifiers reach the interface. */
const STREAM_PHASES: Record<string, string> = {
  registered: '请求已登记',
  delta: '正在回复',
  usage: '正在回复',
  terminal: '收到原生终态，正在保存',
  committed: '已保存',
  cancelRegistered: '取消已登记，等待原生终态',
  unknown: '上一条指令状态尚未确认',
  notSent: '未发送',
}

const OBSERVED_STAGES: Partial<Record<string, ActivityStage>> = {
  registered: 'registered', delta: 'replying', usage: 'replying', terminal: 'saving',
  committed: 'saving', cancelRegistered: 'cancelling', unknown: 'unknown', notSent: 'notSent',
}

function previewIpc<T = PreviewSnapshot>(
  request: PreviewOperation,
  receive: (frame: PreviewStreamEvent) => void = () => {},
): Promise<T> {
  const events = new Channel<PreviewStreamEvent>()
  events.onmessage = receive
  return invoke<T>('native_preview_request', { request, events })
}

export function usePreviewHost(): PreviewHost {
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stream, setStream] = useState<PreviewStream | null>(null)
  const streamRef = useRef<PreviewStream | null>(null)
  const [timings, setTimings] = useState<PreviewActivityTiming[]>([])
  const generation = useRef(0)
  const busyRef = useRef(false)
  const snapshotRef = useRef<PreviewSnapshot | null>(null)
  const cancelAvailable = useRef(false)
  const lastErrorRef = useRef('')

  const commit = useCallback((next: PreviewSnapshot) => {
    snapshotRef.current = next
    setSnapshot(next)
  }, [])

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
      const token = ++generation.current
      busyRef.current = true
      setBusy(true)
      setError('')
      let finished = false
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
              !session?.nativeSessionId) return null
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
          streamRef.current = currentStream
          cancelAvailable.current = true
          setStream(currentStream)
          let sequence = 0
          let terminal = false
          receive = frame => {
            if (finished || token !== generation.current) return
            if (terminal && frame.kind !== 'committed') return
            if (frame.agent !== operation.agent || frame.runtime !== currentStream.runtime ||
                frame.transport !== state.transport || frame.nativeSession !== currentStream.nativeSession) return
            if (frame.session !== operation.id) return
            if (frame.request !== operation.request) return
            if (frame.sequence !== sequence + 1) return
            sequence += 1
            if (['terminal', 'committed', 'notSent', 'unknown'].includes(frame.kind)) terminal = true
            if (terminal || frame.kind === 'cancelRegistered') cancelAvailable.current = false
            setStream(current =>
              current &&
              current.agent === operation.agent &&
              current.id === operation.id &&
              current.request === operation.request
                ? {
                    ...current,
                    text: current.text + (frame.kind === 'delta' && typeof frame.payload === 'string' ? frame.payload : ''),
                    phase: STREAM_PHASES[frame.kind] ?? '处理中',
                    observedStage: OBSERVED_STAGES[frame.kind] ?? current.observedStage,
                    cancelRegistered:
                      current.cancelRegistered || frame.kind === 'cancelRegistered',
                  }
                : current,
            )
          }
        }
        const next = await previewIpc(operation, receive)
        finished = true
        // Only a real workspace snapshot may replace the committed one.
        if (token !== generation.current || !isPreviewSnapshot(next)) return null
        if (operation.op === 'send') {
          const observed = streamRef.current
          if (!observed || !matchesPreviewTurn(observed, operation)) return null
          const session = next.sessions.find(item => item.agent === observed.agent &&
            item.id === observed.id && item.nativeSessionId === observed.nativeSession)
          const turn = session?.history.at(-1)
          if (turn?.request !== observed.request || turn.state !== 'completed' ||
              turn.outcome?.runtimeId !== observed.runtime || turn.outcome.sessionId !== observed.nativeSession ||
              turn.outcome.requestId !== observed.request) return null
          const sample = { agent: observed.agent, id: observed.id, request: observed.request,
            startedAt: observed.startedAt, finishedAt: Date.now() }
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
        if (token === generation.current) {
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
                phase: STREAM_PHASES.cancelRegistered ?? '取消已登记，等待原生终态',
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
        const initial = await previewIpc({ op: 'status' })
        if (cancelled || token !== generation.current) return
        commit(initial)
        const started = await previewIpc({ op: 'autoStart' })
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
  }, [commit])

  // Idle polling only observes. It never mutates and never re-sends.
  useEffect(() => {
    if (loading) return
    const timer = window.setInterval(() => {
      if (busyRef.current) return
      const token = generation.current
      void previewIpc({ op: 'status' })
        .then(next => {
          if (!busyRef.current && token === generation.current) commit(next)
        })
        .catch(() => {})
    }, 3000)
    return () => window.clearInterval(timer)
  }, [loading, commit])

  return { snapshot, loading, busy, error, stream, timings, refresh, run, cancel, lastErrorRef }
}
