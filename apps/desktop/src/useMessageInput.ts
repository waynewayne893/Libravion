import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { useSendKey } from './sendKey'
import {
  COMPOSER_MAX_LENGTH,
  composerPlatform,
  composerShortcuts,
  editorMatchesDraft,
  resolveComposerShortcut,
} from './composerShortcutModel'

/** Each keyed composer has a separate DOM editor and IME lifetime. */
export function useMessageInput(
  value: string,
  onChange: (value: string) => void,
  enabled: boolean,
  onSubmit: () => void | Promise<void>,
  disabled = false,
) {
  const input = useRef<HTMLTextAreaElement>(null)
  // Refs guard events in the same tick. State keeps the button and help text
  // in sync with the editor while a candidate or submission is outstanding.
  const composing = useRef(false)
  const submitting = useRef(false)
  const [selecting, setSelecting] = useState(false)
  const [sending, setSending] = useState(false)
  const shortcutHint = {
    sendKey: useSendKey(),
    id: useId(),
    platform: composerPlatform(globalThis.navigator?.platform),
    draft: value,
    canSubmit: enabled && !sending,
    disabled,
    composing: selecting,
  }
  const canSubmit = composerShortcuts(shortcutHint).send.length > 0

  // Only callbacks from the committed view may edit or submit. In particular,
  // returning to the same session does not revive a detached editor.
  let current = false
  let pending = value
  useLayoutEffect(() => {
    current = true
    return () => { current = false }
  })

  // A disabled DOM editor may lose focus before dispatching compositionend.
  useLayoutEffect(() => {
    if (disabled && composing.current) {
      composing.current = false
      setSelecting(false)
    }
  }, [disabled])

  async function submit() {
    if (!current || pending !== value || !canSubmit || composing.current || submitting.current) return
    if (input.current?.value !== undefined && !editorMatchesDraft(input.current.value, value)) return
    submitting.current = true
    setSending(true)
    try {
      await onSubmit()
    } finally {
      submitting.current = false
      setSending(false)
    }
  }

  function setComposition(active: boolean) {
    if (!current || disabled) return
    composing.current = active
    setSelecting(active)
  }

  return {
    input,
    canSubmit,
    shortcutHint,
    submit: () => { void submit() },
    field: {
      ref: input,
      value,
      disabled,
      maxLength: COMPOSER_MAX_LENGTH,
      autoComplete: 'off',
      'aria-describedby': shortcutHint.id,
      onCompositionStart() { setComposition(true) },
      onCompositionEnd() { setComposition(false) },
      onChange(event: ChangeEvent<HTMLTextAreaElement>) {
        if (!current || disabled) return
        const next = event.target.value
        if (next === pending) return
        // React may not have committed the edit when another action arrives.
        pending = next
        onChange(next)
      },
      onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (!current) return
        const action = resolveComposerShortcut({ ...shortcutHint, composing: composing.current }, event)
        if (action === 'ignore' || action === 'newline') return
        event.preventDefault()
        if (action === 'send') void submit()
      },
    },
  }
}
