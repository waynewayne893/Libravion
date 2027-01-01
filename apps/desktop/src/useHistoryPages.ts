import { useLayoutEffect, useRef, useState } from 'react'
import type { UnifiedMessage } from './unifiedSession'
import { readingPosition } from './readingPosition'
import { watchHistoryRead } from './historyPageRead'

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
  const [resume, setResume] = useState(0)
  const flight = useRef<{ before: number; queued: boolean; close: () => void } | null>(null)
  const more = !!loadEarlier && historyOffset > 0
  const restoring = intent === 'restore' && more && !messages.some(m => m.id === place?.anchorId)
  const previous = intent === 'previous' || intent === 'scroll'
  const demand = search || restoring || intent === 'home' || (previous && !view.earlier)
  const loading = more && demand && !failed && !historyBusy
  useLayoutEffect(() => () => flight.current?.close(), [sessionKey, historyOffset, loading])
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
  useLayoutEffect(() => {
    if (!loading || !loadEarlier) return
    if (flight.current) {
      flight.current.queued = flight.current.before !== historyOffset
      return
    }
    // Start the next page on commit. Keep one loading indicator across
    // contiguous reads, without extra hide/show renders between pages.
    const watch = watchHistoryRead(sessionKey, historyOffset)
    const read = { before: historyOffset, queued: false, close: watch.close }
    flight.current = read
    void watch.load(loadEarlier).catch(() => false).then(ok => {
      flight.current = null
      if (!ok) setFailed(true)
      // Usually the host commits after this promise resolves. If it
      // committed synchronously, revisit the queued offset now.
      else if (read.queued) setResume(n => n + 1)
    })
  }, [sessionKey, historyOffset, loadEarlier, loading, resume])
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
