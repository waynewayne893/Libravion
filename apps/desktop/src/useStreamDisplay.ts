import { useLayoutEffect, useState } from 'react'

// Limit *presentation* work only. The transport still processes every frame.
// No debounce starvation: all intermediate updates share the same deadline.
const intervalMs = 32
const batchFrom = 512

export function useStreamDisplay(value: string, live: boolean, session: string, request: string | null) {
  // Short answers and the first visible tokens have no presentation delay.
  const input = live && value.length >= batchFrom ? value : ''
  const [shown, setShown] = useState(() => ({ value: input, session, request, at: performance.now() }))
  const sameStream = session === shown.session && request === shown.request
  const buffer = sameStream && shown.value.trim() !== '' && input.startsWith(shown.value)
  useLayoutEffect(() => {
    if (sameStream && input === shown.value) return
    const publish = () => setShown({ value: input, session, request, at: performance.now() })
    const remaining = shown.at + intervalMs - performance.now()
    if (!buffer || remaining <= 0) {
      publish()
      return
    }
    const timer = setTimeout(publish, remaining)
    return () => clearTimeout(timer)
  }, [shown, sameStream, buffer, input, session, request])
  // First text, terminal, correction, redaction and identity changes are synchronous.
  return buffer ? shown.value : value
}
