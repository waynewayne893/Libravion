import { invoke } from '@tauri-apps/api/core'
import { currentSendKey, listenForSendKey } from './sendKey'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'

export const appearanceOptions = [
  { id: 'system', label: '跟随系统', Icon: Monitor },
  { id: 'light', label: '浅色', Icon: Sun },
  { id: 'dark', label: '深色', Icon: Moon },
] as const
export type Appearance = typeof appearanceOptions[number]['id']
export const isAppearance = (value: unknown): value is Appearance =>
  appearanceOptions.some(option => value === option.id)

export const nativeMac = () => typeof window !== 'undefined' &&
  (window as Window & { __LIBRAVION_MAC__?: boolean }).__LIBRAVION_MAC__ === true

// Display hint only. Native startup and IPC independently enforce the boundary.
export const imagePreview = () => nativeMac() &&
  (window as Window & { __LIBRAVION_IMAGE_PREVIEW__?: boolean }).__LIBRAVION_IMAGE_PREVIEW__ === true

const key = 'libravion.theme'
const systemAppearance = () => typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: light)') : undefined
function readPreference(): Appearance {
  try {
    const mode = localStorage.getItem(key)
    if (isAppearance(mode)) return mode
  } catch { /* a temporary webview can still follow the OS */ }
  return 'system'
}

/** Persist the preference, never the current system resolution. */
export function useAppearance() {
  useLayoutEffect(listenForSendKey, [])
  const [mode, choose] = useState<Appearance>(readPreference)
  const [systemLight, setSystemLight] = useState(() => !!systemAppearance()?.matches)
  const light = mode === 'light' || (mode === 'system' && systemLight)
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    document.documentElement.dataset.appearance = mode
  }, [mode, light])
  useEffect(() => {
    const query = systemAppearance()
    const update = () => setSystemLight(!!query?.matches)
    const receive = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail
      if (isAppearance(value)) remember(value)
    }
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) choose(readPreference())
    }
    update()
    window.addEventListener('storage', sync)
    window.addEventListener('libravion:theme', receive)
    query?.addEventListener?.('change', update)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('libravion:theme', receive)
      query?.removeEventListener?.('change', update)
    }
  }, [])
  function remember(next: Appearance) {
    choose(next)
    try {
      if (localStorage.getItem(key) !== next) localStorage.setItem(key, next)
    } catch { /* memory only */ }
  }
  function publish(theme: Appearance, initial = false) {
    if (nativeMac()) void invoke('sync_preferences_theme', { theme, ...(initial ? { sendKey: currentSendKey() } : {}) }).catch(() => {})
  }
  useLayoutEffect(() => {
    if (!nativeMac()) return
    const reply = () => publish(mode, true)
    window.addEventListener('libravion:read-theme', reply)
    return () => window.removeEventListener('libravion:read-theme', reply)
  }, [mode])
  function select(next: Appearance) {
    if (!isAppearance(next)) return
    remember(next)
    publish(next)
  }
  return { mode, light, select }
}

export function AppearanceControl({ mode, onChange }: { mode: Appearance; onChange: (next: Appearance) => void }) {
  return <div role="group" aria-label="外观主题" className="appearance-options">
    {appearanceOptions.map(({ id, label, Icon }) =>
      <button tabIndex={0} type="button" aria-pressed={mode === id} key={id} onClick={() => onChange(id)}>
        <Icon size={16} aria-hidden="true" />{label}
      </button>)}
  </div>
}
