// Dev-only layout check for the Alpha.2 narrow window.
//
// Serves the app with Vite, drives a headless Chromium (Chrome or Edge) over
// the DevTools protocol and records layout measurements and screenshots for
// the narrow-window matrix. Node >= 22 is enough: it brings its own WebSocket,
// so no browser-automation dependency is added.
//
//   node harness/narrow-window-check.mjs --label baseline --out ../../reports/narrow-window/baseline
//   node harness/narrow-window-check.mjs --page shell --out ../../reports/narrow-window/shell
//   LIBRAVION_CHECK_BROWSER="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" node harness/narrow-window-check.mjs ...
//
// Every check is a number read from the rendered page, never an opinion:
// scroll sizes, element rects, clip boxes and hit tests.

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
// Same narrow Windows guard the unit-test harness applies before Vite loads.
require('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = path.resolve(desktopRoot, '..', '..')

// ---------------------------------------------------------------- arguments

function argument(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  return index === -1 ? fallback : process.argv[index + 1]
}
const label = argument('label', 'run')
const outDir = path.resolve(argument('out', path.join(repoRoot, 'reports', 'narrow-window', label)))
const compareWith = argument('compare', null)
const sizes = (argument('sizes', '1280x800,1024x768,800x560')).split(',').map(item => {
  const [width, height] = item.split('x').map(Number)
  return { width, height }
})
const only = argument('only', null)
const keepStates = argument('states', 'full')
// Device pixel ratio the page is rendered at. CSS pixels stay the window size.
const scale = Number(argument('scale', '1'))
if (!(scale > 0)) { console.error('scale must be a positive number'); process.exit(2) }
// fixture: the long-content page on this harness. shell: the existing dev
// harness, which mounts the real Desktop shell on stubbed IPC.
const page = argument('page', 'fixture')
const browsers = [process.env.LIBRAVION_CHECK_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean)
const browserPath = browsers.find(candidate => existsSync(candidate))
if (!browserPath) {
  console.error('No Chrome or Edge executable found. Set LIBRAVION_CHECK_BROWSER.')
  process.exit(2)
}

// ------------------------------------------------------------- page probes
// These run inside the page. They are serialized with toString(), so they must
// not close over anything from this module.

function pageLib() {
  const round = value => Math.round(value * 100) / 100
  const rect = el => {
    const b = el.getBoundingClientRect()
    return { x: round(b.left), y: round(b.top), w: round(b.width), h: round(b.height), r: round(b.right), b: round(b.bottom) }
  }
  const describe = el => {
    if (!el) return null
    if (el === document.body) return 'body'
    if (el.nodeType === 3) return 'text'
    let out = el.tagName.toLowerCase()
    if (el.id) out += '#' + el.id
    const cls = typeof el.className === 'string' ? el.className.trim() : ''
    if (cls) out += '.' + cls.split(/\s+/).join('.')
    const label = el.getAttribute && el.getAttribute('aria-label')
    if (label) out += '[' + label + ']'
    else if (el.children.length === 0) out += '{' + (el.textContent || '').trim().slice(0, 16) + '}'
    return out
  }
  const style = el => getComputedStyle(el)
  // The box of `el` that can actually be painted: its rect inside every
  // clipping ancestor and, with the viewport, inside the window.
  function visibleBox(el, viewport) {
    let l = viewport ? 0 : -Infinity
    let t = viewport ? 0 : -Infinity
    let r = viewport ? innerWidth : Infinity
    let b = viewport ? innerHeight : Infinity
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = style(p)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      const pr = p.getBoundingClientRect()
      l = Math.max(l, pr.left + p.clientLeft)
      t = Math.max(t, pr.top + p.clientTop)
      r = Math.min(r, pr.left + p.clientLeft + p.clientWidth)
      b = Math.min(b, pr.top + p.clientTop + p.clientHeight)
    }
    return { l, t, r, b }
  }
  function part(b, box) {
    const w = Math.max(0, Math.min(b.right, box.r) - Math.max(b.left, box.l))
    const h = Math.max(0, Math.min(b.bottom, box.b) - Math.max(b.top, box.t))
    return {
      f: round((w * h) / Math.max(1e-6, b.width * b.height)), w: round(w), h: round(h),
      x: Math.max(b.left, box.l) + w / 2, y: Math.max(b.top, box.t) + h / 2,
      x0: Math.max(b.left, box.l), y0: Math.max(b.top, box.t), x1: Math.min(b.right, box.r), y1: Math.min(b.bottom, box.b),
    }
  }
  const hitTest = (el, x, y) => {
    const top = document.elementFromPoint(x, y)
    return { ok: !!top && (top === el || el.contains(top)), top: describe(top) }
  }
  // Share of the width that survives horizontal clipping on its own. A row
  // scrolled out of the list keeps its full width.
  function widthShare(el) {
    const b = el.getBoundingClientRect()
    let l = -Infinity
    let r = Infinity
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      if (style(p).overflowX === 'visible') continue
      const pr = p.getBoundingClientRect()
      l = Math.max(l, pr.left + p.clientLeft)
      r = Math.min(r, pr.left + p.clientLeft + p.clientWidth)
    }
    return round(Math.max(0, Math.min(b.right, r) - Math.max(b.left, l)) / Math.max(1e-6, b.width))
  }
  // hw: share of the width inside horizontal clipping. v: share of the area on
  // screen. hit: whether the element owns the centre of its visible area
  // (nothing is painted over it). h is kept only to spot vertical clipping.
  function visibility(el) {
    if (!el) return null
    const b = el.getBoundingClientRect()
    const cs = style(el)
    const h = part(b, visibleBox(el, false))
    const v = part(b, visibleBox(el, true))
    const out = {
      rect: rect(el), hw: widthShare(el), h: h.f, v: v.f, vw: v.w, vh: v.h,
      display: cs.display, visibility: cs.visibility, opacity: cs.opacity, position: cs.position, zIndex: cs.zIndex,
      hit: null,
    }
    if (v.w > 0 && v.h > 0) out.hit = { ...hitTest(el, v.x, v.y), x: round(v.x), y: round(v.y) }
    out.box = { x: round(v.x0), y: round(v.y0), r: round(v.x1), b: round(v.y1), w: round(v.w), h: round(v.h) }
    return out
  }
  // Number of line boxes the text inside `el` is laid out on. Read from the
  // text itself, because a chip is taller than its line by padding.
  function textLines(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const tops = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const line of range.getClientRects()) {
        if (line.width === 0 || line.height === 0) continue
        if (!tops.some(top => Math.abs(top - line.top) < 3)) tops.push(line.top)
      }
    }
    return tops.length
  }
  const hasDirectText = el => [...el.childNodes].some(node => node.nodeType === 3 && node.nodeValue.trim())
  function text(el) {
    const cs = style(el)
    return {
      rect: rect(el), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth,
      clientHeight: el.clientHeight, scrollHeight: el.scrollHeight,
      whiteSpace: cs.whiteSpace, textOverflow: cs.textOverflow, overflowWrap: cs.overflowWrap,
      overflowX: el.scrollWidth > el.clientWidth + 1, overflowY: el.scrollHeight > el.clientHeight + 1,
      ellipsis: cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1,
      lines: textLines(el), sample: (el.textContent || '').trim().slice(0, 24),
    }
  }
  const maxOverflow = (root, box) => {
    let result = -Infinity
    for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect()
      if (b.width === 0 && b.height === 0) continue
      // What the user can see decides. A table inside a horizontal scroll
      // container is painted inside that container, so the painted box is the
      // one to measure, not the layout box of the scrolled content.
      const painted = visibleBox(el)
      result = Math.max(result, painted.r - box.r, box.x - painted.l)
    }
    return result === -Infinity ? 0 : round(result)
  }
  // The horizontal twin of maxBottomOverflow. The bar does not clip its
  // children, so the clip region of an ancestor (the shell starts at the
  // left edge of the window) is not the edge of the bar: reading it as one
  // reports the distance between the bar and the shell as an overflow of
  // the bar, and the wider the sidebar the larger the reported overflow.
  // What counts here is a child box that reaches past the bar itself.
  const maxOverflowPast = (root, box) => {
    let result = -Infinity
    for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect()
      if (b.width === 0 && b.height === 0) continue
      result = Math.max(result, b.right - box.r, box.x - b.left)
    }
    return result === -Infinity ? 0 : round(result)
  }
  const maxBottomOverflow = (root, box) => {
    let result = -Infinity
    for (const el of root.querySelectorAll('*')) {
      const b = el.getBoundingClientRect()
      if (b.width === 0 && b.height === 0) continue
      result = Math.max(result, b.bottom - box.b, box.y - b.top)
    }
    return result === -Infinity ? 0 : round(result)
  }
  const intersect = (a, b) => !!a && !!b && a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5
  const parseColor = value => {
    const match = /^rgba?\(([^)]+)\)$/.exec(value ?? '')
    if (!match) return null
    const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number)
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
  }
  // What is painted behind an element: its own background over the first
  // opaque one above it.
  function background(el) {
    const chain = []
    for (let node = el; node; node = node.parentElement) chain.push(node)
    let base = { r: 255, g: 255, b: 255 }
    let opaque = false
    for (const node of chain.reverse()) {
      if (opaque) break
      const color = parseColor(style(node).backgroundColor)
      if (!color || color.a === 0) continue
      base = { r: color.r * color.a + base.r * (1 - color.a), g: color.g * color.a + base.g * (1 - color.a), b: color.b * color.a + base.b * (1 - color.a) }
      opaque = color.a >= 1
    }
    return base
  }
  const luminance = ({ r, g, b }) => {
    const channel = value => {
      const s = value / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
  }
  // WCAG contrast of the element's text colour against what is behind it.
  function contrast(el) {
    const front = parseColor(style(el).color)
    if (!front) return null
    const back = background(el)
    const ink = { r: front.r * front.a + back.r * (1 - front.a), g: front.g * front.a + back.g * (1 - front.a), b: front.b * front.a + back.b * (1 - front.a) }
    const a = luminance(ink)
    const b = luminance(back)
    return round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05))
  }
  // A theme token as the browser resolves it on this page.
  function tokenColor(name) {
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;visibility:hidden;color:var(' + name + ')'
    ;(document.querySelector('.alpha2') ?? document.body).appendChild(probe)
    const value = style(probe).color
    probe.remove()
    return value
  }
  // A length token needs a box of its own to be resolved.
  const tokenRadius = name => {
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;visibility:hidden;border-radius:var(' + name + ')'
    ;(document.querySelector('.alpha2') ?? document.body).appendChild(probe)
    const value = style(probe).borderTopLeftRadius
    probe.remove()
    return value
  }
  // How much of the last line of an element's text is on screen.
  function lastLineShare(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let last = null
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = range.getClientRects()
      if (rects.length) last = rects[rects.length - 1]
    }
    return last ? part(last, visibleBox(el, true)).f : 1
  }
  return { round, rect, describe, style, visibleBox, part, hitTest, visibility, text, textLines, hasDirectText, maxOverflow, maxOverflowPast, maxBottomOverflow, intersect, contrast, tokenColor, lastLineShare }
}

