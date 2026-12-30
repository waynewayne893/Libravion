// Viewport-safe floating layer used by composer/dock menus.
//
// The panel is rendered through a portal when a real DOM is available. It
// measures its anchor and available space before painting, prefers the side
// requested by the caller and flips to the opposite side when needed. A long
// menu scrolls inside the layer instead of being clipped by a scrolling page.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { focusReturnTarget, focusTargetIn } from './floatingFocus'

export type FloatingPlacement = 'top-start' | 'bottom-start'

type FloatingGeometry = {
  left: number
  top: number
  maxHeight: number
  ready: boolean
}

export type FloatingPanelProps = {
  anchor: HTMLElement | null
  open: boolean
  onDismiss?: () => void
  className: string
  id?: string
  role?: string
  ariaLabel?: string
  preferred?: FloatingPlacement
  gap?: number
  margin?: number
  /** The element that takes the focus when the panel opens. */
  initialFocusSelector?: string
  children: ReactNode
}

export function FloatingPanel({
  anchor,
  open,
  onDismiss,
  className,
  id,
  role,
  ariaLabel,
  preferred = 'top-start',
  gap = 8,
  margin = 8,
  initialFocusSelector,
  children,
}: FloatingPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [geometry, setGeometry] = useState<FloatingGeometry>({ left: 0, top: 0, maxHeight: 0, ready: false })
  const canPortal = typeof document !== 'undefined' && Boolean(document.body)

  useLayoutEffect(() => {
    if (!open || !anchor || !panelRef.current) return
    let frame = 0
    const update = () => {
      const panel = panelRef.current
      if (!panel || !anchor.isConnected) return
      const box = anchor.getBoundingClientRect()
      const viewport = window.visualViewport
      const width = viewport?.width ?? window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      const offsetLeft = viewport?.offsetLeft ?? 0
      const offsetTop = viewport?.offsetTop ?? 0
      const panelWidth = Math.min(panel.offsetWidth || 310, Math.max(0, width - margin * 2))
      // scrollHeight excludes the border. Include it for an exact anchor gap
      // even with a scrollable list or a taller status after account refresh.
      const naturalHeight = panel.scrollHeight + (panel.offsetHeight - panel.clientHeight)
      const above = box.top - offsetTop - margin - gap
      const below = height - (box.bottom - offsetTop) - margin - gap
      const preferTop = preferred === 'top-start'
      const placeTop = preferTop ? (naturalHeight <= above || above >= below) : (naturalHeight > below && above > below)
      const sideSpace = Math.max(0, placeTop ? above : below)
      const maxHeight = Math.max(0, Math.min(height - margin * 2, sideSpace))
      const visibleHeight = Math.min(naturalHeight, maxHeight)
      const rawLeft = box.left - offsetLeft
      const left = Math.min(Math.max(margin, rawLeft), Math.max(margin, width - margin - panelWidth))
      const rawTop = placeTop ? box.top - offsetTop - gap - visibleHeight : box.bottom - offsetTop + gap
      const top = Math.min(Math.max(margin, rawTop), Math.max(margin, height - margin - visibleHeight))
      setGeometry({ left: left + offsetLeft, top: top + offsetTop, maxHeight, ready: true })
    }
    const schedule = () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(update)
      else update()
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(anchor)
    observer?.observe(panelRef.current)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
    }
  }, [open, anchor, preferred, gap, margin])

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null
      if (!target) return
      if (panelRef.current?.contains(target) || anchor?.contains(target)) return
      onDismiss?.()
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open, anchor, onDismiss])

  // The panel is portaled to the end of the document, so the Tab key would have
  // to walk the whole page to reach it. The focus goes into the panel when
  // it opens, and back to the control that opened it when it closes - but
  // only when the focus was still inside, so a click outside keeps the
  // focus where the person put it.
  //
  // The focus waits for the panel to be on the screen. A panel that is
  // still hidden cannot take the focus, and the browser drops the request
  // without a word - the focus would stay on the control that opened it.
  useEffect(() => {
    if (!open || !geometry.ready) return
    const panel = panelRef.current
    if (!panel) return
    const target = focusTargetIn(panel, initialFocusSelector)
    target.focus({ preventScroll: true })
  }, [open, geometry.ready, initialFocusSelector])

  // The opener is read from the closure of the run that opened the panel,
  // so a panel that is closed in the same tick still knows which control
  // it belongs to.
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    const opener = anchor
    return () => {
      const active = typeof document === 'undefined' ? null : document.activeElement
      const back = focusReturnTarget(panel, active, opener)
      back?.focus({ preventScroll: true })
    }
  }, [open, anchor])

  if (!open) return null
  const positioned = canPortal && anchor
  const style: CSSProperties | undefined = positioned
    ? {
        position: 'fixed',
        left: geometry.left,
        top: geometry.top,
        bottom: 'auto',
        maxHeight: geometry.maxHeight,
        visibility: geometry.ready ? 'visible' : 'hidden',
        zIndex: 'var(--lr-z-dropdown)',
      }
    : undefined
  const content = (
    <div
      ref={panelRef}
      className={className}
      id={id}
      role={role}
      aria-label={ariaLabel}
      tabIndex={-1}
      style={style}
    >
      {children}
    </div>
  )
  return positioned ? createPortal(content, document.body) : content
}
