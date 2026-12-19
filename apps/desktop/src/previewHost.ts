// Thin client + React hook for the persistent multi-agent host
// (`native_preview_request`).
//
// The host owns the local DeepSeek Harness and Antigravity processes, the
// session ledger and the safety gates. This module only observes and drives it;
// it never changes a gate, never approves a permission request and never
// triggers a quota read for an agent whose gate is not proven.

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
  | { op: 'list'; agent: PreviewAgent }
  | { op: 'resume'; agent: PreviewAgent; id: string }
  | { op: 'reconcile'; agent: PreviewAgent; id: string }
  | { op: 'select'; agent: PreviewAgent; id: string; key: string; value: string }
  | { op: 'send'; agent: PreviewAgent; id: string; request: string; text: string; selection: PreviewExpectedSelection }
  | { op: 'cancel'; agent: PreviewAgent; id: string; request: string }
  | { op: 'quota'; agent: PreviewAgent }

export type PreviewStream = {
  agent: PreviewAgent
  id: string
  request: string
  text: string
  phase: string
  /** True once the host registered a cancel request. It is not a stop proof. */
  cancelRegistered: boolean
}

export type PreviewHost = {
  snapshot: PreviewSnapshot | null
  loading: boolean
  busy: boolean
  error: string
  stream: PreviewStream | null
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
  const generation = useRef(0)
  const busyRef = useRef(false)
  const lastErrorRef = useRef('')
  busyRef.current = busy

  const commit = useCallback((next: PreviewSnapshot) => {
    setSnapshot(next)
  }, [])

  const refresh = useCallback(async () => {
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
          const currentStream: PreviewStream = {
            agent: operation.agent,
            id: operation.id,
            request: operation.request,
            text: '',
            phase: '请求已登记',
            cancelRegistered: false,
          }
          streamRef.current = currentStream
          setStream(currentStream)
          let sequence = 0
          receive = frame => {
            if (finished || token !== generation.current) return
            if (frame.agent !== operation.agent) return
            if (frame.session !== operation.id) return
            if (frame.request !== operation.request) return
            if (frame.sequence !== sequence + 1) return
            sequence += 1
            setStream(current =>
              current &&
              current.agent === operation.agent &&
              current.id === operation.id &&
              current.request === operation.request
                ? {
                    ...current,
                    text: current.text + (frame.kind === 'delta' && typeof frame.payload === 'string' ? frame.payload : ''),
                    phase: STREAM_PHASES[frame.kind] ?? '处理中',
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
        if (token === generation.current && isPreviewSnapshot(next)) commit(next)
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
      if (!matchesPreviewTurn(streamRef.current, target)) return false
      const token = generation.current
      try {
        // The host answers a cancel with a receipt (`queued`, `stopConfirmed`),
        // not with a workspace snapshot. Committing that receipt would replace
        // the whole snapshot and lose every agent, session and gate report.
        // The status is re-read instead; the receipt only drives the UI.
        const receipt = await previewIpc<unknown>({ op: 'cancel', agent, id, request })
        if (token !== generation.current || !matchesPreviewTurn(streamRef.current, target)) return true
        const next = await previewIpc({ op: 'status' })
        if (token !== generation.current || !matchesPreviewTurn(streamRef.current, target)) return true
        const resolved = resolveCancelReceipt(receipt, next)
        if (resolved) commit(resolved)
        setStream(current =>
          current && matchesPreviewTurn(current, target)
            ? {
                ...current,
                phase: STREAM_PHASES.cancelRegistered ?? '取消已登记，等待原生终态',
                cancelRegistered: true,
              }
            : current,
        )
        return true
      } catch (e) {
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
        const initial = await previewIpc({ op: 'status' })
        if (cancelled) return
        commit(initial)
        const started = await previewIpc({ op: 'autoStart' })
        if (cancelled) return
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
      void previewIpc({ op: 'status' })
        .then(next => {
          if (!busyRef.current) commit(next)
        })
        .catch(() => {})
    }, 3000)
    return () => window.clearInterval(timer)
  }, [loading, commit])

  return { snapshot, loading, busy, error, stream, refresh, run, cancel, lastErrorRef }
}
