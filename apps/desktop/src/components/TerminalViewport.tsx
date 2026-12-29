// Embedded terminal viewport backed by @xterm/xterm (MIT) and @xterm/addon-fit (MIT).
// Loads @xterm/xterm dynamically only inside real DOM/WKWebView/WebView2 surfaces,
// rendering ANSI output faithfully while keeping a safe, inert <pre role="log">
// fallback in headless test renderers and avoiding SSR CJS/DOM evaluation issues.
// Does NOT grant PTY execution permission or bypass humanTerminalProtocol.ts.

import { useEffect, useRef } from 'react'
import type { Terminal as XtermTerminal } from '@xterm/xterm'
import type { FitAddon as XtermFitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'

export type TerminalViewportProps = {
  text: string
  cols?: number
  rows?: number
  follow?: boolean
  onFollowChange?: (follow: boolean) => void
  logRef?: React.RefObject<HTMLPreElement | null>
  ariaLabel?: string
}

function canMountXterm(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof document.createElement === 'function' &&
    typeof window.matchMedia === 'function'
  )
}

function xtermTheme(): Record<string, string> {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return {}
  const styles = getComputedStyle(document.documentElement)
  const theme: Record<string, string> = {}
  const bg = styles.getPropertyValue('--lr-surface-inset').trim() || styles.getPropertyValue('--bg').trim()
  const fg = styles.getPropertyValue('--lr-text-primary').trim() || styles.getPropertyValue('--ink').trim()
  const accent = styles.getPropertyValue('--lr-color-brand-blue').trim() || styles.getPropertyValue('--brand-primary').trim()
  const sel = styles.getPropertyValue('--lr-surface-row-selected').trim()
  if (bg) theme.background = bg
  if (fg) theme.foreground = fg
  if (accent) theme.cursor = accent
  if (sel) theme.selectionBackground = sel
  return theme
}

export function TerminalViewport({
  text,
  cols = 90,
  rows = 24,
  follow = true,
  onFollowChange,
  logRef,
  ariaLabel = '本地终端输出',
}: TerminalViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XtermTerminal | null>(null)
  const fitRef = useRef<XtermFitAddon | null>(null)
  const writtenRef = useRef('')
  const textRef = useRef(text)
  const followRef = useRef(follow)
  textRef.current = text
  followRef.current = follow

  useEffect(() => {
    const host = hostRef.current
    if (!host || !canMountXterm()) return
    let cancelled = false
    let cleanup: (() => void) | undefined

    void (async () => {
      const [xtermMod, fitMod] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
      ])
      if (cancelled || !hostRef.current) return
      const TerminalCtor = xtermMod.Terminal ?? (xtermMod as unknown as { default?: { Terminal?: typeof XtermTerminal } }).default?.Terminal
      const FitCtor = fitMod.FitAddon ?? (fitMod as unknown as { default?: { FitAddon?: typeof XtermFitAddon } }).default?.FitAddon
      if (!TerminalCtor || !FitCtor) return

      const term = new TerminalCtor({
        cols,
        rows,
        convertEol: true,
        disableStdin: true,
        scrollback: 5000,
        fontFamily: 'Menlo, ui-monospace, SFMono-Regular, monospace',
        fontSize: 13,
        lineHeight: 1.45,
        theme: xtermTheme(),
      })
      const fitAddon = new FitCtor()
      term.loadAddon(fitAddon)
      term.open(hostRef.current)
      try { fitAddon.fit() } catch { /* ignore collapsed panel */ }
      if (textRef.current) {
        term.write(textRef.current)
        writtenRef.current = textRef.current
        if (followRef.current) term.scrollToBottom()
      }
      termRef.current = term
      fitRef.current = fitAddon

      const disposable = term.onScroll(() => {
        if (!onFollowChange) return
        const buf = term.buffer.active
        onFollowChange(buf.viewportY >= buf.baseY)
      })

      let observer: ResizeObserver | null = null
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(() => {
          try { fitAddon.fit() } catch { /* ignore collapsed panel */ }
        })
        observer.observe(hostRef.current)
      }

      cleanup = () => {
        observer?.disconnect()
        disposable.dispose()
        term.dispose()
        termRef.current = null
        fitRef.current = null
        writtenRef.current = ''
      }
    })().catch(() => {
      // Fall back cleanly if dynamic chunk load is unavailable.
    })

    return () => {
      cancelled = true
      cleanup?.()
    }
  }, [])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    if (text === writtenRef.current) return
    if (text.startsWith(writtenRef.current) && writtenRef.current.length > 0) {
      term.write(text.slice(writtenRef.current.length))
    } else {
      term.reset()
      if (text) term.write(text)
    }
    writtenRef.current = text
    if (follow) term.scrollToBottom()
  }, [text, follow])

  useEffect(() => {
    const el = logRef?.current
    if (el && follow) el.scrollTop = el.scrollHeight
  }, [text, follow, logRef])

  if (canMountXterm()) {
    return (
      <div className="human-terminal-xterm-wrap">
        <div
          ref={hostRef}
          className="human-terminal-xterm"
          role="log"
          aria-label={ariaLabel}
          dir="ltr"
          tabIndex={0}
        />
        <pre ref={logRef} className="sr-only" aria-hidden="true">{text}</pre>
      </div>
    )
  }

  return (
    <pre
      ref={logRef}
      role="log"
      aria-label={ariaLabel}
      dir="ltr"
      tabIndex={0}
      onScroll={e => {
        if (!onFollowChange) return
        const el = e.currentTarget
        onFollowChange(el.scrollHeight - el.scrollTop - el.clientHeight < 30)
      }}
    >
      {text}
    </pre>
  )
}
