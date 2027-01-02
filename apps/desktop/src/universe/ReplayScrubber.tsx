// The timeline of a run.
//
// The scrubber reads the events the host reported and lets the reader walk
// through them one step at a time. A past step is a reading, never an
// action: while one is on screen every write of the space is locked, and
// the banner says so.

import type { LedgerTimeline } from './adapters/replay.ts'
import {
  POD_STATUS_LABELS,
  replayBanner,
  timelineCaption,
  type PodStatus,
  type TimelineEntry,
} from './podView.ts'

export type ReplayScrubberProps = {
  // The events of the run, in one line (legacy / fixture fallback).
  timeline: readonly TimelineEntry[]
  // The step on screen, or null while the space shows the live run.
  step: number | null
  // The name of the instance an event belongs to.
  nameOf: (planetId: string) => string
  onStep: (step: number | null) => void
  // Optional paginated ledger timeline from adapters/replay.ts.
  ledgerTimeline?: LedgerTimeline | null | undefined
  cursorSeq?: number | null | undefined
  loadingEarlier?: boolean | undefined
  earlierError?: string | null | undefined
  onSelectSeq?: ((seq: number | null) => void) | undefined
  onLoadEarlier?: (() => void) | undefined
}

export function ReplayScrubber({
  timeline,
  step,
  nameOf,
  onStep,
  ledgerTimeline,
  cursorSeq = null,
  loadingEarlier = false,
  earlierError = null,
  onSelectSeq,
  onLoadEarlier,
}: ReplayScrubberProps) {
  if (ledgerTimeline) {
    const events = ledgerTimeline.events
    const canLoadEarlier = ledgerTimeline.earlierBefore !== null && Boolean(onLoadEarlier)
    if (events.length === 0 && !canLoadEarlier) return null
    if (events.length < 2 && !canLoadEarlier) {
      return (
        <div className="uni-replay is-empty" data-live="yes">
          <span className="uni-replay-banner" role="status" data-state="live">
            暂无可回放事件
          </span>
        </div>
      )
    }
    const live = cursorSeq === null
    const activeIndex = live
      ? Math.max(events.length - 1, 0)
      : Math.max(0, events.findIndex((item) => item.seq === cursorSeq))
    const entry = events[activeIndex]
    const state = entry
      ? POD_STATUS_LABELS[entry.state as PodStatus] ?? entry.state
      : ''
    const subject = entry
      ? entry.planetId
        ? nameOf(entry.planetId)
        : entry.nodeId
          ? '人工门控 / ' + entry.nodeId
          : '流程事件'
      : ''
    const caption = entry
      ? timelineCaption({
          seq: entry.seq,
          eventId: entry.eventId,
          planetId: entry.planetId ?? 'flow',
          at: entry.at,
          label: entry.label,
          state: entry.state,
          agent: entry.agent,
        })
      : ''
    return (
      <div className="uni-replay" data-live={live ? 'yes' : 'no'}>
        {canLoadEarlier && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            disabled={loadingEarlier}
            onClick={() => onLoadEarlier?.()}
          >
            {loadingEarlier ? '正在加载…' : '加载更早事件'}
          </button>
        )}
        <span className="uni-replay-banner" role="status" data-state={live ? 'live' : 'replay'}>
          {live ? '实时' : replayBanner(activeIndex + 1)}
        </span>
        {events.length >= 2 && (
          <input
            className="uni-replay-range"
            type="range"
            min={1}
            max={events.length}
            step={1}
            value={activeIndex + 1}
            aria-label="回放进度"
            onChange={(event) => {
              const target = events[Number(event.target.value) - 1]
              if (target) onSelectSeq?.(target.seq)
            }}
          />
        )}
        {entry && (
          <span className="uni-replay-step">
            {caption} · {subject} · {entry.label} · {state}
          </span>
        )}
        {earlierError && (
          <span className="uni-replay-error" role="alert">
            {earlierError}
          </span>
        )}
        {!live && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => onSelectSeq?.(null)}
          >
            回到实时
          </button>
        )}
      </div>
    )
  }

  // One event is not a line to walk through: the view says so instead of
  // offering a slider with nothing to step through.
  if (timeline.length === 0) return null
  if (timeline.length < 2) {
    return (
      <div className="uni-replay is-empty" data-live="yes">
        <span className="uni-replay-banner" role="status" data-state="live">
          暂无可回放事件
        </span>
      </div>
    )
  }
  const live = step === null
  const current = live
    ? timeline.length
    : Math.min(Math.max(step, 1), timeline.length)
  const entry = timeline[current - 1]
  const state = entry
    ? POD_STATUS_LABELS[entry.state as PodStatus] ?? entry.state
    : ''
  return (
    <div className="uni-replay" data-live={live ? 'yes' : 'no'}>
      <span className="uni-replay-banner" role="status" data-state={live ? 'live' : 'replay'}>
        {live ? '实时' : replayBanner(current)}
      </span>
      <input
        className="uni-replay-range"
        type="range"
        min={1}
        max={timeline.length}
        step={1}
        value={current}
        aria-label="回放进度"
        onChange={(event) => onStep(Number(event.target.value))}
      />
      {entry && (
        <span className="uni-replay-step">
          {timelineCaption(entry)} · {nameOf(entry.planetId)} · {entry.label} · {state}
        </span>
      )}
      {!live && (
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onStep(null)}
        >
          回到实时
        </button>
      )}
    </div>
  )
}

export default ReplayScrubber
