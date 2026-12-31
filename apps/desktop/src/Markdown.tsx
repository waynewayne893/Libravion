// Renders an answer as Markdown. Every element comes from React, so the
// answer text can never inject markup into the shell. A formula is the one
// exception, and it stays inside its own node: KaTeX fills an element this
// component owns, and KaTeX escapes the source it is given.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { copyToClipboard } from './clipboard'
import type { HighlightToken } from './markdownHighlight'
import { inlineText, markdownTail, parseMarkdown, type Block, type Inline, type MarkdownCursor } from './markdownParser'
import { scrollSurfaceProps, useOverflowFocus } from './useOverflowFocus'
import './markdown.css'

// A formula is typeset by KaTeX into the node this component owns. With the
// default trust setting KaTeX emits no links or images from the source, and
// a source it cannot read stays readable as text.
const MathFormula = memo(function MathFormula({ value, display }: { value: string; display: boolean }) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    let current = true
    // Keep the source readable and copyable until the local typesetter loads.
    const tex = '$' + value + '$'
    node.textContent = display ? '\n\n' + tex + '\n\n' : tex
    void import('katex').then(({ default: katex }) => {
      if (!current) return
      katex.render(value, node, {
        displayMode: display,
        throwOnError: false,
        strict: false,
        trust: false,
        maxSize: 10,
        maxExpand: 1000,
      })
      if (!(node.textContent || '').trim()) {
        node.textContent = value
      }
    }).catch(() => {
      if (current) node.textContent = value
    })
    return () => { current = false }
  }, [value, display])
  return display
    ? <div className="lr-md-math lr-md-math-display" ref={ref as React.RefObject<HTMLDivElement>} />
    : <span className="lr-md-math" ref={ref as React.RefObject<HTMLSpanElement>} />
})

function renderInline(items: Inline[], keyPrefix: string): ReactNode[] {
  return items.map((item, index) => {
    const key = keyPrefix + ':' + index
    switch (item.kind) {
      case 'text':
        return <span key={key}>{item.value}</span>
      case 'code':
        return <code key={key} className="lr-md-code">{item.value}</code>
      case 'math':
        return <MathFormula key={key} value={item.value} display={false} />
      case 'strong':
        return <strong key={key}>{renderInline(item.children, key)}</strong>
      case 'em':
        return <em key={key}>{renderInline(item.children, key)}</em>
      case 'strike':
        return <s key={key}>{renderInline(item.children, key)}</s>
      case 'link':
        return <a tabIndex={0} key={key} href={item.href} target="_blank" rel="noreferrer noopener">{renderInline(item.children, key)}</a>
    }
  })
}

// Only cache the module here. Always tokenize the current props, even when
// a fence changes language or is edited while the chunk is loading.
let loadedSyntax: typeof import('./markdownHighlight') | undefined

// Re-lex the full source (a closing quote can recolor earlier text). Skip
// rebuilding unchanged spans only after comparing the actual token output.
const TokenRun = memo(function TokenRun({ tokens }: { tokens: HighlightToken[] }) {
  return tokens.map((tok, index) => tok.className
    ? <span key={index} className={tok.className}>{tok.text}</span>
    : tok.text)
}, (a, b) => a.tokens.length === b.tokens.length && a.tokens.every((token, i) =>
  token.text === b.tokens[i]!.text && token.className === b.tokens[i]!.className))

function codeRuns(tokens: HighlightToken[]) {
  const result: ReactNode[] = []
  for (let i = 0; i < tokens.length; i += 64) {
    result.push(<TokenRun key={i} tokens={tokens.slice(i, i + 64)} />)
  }
  return result
}

