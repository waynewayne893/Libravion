export type RuntimeEvent = {
  version: 1
  runtimeId: string
  seq: number
  kind: string
  sessionId: number | null
  requestId: string | null
  threadId: string | null
  turnId: string | null
  data: {text?: string, reason?: string} | null
}

// A single Tauri Channel preserves order. Gaps must never initiate another send.
export function eventCursor() {
  let runtime = ''
  let seq = 0
  return (event: RuntimeEvent) => {
    if (event.version !== 1 || !event.runtimeId || !Number.isSafeInteger(event.seq) ||
        event.seq <= seq || (runtime && event.runtimeId !== runtime)) return 'ignored'
    runtime = event.runtimeId
    const gap = event.seq !== seq + 1
    seq = event.seq
    return gap ? 'gap' : 'next'
  }
}

type Choice = {model: string, effort: string}
type Saved = {model: string | null, requestedEffort: string | null}
export function sessionChoice(choices: Record<number, Choice>, id: number | undefined,
                              turns: Saved[], fallback: Choice): Choice {
  if (!id) return fallback
  if (choices[id]) return choices[id]
  const saved = [...turns].reverse().find(t => t.model)
  return saved?.model ? {model: saved.model, effort: saved.requestedEffort ?? ''} : fallback
}
