// Alpha.2 minimal 48px top bar (LIBRAVION-UX-001 §1.2 / §4.2 #2).
//
// At most four groups: the current title, the Agent + model chip, the
// permission chip and the status point with the info affordance. The
// ambient activity pill on the right opens the global activity drawer.
// The Alpha.1 four-mode switch, the PID badge and the manual Codex
// connect/disconnect button are gone.

import { useEffect, useRef, type ReactNode } from 'react'
import { Moon, PanelLeftOpen, Sun } from 'lucide-react'

export type Alpha2TopbarProps = {
  collapsed: boolean
  onToggleCollapsed: () => void
  light: boolean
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
    <header className="alpha2-topbar">
      <div className="alpha2-topbar-left">
        {collapsed && (
          <button
            type="button"
            className="icon"
            aria-label="展开侧栏"
            onClick={onToggleCollapsed}
          >
            <PanelLeftOpen />
          </button>
        )}
        <span className="alpha2-topbar-title">{title}</span>
        {chips}
      </div>
      <div className="alpha2-topbar-right">
        {trailing}
        <button
          ref={entryRef}
          type="button"
          className={`alpha2-activity-pill${activityOpen ? ' is-open' : ''}`}
          aria-expanded={activityOpen}
          aria-label={`全局 Agent 活动 · ${pillLabel}`}
          onClick={onToggleActivity}
        >
          <span
            className={`status-dot ${runningCount > 0 ? 'is-running' : pendingCount > 0 ? 'is-warning' : 'is-idle'}`}
            aria-hidden="true"
          />
          <span>{pillLabel}</span>
        </button>
        <button
          type="button"
          className="icon"
          aria-label={light ? '切换至深色主题' : '切换至浅色主题'}
          title={light ? '切换至深色主题' : '切换至浅色主题'}
          onClick={onToggleTheme}
        >
          {light ? <Moon /> : <Sun />}
        </button>
      </div>
    </header>
  )
}