function pageMeasure(L) {
  const { rect, describe, style, visibility, text, textLines, hasDirectText, maxOverflow, maxOverflowPast, maxBottomOverflow, contrast, intersect } = L
  const q = (selector, root = document) => root.querySelector(selector)
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)]
  const de = document.documentElement

  const drawer = q('.alpha2-drawer')
  let drawerInfo = null
  if (drawer) {
    const box = rect(drawer)
    const body = q('.alpha2-drawer-body')
    drawerInfo = {
      rect: box, clientWidth: drawer.clientWidth, scrollWidth: drawer.scrollWidth,
      position: style(drawer).position, zIndex: style(drawer).zIndex,
      body: body ? {
        clientWidth: body.clientWidth, scrollWidth: body.scrollWidth,
        clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop,
      } : null,
      maxOverflowX: maxOverflow(drawer, box),
      head: q('.alpha2-drawer-head') ? rect(q('.alpha2-drawer-head')) : null,
      titles: qa('.alpha2-activity-title', drawer).map(text),
      texts: qa('.alpha2-activity-card > small, .alpha2-activity-risk, .alpha2-drawer-label', drawer).map(text),
      // A clamped title or source line: the box stops at its last line, so
      // anything past it must be clipped, never painted over the next card.
      clamped: qa('.alpha2-activity-card > small, .alpha2-activity-card > .alpha2-activity-title', drawer).map(el => {
        const cs = style(el)
        return {
          name: describe(el), overflowY: cs.overflowY,
          clientHeight: el.clientHeight, scrollHeight: el.scrollHeight,
          clientWidth: el.clientWidth, scrollWidth: el.scrollWidth,
        }
      }),
      buttons: qa('button', drawer).map(el => ({ name: describe(el), ...visibility(el) })),
      // The controls of the running sessions only. The drawer opens every
      // running session and stops one only when the host allows it, so these
      // are the controls the expectation is about.
      cardButtons: qa('.alpha2-activity-card .alpha2-activity-actions button', drawer).map(el => describe(el)),
      foot: visibility(q('.alpha2-drawer-foot')),
    }
  }

  const sidebarEl = q('.alpha2-sidebar')
  const sidebarShown = !!sidebarEl && style(sidebarEl).display !== 'none' && sidebarEl.getBoundingClientRect().width > 1
  const scroll = q('.alpha2-side-scroll')
  const scrollRect = scroll ? rect(scroll) : null
  const rows = qa('.alpha2-session-row').map((row, index) => {
    const badge = q('.agent-badge', row)
    const title = q('.alpha2-session-title', row)
    const dot = q('.status-dot', row)
    const rr = rect(row)
    const br = badge ? rect(badge) : null
    const tr = title ? rect(title) : null
    const dr = dot ? rect(dot) : null
    // The running dot pulses with a transform; its layout size is the stable fact.
    const dotSize = dot ? { w: dot.offsetWidth, h: dot.offsetHeight } : null
    const titleText = title ? text(title) : null
    return {
      index, active: row.classList.contains('is-active'), session: row.classList.contains('alpha2-session-row'),
      ariaCurrent: row.getAttribute('aria-current'),
      rect: rr, badge: br, dot: dr,
      titleLeft: tr ? tr.x : null, titleRight: tr ? tr.r : null,
      titleEllipsis: titleText ? titleText.ellipsis : null, titleOverflows: titleText ? titleText.overflowX : null,
      titleLines: titleText ? titleText.lines : null,
      squeezed: !badge || !dot || !title || br.x < rr.x - 0.5 || dr.r > rr.r + 0.5 || tr.r > dr.x + 0.5 ||
        tr.x < br.r - 0.5 || Math.abs(br.w - 20) > 0.5 || Math.abs(br.h - 20) > 0.5 ||
        Math.abs(dotSize.w - 7) > 0.5 || Math.abs(dotSize.h - 7) > 0.5,
    }
  })
  const activeRows = rows.filter(row => row.active && row.session)
  const activeRow = activeRows[0] ?? null
  const sidebarInfo = sidebarShown ? {
    rect: rect(sidebarEl), position: style(sidebarEl).position, zIndex: style(sidebarEl).zIndex,
    clientWidth: sidebarEl.clientWidth, scrollWidth: sidebarEl.scrollWidth,
    rail: style(q('.alpha2')).getPropertyValue('--alpha2-rail').trim(),
    scroll: scroll ? {
      rect: scrollRect, clientWidth: scroll.clientWidth, scrollWidth: scroll.scrollWidth,
      clientHeight: scroll.clientHeight, scrollHeight: scroll.scrollHeight, scrollTop: scroll.scrollTop,
    } : null,
    rowCount: rows.length,
    squeezed: rows.filter(row => row.squeezed).map(row => row.index),
    titlesNotTruncated: rows.filter(row => row.titleOverflows === true && row.titleEllipsis !== true).map(row => row.index),
    multiLineTitles: rows.filter(row => (row.titleLines ?? 1) !== 1).map(row => row.index),
    activeCount: activeRows.length,
    // Rows and actions must stay on one line; the long hint paragraph may wrap.
    wrappedText: qa('.alpha2-session-row, .alpha2-project-row span, .alpha2-side-actions button, .alpha2-side-actions button span, .alpha2-brand-button span', sidebarEl)
      .filter(hasDirectText).filter(el => textLines(el) > 1).map(describe),
    active: activeRow ? {
      index: activeRow.index, ariaCurrent: activeRow.ariaCurrent, rect: activeRow.rect,
      inView: !!scrollRect && activeRow.rect.y >= scrollRect.y - 0.5 && activeRow.rect.b <= scrollRect.b + 0.5,
      visibility: visibility(qa('.alpha2-session-row')[activeRow.index]),
    } : null,
    actions: qa('.alpha2-side-actions button, .alpha2-brand button').map(el => ({ name: describe(el), ...visibility(el) })),
  } : null

  const topbar = q('.alpha2-topbar')
  const tbRect = rect(topbar)
  const left = q('.alpha2-topbar-left')
  const right = q('.alpha2-topbar-right')
  const topbarInfo = {
    rect: tbRect, clientWidth: topbar.clientWidth, scrollWidth: topbar.scrollWidth,
    maxOverflowX: maxOverflowPast(topbar, tbRect), maxOverflowY: maxBottomOverflow(topbar, tbRect),
    title: q('.alpha2-topbar-title') ? text(q('.alpha2-topbar-title')) : null,
    left: left ? { rect: rect(left), children: qa(':scope > *', left).map(el => ({ name: describe(el), rect: rect(el), ...text(el) })) } : null,
    right: right ? {
      rect: rect(right),
      items: qa(':scope > *', right).map(el => ({ name: describe(el), ...visibility(el), ...text(el) })),
    } : null,
    // Text laid out on more than one line anywhere in the bar means it wrapped.
    wrappedText: qa('*', topbar).filter(hasDirectText).filter(el => textLines(el) > 1).map(describe),
    overlaps: left && right ? intersect(rect(left), rect(right)) : null,
  }

  const dock = q('.alpha2-agent-dock')
  const dockInfo = {
    rect: rect(dock), scrollWidth: dock.scrollWidth, clientWidth: dock.clientWidth,
    buttons: qa('button', dock).map(el => ({ name: describe(el), ...visibility(el) })),
  }

  const content = q('.alpha2-content')
  const contentRect = content ? rect(content) : null
  const composers = qa('.alpha2-composer').filter(el => el.getBoundingClientRect().width > 0).map(box => {
    const boxVisibility = visibility(box)
    const area = q('textarea.alpha2-composer-input', box)
    const areaVisibility = visibility(area)
    return {
      box: rect(box), boxVisibility, area: areaVisibility,
      boxRect: boxVisibility.box, areaRect: areaVisibility.box,
    }
  })
  const composer = composers[0] ?? null

  const boxes = {
    drawer: drawerInfo ? drawerInfo.rect : null,
    dock: dockInfo.rect,
    topbar: tbRect,
    sidebar: sidebarInfo ? sidebarInfo.rect : null,
    composer: composer ? composer.boxRect : null,
    composerArea: composer ? composer.areaRect : null,
  }
  const pairs = [
    ['drawer', 'dock'], ['drawer', 'composer'], ['drawer', 'topbar'], ['drawer', 'sidebar'],
    ['sidebar', 'composer'], ['sidebar', 'dock'], ['sidebar', 'topbar'],
    ['topbar', 'composer'], ['topbar', 'dock'], ['dock', 'composer'], ['dock', 'composerArea'],
  ]
  const overlaps = Object.fromEntries(pairs.map(([a, b]) => [a + 'x' + b, intersect(boxes[a], boxes[b])]))

  return {
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    media: { narrow: matchMedia('(max-width: 1023px)').matches, mid: matchMedia('(max-width: 1279px)').matches },
    theme: de.dataset.theme ?? null,
    collapsed: q('.alpha2').classList.contains('is-collapsed'),
    view: q('.alpha2-session') ? 'session' : q('.alpha2-home') ? 'home' : 'other',
    page: {
      clientWidth: de.clientWidth, scrollWidth: de.scrollWidth,
      clientHeight: de.clientHeight, scrollHeight: de.scrollHeight, scrollX, scrollY,
    },
    content: content ? {
      clientWidth: content.clientWidth, scrollWidth: content.scrollWidth,
      clientHeight: content.clientHeight, scrollHeight: content.scrollHeight,
      maxOverflowX: maxOverflow(content, contentRect),
      notes: qa('.alpha2-inline, .alpha2-compose-hint', content).map(el => ({ name: describe(el), rect: rect(el), lines: textLines(el), overflowX: el.scrollWidth > el.clientWidth + 1 })),
      // The text of a rendered answer: paragraphs, lists, quotes, code and
      // the cells of a table. A long answer is read for a long time, so the
      // contrast of its parts is measured in every theme the matrix runs.
      markdown: qa('.alpha2-stream .lr-md p, .alpha2-stream .lr-md li, .alpha2-stream .lr-md td, .alpha2-stream .lr-md th, .alpha2-stream .lr-md pre, .alpha2-stream .lr-md code, .alpha2-stream .lr-md h1, .alpha2-stream .lr-md h2, .alpha2-stream .lr-md h3, .alpha2-stream .lr-md blockquote', content)
        .filter(el => textLines(el) > 0)
        .map(el => ({ name: describe(el), contrast: contrast(el), size: style(el).fontSize })),
    } : null,
    drawer: drawerInfo,
    sidebar: sidebarInfo,
    topbar: topbarInfo,
    dock: dockInfo,
    composer,
    overlaps,
    // What the page states it holds. The check compares the drawer against
    // this instead of against itself.
    expectedRunning: de.dataset.harnessRunningCount === undefined ? null : Number(de.dataset.harnessRunningCount),
    expectedStop: de.dataset.harnessStopCount === undefined ? null : Number(de.dataset.harnessStopCount),
    harnessError: de.dataset.harnessError ?? null,
  }
}