function CodeBlock({ lang, value }: { lang: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [syntax, setSyntax] = useState(() => loadedSyntax)
  const needsSyntax = !!lang && !!value
  useEffect(() => {
    if (syntax || !needsSyntax) return
    let current = true
    void import('./markdownHighlight').then(module => {
      loadedSyntax = module
      if (current) setSyntax(module)
    }).catch(() => { /* Plain code remains readable if the local chunk fails. */ })
    return () => { current = false }
  }, [syntax, needsSyntax])
  const tokens = useMemo<HighlightToken[]>(() =>
    syntax ? syntax.highlightCode(lang, value) : [{ text: value }], [syntax, lang, value])
  // A code block that is wider than its box has to be readable with the
  // keyboard, and it has to say what it is.
  const preRef = useRef<HTMLPreElement>(null)
  const overflows = useOverflowFocus(preRef)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  return (
    <figure className="lr-md-codeblock">
      <figcaption className="lr-md-codebar">
        <span className="lr-md-lang">{lang || 'text'}</span>
        <button tabIndex={0}
          type="button"
          className="lr-md-copy"
          aria-label={copied ? '已复制代码' : '复制代码'}
          onClick={async () => {
            const ok = await copyToClipboard(value)
            if (!ok) return
            setCopied(true)
            if (timer.current) clearTimeout(timer.current)
            timer.current = setTimeout(() => setCopied(false), 1600)
          }}
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </figcaption>
      <pre
        className="lr-md-pre"
        ref={preRef}
        {...scrollSurfaceProps(overflows, lang ? `代码块（${lang}）` : '代码块')}
      >
        <code>{codeRuns(tokens)}</code>
      </pre>
    </figure>
  )
}

// A table that is wider than its box scrolls sideways, and a scroll surface
// the keyboard cannot reach is a wall: the rest of the row stays unread.
function TableBlock({ block, keyPrefix }: { block: Extract<Block, { kind: 'table' }>; keyPrefix: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const overflows = useOverflowFocus(ref)
  return (
    <div className="lr-md-tablewrap" ref={ref} {...scrollSurfaceProps(overflows, '表格')}>
      <table className="lr-md-table">
        <thead>
          <tr>{block.header.map((cell, index) => (
            <th key={keyPrefix + ':h' + index} scope="col" style={{ textAlign: block.align[index] ?? 'left' }}>
              {renderInline(cell, keyPrefix + ':h' + index)}
            </th>
          ))}</tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={keyPrefix + ':r' + rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={keyPrefix + ':r' + rowIndex + ':c' + cellIndex} style={{ textAlign: block.align[cellIndex] ?? 'left' }}>
                  {renderInline(cell, keyPrefix + ':r' + rowIndex + ':c' + cellIndex)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case 'paragraph':
      return <p key={key} className="lr-md-paragraph">{renderInline(block.children, key)}</p>
    case 'heading': {
      // A message never owns the page heading levels: the title of the
      // surface stays the only h1.
      const level = Math.min(6, block.level + 2)
      const Tag = ('h' + level) as 'h3'
      return <Tag key={key} className="lr-md-heading">{renderInline(block.children, key)}</Tag>
    }
    case 'code':
      return <CodeBlock key={key} lang={block.lang} value={block.value} />
    case 'list':
      return block.ordered
        ? <ol key={key} className="lr-md-list">{block.items.map((item, index) => (
          <li key={key + ':' + index} className={item.checked === null ? undefined : 'lr-md-task'}>
            {item.checked !== null && (
              <span className={'lr-md-check' + (item.checked ? ' is-done' : '')} aria-hidden="true">
                {item.checked ? '☑' : '☐'}
              </span>
            )}
            <span>{renderInline(item.children, key + ':' + index)}</span>
          </li>
        ))}</ol>
        : <ul key={key} className="lr-md-list">{block.items.map((item, index) => (
          <li key={key + ':' + index} className={item.checked === null ? undefined : 'lr-md-task'}>
            {item.checked !== null && (
              <span className={'lr-md-check' + (item.checked ? ' is-done' : '')} aria-hidden="true">
                {item.checked ? '☑' : '☐'}
              </span>
            )}
            <span>{renderInline(item.children, key + ':' + index)}</span>
          </li>
        ))}</ul>
    case 'quote':
      return <blockquote key={key} className="lr-md-quote">{block.blocks.map((child, index) => renderBlock(child, key + ':' + index))}</blockquote>
    case 'table':
      return <TableBlock key={key} block={block} keyPrefix={key} />
    case 'rule':
      return <hr key={key} className="lr-md-rule" />
    case 'math':
      return <MathFormula key={key} value={block.value} display />
  }
}

// React treats nested child arrays as fragments. Keep the same array for
// each sealed group so an append doesn't reconcile every old block again.
// Groups always start at the same block index, including the partial tail.
// Crossing a boundary never remounts a code tool or adds a DOM wrapper.
const groupSize = 16
export const StreamingMarkdown = memo(function StreamingMarkdown({ value }: { value: string }) {
  const last = useRef<{ cursor: MarkdownCursor; groups: ReactNode[][] } | null>(null)
  const next = useMemo(() => {
    const { cursor, reused, suffix } = markdownTail(value, last.current?.cursor)
    const full = Math.floor(reused / groupSize)
    const groups = last.current?.groups.slice(0, full) ?? []
    const partial = reused % groupSize
    if (partial) groups.push(last.current!.groups[full]!.slice(0, partial))
    let index = reused
    for (const block of suffix) {
      if (index % groupSize === 0) groups.push([])
      groups[groups.length - 1]!.push(renderBlock(block, 'b' + index++))
    }
    return { cursor, groups }
  }, [value])
  useLayoutEffect(() => { last.current = next }, [next])
  return <div className="lr-md">{next.groups}</div>
})

export const Markdown = memo(function Markdown({ value }: { value: string }) {
  const blocks = useMemo(() => parseMarkdown(value), [value])
  return <div className="lr-md">{blocks.map((block, index) => renderBlock(block, 'b' + index))}</div>
})

export { inlineText }
