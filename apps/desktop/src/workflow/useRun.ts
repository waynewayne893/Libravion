import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Flow, Ref, SendSelection, WorkflowPanelProps } from './contract'
import * as host from './host'

export type RunProps = WorkflowPanelProps & {
  id: number
  initial: Flow | undefined
  visible: boolean
  onBack: () => void
}

// Keep short mutations single-flight. A provider promise lasts for the whole
// turn, so only fence its revision until a newer host receipt is available.
// That allows pause, stop and other ready nodes while the first turn streams.
export function useRun({ projectId, id, initial, visible, onBack, onDispatch, sessions }: RunProps) {
  const [flow, setFlow] = useState(initial)
  const [reading, setReading] = useState(false)
  const [checkingBudget, setCheckingBudget] = useState(false)
  const [writing, setWriting] = useState(false)
  const [readError, setReadError] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(new Map<string, number>())
  const snapshot = useRef(initial)
  const mounted = useRef(false)
  const loading = useRef(false)
  const mutation = useRef(false)
  // A poll that finishes while the limit is being written cannot re-enable
  // a preview. Keep pause, stop and reconciliation available throughout.
  const budget = useRef<'applying' | 'checking' | null>(null)
  const turns = useRef(pending)
  const epoch = useRef(0)

  function accept(next: Flow) {
    if ((snapshot.current?.revision ?? 0) > next.revision) return false
    snapshot.current = next
    setFlow(next)
    setReadError('')
    return true
  }

  const refresh = useCallback(async (reason: 'open' | 'manual' | 'poll' | 'settle' | 'budget') => {
    if (!mounted.current || (loading.current && reason === 'poll')) return
    if (reason === 'budget') {
      budget.current = 'checking'
      setCheckingBudget(true)
    }
    const token = ++epoch.current
    loading.current = true
    setReading(true)
    try {
      const next = await host.read(projectId, id)
      if (!mounted.current || epoch.current !== token) return
      if (accept(next) && reason === 'manual') setError('')
    } catch (e) {
      if (mounted.current && epoch.current === token) {
        setReadError(host.problem(e, '无法核对工作流，请刷新后再操作。'))
      }
    } finally {
      if (mounted.current && epoch.current === token) {
        loading.current = false
        setReading(false)
        if (budget.current === 'checking') {
          budget.current = null
          setCheckingBudget(false)
        }
      }
    }
  }, [id, projectId])

  // The first render can already contain a saved draft with enabled
  // controls. Register (and retire) them in the same commit as the DOM.
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; epoch.current++ }
  }, [])

  useEffect(() => {
    if (visible) void refresh('open')
  }, [refresh, visible])

  const watch = pending.size > 0 || flow?.state === 'active' || flow?.state === 'stopping' ||
    flow?.nodes.some(node => node.state === 'running')
  useEffect(() => {
    if (!visible || !watch) return
    const timer = setInterval(() => void refresh('poll'), 3000)
    return () => clearInterval(timer)
  }, [watch, visible, refresh])

  function current(ref: Ref) {
    return visible && mounted.current && !mutation.current && !readError && !error &&
      snapshot.current?.id === ref.id && snapshot.current.revision === ref.revision &&
      ![...turns.current.values()].includes(ref.revision)
  }

  async function change(request: host.Mutation) {
    if (!current(request.flow)) return
    mutation.current = true
    setWriting(true)
    try {
      const next = await host.change(projectId, request)
      if (!mounted.current) return
      if (next) accept(next)
      else onBack()
    } catch (e) {
      if (mounted.current) setError(host.problem(e, '未能确认操作结果。请刷新并查看事件记录，避免重复操作。'))
    } finally {
      mutation.current = false
      if (mounted.current) setWriting(false)
    }
  }

  async function dispatch(selection: SendSelection) {
    const { flow: ref, nodeId, preview } = selection
    const run = snapshot.current?.nodes.find(n => n.id === nodeId)
    if (budget.current || snapshot.current?.projectBudget?.stamp !== preview.projectBudget?.stamp ||
      !current(ref) || turns.current.has(nodeId) || !run?.allowed.includes('dispatch') ||
      !sessions.some(item => item.available && item.id === preview.sessionId && item.agent === preview.agent)) return
    turns.current = new Map(turns.current).set(nodeId, ref.revision)
    setPending(turns.current)
    try {
      await onDispatch(selection)
    } catch (e) {
      if (mounted.current) setError(host.problem(e, '本次交接未获确认。请刷新并核对会话与事件，不要重复发送。'))
    } finally {
      if (mounted.current) {
        await refresh('settle')
        turns.current = new Map(turns.current)
        turns.current.delete(nodeId)
        if (mounted.current) setPending(turns.current)
      }
    }
  }

  const awaiting = !!flow && [...pending.values()].includes(flow.revision)
  return {
    flow, reading, writing, error, readError, awaiting, pending, change, dispatch,
    refresh: () => refresh('manual'),
    checkingBudget,
    applyingBudget: () => { budget.current = 'applying'; setCheckingBudget(true) },
    refreshBudget: () => { void refresh('budget') },
    disabled: writing || awaiting || !!readError || !!error,
  }
}