// Every required drawer control must be fully on screen once the user scrolls
// it into view, and the end of the list must stay clear of the bottom dock.
function pageDrawerEnd(L) {
  const { describe, visibility } = L
  const body = document.querySelector('.alpha2-drawer-body')
  if (!body) return null
  const previous = body.scrollTop
  const drawer = document.querySelector('.alpha2-drawer')
  const required = /停止|打开|前往收件箱处理|收起活动抽屉/
  const reachable = [...drawer.querySelectorAll('button')]
    .filter(el => required.test(describe(el)))
    .map(el => {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const seen = visibility(el)
      return { name: describe(el), v: seen.v, hw: seen.hw, hit: seen.hit, scrollTop: body.scrollTop }
    })
  body.scrollTop = body.scrollHeight
  const buttons = [...drawer.querySelectorAll('button')].map(el => ({ name: describe(el), ...visibility(el) }))
  const lastOf = needle => {
    const hits = buttons.filter(item => item.name.includes(needle))
    return hits[hits.length - 1] ?? null
  }
  const out = {
    reachable,
    scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight,
    atEnd: body.scrollTop + body.clientHeight >= body.scrollHeight - 1,
    lastInbox: lastOf('前往收件箱处理'), lastRecent: lastOf('session-search-row'),
    close: lastOf('收起活动抽屉'),
    foot: visibility(document.querySelector('.alpha2-drawer-foot')),
    scrolledLeft: body.scrollLeft,
  }
  body.scrollTop = previous
  return out
}

function pageFocused(L) {
  const { describe, visibility } = L
  const el = document.activeElement
  if (!el || el === document.body) return { name: 'body', terminal: true }
  const cs = getComputedStyle(el)
  const outlined = cs.outlineStyle !== 'none' && (parseFloat(cs.outlineWidth) || 0) > 0
  // The composer input has no outline by design: its box border shows focus.
  const indicated = outlined || !!el.closest('.alpha2-composer:focus-within')
  const grow = outlined ? (parseFloat(cs.outlineOffset) || 0) + (parseFloat(cs.outlineWidth) || 0) : 0
  let ringClippedBy = null
  if (grow > 0) {
    const b = el.getBoundingClientRect()
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const pcs = getComputedStyle(p)
      if (pcs.overflowX === 'visible' && pcs.overflowY === 'visible') continue
      const pr = p.getBoundingClientRect()
      const l = pr.left + p.clientLeft
      const t = pr.top + p.clientTop
      if (b.left - grow < l - 0.5 || b.right + grow > l + p.clientWidth + 0.5 ||
        b.top - grow < t - 0.5 || b.bottom + grow > t + p.clientHeight + 0.5) {
        ringClippedBy = describe(p)
        break
      }
    }
    if (!ringClippedBy && (b.left - grow < -0.5 || b.right + grow > innerWidth + 0.5 ||
      b.top - grow < -0.5 || b.bottom + grow > innerHeight + 0.5)) ringClippedBy = 'viewport'
  }
  const region = el.closest('.alpha2-drawer') ? 'drawer'
    : el.closest('.alpha2-agent-dock') ? 'dock'
    : el.closest('.alpha2-sidebar') ? 'sidebar'
    : el.closest('.alpha2-topbar') ? 'topbar'
    : el.closest('.alpha2-composer') ? 'composer' : 'content'
  // A stable id per element, so the walk can tell a full turn from a new stop.
  window.__nwSeq = (window.__nwSeq || 0) + 1
  if (!el.dataset.nwId) el.dataset.nwId = String(window.__nwSeq)
  return {
    id: el.dataset.nwId, name: describe(el), region,
    focusVisible: el.matches(':focus-visible'), indicated,
    outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, ringClippedBy,
    ...visibility(el),
    terminal: false,
  }
}

