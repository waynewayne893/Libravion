// Keyboard containment for the viewport overlays (the inbox).
//
// The inbox is a plain element with role="dialog", so the browser does not
// keep the focus inside it: the Tab key walks into the page behind an
// overlay that still claims to be modal. The rule is decided here, in one
// place, and the overlay only has to call it.

export type FocusTarget = {
  focus?: () => void
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * The element that has to take the focus after a Tab. Only the two ends of
 * the order are decided here: the browser moves the focus between the
 * elements in between, and it must not be able to leave the overlay.
 */
export function nextOverlayTarget(
  targets: readonly FocusTarget[],
  active: FocusTarget | null | undefined,
  backwards: boolean,
): FocusTarget | null {
  if (targets.length === 0) return null
  const first = targets[0] ?? null
  const last = targets[targets.length - 1] ?? null
  if (!first || !last) return null
  const index = active ? targets.indexOf(active) : -1
  if (index === -1) return backwards ? last : first
  if (backwards) return index === 0 ? last : null
  return index === targets.length - 1 ? first : null
}

function isReachable(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled')) return false
  if (element.getAttribute('aria-hidden') === 'true') return false
  if (element.getAttribute('tabindex') === '-1') return false
  return element.getClientRects().length > 0
}

/** The controls of the overlay that the keyboard may reach, in DOM order. */
export function overlayFocusables(container: Element): HTMLElement[] {
  const found = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
  return found.filter(isReachable)
}

/**
 * Keeps the keyboard inside the overlay. Returns true when the event was
 * handled, so the caller can leave the other keys alone.
 */
export function trapOverlayFocus(
  container: Element,
  event: { key: string; shiftKey?: boolean; preventDefault?: () => void },
): boolean {
  if (event.key !== 'Tab') return false
  const targets = overlayFocusables(container)
  const active = typeof document !== 'undefined'
    ? (document.activeElement as HTMLElement | null)
    : null
  if (targets.length === 0) {
    // Nothing inside can take the focus, so the overlay keeps it.
    event.preventDefault?.()
    const host = container as HTMLElement
    if (typeof host.focus === 'function') host.focus()
    return true
  }
  const next = nextOverlayTarget(targets, active, Boolean(event.shiftKey))
  if (!next) return false
  event.preventDefault?.()
  next.focus?.()
  return true
}
