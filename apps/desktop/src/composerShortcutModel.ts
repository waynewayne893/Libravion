export type SendKey = 'enter' | 'modifier'
export type ComposerShortcutState = {
  sendKey?: SendKey
  platform: 'macos' | 'windows' | 'unknown'
  draft: string
  canSubmit: boolean
  disabled?: boolean
  /** The editor's compositionstart / compositionend latch. */
  composing?: boolean
}

export const COMPOSER_MAX_LENGTH = 10_000

/** Use the native WebView platform only to pick an extra shortcut. */
export function composerPlatform(platform?: string): ComposerShortcutState['platform'] {
  if (platform && /^Mac/i.test(platform)) return 'macos'
  if (platform && /^Win(32|64|dows)/i.test(platform)) return 'windows'
  return 'unknown'
}

/** Textareas expose LF even when a file imported into the draft used CRLF. */
export function editorMatchesDraft(value: string, draft: string) {
  return value === draft || (draft.includes('\r') && value === draft.replace(/\r\n?/g, '\n'))
}

type CompositionSignals = { isComposing?: boolean; keyCode?: number }

/** Accept either a DOM keydown or a React textarea keydown. */
export type ComposerKeyDown = CompositionSignals & {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  repeat?: boolean
  defaultPrevented?: boolean
  currentTarget?: EventTarget | { value: string } | null
  nativeEvent?: CompositionSignals
}

export type ComposerShortcutAction = 'ignore' | 'suppress' | 'send' | 'newline'

const enter = { modifier: 'none', label: 'Enter' } as const
const command = { modifier: 'metaKey', label: 'Command+Enter' } as const
const control = { modifier: 'ctrlKey', label: 'Ctrl+Enter' } as const
const newline = { modifier: 'shiftKey', label: 'Shift+Enter' } as const

function platformSend(platform: ComposerShortcutState['platform']) {
  return platform === 'macos' ? command : platform === 'windows' ? control : null
}

/** Keep the hint and key matching on the same set of available bindings. */
export function composerShortcuts(state: ComposerShortcutState) {
  if (state.disabled) return { send: [], newline: null, message: '输入框已停用' }
  if (state.composing) return { send: [], newline: null, message: '选字期间暂停快捷键' }
  const extra = platformSend(state.platform)
  const lineBreak = state.sendKey === 'modifier' && extra ? enter : newline
  if (!state.draft.trim()) return { send: [], newline: lineBreak, message: '输入消息后可发送' }
  // Match the textarea's maxLength (UTF-16 code units), including imported drafts.
  if (state.draft.length > COMPOSER_MAX_LENGTH) return { send: [], newline: lineBreak, message: '消息过长，请缩短后发送' }
  if (!state.canSubmit) return { send: [], newline: lineBreak, message: '暂时无法发送' }

  const send = !extra ? [enter] : state.sendKey === 'modifier' ? [extra] : [enter, extra]
  return { send, newline: lineBreak, message: null }
}

/**
 * Only send and suppress consume Enter. Leave newline to the native textarea
 * (selection, undo, maxLength) and ignore to the IME or other key handlers.
 * The eventual caller still owns the committed-editor and submit guards.
 */
export function resolveComposerShortcut(state: ComposerShortcutState, event: ComposerKeyDown): ComposerShortcutAction {
  if (event.key !== 'Enter' || event.defaultPrevented || event.altKey || state.disabled || state.composing ||
      event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229) {
    return 'ignore'
  }
  const modifiers = (['ctrlKey', 'metaKey', 'shiftKey'] as const).filter(key => event[key])
  if (modifiers.length > 1) return 'ignore'
  const modifier = modifiers[0] ?? 'none'
  const bindings = composerShortcuts(state)
  if (modifier === 'shiftKey' || modifier === bindings.newline?.modifier) return 'newline'
  if (modifier !== 'none' && modifier !== platformSend(state.platform)?.modifier) return 'ignore'
  const target = event.currentTarget
  if (event.repeat || (target && 'value' in target && !editorMatchesDraft(target.value, state.draft))) return 'suppress'
  return bindings.send.some(binding => binding.modifier === modifier) ? 'send' : 'suppress'
}