// User journeys from a fresh home view: open a project, find an old session
// through search, open the activity panel and come back to the chat, close
// what Escape should close, and prove the three panes scroll on their own.
async function pageFlows(L) {
  const { rect, describe, visibility, style, tokenColor } = L
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const q = (selector, root = document) => root.querySelector(selector)
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)]
  const click = async node => {
    if (!node) throw new Error('flows: missing element')
    node.click()
    await frame()
  }
  const byText = (selector, text) => qa(selector).find(node => (node.textContent ?? '').includes(text))
  const escape = target => {
    key(target, 'Escape')
    const nativeDialog = q('dialog[open]')
    if (nativeDialog) nativeDialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    return nativeDialog
  }
  const key = (target, name) => {
    const node = target ?? document.activeElement ?? document.body
    node.dispatchEvent(new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true }))
  }
  const dialog = () => q('[role="dialog"], dialog')
  const area = () => visibility(q('textarea.alpha2-composer-input'))
  const topTitle = () => (q('.alpha2-topbar-title')?.textContent ?? null)
  const out = {}

  if (byText('.alpha2-project-row', 'Libravion')) {
    await click(byText('.alpha2-project-row', 'Libravion'))
    const picker = q('.alpha2-composer select[aria-label="项目"]')
    out.project = {
      title: topTitle(),
      activeRows: qa('.alpha2-project-row.is-active').length,
      composer: area(),
      projectLocked: !!picker && picker.disabled,
      projectName: picker ? picker.options[picker.selectedIndex]?.textContent ?? null : null,
    }
    // The Agent menu at the top of a project page must not be clipped by the
    // scroll container. It renders through the floating layer in the real DOM;
    // each item has to stay inside the viewport and own its hit point.
    const projectPickerTrigger = q('.alpha2-composer .agent-picker-trigger > button[aria-haspopup="listbox"]')
    if (projectPickerTrigger) {
      await click(projectPickerTrigger)
      const pop = q('.agent-picker-pop')
      out.projectPicker = pop ? {
        open: true,
        rect: rect(pop),
        edge: style(pop).borderTopColor,
        expectedEdge: tokenColor('--border'),
        items: qa('.agent-picker-item', pop).map(item => ({ name: describe(item), ...visibility(item) })),
      } : { open: false }
      key(pop ?? projectPickerTrigger, 'Escape')
      await frame()
      out.projectPicker.escapeClosed = !q('.agent-picker-pop')
    }
    if (q('.alpha2-brand-button')) await click(q('.alpha2-brand-button'))
    out.backHome = !q('.alpha2-session') && topTitle()
  }
  const searchButton = byText('.alpha2-side-actions button', '搜索')
  if (searchButton) {
    await click(searchButton)
    const input = q('[role="dialog"] input, dialog input')
    if (input) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '39')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await frame()
    }
    const box = dialog()
    const palette = box ? (box.matches('.session-search') ? box : q('.session-search', box)) : null
    const list = box ? q('.session-search-list', box) : null
    out.search = box && palette ? {
      label: box.getAttribute('aria-label'),
      rect: rect(palette),
      overlay: visibility(box),
      overflowX: palette.scrollWidth > palette.clientWidth + 1,
      list: list ? { clientHeight: list.clientHeight, scrollHeight: list.scrollHeight, clientWidth: list.clientWidth, scrollWidth: list.scrollWidth } : null,
      rows: qa('.session-search-row', box).map(row => ({ name: describe(row), rect: rect(row), ...visibility(row) })),
      // The edge of a floating panel, next to the token the popovers use.
      edge: style(palette).borderTopColor, expectedEdge: tokenColor('--border'),
    } : null
    escape(input)
    await frame()
    out.searchEscapeClosed = !dialog()
    // The Agent menu of the home composer: one floating edge, items that can
    // be hit, and Escape closes it.
    // The Agent menu is measured with no overlay left on top of it.
    if (dialog()) { escape(dialog()); await frame() }
    const pickerTrigger = q('.alpha2-composer .agent-picker-trigger > button[aria-haspopup="listbox"]')
    if (pickerTrigger) {
      await click(pickerTrigger)
      const pop = q('.agent-picker-pop')
      out.picker = pop ? {
        open: true, edge: style(pop).borderTopColor, expectedEdge: tokenColor('--border'),
        items: qa('.agent-picker-item', pop).map(item => ({ name: describe(item), rect: rect(item), ...visibility(item) })),
      } : { open: false }
      key(pop ?? document.activeElement ?? document.body, 'Escape')
      await frame()
      out.picker.escapeClosed = !q('.agent-picker-pop')
    }
    await click(searchButton)
    const recentRow = q('[role="dialog"] .session-search-row, dialog .session-search-row')
    // An empty local history has no row to pick. That is a valid state and is
    // reported, not thrown.
    out.searchResultPresent = !!recentRow
    if (!recentRow) {
      const list = q('[role="dialog"] .session-search-list, dialog .session-search-list')
      const empty = list ? q('.session-search-empty', list) : null
      out.searchEmptyExplains = !!empty && (empty.textContent || '').trim().length > 0
    }
    if (recentRow) await click(recentRow)
    out.searchPicked = { dialogClosed: !dialog(), sessionOpen: !!q('.alpha2-session'), title: topTitle(), composer: area() }
  }
  const inboxButton = byText('.alpha2-side-actions button', '收件箱')
  if (inboxButton) {
    await click(inboxButton)
    const box = dialog()
    out.inboxOpen = box ? box.getAttribute('aria-label') : null
    if (box) {
      // The overlay claims to be modal, so the keyboard may not reach the page
      // behind it. The last control of the overlay has to hand the focus back
      // to its first control instead of letting the browser walk out.
      const focusables = [...box.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter(el => el.getClientRects().length > 0)
      const last = focusables[focusables.length - 1]
      if (last) {
        last.focus()
        const tab = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true })
        box.dispatchEvent(tab)
        await frame()
        const active = document.activeElement
        out.inboxFocusStayed = !!active && box.contains(active)
        out.inboxTrapOwnsTab = tab.defaultPrevented === true
      }
      key(box, 'Escape')
      await frame()
    }
    out.inboxEscapeClosed = !dialog()
  }
  const pill = q('.alpha2-activity-pill')
  if (pill) {
    await click(pill)
    out.drawerOpen = { open: !!q('.alpha2-drawer'), composer: area() }
    await click(q('.alpha2-drawer [aria-label="收起活动抽屉"]'))
    out.drawerClosed = { closed: !q('.alpha2-drawer'), composer: area() }
    await click(pill)
    key(q('.alpha2-drawer'), 'Escape')
    await frame()
    out.drawerEscapeClosed = !q('.alpha2-drawer')
    if (out.drawerEscapeClosed) await click(pill)
    // Three panes, three scroll containers: moving one moves none of the others.
    const panes = {
      rail: q('.alpha2-side-scroll'), conversation: q('.alpha2-stream'), activity: q('.alpha2-drawer-body'),
    }
    const positions = () => ({
      page: scrollY,
      ...Object.fromEntries(Object.entries(panes).map(([name, el]) => [name, el ? el.scrollTop : null])),
    })
    const base = positions()
    out.panes = Object.fromEntries(Object.entries(panes).map(([name, el]) => {
      if (!el) return [name, null]
      el.scrollTop = 40
      const moved = positions()
      const alone = Object.keys(panes).every(other => other === name || moved[other] === base[other]) && moved.page === base.page
      el.scrollTop = base[name]
      return [name, {
        scrollable: el.scrollHeight > el.clientHeight + 1, scrolls: moved[name] !== base[name], alone,
        clientHeight: el.clientHeight, scrollHeight: el.scrollHeight,
      }]
    }))
    if (q('.alpha2-drawer')) await click(q('.alpha2-drawer [aria-label="收起活动抽屉"]'))
  }
  return out
}

// An empty workspace explains itself: a search that matches nothing and an
// inbox with nothing to decide each say so, and Escape still closes them.
async function pageEmptyFlows(L) {
  const { describe, visibility, contrast } = L
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const q = (selector, root = document) => root.querySelector(selector)
  const byText = (selector, text) => [...document.querySelectorAll(selector)].find(node => (node.textContent ?? '').includes(text))
  const escape = target => {
    key(target, 'Escape')
    const nativeDialog = q('dialog[open]')
    if (nativeDialog) nativeDialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    return nativeDialog
  }
  const key = (target, name) => {
    ;(target ?? document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true }))
  }
  const dialog = () => q('[role="dialog"], dialog')
  const readEmpty = () => {
    const box = dialog()
    if (!box) return null
    // The search dialog and the inbox overlay are two different surfaces with
    // two different empty states. Both have to explain themselves.
    const pairs = [
      ['.session-search', '.session-search-empty'],
      ['.alpha2-palette', '.entry-inbox-empty'],
      ['.alpha2-palette', '.alpha2-drawer-empty'],
    ]
    for (const [containerSel, emptySel] of pairs) {
      const container = box.matches(containerSel) ? box : q(containerSel, box)
      const empty = q(emptySel, box)
      if (!container || !empty) continue
      const seen = visibility(empty)
      const boxRect = container.getBoundingClientRect()
      const rect = empty.getBoundingClientRect()
      return {
        label: box.getAttribute('aria-label'), text: (empty.textContent ?? '').trim(),
        v: seen.v, hit: seen.hit, contrast: contrast(empty), size: getComputedStyle(empty).fontSize,
        inside: rect.left >= boxRect.left - 0.5 && rect.right <= boxRect.right + 0.5,
        overflowX: empty.scrollWidth > empty.clientWidth + 1 || container.scrollWidth > container.clientWidth + 1,
      }
    }
    return null
  }
  const out = { empty: true }
  const searchButton = byText('.alpha2-side-actions button', '搜索')
  if (searchButton) {
    searchButton.click()
    await frame()
    const input = q('[role="dialog"] input, dialog input')
    if (input) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'zzzz-no-such-session')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await frame()
    }
    out.searchEmpty = readEmpty()
    escape(input)
    await frame()
    out.searchEscapeClosed = !dialog()
  }
  const inboxButton = byText('.alpha2-side-actions button', '收件箱')
  if (inboxButton) {
    inboxButton.click()
    await frame()
    out.inboxEmpty = readEmpty()
    if (dialog()) { escape(dialog()); await frame() }
    out.inboxEscapeClosed = !dialog()
  }
  return out
}

