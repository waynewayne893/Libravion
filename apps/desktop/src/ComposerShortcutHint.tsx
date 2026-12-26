import { Fragment } from 'react'
import { COMPOSER_MAX_LENGTH, composerShortcuts, type ComposerShortcutState } from './composerShortcutModel'

/** The editor can reference this non-interactive hint with aria-describedby. */
export function ComposerShortcutHint({ id, notice, ...state }: ComposerShortcutState & { id: string; notice?: string }) {
  const { send, newline, message } = composerShortcuts(state)
  // A concrete host reason replaces the generic unavailable message.
  const showMessage = message && (!notice || state.composing || state.disabled || state.draft.length > COMPOSER_MAX_LENGTH)
  return (
    <p id={id} className="alpha2-compose-hint">
      {notice && <span role="status">{notice}</span>}
      {notice && (showMessage || send.length > 0) && ' · '}
      {showMessage && message}
      {send.length > 0 && <>
        {send.map((binding, index) => (
          <Fragment key={binding.modifier}>
            {index > 0 && ' 或 '}<kbd>{binding.label}</kbd>
          </Fragment>
        ))}
        {' 发送'}
      </>}
      {newline && <> · <kbd>{newline.label}</kbd> 换行</>}
    </p>
  )
}
