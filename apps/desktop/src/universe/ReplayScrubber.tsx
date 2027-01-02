// The timeline of a run.
//
// The scrubber reads the events the host reported and lets the reader walk
// through them one step at a time. A past step is a reading, never an
// action: while one is on screen every write of the space is locked, and
// the banner says so.

import {
  POD_STATUS_LABELS,
  replayBanner,
  timelineCaption,
  type PodStatus,
  type TimelineEntry,
} from './podView.ts'

export type ReplayScrubberProps = {
  // The events of the run, in one line.
  timeline: readonly TimelineEntry[]
  // The step on screen, or null while the space shows the live run.
  step: number | null
  // The name of the instance an event belongs to.
  nameOf: (planetId: string) => string
  onStep: (step: number | null) => void
}

export function ReplayScrubber({ timeline, step, nameOf, onStep }: ReplayScrubberProps) {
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