// The recipe of the shell's own controls, floating surfaces, hints and empty
// states, as rendered. The bottom dock and the composer are measured for the
// record and never judged: they belong to other branches.
function pageControls(L) {
  const { round, rect, describe, style, visibility, text, hasDirectText, contrast, tokenColor, intersect } = L
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)]
  const shown = el => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }
  const OWNED = '.alpha2-sidebar, .alpha2-topbar, .alpha2-drawer, .alpha2-overlay, .alpha2-content'
  const OTHERS = '.alpha2-agent-dock, .alpha2-composer'
  const region = el => el.closest('.alpha2-drawer') ? 'drawer'
    : el.closest('.alpha2-sidebar') ? 'sidebar'
    : el.closest('.alpha2-topbar') ? 'topbar'
    : el.closest('.alpha2-overlay') ? 'overlay' : 'content'
  const control = el => {
    const r = el.getBoundingClientRect()
    return {
      name: describe(el), tag: el.tagName.toLowerCase(), region: region(el), w: round(r.width), h: round(r.height),
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      radius: style(el).borderTopLeftRadius,
      display: style(el).display,
    }
  }
  const controls = qa('button, a[href], input, select, textarea, [role="option"]')
    .filter(el => shown(el) && !el.closest('[aria-hidden="true"]'))
  const owned = controls.filter(el => el.closest(OWNED) && !el.closest(OTHERS)).map(control)
  const others = controls.filter(el => el.closest(OTHERS)).map(control)
  // Hit areas of neighbours in one group must not overlap: a click next to
  // "Open" must never land on "Stop".
  const overlaps = []
  for (const group of qa('.alpha2-activity-actions, .alpha2-inline-actions, .alpha2-session-actions')) {
    const items = qa('button, a[href]', group).filter(shown)
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        if (intersect(rect(items[i]), rect(items[j]))) overlaps.push(describe(items[i]) + ' x ' + describe(items[j]))
      }
    }
  }
  const inShell = el => el.closest(OWNED) && !el.closest(OTHERS)
  // Decorative monograms (the Agent letters of a badge) are icons, not text.
  const smallText = qa('.alpha2 *')
    .filter(el => shown(el) && inShell(el) && !el.closest('[aria-hidden="true"]') && hasDirectText(el) && parseFloat(style(el).fontSize) < 11 - 0.01)
    .map(el => ({ name: describe(el), size: style(el).fontSize }))
  const floating = qa('.alpha2-palette, .session-search, .agent-picker-pop, .alpha2-agent-popover').filter(shown)
    .map(el => ({ name: describe(el), border: style(el).borderTopColor, radius: style(el).borderTopLeftRadius, others: !!el.closest(OTHERS) }))
  const recipe = el => ({ name: describe(el), size: style(el).fontSize, lineHeight: style(el).lineHeight, color: style(el).color, contrast: contrast(el) })
  const empties = qa('.alpha2-side-empty, .alpha2-drawer-empty, .alpha2-stream-empty').filter(shown)
    .filter(el => visibility(el).v >= 0.99).map(el => {
    const info = text(el)
    return { ...recipe(el), region: region(el), sample: info.sample, lines: info.lines, overflowX: info.overflowX, v: visibility(el).v, hit: visibility(el).hit }
  })
  const hints = qa('.alpha2-side-hint, .alpha2-drawer-foot, .alpha2-activity-risk, .alpha2-activity-card-foot > span:first-child, .alpha2-inline small, .alpha2-session-placeholder, .alpha2-compose-hint')
    .filter(shown).map(el => ({ ...recipe(el), others: !!el.closest(OTHERS), overflowX: el.scrollWidth > el.clientWidth + 1 }))
  // A length token needs a box of its own to be resolved.
  const tokenRadius = name => {
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;visibility:hidden;border-radius:var(' + name + ')'
    ;(document.querySelector('.alpha2') ?? document.body).appendChild(probe)
    const value = style(probe).borderTopLeftRadius
    probe.remove()
    return value
  }
  return {
    tokens: {
      // The documented radius scale of design-tokens.css. The three legacy
      // alias names are checked against it separately, so an alias that drifts
      // off the scale is caught instead of silently widening this rule.
      radius: ['--lr-radius-none', '--lr-radius-xs', '--lr-radius-sm', '--lr-radius-md',
        '--lr-radius-lg', '--lr-radius-xl', '--lr-radius-pill'].map(tokenRadius),
      aliasRadius: ['--radius-sm', '--radius-md', '--radius-lg'].map(tokenRadius),
      border: tokenColor('--border'),
    },
    owned, others, overlaps, smallText, floating, empties, hints,
  }
}

// A boundary state is shown by the real component from the real field. What
// matters is that the message can be read and its action can be taken.
function pageState(L, notice) {
  const { rect, describe, style, visibility, text, contrast, lastLineShare } = L
  const q = (selector, root = document) => root.querySelector(selector)
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)]
  const WHERE = {
    pending: { message: '.alpha2-inline-warn[role="status"]', action: '.alpha2-inline-warn button', needle: '尚未确认' },
    failed: { message: '.alpha2-inline-error[role="alert"]', action: '.alpha2-inline-error button', needle: '已意外退出' },
    notice: { message: '.alpha2-session-compose .alpha2-compose-hint.is-warning', action: null, needle: '未发送' },
    disconnected: { message: '.alpha2-session-compose .alpha2-compose-hint:not(.is-warning)', action: '.alpha2-session-actions button.control-chip', needle: '断开' },
    loading: { message: '.alpha2-session-placeholder', action: null, needle: '正在打开会话' },
  }[notice]
  if (!WHERE) return null
  const message = q(WHERE.message)
  if (!message) return { notice, present: false }
  const info = text(message)
  // The title names the state: the one line that must be on screen as loaded.
  const title = q('strong', message) ?? message
  const detail = q('small', message)
  const messageRect = message.getBoundingClientRect()
  const stream = message.closest('.alpha2-stream')
  const scrollTop = stream ? stream.scrollTop : null
  const out = {
    notice, present: true,
    message: {
      name: describe(message), says: (message.textContent ?? '').includes(WHERE.needle), sample: info.sample,
      lines: info.lines, overflowX: info.overflowX, contrast: contrast(title),
      titleV: visibility(title).v, hit: visibility(title).hit, rectH: messageRect.height,
      detail: detail ? { overflowX: detail.scrollWidth > detail.clientWidth + 1, contrast: contrast(detail), inside: detail.getBoundingClientRect().right <= messageRect.right + 0.5 } : null,
    },
    send: (() => { const send = q('.alpha2-send'); return send ? { disabled: send.disabled === true } : null })(),
  }
  // Where everything sits as loaded, for the record and for the report.
  const box = el => el ? { ...rect(el), scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, clientWidth: el.clientWidth } : null
  out.layout = {
    stream: box(stream), notice: box(message), title: box(title),
    text: box(message.classList.contains('alpha2-inline') ? q(':scope > div', message) : null),
    actions: box(q('.alpha2-inline-actions', message)),
  }
  // Scrolled to, the whole notice is on screen, and so is the end of its reason.
  const noticeScrollTop = message.scrollTop
  message.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  out.message.wholeWhenScrolledTo = visibility(message).v
  if (detail) {
    detail.scrollIntoView({ block: 'end', inline: 'nearest' })
    out.message.detailEndWhenScrolledTo = lastLineShare(detail)
    message.scrollTop = noticeScrollTop
  }
  if (stream && scrollTop !== null) stream.scrollTop = scrollTop
  if (WHERE.action) {
    const action = qa(WHERE.action).find(el => el.disabled !== true)
    if (action) {
      action.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const r = action.getBoundingClientRect()
      const seen = visibility(action)
      out.action = { name: describe(action), w: r.width, h: r.height, v: seen.v, hit: seen.hit }
      // Leave the page as it was loaded, for the picture and the passes after.
      message.scrollTop = noticeScrollTop
      if (stream && scrollTop !== null) stream.scrollTop = scrollTop
    }
  }
  return out
}

// ------------------------------------------------------------------- checks

const onTop = item => !!item && item.hit?.ok === true
const REQUIRED_DRAWER_BUTTONS = /停止|打开|前往收件箱处理|收起活动抽屉/

