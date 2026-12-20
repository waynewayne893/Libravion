import { useLayoutEffect, useRef, type ChangeEvent, type KeyboardEvent } from 'react'

/** Each keyed composer has a separate DOM editor and IME lifetime. */
export function useMessageInput(
  value: string,
  onChange: (value: string) => void,
  enabled: boolean,
  onSubmit: () => void,
) {
  const input = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  // Only callbacks from the committed view may edit or submit. In particular,
  // returning to the same session does not revive a detached editor.
  let current = false
  let pending = value
  useLayoutEffect(() => {
    current = true
    return () => { current = false }
  })

  function submit() {
    if (!current || pending !== value || !enabled || composing.current) return
    if (input.current?.value !== undefined && input.current.value !== value) return
    onSubmit()
  }

  return {
    input,
    submit,
    field: {
      ref: input,
      value,
      autoComplete: 'off',
      onCompositionStart() { if (current) composing.current = true },
      onCompositionEnd() { if (current) composing.current = false },
      onChange(event: ChangeEvent<HTMLTextAreaElement>) {
        if (!current) return
        const next = event.target.value
        if (next === pending) return
        // React may not have committed the edit when another action arrives.
        pending = next
        onChange(next)
      },
      onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key !== 'Enter' || event.shiftKey || event.defaultPrevented) return
        if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        event.preventDefault()
        if (event.repeat || (event.currentTarget && event.currentTarget.value !== value)) return
        submit()
      },
    },
  }
}
