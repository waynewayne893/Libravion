// Code/Markdown viewer & editor backed by CodeMirror 6 (MIT).
// Dynamically loads CodeMirror modules only inside real DOM/WebView surfaces
// so headless SSR/test renderers stay fast and unaffected, and keeps the main
// desktop JS bundle smaller. Provides an inert <pre>/<textarea> fallback.

import { useEffect, useRef } from 'react'
import type { Extension } from '@codemirror/state'
import type { EditorView as CmEditorView } from '@codemirror/view'

export type CodeEditorViewProps = {
  value: string
  language?: string
  readOnly?: boolean
  onChange?: (value: string) => void
  ariaLabel?: string
  className?: string
}

function canMountCodeMirror(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof document.createRange === 'function'
  )
}

export function resolveEditorLanguageName(language?: string): string | null {
  if (!language) return null
  const ext = language.trim().toLowerCase().replace(/^\./, '')
  switch (ext) {
    case 'ts':
    case 'tsx':
      return ext
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return ext === 'jsx' ? 'jsx' : 'js'
    case 'rs':
    case 'rust':
      return 'rust'
    case 'py':
    case 'python':
      return 'python'
    case 'json':
      return 'json'
    case 'md':
    case 'markdown':
      return 'markdown'
    case 'css':
    case 'scss':
      return 'css'
    case 'html':
    case 'xml':
    case 'svg':
      return 'html'
    default:
      return null
  }
}

export function resolveEditorLanguageExtension(language?: string): string | null {
  return resolveEditorLanguageName(language)
}

export function detectLanguageFromPath(filePath: string): string {
  const idx = filePath.lastIndexOf('.')
  return idx >= 0 ? filePath.slice(idx + 1).toLowerCase() : ''
}

async function loadLanguageExtension(language?: string): Promise<Extension | null> {
  const resolved = resolveEditorLanguageName(language)
  switch (resolved) {
    case 'ts':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true })
    case 'tsx':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true })
    case 'jsx':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true })
    case 'js':
      return (await import('@codemirror/lang-javascript')).javascript()
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust()
    case 'python':
      return (await import('@codemirror/lang-python')).python()
    case 'json':
      return (await import('@codemirror/lang-json')).json()
    case 'markdown':
      return (await import('@codemirror/lang-markdown')).markdown()
    case 'css':
      return (await import('@codemirror/lang-css')).css()
    case 'html':
      return (await import('@codemirror/lang-html')).html()
    default:
      return null
  }
}

export function CodeEditorView({
  value,
  language,
  readOnly = true,
  onChange,
  ariaLabel = '代码查看器',
  className,
}: CodeEditorViewProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<CmEditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const valueRef = useRef(value)
  onChangeRef.current = onChange
  valueRef.current = value

  useEffect(() => {
    const host = hostRef.current
    if (!host || !canMountCodeMirror()) return
    let cancelled = false
    let cleanup: (() => void) | undefined

    void (async () => {
      const [stateMod, viewMod, langMod, cmdsMod, langExt] = await Promise.all([
        import('@codemirror/state'),
        import('@codemirror/view'),
        import('@codemirror/language'),
        import('@codemirror/commands'),
        loadLanguageExtension(language),
      ])
      if (cancelled || !hostRef.current) return

      const extensions: Extension[] = [
        viewMod.lineNumbers(),
        viewMod.highlightActiveLineGutter(),
        langMod.syntaxHighlighting(langMod.defaultHighlightStyle, { fallback: true }),
        viewMod.EditorView.lineWrapping,
        stateMod.EditorState.readOnly.of(readOnly),
        viewMod.EditorView.editable.of(!readOnly),
        viewMod.EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
        viewMod.EditorView.theme({
          '&': {
            fontSize: 'var(--lr-type-12, 12px)',
            fontFamily: 'var(--lr-font-mono, ui-monospace, Menlo, monospace)',
            backgroundColor: 'var(--lr-surface-inset, var(--inset))',
            color: 'var(--lr-text-primary, var(--ink))',
            border: '1px solid var(--lr-border-subtle, var(--border))',
            borderRadius: 'var(--lr-radius-md, 8px)',
            maxHeight: '320px',
          },
          '.cm-scroller': { overflow: 'auto' },
          '.cm-gutters': {
            backgroundColor: 'var(--lr-surface-panel, var(--panel))',
            color: 'var(--lr-text-muted, var(--sub))',
            borderRight: '1px solid var(--lr-border-subtle, var(--line))',
          },
        }),
      ]
      if (!readOnly) {
        extensions.push(
          cmdsMod.history(),
          viewMod.keymap.of([...cmdsMod.defaultKeymap, ...cmdsMod.historyKeymap]),
          viewMod.EditorView.updateListener.of(update => {
            if (update.docChanged && onChangeRef.current) {
              onChangeRef.current(update.state.doc.toString())
            }
          }),
        )
      }
      if (langExt) extensions.push(langExt)

      const view = new viewMod.EditorView({
        state: stateMod.EditorState.create({ doc: valueRef.current, extensions }),
        parent: hostRef.current,
      })
      viewRef.current = view
      cleanup = () => {
        view.destroy()
        viewRef.current = null
      }
    })().catch(() => {
      // Keep fallback surface silent if dynamic load fails.
    })

    return () => {
      cancelled = true
      cleanup?.()
    }
  }, [language, readOnly, ariaLabel])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      })
    }
  }, [value])

  if (canMountCodeMirror()) {
    return <div ref={hostRef} className={className ?? 'lr-cm-viewer'} />
  }

  if (!readOnly && onChange) {
    return (
      <textarea
        className={className ?? 'lr-cm-fallback'}
        aria-label={ariaLabel}
        value={value}
        onChange={event => onChange(event.currentTarget.value)}
      />
    )
  }

  return (
    <pre className={className ?? 'lr-cm-fallback'} aria-label={ariaLabel} tabIndex={0}>
      {value}
    </pre>
  )
}