function evaluateChecks(m, end, focus, flows, controls, state) {
  const checks = {}
  const set = (name, value) => { if (value !== undefined) checks[name] = value }
  set('page.noHorizontalScroll', m.page.scrollWidth <= m.page.clientWidth)
  set('page.noVerticalScroll', m.page.scrollHeight <= m.page.clientHeight)
  set('harness.ready', m.harnessError === null)
  if (flows && !flows.empty) {
    const f = flows
    const p = f.project
    set('flow.projectOpensWithNewSessionEntry', !!p && (p.title ?? '').includes('Libravion') && p.activeRows === 1 &&
      !!p.composer && p.composer.v >= 0.99 && onTop(p.composer) && p.projectLocked)
    set('flow.backHome', f.backHome === '新会话')
    set('flow.searchFindsOldSession', !!f.search && f.search.overflowX === false && f.search.rows.length >= 1 &&
      f.search.rows.every(row => row.hw >= 0.99 && row.rect.x >= -0.5 && row.rect.r <= m.viewport.width + 0.5))
    set('flow.searchPickOpensSession', f.searchResultPresent === false ? undefined :
      !!f.searchPicked && f.searchPicked.dialogClosed && f.searchPicked.sessionOpen &&
      f.searchPicked.composer.v >= 0.99 && onTop(f.searchPicked.composer))
    set('flow.emptySearchExplainsItself', f.searchResultPresent === false ? f.searchEmptyExplains === true : undefined)
    set('flow.escapeClosesSearch', f.searchEscapeClosed === true)
    set('flow.escapeClosesInbox', !!f.inboxOpen && f.inboxEscapeClosed === true)
    set('focus.inboxKeepsFocus', f.inboxFocusStayed === undefined ? undefined :
      f.inboxFocusStayed === true && f.inboxTrapOwnsTab === true)
    set('flow.pickerOpensAndEscapeCloses', !!f.picker && f.picker.open && f.picker.escapeClosed === true && f.picker.items.length >= 1 &&
      f.picker.items.every(item => item.rect.h >= 23.5 && item.v >= 0.99 && onTop(item)))
    if (f.projectPicker) {
      set('flow.projectPickerNotClipped', f.projectPicker.open === true && f.projectPicker.escapeClosed === true &&
        f.projectPicker.items.length >= 1 && f.projectPicker.rect.y >= -0.5 &&
        f.projectPicker.rect.b <= m.viewport.height + 0.5 && f.projectPicker.rect.x >= -0.5 &&
        f.projectPicker.rect.r <= m.viewport.width + 0.5 &&
        f.projectPicker.items.every(item => item.rect.h >= 23.5 && item.v >= 0.99 && onTop(item)))
    }
    if (f.search?.overlay) {
      set('overflow.searchInsideViewport', f.search.overlay.v >= 0.99 &&
        f.search.rect.x >= -0.5 && f.search.rect.r <= m.viewport.width + 0.5 &&
        f.search.rect.y >= -0.5 && f.search.rect.b <= m.viewport.height + 0.5)
    }
    set('floating.paletteEdge', !!f.search && f.search.edge === f.search.expectedEdge && !!f.picker && f.picker.edge === f.picker.expectedEdge)
    set('flow.activityOpenKeepsInputUsable', !!f.drawerOpen && f.drawerOpen.open && f.drawerOpen.composer.v >= 0.99 && onTop(f.drawerOpen.composer))
    set('flow.activityCloseReturnsToChat', !!f.drawerClosed && f.drawerClosed.closed && f.drawerClosed.composer.v >= 0.99 && onTop(f.drawerClosed.composer))
    set('flow.escapeClosesActivity', f.drawerEscapeClosed === true)
    const paneNames = ['rail', 'conversation', 'activity'].filter(name => f.panes && f.panes[name])
    set('flow.panesScrollOnTheirOwn', !!f.panes && paneNames.length >= 2 && paneNames.every(name =>
      f.panes[name].scrollable && f.panes[name].scrolls && f.panes[name].alone))
  }
  if (flows && flows.empty) {
    const f = flows
    // An empty list says what is empty, in a colour that can be read, inside
    // its own panel.
    const explains = info => !!info && info.text.length > 0 && info.v >= 0.99 && onTop(info) && info.inside && !info.overflowX && info.contrast >= 4.5
    set('flow.emptySearchExplainsItself', explains(f.searchEmpty))
    set('flow.emptyInboxExplainsItself', explains(f.inboxEmpty))
    set('flow.escapeClosesSearch', f.searchEscapeClosed === true)
    set('flow.escapeClosesInbox', f.inboxEscapeClosed === true)
  }
  if (controls) {
    const c = controls
    // WCAG 2.5.8 exempts a target that sits inline in a sentence: an
    // inline link in a paragraph keeps the size of the text around it.
    const inline = c.owned.filter(item => item.display === 'inline')
    const live = c.owned.filter(item => !item.disabled && item.display !== 'inline')
    // The shell's own controls: a hit area of 24 x 24 (WCAG 2.5.8), one corner
    // scale, no text below 11px, and never two hit areas on top of each other.
    set('controls.hitAreaAtLeast24', live.length > 0 && live.every(item => item.h >= 23.5 && item.w >= 23.5))
    // An inline target has to stay text sized, never a button in disguise.
    set('controls.inlineTargetsAreTextSized', inline.every(item => item.h <= 24 && item.w <= 400))
    set('controls.hitAreasDoNotOverlap', c.overlaps.length === 0)
    set('controls.radiusOnScale', c.owned.filter(item => item.tag !== 'textarea').every(item => c.tokens.radius.includes(item.radius)))
    // The legacy alias layer must still resolve onto the same scale.
    set('tokens.aliasRadiusOnScale', c.tokens.aliasRadius.every(value => c.tokens.radius.includes(value)))
    set('controls.nothingBelow11px', c.smallText.length === 0)
    set('floating.oneEdge', c.floating.every(item => item.border === c.tokens.border))
    if (c.empties.length) {
      set('empty.oneRecipe', new Set(c.empties.map(item => [item.size, item.lineHeight, item.color].join('|'))).size === 1)
      set('empty.readable', c.empties.every(item => item.contrast >= 4.5 && item.v >= 0.99 && onTop(item) && !item.overflowX))
    }
    set('hints.readable', c.hints.filter(item => !item.others).every(item => item.contrast >= 4.5 && !item.overflowX))
    if (state) {
      const s = state
      const message = s.present ? s.message : null
      // The state is named in plain words on screen as loaded, can be read
      // with its whole reason, and the action that goes with it can be taken.
      set('state.messageShown', !!message && message.says && message.titleV >= 0.99 && onTop(message) && !message.overflowX)
      set('state.messageReadable', !!message && message.contrast >= 4.5 &&
        (message.detail === null || (message.detail.contrast >= 4.5 && !message.detail.overflowX && message.detail.inside)))
      set('state.wholeMessageReachable', !!message && message.wholeWhenScrolledTo >= 0.99 &&
        (message.detail === null || message.detailEndWhenScrolledTo >= 0.99))
      if (s.action !== undefined) {
        set('state.actionCanBeTaken', !!s.action && s.action.h >= 23.5 && s.action.w >= 23.5 && s.action.v >= 0.99 && onTop(s.action))
      }
      if (s.notice === 'disconnected') set('state.sendStaysClosedWhileDisconnected', s.send?.disabled === true)
    }
  }

  const vw = m.viewport.width
  const vh = m.viewport.height
  if (m.drawer) {
    const d = m.drawer
    set('drawer.insideViewportX', d.rect.x >= -0.5 && d.rect.r <= vw + 0.5)
    set('drawer.noHorizontalScroll', d.scrollWidth <= d.clientWidth && d.body.scrollWidth <= d.body.clientWidth)
    set('drawer.nothingSticksOut', d.maxOverflowX <= 0.5)
    set('drawer.textWrapsOrTruncates',
      [...d.titles, ...d.texts].every(t => (t.whiteSpace === 'nowrap' && t.rect.r <= d.rect.r + 0.5) || !t.overflowX))
    set('drawer.clampedTextIsClipped', d.clamped.length === 0 ? undefined : d.clamped.every(t =>
      t.overflowY === 'hidden' || (t.scrollHeight <= t.clientHeight + 1 && t.scrollWidth <= t.clientWidth + 1)))
    const required = d.buttons.filter(button => REQUIRED_DRAWER_BUTTONS.test(button.name))
    // The drawer always offers the hand-off to the inbox and its own close
    // control. A stop or an open control appears with the state it acts on.
    set('drawer.requiredButtonsPresent',
      required.some(b => b.name.includes('前往收件箱处理')) &&
      required.some(b => b.name.includes('收起活动抽屉')))
    // The expectation comes from the state the page was given, not from what
    // the drawer happens to show. A control that is missing has to fail the
    // check instead of quietly leaving it out. Only a page that states no
    // expectation at all is skipped.
    const openButtons = d.cardButtons.filter(name => name.includes('打开')).length
    const stopButtons = d.cardButtons.filter(name => name.includes('停止')).length
    if (m.expectedRunning !== null) set('drawer.openControlPresent', openButtons === m.expectedRunning)
    if (m.expectedStop !== null) set('drawer.stopControlPresent', stopButtons === m.expectedStop)
    // Without scrolling: nothing is cut off at the side of the drawer.
    set('drawer.buttonsNotClippedX', required.every(button => button.hw >= 0.99))
    set('drawer.clearOfDock', !m.overlaps.drawerxdock)
    set('drawer.clearOfComposer', !m.overlaps.drawerxcomposer)
    set('drawer.clearOfTopbar', !m.overlaps.drawerxtopbar)
    set('drawer.clearOfSidebar', !m.overlaps.drawerxsidebar)
    if (end) {
      // Scrolled into view: every control is whole and owns its centre.
      set('drawer.controlsReachable', end.reachable.length >= required.length &&
        end.reachable.every(item => item.v >= 0.99 && item.hw >= 0.99 && onTop(item)))
      set('drawer.end.reachable', end.atEnd && end.scrolledLeft === 0)
      // Only judged when the list holds such a row at all.
      set('drawer.end.lastInboxVisible', end.lastInbox === null ? undefined : end.lastInbox.v >= 0.99 && onTop(end.lastInbox))
      set('drawer.end.lastRecentVisible', end.lastRecent === null ? undefined : end.lastRecent.v >= 0.99 && onTop(end.lastRecent))
      set('drawer.end.closeVisible', !!end.close && end.close.v >= 0.99 && onTop(end.close))
      set('drawer.end.footVisible', end.foot.v >= 0.99 && onTop(end.foot))
    }
  }
  if (m.sidebar) {
    const s = m.sidebar
    set('sidebar.rowsKeepBadgeAndDot', s.squeezed.length === 0)
    set('sidebar.longNamesTruncate', s.titlesNotTruncated.length === 0 && s.multiLineTitles.length === 0)
    set('sidebar.railTextSingleLine', s.wrappedText.length === 0)
    set('sidebar.listScrollsInside', !!s.scroll && s.scroll.scrollWidth <= s.scroll.clientWidth &&
      s.scroll.scrollHeight > s.scroll.clientHeight && s.rect.x >= -0.5 && s.rect.r <= vw + 0.5 &&
      s.rect.y >= -0.5 && s.rect.b <= vh + 0.5)
    set('sidebar.activeSessionIdentifiable', s.activeCount === 0 ? undefined :
      s.activeCount === 1 && !!s.active && s.active.ariaCurrent === 'true' && s.active.inView)
    set('sidebar.clearOfDock', !m.overlaps.sidebarxdock)
    set('sidebar.clearOfTopbar', !m.overlaps.sidebarxtopbar)
    set('sidebar.clearOfComposer', !m.overlaps.sidebarxcomposer)
    set('sidebar.actionsVisible', s.actions.length >= 4 && s.actions.every(action => action.v >= 0.99 && onTop(action)))
  }
  const t = m.topbar
  set('topbar.singleRow', Math.abs(t.rect.h - 48) <= 0.5 && t.maxOverflowY <= 0.5 && t.wrappedText.length === 0)
  set('topbar.noHorizontalOverflow', t.scrollWidth <= t.clientWidth && t.maxOverflowX <= 0.5)
  set('topbar.groupsDoNotOverlap', t.overlaps === false)
  set('topbar.actionsKept', t.right.items.filter(item => item.name !== 'text').length >= 2 &&
    t.right.items.every(item => item.h >= 0.99 && onTop(item) && !item.overflowX))
  set('topbar.titleTruncatesFirst', !!t.title && (!t.title.overflowX || t.title.ellipsis) &&
    t.left.children.every((child, index, all) => index === 0 || all[index - 1].rect.r <= child.rect.x + 0.5))
  set('topbar.clearOfDock', !m.overlaps.topbarxdock)
  set('topbar.clearOfComposer', !m.overlaps.topbarxcomposer)
  const k = m.dock
  // A long conversation scrolls inside its stream: the pane itself must not
  // scroll sideways or carry the composer below the first screen.
  set('content.noHorizontalScroll', !!m.content && m.content.scrollWidth <= m.content.clientWidth && m.content.maxOverflowX <= 0.5)
  set('content.notesWrapInsidePane', !!m.content && m.content.notes.every(note => !note.overflowX && note.rect.r <= m.viewport.width + 0.5))
  // The same bar as everywhere else: the text of an answer has to be
  // readable against what is behind it, in the light theme as well.
  set('content.markdownReadable', !!m.content && m.content.markdown.every(part => part.contrast >= 4.5))
  set('dock.insideViewport', k.rect.x >= -0.5 && k.rect.r <= vw + 0.5 && k.rect.y >= -0.5 && k.rect.b <= vh + 0.5)
  set('dock.buttonsVisible', k.buttons.length >= 4 && k.buttons.every(button => button.v >= 0.99 && onTop(button)))
  set('dock.clearOfDrawer', !m.overlaps.drawerxdock)
  if (m.composer) {
    const c = m.composer
    set('composer.inputVisible', c.area.v >= 0.99 && onTop(c.area))
    set('composer.notCovered', !m.overlaps.drawerxcomposer && !m.overlaps.sidebarxcomposer && onTop(c.boxVisibility))
    set('composer.clearOfDock', c.boxRect.b <= k.rect.y + 0.5 && !m.overlaps.dockxcomposerArea)
  }
  if (focus) {
    set('focus.reachable', focus.steps.length > 10 && focus.steps.every(step => step.v >= 0.99 && onTop(step)))
    set('focus.ringVisible', focus.steps.every(step => step.focusVisible && step.indicated))
    set('focus.ringNotClipped', focus.steps.every(step => step.ringClippedBy === null))
    set('focus.regionsCovered', ['drawer', 'dock', 'topbar', 'sidebar'].every(region => focus.steps.some(step => step.region === region)))
  }
  return checks
}

