// The focus contract of a floating panel.
//
// The panel is rendered at the end of the document, so the Tab key would
// have to walk the whole page to reach it. Two rules make it reachable:
// the focus goes into the panel when it opens, and it goes back to the
// control that opened it when the panel closes - but only when the focus
// was still inside, so a click outside leaves the focus where the person
// put it.
//
// The rules live here, apart from the React, so they can be read and
// tested on their own.

export type FocusTarget = {
  focus: (options?: { preventScroll?: boolean }) => void
}

export type FocusableElement = {
  tagName?: string
  disabled?: boolean
  type?: string
  getAttribute?: (name: string) => string | null
  focus?: (options?: { preventScroll?: boolean }) => void
}

export type FocusablePanel = FocusTarget & {
  // The methods are written as methods, so a DOM element fits the shape.
  contains(node: unknown): boolean
  querySelector(selector: string): FocusableElement | null
  querySelectorAll(selector: string): ArrayLike<FocusableElement>
}

function attribute(element: FocusableElement, name: string): string | null {
  if (typeof element.getAttribute !== 'function') return null
  const value = element.getAttribute(name)
  return value === undefined ? null : value
}

/**
 * Can this element take the focus?
 *
 * A form control and a link with a target take it on their own. Anything
 * else has to say so with a tab index, and a negative one says no.
 */
export function canTakeFocus(element: FocusableElement | null | undefined): boolean {
  if (!element) return false
  if (typeof element.focus !== 'function') return false
  if (element.disabled === true) return false
  const tag = String(element.tagName ?? '').toLowerCase()
  if (tag === 'input' && element.type === 'hidden') return false
  if (tag === 'a') return attribute(element, 'href') !== null
  if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'summary') {
    return true
  }
  const declared = attribute(element, 'tabindex')
  if (declared === null) return false
  const index = Number(declared)
  return Number.isFinite(index) && index >= 0
}

/**
 * The element that takes the focus when the panel opens.
 *
 * The preferred element wins - a listbox opens on the option that is
 * selected - and the first control of the panel is the fallback. A panel
 * without any control takes the focus itself, so the panel is never a dead
 * end.
 */
export function focusTargetIn(panel: FocusablePanel, preferred?: string | null): FocusTarget {
  if (preferred) {
    const match = panel.querySelector(preferred)
    if (canTakeFocus(match)) return match as FocusTarget
  }
  const candidates = panel.querySelectorAll('*')
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]
    if (canTakeFocus(candidate)) return candidate as FocusTarget
  }
  return panel
}

/**
 * The element the focus goes back to when the panel closes.
 *
 * The focus only goes back when it was still inside the panel. A person
 * who clicked something else keeps the focus where they put it.
 */
export function focusReturnTarget(
  panel: FocusablePanel,
  active: unknown,
  anchor: FocusTarget | null | undefined,
): FocusTarget | null {
  if (!active) return null
  if (!panel.contains(active)) return null
  if (!anchor || typeof anchor.focus !== 'function') return null
  return anchor
}
