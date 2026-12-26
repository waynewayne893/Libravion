import { Fragment } from 'react'
import { composerShortcuts, type ComposerShortcutState } from './composerShortcutModel'

/** The editor can reference this non-interactive hint with aria-describedby. */
export function ComposerShortcutHint({ id, ...state }: ComposerShortcutState & { id: string }) {
  const { send, newline, message } = composerShortcuts(state)
  return (
    <p id={id} className="alpha2-compose-hint">
      {message ?? <>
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