// ----------------------------------------------------------------- browser

class Cdp {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.listeners = new Map()
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const waiter = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (!waiter) return
        if (message.error) waiter.reject(new Error(message.error.message))
        else waiter.resolve(message.result)
        return
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params, message.sessionId)
    })
  }
  static connect(url) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url)
      socket.addEventListener('open', () => resolve(new Cdp(socket)), { once: true })
      socket.addEventListener('error', () => reject(new Error('DevTools socket failed: ' + url)), { once: true })
    })
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId
    this.socket.send(JSON.stringify({ id, method, params, sessionId }))
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
  }
  waitFor(method, sessionId) {
    return new Promise(resolve => {
      const listeners = this.listeners.get(method) ?? []
      const listener = (params, source) => {
        if (sessionId && source !== sessionId) return
        this.listeners.set(method, (this.listeners.get(method) ?? []).filter(item => item !== listener))
        resolve(params)
      }
      listeners.push(listener)
      this.listeners.set(method, listeners)
    })
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const withTimeout = (promise, ms, what) => Promise.race([
  promise, new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out: ' + what)), ms)),
])

async function launchBrowser() {
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-narrow-window-'))
  const child = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=' + scale,
    '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' })
  const portFile = path.join(profile, 'DevToolsActivePort')
  for (let attempt = 0; attempt < 150 && !existsSync(portFile); attempt += 1) await sleep(100)
  if (!existsSync(portFile)) throw new Error('Browser did not open a DevTools port')
  let lines = []
  for (let attempt = 0; attempt < 50; attempt += 1) {
    lines = readFileSync(portFile, 'utf8').split(/\r?\n/)
    if (lines.length >= 2 && lines[1]) break
    await sleep(100)
  }
  const client = await Cdp.connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`)
  const stop = () => {
    try { client.socket.close() } catch { /* already closed */ }
    child.kill()
    for (let attempt = 0; attempt < 50 && existsSync(profile); attempt += 1) {
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch { /* profile still locked */ }
    }
  }
  return { client, stop }
}

async function main() {
  // A stuck page must fail the run, never park it.
  const watchdog = setTimeout(() => {
    console.error('narrow-window-check exceeded 15 minutes')
    process.exit(4)
  }, 15 * 60_000)
  mkdirSync(outDir, { recursive: true })
  const server = await createServer({
    root: desktopRoot,
    configLoader: 'native',
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const { client, stop } = await launchBrowser()
  const version = await client.send('Browser.getVersion')
  const results = {
    label, page, generatedAt: new Date().toISOString(), browser: version.product, node: process.version,
    platform: process.platform, sizes, keepStates, scale, states: [],
  }
  try {
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
    const call = (method, params) => client.send(method, params, sessionId)
    const evaluate = async expression => {
      const reply = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
      return reply.result.value
    }
    // Probes receive the shared page helpers as their first argument. Values
    // cross the protocol as JSON text so no DOM reference can leak into them.
    const probe = async (fn, ...args) => JSON.parse(await evaluate(
      `(async () => JSON.stringify(await ((L) => (${fn.toString()})(L, ...${JSON.stringify(args)}))((${pageLib.toString()})())))()`))
    const plain = fn => evaluate(`(${fn.toString()})()`)
    await call('Page.enable')
    await call('Runtime.enable')

    let matrix = []
    if (page === 'shell') {
      // The existing dev harness: the real Desktop shell on stubbed IPC, with
      // whatever short content the stub carries. A smoke test of the real
      // composition, not of long content.
      matrix = sizes.map(size => ({ ...size, view: 'shell', sidebar: 'expanded', drawer: 'open', theme: 'dark', cycle: false }))
    } else {
    for (const size of sizes) {
      const views = keepStates === 'full' ? ['home', 'session'] : ['session']
      for (const view of views) {
        for (const sidebar of ['expanded', 'collapsed']) {
          for (const drawer of ['open', 'closed']) {
            for (const theme of ['dark', 'light']) matrix.push({ ...size, view, sidebar, drawer, theme, cycle: false })
          }
        }
      }
      // Collapse the rail, then expand it again: the current session must stay identifiable.
      matrix.push({ ...size, view: 'session', sidebar: 'expanded', drawer: 'open', theme: 'dark', cycle: true })
      matrix.push({ ...size, view: 'session', sidebar: 'expanded', drawer: 'closed', theme: 'dark', cycle: true })
      // The project page carries the new-session entry for that project.
      for (const sidebar of ['expanded', 'collapsed']) {
        matrix.push({ ...size, view: 'project', sidebar, drawer: 'open', theme: 'dark', cycle: false })
      }
      // Honest boundary states with a long host reason: pending check, blocked
      // send, disconnected, the local Agent process exiting, a session opening.
      for (const notice of ['pending', 'notice', 'disconnected', 'failed', 'loading']) {
        matrix.push({ ...size, view: 'session', sidebar: 'collapsed', drawer: 'open', theme: 'dark', cycle: false, notice })
      }
      // The narrowest conversation: rail and activity drawer both open, so the
      // notice has the least room, with the two states that carry an action.
      for (const notice of ['pending', 'failed']) {
        matrix.push({ ...size, view: 'session', sidebar: 'expanded', drawer: 'open', theme: 'dark', cycle: false, notice })
      }
      // Nothing to show yet: every list, and the open conversation, says so.
      matrix.push({ ...size, view: 'home', sidebar: 'expanded', drawer: 'open', theme: 'dark', cycle: false, empty: 'all' })
      matrix.push({ ...size, view: 'session', sidebar: 'expanded', drawer: 'closed', theme: 'dark', cycle: false, empty: 'messages' })
    }
    }
    const states = matrix.filter(state => !only || only.split(',').includes(`${state.width}`))

    for (const state of states) {
      const params = new URLSearchParams({
        view: state.view, drawer: state.drawer, sidebar: state.sidebar, theme: state.theme,
        ...(state.cycle ? { cycle: 'collapse' } : {}),
        ...(state.notice ? { notice: state.notice } : {}),
        ...(state.empty ? { empty: state.empty } : {}),
      })
      const name = page === 'shell' ? `${state.width}x${state.height}_shell`
        : `${state.width}x${state.height}_${state.view}_sb-${state.sidebar}_dw-${state.drawer}_${state.theme}${state.cycle ? '_cycle' : ''}${state.notice ? '_' + state.notice : ''}${state.empty ? '_empty-' + state.empty : ''}`
      await call('Emulation.setDeviceMetricsOverride', {
        width: state.width, height: state.height, deviceScaleFactor: scale, mobile: false,
      })
      // Every state starts from a known place. The reading position of the
      // previous state belongs to that state, not to this one: without this,
      // one state can open scrolled into the middle of the conversation and
      // the next one measures a layout nobody is looking at.
      await plain(() => {
        try { localStorage.removeItem('libravion.reading.position.v1') } catch (error) { /* no storage */ }
        return true
      })
      const loaded = client.waitFor('Page.loadEventFired', sessionId)
      await call('Page.navigate', { url: page === 'shell' ? `${origin}/harness/index.html` : `${origin}/harness/narrow-window.html?${params}` })
      await withTimeout(loaded, 60_000, 'page load ' + name)
      let ready = false
      for (let attempt = 0; attempt < 200 && !ready; attempt += 1) {
        ready = page === 'shell'
          ? await plain(() => !!document.querySelector('.alpha2-activity-pill'))
          : await plain(() => document.documentElement.dataset.harnessReady === '1' ||
            document.documentElement.dataset.harnessError !== undefined)
        if (!ready) await sleep(50)
      }
      if (page === 'shell') {
        // Open the activity drawer the way a user does, then let layout settle.
        await plain(() => new Promise(resolve => {
          document.querySelector('.alpha2-activity-pill').click()
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        }))
      }
      const measurement = await probe(pageMeasure)
      const drawerEnd = measurement.drawer ? await probe(pageDrawerEnd) : null
      const controls = await probe(pageControls)
      const stateInfo = state.notice ? await probe(pageState, state.notice) : null
      // The picture shows the state as loaded, before any journey moves it.
      const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })

      let focus = null
      // One keyboard pass per width: rail open and the drawer open, both themes.
      if (state.sidebar === 'expanded' && state.drawer === 'open' && state.view === 'session') {
        const steps = []
        // The session input takes focus on open, so the walk starts there and
        // has to pass the end of the document to reach the rail and the top bar.
        for (let press = 0; press < 240; press += 1) {
          await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
          await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
          const step = await probe(pageFocused)
          if (step.terminal) continue
          if (steps.length && step.id === steps[0].id) break
          steps.push(step)
        }
        focus = { steps }
      }

      // One journey pass per width, from the home view with the rail open.
      let flows = null
      if (state.view === 'home' && state.sidebar === 'expanded' && state.drawer === 'closed' && state.theme === 'dark' && !state.empty) {
        flows = await probe(pageFlows)
      }
      // The empty workspace has its own two journeys: a search and an inbox
      // with nothing in them.
      if (state.empty === 'all') flows = await probe(pageEmptyFlows)

      const file = name + '.png'
      writeFileSync(path.join(outDir, file), Buffer.from(shot.data, 'base64'))

      const checks = evaluateChecks(measurement, drawerEnd, focus, flows, controls, stateInfo)
      // The stub content has no running session to stop and too few sessions to
      // scroll, so these do not apply.
      if (page === 'shell') {
        for (const name of ['harness.ready', 'drawer.requiredButtonsPresent', 'drawer.controlsReachable', 'sidebar.listScrollsInside']) {
          delete checks[name]
        }
      }
      // An empty workspace has no current session, no long list and nothing to
      // stop: those checks have nothing to measure.
      if (state.empty === 'all') {
        for (const name of ['sidebar.listScrollsInside', 'sidebar.activeSessionIdentifiable', 'drawer.requiredButtonsPresent', 'drawer.controlsReachable']) {
          delete checks[name]
        }
      }
      const failures = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name)
      results.states.push({
        name, params: Object.fromEntries(params), screenshot: { file, sha256: createHash('sha256').update(shot.data, 'base64').digest('hex') },
        checks, failures, measurement, drawerEnd, controls, state: stateInfo,
        focus: focus ? { count: focus.steps.length, regions: [...new Set(focus.steps.map(step => step.region))], steps: focus.steps } : null,
        flows,
      })
      process.stdout.write(`${failures.length ? 'FAIL' : 'ok  '} ${name}${failures.length ? '  ' + failures.join(', ') : ''}\n`)
    }
  } finally {
    clearTimeout(watchdog)
    results.summary = summarize(results)
    writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 1) + '\n')
    stop()
    await server.close()
  }

  const report = (title, summary) => {
    console.log(`\n${title}`)
    for (const [name, count] of Object.entries(summary.byCheck)) {
      console.log(`  ${name.padEnd(36)} pass ${String(count.pass).padStart(3)}  fail ${String(count.fail).padStart(3)}`)
    }
    console.log(`  states with a failure: ${summary.statesWithFailures} / ${summary.states}`)
  }
  report(`[${label}] ${results.browser}`, results.summary)
  if (compareWith) {
    const baseline = summarize(JSON.parse(readFileSync(compareWith, 'utf8')))
    console.log('\nbaseline -> candidate, failing checks per check name')
    for (const [name, count] of Object.entries(results.summary.byCheck)) {
      const before = baseline.byCheck[name]?.fail ?? 0
      if (before || count.fail) console.log(`  ${name.padEnd(36)} ${String(before).padStart(3)} -> ${String(count.fail).padStart(3)}`)
    }
  }
  process.exit(results.summary.failedChecks === 0 ? 0 : 1)
}

function summarize(results) {
  const byCheck = {}
  let failedChecks = 0
  let statesWithFailures = 0
  for (const state of results.states) {
    if (state.failures.length) statesWithFailures += 1
    for (const [name, passed] of Object.entries(state.checks)) {
      const count = byCheck[name] ?? { pass: 0, fail: 0 }
      if (passed) count.pass += 1
      else { count.fail += 1; failedChecks += 1 }
      byCheck[name] = count
    }
  }
  return { states: results.states.length, failedChecks, statesWithFailures, byCheck }
}

main().catch(error => {
  console.error(error)
  process.exit(3)
})
