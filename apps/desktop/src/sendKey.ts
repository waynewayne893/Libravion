import { useSyncExternalStore } from 'react'
import type { SendKey } from './composerShortcutModel'

const preference = 'libravion.composer.send'
const listeners = new Set<() => void>()
let transient: SendKey | undefined

export function currentSendKey(): SendKey {
  if (transient) return transient
  try { return localStorage.getItem(preference) === 'modifier' ? 'modifier' : 'enter' }
  catch { return 'enter' }
}

function notify() {
  listeners.forEach(listener => listener())
}

export function rememberSendKey(value: unknown) {
  if (value !== 'enter' && value !== 'modifier') return
  try {
    if (localStorage.getItem(preference) !== value) localStorage.setItem(preference, value)
    transient = undefined
  } catch { transient = value }
  notify()
}

// Keep the preference even when the main window has no composer mounted.
// Isolated WebKit data stores cannot rely on a storage event across windows.
export function listenForSendKey() {
  if (typeof window === 'undefined' || !window.addEventListener) return
  const receive = (event: Event) => rememberSendKey((event as CustomEvent<unknown>).detail)
  const storage = (event: StorageEvent) => {
    if (event.key === preference || event.key === null) {
      transient = undefined
      notify()
    }
  }
  window.addEventListener('libravion:send-key', receive)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener('libravion:send-key', receive)
    window.removeEventListener('storage', storage)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useSendKey = () => useSyncExternalStore(subscribe, currentSendKey, currentSendKey)
