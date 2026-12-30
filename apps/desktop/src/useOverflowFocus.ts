// A scroll surface that overflows has to be reachable with the keyboard: the
// user has to be able to read the rest of a long code block or a wide table.
// While it fits, it must not add a stop to the Tab order.

import { useEffect, useState, type RefObject } from 'react'

// The rule, kept apart from the measurement so it can be tested without a
// browser: one pixel of slack, so a rounding difference is not a scroll.
export function overflowsHorizontally(box: { scrollWidth: number; clientWidth: number }): boolean {
  return box.scrollWidth > box.clientWidth + 1
}

export function useOverflowFocus(ref: RefObject<HTMLElement | null>): boolean {
  const [overflows, setOverflows] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    // The content is observed as well, so the answer that grows while it
    // streams in is measured again. React can replace that child, so the
    // observer follows whatever is inside at the moment.
    let observed: Element | null = null
    let observer: ResizeObserver | null = null
    const measure = () => {
      const content = element.firstElementChild
      if (content !== observed) {
        if (observed) observer?.unobserve(observed)
        observed = content
        if (observed) observer?.observe(observed)
      }
      const width = content instanceof HTMLElement
        ? Math.max(element.scrollWidth, content.scrollWidth)
        : element.scrollWidth
      setOverflows(overflowsHorizontally({ scrollWidth: width, clientWidth: element.clientWidth }))
    }
    // The content can grow while the answer streams in, so the box is
    // measured again whenever it changes.
    if (typeof ResizeObserver === 'undefined') {
      measure()
      return
    }
    observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [ref])
  return overflows
}

// The focus contract of a scroll surface. An empty object while the content
// fits: a tab stop that does nothing is noise.
export function scrollSurfaceProps(overflows: boolean, label: string): {
  tabIndex?: number
  role?: string
  'aria-label'?: string
} {
  if (!overflows) return {}
  return { tabIndex: 0, role: 'group', 'aria-label': label }
}

// A page that scrolls has to be reachable with the keyboard as well: the user
// has to be able to read what is below the fold. The rule is the one of the
// reading surface, turned down the page: one pixel of slack, so a rounding
// difference is not a scroll.
export function overflowsVertically(box: { scrollHeight: number; clientHeight: number }): boolean {
  return box.scrollHeight > box.clientHeight + 1
}

// The focus contract of a page. It keeps the focus target it had while it
// fits, and takes the focus of the Tab order once it scrolls.
export function pageScrollProps(overflows: boolean, label: string): {
  tabIndex: number
  'aria-label': string
} {
  return { tabIndex: overflows ? 0 : -1, 'aria-label': label }
}

// A scroll surface that overflows in either direction has to be reachable
// with the keyboard: the user has to be able to read what is out of view. The
// rule is the one of the reading surface, turned on both axes.
export function overflowsEitherWay(box: {
  scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number
}): boolean {
  return overflowsHorizontally(box) || overflowsVertically(box)
}

// The measurement follows the content as well, because a page grows with what
// it shows. The observers are only set up where the page really scrolls: the
// conversation has a pane of its own, and that pane is on the hot path, so
// nothing is measured there.
export function useScrollSurface(ref: RefObject<HTMLElement | null>, active = true): boolean {
  const [overflows, setOverflows] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element || !active) {
      setOverflows(false)
      return
    }
    const measure = () => setOverflows(overflowsEitherWay(element))
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(element)
      for (const child of Array.from(element.children)) observer.observe(child)
    }
    // A child that arrives later is observed as well, or the page would keep
    // the answer of a moment ago.
    const mutation = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
        if (observer) for (const child of Array.from(element.children)) observer.observe(child)
        measure()
      })
      : null
    mutation?.observe(element, { childList: true })
    measure()
    return () => {
      observer?.disconnect()
      mutation?.disconnect()
    }
  }, [ref, active])
  return overflows
}
