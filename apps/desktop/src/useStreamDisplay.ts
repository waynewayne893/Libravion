import { useLayoutEffect, useRef, useState } from 'react'

// Limit *presentation* work only. The transport still processes every frame.
// No debounce starvation: all intermediate updates share the same deadline.
const intervalMs = 32
const batchFrom = 512

// Nearby presentation deadlines can share a wake-up. Only join an earlier
// one, never move a deadline back. The callback belongs to one mounted
// view and reads that view's committed value, never another pane's text.
type Batch = {
  at: number
  timer: ReturnType<typeof setTimeout>
  callbacks: Set<() => void>
}
const batches = new Set<Batch>()

function schedule(at: number, publish: () => void) {
  let target: Batch | undefined
  for (const batch of batches) {
    if (batch.at <= at && at - batch.at <= 4) {
      target = batch
      break
    }
  }
  if (!target) {
    const callbacks = new Set<() => void>()
    const timer = setTimeout(() => {
      batches.delete(batch)
      for (const callback of callbacks) callback()
      callbacks.clear()
    }, Math.max(0, at - performance.now()))
    const batch = { at, timer, callbacks }
    batches.add(batch)
    target = batch
  }
  const batch = target
  batch.callbacks.add(publish)
  return () => {
    batch.callbacks.delete(publish)
    if (!batch.callbacks.size && batches.delete(batch)) clearTimeout(batch.timer)
  }
}

export function useStreamDisplay(value: string, live: boolean, session: string, request: string | null) {
  // Short answers and the first visible tokens have no presentation delay.
  const input = live && value.length >= batchFrom ? value : ''
  const [shown, setShown] = useState(() => ({ value: input, session, request, at: performance.now() }))
  const sameStream = session === shown.session && request === shown.request
  const buffer = sameStream && shown.value.trim() !== '' && input.startsWith(shown.value)
  const latest = useRef(input)
  useLayoutEffect(() => { latest.current = input }, [input])
  // Keep the existing timer across appends, including multiple updates in
  // one frame. Returning to the displayed value cancels an outstanding tail.
  const immediate = buffer && input !== shown.value ? null : input
  useLayoutEffect(() => {
    if (sameStream && immediate === shown.value) return
    const publish = () => setShown({ value: latest.current, session, request, at: performance.now() })
    const deadline = shown.at + intervalMs
    if (immediate !== null || deadline <= performance.now()) {
      publish()
      return
    }
    return schedule(deadline, publish)
  }, [shown, sameStream, immediate, session, request])
  // First text, terminal, correction, redaction and identity changes are synchronous.
  return buffer ? shown.value : value
}
