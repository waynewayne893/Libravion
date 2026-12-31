// Alpha.2 minimal 48px top bar (LIBRAVION-UX-001 §1.2 / §4.2 #2).
//
// At most four groups: the current title, the Agent + model chip, the
// permission chip and the status point with the info affordance. The
// ambient activity pill on the right opens the global activity drawer.
// The Alpha.1 four-mode switch, the PID badge and the manual Codex
// connect/disconnect button are gone.

import { useEffect, useRef, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { appearanceOptions, isAppearance, nativeMac, type Appearance } from './appearance'
import { Activity, Moon, Monitor, PanelLeftOpen, Sun } from 'lucide-react'

export type Alpha2TopbarProps = {
  collapsed: boolean
  onToggleCollapsed: () => void
  light: boolean
  appearance?: Appearance | undefined
  onAppearance?: ((value: Appearance) => void) | undefined
  onToggleTheme: () => void
  title: string
  chips?: ReactNode
  trailing?: ReactNode
  runningCount: number
  pendingCount: number
  activityOpen: boolean
  onToggleActivity: () => void
}

export function Alpha2Topbar({
  collapsed,
  onToggleCollapsed,
  light,
  onToggleTheme,
  appearance,
  onAppearance,
  title,
  chips,
  trailing,
  runningCount,
  pendingCount,
  activityOpen,
  onToggleActivity,
}: Alpha2TopbarProps) {
  const parts: string[] = []
  if (runningCount > 0) parts.push(`${runningCount} 运行中`)
  if (pendingCount > 0) parts.push(`${pendingCount} 需处理`)
  const pillLabel = parts.length > 0 ? parts.join(' · ') : '活动面板'
  const entryRef = useRef<HTMLButtonElement>(null)
  const toggleRef = useRef(onToggleActivity)
  toggleRef.current = onToggleActivity
  // Escape inside the activity drawer hands the user straight back to this
  // entry. The entry owns the drawer's open state, so it listens while the
  // drawer is open, and only for Escape that starts inside the drawer.
  useEffect(() => {
    // The node test renderer has no document events to listen to.
    if (!activityOpen || typeof document.addEventListener !== 'function') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as { closest?: (selector: string) => Element | null } | null
      if (!target || typeof target.closest !== 'function' || !target.closest('.alpha2-drawer')) return
      event.stopPropagation()
      toggleRef.current()
      entryRef.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [activityOpen])

  return (
    <header className="alpha2-topbar" onMouseDown={event => {
      if (nativeMac() && event.button === 0 && event.target instanceof Element &&
          !event.target.closest('button,input,a,select,label,[role="button"]')) {
        void invoke('drag_workbench').catch(() => {})
      }
    }}>
      <div className="alpha2-topbar-left">
        {collapsed && (
          <button tabIndex={0}
            type="button"
            className="icon"
            aria-label="展开侧栏"
            onClick={onToggleCollapsed}
          >
            <PanelLeftOpen />
          </button>
        )}
        <span className="alpha2-topbar-title" title={title}>{title}</span>
        {chips}
      </div>
      <div className="alpha2-topbar-right">
        {trailing}
        <button tabIndex={0}
          ref={entryRef}
          type="button"
          className={`alpha2-activity-pill${activityOpen ? ' is-open' : ''}`}
          aria-expanded={activityOpen}
          aria-label={`全局 Agent 活动 · ${pillLabel}`}
          onClick={onToggleActivity}
        >
          {runningCount || pendingCount ? <span
            className={`status-dot ${runningCount > 0 ? 'is-running' : 'is-warning'}`}
            aria-hidden="true"
          /> : <Activity size={14} aria-hidden="true" />}
          <span>{pillLabel}</span>
        </button>
        {appearance && onAppearance ? <label className="appearance-quick" title={'外观 · ' + appearanceOptions.find(item => item.id === appearance)?.label}>
          {appearance === 'system' ? <Monitor size={16} /> : light ? <Sun size={16} /> : <Moon size={16} />}
          <select aria-label="外观主题" value={appearance} onChange={event => {
            const value = event.currentTarget.value
            if (isAppearance(value)) onAppearance(value)
          }}>
            {appearanceOptions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label> : <button tabIndex={0}
          type="button"
          className="icon"
          aria-label={light ? '切换至深色主题' : '切换至浅色主题'}
          title={light ? '切换至深色主题' : '切换至浅色主题'}
          onClick={onToggleTheme}
        >
          {light ? <Moon /> : <Sun />}
        </button>}
      </div>
    </header>
  )
}
