// A button that asks before it acts.
//
// A high impact action is never one click away: the first click opens a
// short question, the second one hands the request to the host. The answer
// lives in the panel until the panel is gone; it is never written down.

import { useEffect, useRef, useState } from 'react'

export type ConfirmActionProps = {
  // The name of the action.
  label: string
  // The question that is asked before the request is handed over.
  question?: string
  // What the panel says after the request was handed over. Null means
  // there is nothing left to say: the panel changes with the action.
  done?: string | null
  // A disabled action says why it is disabled.
  disabled?: boolean | undefined
  disabledReason?: string | undefined
  onConfirm: () => void
  className?: string | undefined
}

export function ConfirmAction({
  label,
  question,
  done = '已转交',
  disabled,
  disabledReason,
  onConfirm,
  className,
}: ConfirmActionProps) {
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )
  if (sent) {
    if (done === null) return null
    return (
      <span className="uni-confirm-done" role="status">
        {done}
      </span>
    )
  }
  if (!asking) {
    return (
      <button
        tabIndex={0}
        type="button"
        className={'uni-button' + (className ? ' ' + className : '')}
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        onClick={() => setAsking(true)}
      >
        {label}
      </button>
    )
  }
  return (
    <span className="uni-confirm" role="group" aria-label={question ?? label}>
      <span className="uni-confirm-text">{question ?? '确认' + label + '？'}</span>
      <button
        tabIndex={0}
        type="button"
        className="uni-button is-primary"
        onClick={() => {
          onConfirm()
          setAsking(false)
          setSent(true)
          if (timer.current !== null) window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setSent(false), 1800)
        }}
      >
        确认
      </button>
      <button
        tabIndex={0}
        type="button"
        className="uni-button"
        onClick={() => setAsking(false)}
      >
        取消
      </button>
    </span>
  )
}

export default ConfirmAction