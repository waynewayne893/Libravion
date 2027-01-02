// A button that asks before it acts.
//
// A high impact action is never one click away: the first click opens a
// short question, the second one hands the request to the host. Some
// actions also need a reason: a rejection or a withdrawal has to say why.
// The answer lives in the panel until the panel is gone; it is never
// written down.

import { useEffect, useRef, useState } from 'react'

export type ConfirmActionProps = {
  // The name of the action.
  label: string
  // The question that is asked before the request is handed over.
  question?: string
  // What the panel says after the request was handed over. Null means
  // there is nothing left to say: the panel changes with the action.
  done?: string | null
  // The reason an action has to carry. The contract asks for one on a
  // rejection, a withdrawal and a rework.
  reason?: { label?: string; placeholder?: string } | undefined
  // A disabled action says why it is disabled.
  disabled?: boolean | undefined
  disabledReason?: string | undefined
  onConfirm: (reason: string) => void
  className?: string | undefined
}

export function ConfirmAction({
  label,
  question,
  done = '已转交',
  reason,
  disabled,
  disabledReason,
  onConfirm,
  className,
}: ConfirmActionProps) {
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState(false)
  const [text, setText] = useState('')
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
  // A reason is required when the contract says so: the request cannot be
  // handed over without it.
  const needsReason = Boolean(reason)
  const ready = !needsReason || text.trim().length > 0
  return (
    <span className="uni-confirm" role="group" aria-label={question ?? label}>
      <span className="uni-confirm-text">{question ?? '确认' + label + '？'}</span>
      {reason && (
        <label className="uni-confirm-reason">
          <span>{reason.label ?? '原因'}</span>
          <input
            aria-label={reason.label ?? '原因'}
            value={text}
            placeholder={reason.placeholder ?? '写下这次决定的原因'}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
      )}
      <button
        tabIndex={0}
        type="button"
        className="uni-button is-primary"
        disabled={!ready}
        title={ready ? undefined : '这一次需要写明原因。'}
        onClick={() => {
          onConfirm(text.trim())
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
        onClick={() => {
          setAsking(false)
          setText('')
        }}
      >
        取消
      </button>
    </span>
  )
}

export default ConfirmAction