import type { Panel } from './model'
import { quote } from './model'
import { DRAFT_BUDGET as SHARED_DRAFT_BUDGET } from '../referenceFormat.ts'

// The conversation draft accepts 10,000 characters. A reference is clamped to
// that budget, so a long excerpt is shortened instead of failing the draft.
export const DRAFT_BUDGET = SHARED_DRAFT_BUDGET

// The workspace is a side panel. It never grows past the window it lives in.
export function clampWidth(width: number, viewport: number) {
  const upper = Math.max(320, Math.min(1400, viewport - 240))
  return Math.max(320, Math.min(upper, Math.round(width)))
}

export function clampReference(title: string, text: string, budget = DRAFT_BUDGET) {
  const full = quote(title, text)
  if (full.length <= budget) return { text: full, dropped: 0 }
  const head = full.split('\n')[0] ?? ''
  const room = Math.max(0, budget - head.length - 1)
  const body = full.slice(head.length + 1, head.length + 1 + room)
  // Only the body is dropped. Counting the heading as well would tell the
  // reader that more was lost than really was.
  return { text: head + '\n' + body, dropped: full.length - head.length - 1 - body.length }
}

// A tab keeps its terminal while the view changes, the tab order changes or
// the split is resized. The panel object itself is replaced whenever the tab
// list is rebuilt, so the session is identified by the panel id and the launch
// request only.
export function sessionKey(panel: Panel) {
  return panel.id + ':' + JSON.stringify(panel.launch ?? null)
}
