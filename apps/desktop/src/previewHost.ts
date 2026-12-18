// Thin client + React hook for the persistent multi-agent host
// (`native_preview_request`).
//
// The host owns the local DeepSeek Harness and Antigravity processes, the
// session ledger and the safety gates. This module only observes and drives it;
// it never changes a gate, never approves a permission request and never
// triggers a quota read for an agent whose gate is not proven.

import { Channel, invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  PreviewAgent,
  PreviewSnapshot,
  PreviewStreamEvent,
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
  | { op: 'send'; agent: PreviewAgent; id: string; request: string; text: string }
  | { op: 'cancel'; agent: PreviewAgent; id: string; request: string }
  | { op: 'quota'; agent: PreviewAgent }

export type PreviewStream = {
  agent: PreviewAgent
  id: string
  request: string
  text: string
  phase: string
}

export type PreviewHost = {
  snapshot: PreviewSnapshot | null
  loading: boolean
  busy: boolean
  error: string
  stream: PreviewStream | null
  refresh: () => Promise<void>
  run: (operation: PreviewOperation) => Promise<PreviewSnapshot | null>
  cancel: (agent: PreviewAgent, id: string, request: string) => Promise<void>
}

function previewIpc(
  request: PreviewOperation,
  receive: (frame: PreviewStreamEvent) => void = () => {},
): Promise<PreviewSnapshot> {
  const events = new Channel<PreviewStreamEvent>()
  events.onmessage = receive
  return invoke<PreviewSnapshot>('native_preview_request', { request, events })
}

export function usePreviewHost(): PreviewHost {
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stream, setStream] = useState<PreviewStream | null>(null)
  const generation = useRef(0)
  const busyRef = useRef(false)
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
          setStream({
            agent: operation.agent,
            id: operation.id,
            request: operation.request,
            text: '',
            phase: '请求已登记',
          })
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
                    phase: frame.kind === 'delta' ? '正在回复' : frame.kind === 'usage' ? '正在回复' : '处理中',
                  }
                : current,
            )
          }
        }
        const next = await previewIpc(operation, receive)
        finished = true
        if (token === generation.current) commit(next)
        return next
      } catch (e) {
        finished = true
        if (token === generation.current) setError(String(e))
        return null
      } finally {
        finished = true
        if (token === generation.current) {
          busyRef.current = false
          setBusy(false)
          setStream(null)
        }
      }
    },
    [commit],
  )

  const cancel = useCallback(
    async (agent: PreviewAgent, id: string, request: string) => {
      await run({ op: 'cancel', agent, id, request })
    },
    [run],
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

  return { snapshot, loading, busy, error, stream, refresh, run, cancel }
}
