import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { UnifiedMessage } from './unifiedSession'
import { readingPosition } from './readingPosition'

type Intent = 'previous' | 'scroll' | 'home' | 'restore'
export type HistoryPages = {
  historyOffset?: number
  historyBusy?: boolean
  loadEarlier?: () => Promise<boolean>
}

export function useHistoryPages(sessionKey: string, messages: readonly UnifiedMessage[], search: boolean,
  { historyOffset = 0, historyBusy, loadEarlier }: HistoryPages,
  view: { earlier: boolean; move: (direction: -1 | 1, auto?: boolean) => void; edge: (last: boolean) => void }) {
  const [place] = useState(() => readingPosition(sessionKey))
  const [intent, setIntent] = useState<Intent | null>(() => place && !place.atBottom ? 'restore' : null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const flight = useRef(false)
  const more = !!loadEarlier && historyOffset > 0
  const restoring = intent === 'restore' && more && !messages.some(m => m.id === place?.anchorId)
  const previous = intent === 'previous' || intent === 'scroll'
  const demand = search || restoring || intent === 'home' || (previous && !view.earlier)
  useLayoutEffect(() => {
    if (intent === 'restore' && !restoring) setIntent(null)
    if (previous && (view.earlier || !more)) {
      setIntent(null)
      view.move(-1, intent === 'scroll')
    } else if (intent === 'home' && !more) {
      setIntent(null)
      view.edge(false)
    }
  }, [intent, restoring, more, previous, view])
  useEffect(() => {
    if (!more || !loadEarlier || !demand || failed || historyBusy || flight.current) return
    flight.current = true
    setLoading(true)
    void loadEarlier().catch(() => false).then(ok => {
      flight.current = false
      setLoading(false)
      setFailed(!ok)
    })
  }, [historyOffset, more, demand, failed, historyBusy, loadEarlier, loading])
  return {
    more, loading, restoring, failed: failed && more, retry: () => setFailed(false),
    previous(auto = false) {
      if (view.earlier) view.move(-1, auto)
      else if (more && !flight.current) setIntent(auto ? 'scroll' : 'previous')
    },
    edge(last: boolean) {
      if (!last && more) setIntent('home')
      else { setIntent(null); view.edge(last) }
    },
  }
}
