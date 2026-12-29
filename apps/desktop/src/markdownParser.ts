// Standards-compliant CommonMark + GFM Markdown reader powered by unified,
// remark-parse, and remark-gfm (micromark), wrapped with Libravion's hardened
// math-delimiter, financial-currency, streaming-fence, link-allowlist, and
// blockquote-depth safety guards.
//
// The renderer only ever produces React elements, never HTML, so a provider
// answer cannot inject markup. Links are limited to http and https.

import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'

export type Inline =
  | { kind: 'text'; value: string }
  | { kind: 'math'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'strong'; children: Inline[] }
  | { kind: 'em'; children: Inline[] }
  | { kind: 'strike'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }

export type ListItem = { checked: boolean | null; children: Inline[] }

export type Block =
  | { kind: 'paragraph'; children: Inline[] }
  | { kind: 'heading'; level: number; children: Inline[] }
  | { kind: 'code'; lang: string; value: string }
  | { kind: 'list'; ordered: boolean; items: ListItem[] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'table'; header: Inline[][]; rows: Inline[][][]; align: ('left' | 'center' | 'right')[] }
  | { kind: 'rule' }
  | { kind: 'math'; value: string }

type MdastNode = {
  type: string
  value?: string
  depth?: number
  lang?: string | null
  meta?: string | null
  ordered?: boolean | null
  checked?: boolean | null
  url?: string
  align?: ('left' | 'center' | 'right' | null)[] | null
  children?: MdastNode[]
}

const remarkProcessor = unified().use(remarkParse).use(remarkGfm)

const SAFE_LINK = /^https?:\/\//i

function isSafeHref(href: string): boolean {
  return SAFE_LINK.test(href.trim())
}

// --------------------------------------------------------------- helpers

function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) slashes += 1
  return slashes % 2 === 1
}

function findUnescapedDoubleDollar(text: string, from = 0): number {
  for (let i = from; i + 1 < text.length; i += 1) {
    if (text[i] === '$' && text[i + 1] === '$' && !isEscapedAt(text, i)) return i
  }
  return -1
}

const CJK_PROSE_PUNCTUATION = /[，。；：、！？（）【】《》]/
const CURRENCY_RANGE_INNER = /^\d[\d,.]*\s*[-–—~]$/
const TEX_TEXT_WRAPPER = /\\(?:text|mbox|mathrm)\{[^{}]*\}/g

// Inline math: $...$ or same-line $$...$$.
// Fails closed to literal text on currency amounts/ranges, unclosed delimiters,
// or cross-line spans so prose and financial figures are never eaten or mangled.
function findInlineMathClose(text: string, from: number) {
  if (from >= text.length || /\s/.test(text[from]!)) return -1
  for (let i = from; i < text.length; i += 1) {
    const char = text[i]!
    if (char === '\\') { i += 1; continue }
    if (char === '\n') return -1
    if (char === '$') {
      if (i === from || /\s/.test(text[i - 1]!)) return -1
      // Pandoc/GFM currency rule: a closing '$' directly followed by a digit
      // indicates another monetary amount (e.g. "$5-$10", "$5，另一本$6").
      if (i + 1 < text.length && /[0-9]/.test(text[i + 1]!)) return -1
      const inner = text.slice(from, i)
      if (CURRENCY_RANGE_INNER.test(inner)) return -1
      const outsideText = inner.replace(TEX_TEXT_WRAPPER, '')
      if (CJK_PROSE_PUNCTUATION.test(outsideText)) return -1
      return i
    }
  }
  return -1
}

function pushText(items: Inline[], value: string) {
  if (!value) return
  const last = items.at(-1)
  if (last && last.kind === 'text') last.value += value
  else items.push({ kind: 'text', value })
}

// ------------------------------------------------- math masking / restore

type MathSentinel = {
  prefix: string
  suffix: string
  pattern: RegExp
  values: string[]
}

function createMathSentinel(source: string): MathSentinel {
  let prefix = 'LRMATHTOKEN'
  let suffix = 'ENDLRMATH'
  while (source.includes(prefix) || source.includes(suffix)) {
    prefix += 'X'
    suffix += 'X'
  }
  return {
    prefix,
    suffix,
    pattern: new RegExp(`${prefix}(\\d+)${suffix}`, 'g'),
    values: [],
  }
}

/**
 * Replace verified inline math spans ($...$ and same-line $$...$$) outside of
 * code spans with inert alphanumeric tokens so remark-parse cannot consume
 * LaTeX backslashes (e.g. \hat{\beta}, ^\top) or confuse underscores inside
 * formulas with emphasis markers.
 */
function maskInlineMath(text: string, sentinel: MathSentinel): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]!
    // Skip inline code spans untouched.
    if (ch === '`') {
      let tickLen = 1
      while (i + tickLen < text.length && text[i + tickLen] === '`') tickLen += 1
      const marker = text.slice(i, i + tickLen)
      const close = text.indexOf(marker, i + tickLen)
      if (close > i) {
        out += text.slice(i, close + tickLen)
        i = close + tickLen
        continue
      }
      out += marker
      i += tickLen
      continue
    }
    // Preserve escaped dollar signs and escaped punctuation verbatim for remark.
    if (ch === '\\' && i + 1 < text.length) {
      out += text.slice(i, i + 2)
      i += 2
      continue
    }
    if (ch === '$') {
      if (text.startsWith('$$', i)) {
        const close = findUnescapedDoubleDollar(text, i + 2)
        const newline = text.indexOf('\n', i + 2)
        if (close > i + 2 && (newline === -1 || close < newline)) {
          const inner = text.slice(i + 2, close).trim()
          if (inner) {
            const id = sentinel.values.length
            sentinel.values.push(inner)
            out += `${sentinel.prefix}${id}${sentinel.suffix}`
            i = close + 2
            continue
          }
        }
        out += '$$'
        i += 2
        continue
      }
      // Reject currency prefixes like US$10, HK$20, or trailing digits like 10$.
      const previous = i > 0 ? text[i - 1]! : ''
      if (!/[A-Za-z0-9]/.test(previous)) {
        const close = findInlineMathClose(text, i + 1)
        if (close > i) {
          const inner = text.slice(i + 1, close)
          const id = sentinel.values.length
          sentinel.values.push(inner)
          out += `${sentinel.prefix}${id}${sentinel.suffix}`
          i = close + 1
          continue
        }
      }
      out += ch
      i += 1
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function restoreMathInText(text: string, sentinel: MathSentinel, out: Inline[]) {
  if (!sentinel.values.length) {
    pushText(out, text)
    return
  }
  sentinel.pattern.lastIndex = 0
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = sentinel.pattern.exec(text)) !== null) {
    if (match.index > cursor) {
      pushText(out, text.slice(cursor, match.index))
    }
    const id = Number(match[1])
    const value = sentinel.values[id]
    if (value !== undefined) {
      out.push({ kind: 'math', value })
    } else {
      pushText(out, match[0])
    }
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) {
    pushText(out, text.slice(cursor))
  }
}

// -------------------------------------------------- mdast -> Inline/Block

function convertInlineNodes(nodes: MdastNode[] | undefined, sentinel: MathSentinel): Inline[] {
  const out: Inline[] = []
  if (!nodes) return out
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        restoreMathInText(node.value ?? '', sentinel, out)
        break
      case 'break':
        pushText(out, '\n')
        break
      case 'inlineCode':
        out.push({ kind: 'code', value: node.value ?? '' })
        break
      case 'strong':
        out.push({ kind: 'strong', children: convertInlineNodes(node.children, sentinel) })
        break
      case 'emphasis':
        out.push({ kind: 'em', children: convertInlineNodes(node.children, sentinel) })
        break
      case 'delete':
        out.push({ kind: 'strike', children: convertInlineNodes(node.children, sentinel) })
        break
      case 'link': {
        const href = (node.url ?? '').trim()
        const children = convertInlineNodes(node.children, sentinel)
        if (isSafeHref(href)) {
          out.push({ kind: 'link', href, children })
        } else {
          // Keep unsafe link text + raw target readable without emitting an anchor.
          const label = inlineText(children)
          pushText(out, label ? `${label} (${href})` : href)
        }
        break
      }
      case 'html':
        // Provider output can never inject raw HTML.
        pushText(out, node.value ?? '')
        break
      case 'image': {
        const alt = (node as { alt?: string }).alt ?? ''
        const url = (node.url ?? '').trim()
        pushText(out, alt ? `${alt} (${url})` : url)
        break
      }
      default:
        if (node.children) {
          out.push(...convertInlineNodes(node.children, sentinel))
        } else if (node.value) {
          restoreMathInText(node.value, sentinel, out)
        }
        break
    }
  }
  return out
}

function listItemToInline(item: MdastNode, sentinel: MathSentinel): Inline[] {
  const out: Inline[] = []
  const children = item.children ?? []
  children.forEach((child, idx) => {
    if (idx > 0) pushText(out, '\n')
    if (child.type === 'paragraph') {
      out.push(...convertInlineNodes(child.children, sentinel))
    } else if (child.type === 'list') {
      // Flatten nested list items cleanly into readable lines with indent.
      const nested = child.children ?? []
      nested.forEach((sub, sIdx) => {
        if (sIdx > 0) pushText(out, '\n')
        const bullet = child.ordered ? `${sIdx + 1}. ` : '- '
        pushText(out, '  ' + bullet)
        out.push(...listItemToInline(sub, sentinel))
      })
    } else if (child.type === 'code') {
      out.push({ kind: 'code', value: child.value ?? '' })
    } else {
      out.push(...convertInlineNodes(child.children ?? (child.value ? [{ type: 'text', value: child.value }] : []), sentinel))
    }
  })
  return out
}

function convertBlockNodes(nodes: MdastNode[] | undefined, sentinel: MathSentinel, depth: number): Block[] {
  const out: Block[] = []
  if (!nodes) return out
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph':
        out.push({ kind: 'paragraph', children: convertInlineNodes(node.children, sentinel) })
        break
      case 'heading':
        out.push({
          kind: 'heading',
          level: Math.min(6, Math.max(1, node.depth ?? 1)),
          children: convertInlineNodes(node.children, sentinel),
        })
        break
      case 'code':
        out.push({
          kind: 'code',
          lang: (node.lang ?? '').trim().toLowerCase(),
          value: node.value ?? '',
        })
        break
      case 'thematicBreak':
        out.push({ kind: 'rule' })
        break
      case 'blockquote': {
        if (depth + 1 >= MAX_QUOTE_DEPTH) {
          out.push({
            kind: 'quote',
            blocks: [{ kind: 'paragraph', children: [{ kind: 'text', value: mdastPlainText(node) }] }],
          })
        } else {
          out.push({ kind: 'quote', blocks: convertBlockNodes(node.children, sentinel, depth + 1) })
        }
        break
      }
      case 'list': {
        const items: ListItem[] = (node.children ?? []).map(child => ({
          checked: typeof child.checked === 'boolean' ? child.checked : null,
          children: listItemToInline(child, sentinel),
        }))
        out.push({ kind: 'list', ordered: Boolean(node.ordered), items })
        break
      }
      case 'table': {
        const rows = node.children ?? []
        const headerRow = rows[0]
        const header = (headerRow?.children ?? []).map(cell => convertInlineNodes(cell.children, sentinel))
        const align: ('left' | 'center' | 'right')[] = (node.align ?? []).map(a =>
          a === 'center' || a === 'right' ? a : 'left',
        )
        while (align.length < header.length) align.push('left')
        const bodyRows = rows.slice(1).map(row =>
          (row.children ?? []).map(cell => convertInlineNodes(cell.children, sentinel)),
        )
        out.push({ kind: 'table', header, rows: bodyRows, align })
        break
      }
      case 'html':
        out.push({ kind: 'paragraph', children: [{ kind: 'text', value: node.value ?? '' }] })
        break
      default:
        if (node.children) {
          out.push(...convertBlockNodes(node.children, sentinel, depth))
        }
        break
    }
  }
  return out
}

function mdastPlainText(node: MdastNode): string {
  if (typeof node.value === 'string') return node.value
  if (node.children) return node.children.map(mdastPlainText).join('')
  return ''
}

function parseMarkdownSegment(segment: string, depth: number): Block[] {
  if (!segment.trim()) return []
  const sentinel = createMathSentinel(segment)
  // Mask inline math only outside fenced code blocks.
  const lines = segment.split('\n')
  const maskedLines: string[] = []
  let activeFence: { char: string; len: number } | null = null
  for (const line of lines) {
    const fence = line.match(FENCE)
    if (!activeFence && fence) {
      activeFence = { char: fence[1]![0]!, len: fence[1]!.length }
      maskedLines.push(line)
      continue
    }
    if (activeFence && fence && fence[1]![0] === activeFence.char && fence[1]!.length >= activeFence.len && !fence[2]) {
      activeFence = null
      maskedLines.push(line)
      continue
    }
    maskedLines.push(activeFence ? line : maskInlineMath(line, sentinel))
  }
  const tree = remarkProcessor.parse(maskedLines.join('\n')) as MdastNode
  return convertBlockNodes(tree.children, sentinel, depth)
}

// ---------------------------------------------------------------- inline

export function parseInline(text: string): Inline[] {
  if (!text) return []
  const sentinel = createMathSentinel(text)
  const masked = maskInlineMath(text, sentinel)
  const tree = remarkProcessor.parse(masked) as MdastNode
  const first = tree.children?.[0]
  if (first && first.type === 'paragraph') {
    return convertInlineNodes(first.children, sentinel)
  }
  const out: Inline[] = []
  restoreMathInText(masked, sentinel, out)
  return out
}

// ---------------------------------------------------------------- blocks

const MATH_FENCE = /^\s*\$\$(.*)$/
const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/
const HEADING = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^\s*([-*_])\s*(?:\1\s*){2,}$/
const QUOTE = /^\s*>\s?(.*)$/
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/

// A quote nests the block parser inside itself. An answer that quotes itself
// hundreds of times walks the call stack into a RangeError, and the RangeError
// takes the whole conversation down with it. The nesting stops here: the rest
// of the quote is kept as plain text, so the words survive and the reader
// gets a quote instead of a crash.
const MAX_QUOTE_DEPTH = 32

/** The quote marks that are left over when the nesting stops. */
function stripQuoteMarks(text: string): string {
  return text.split('\n').map(line => line.replace(/^(?:\s*>\s?)+/, '')).join('\n')
}

type ClosedMathBlock = {
  value: string
  closeLine: number
  trailing: string
}

// Match only properly closed, non-empty $$...$$ blocks. An unclosed $$ falls
// back to ordinary text so streaming answers and missing delimiters never
// swallow following headings or prose.
function findClosedMathBlock(lines: string[], startIndex: number): ClosedMathBlock | null {
  const start = lines[startIndex]!.match(MATH_FENCE)
  if (!start) return null
  const first = start[1] ?? ''
  const single = findUnescapedDoubleDollar(first)
  if (single >= 0) {
    const value = first.slice(0, single).trim()
    if (!value) return null
    return {
      value,
      closeLine: startIndex,
      trailing: first.slice(single + 2).trim(),
    }
  }
  const body: string[] = []
  if (first.trim()) body.push(first)
  for (let scan = startIndex + 1; scan < lines.length; scan += 1) {
    const current = lines[scan]!
    if (!current.trim()) return null
    const closing = findUnescapedDoubleDollar(current)
    if (closing >= 0) {
      const before = current.slice(0, closing)
      if (before.trim()) body.push(before)
      const value = body.join('\n').trim()
      if (!value) return null
      return {
        value,
        closeLine: scan,
        trailing: current.slice(closing + 2).trim(),
      }
    }
    if (HEADING.test(current) || FENCE.test(current) || RULE.test(current) || QUOTE.test(current) || LIST_ITEM.test(current)) {
      return null
    }
    body.push(current)
  }
  return null
}

function parseQuoteAtDepth(lines: string[], startIndex: number, depth: number): { block: Block; nextIndex: number } {
  const body: string[] = []
  let index = startIndex
  while (index < lines.length) {
    const current = lines[index]!.match(QUOTE)
    if (!current) break
    body.push(current[1]!)
    index += 1
  }
  const inner = body.join('\n')
  if (depth + 1 >= MAX_QUOTE_DEPTH) {
    return {
      block: {
        kind: 'quote',
        blocks: [{ kind: 'paragraph', children: [{ kind: 'text', value: stripQuoteMarks(inner) }] }],
      },
      nextIndex: index,
    }
  }
  return {
    block: { kind: 'quote', blocks: parseBlocks(inner, depth + 1) },
    nextIndex: index,
  }
}

function parseBlocks(source: string, depth: number): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let segment: string[] = []

  const flushSegment = () => {
    if (!segment.length) return
    const text = segment.join('\n')
    segment = []
    blocks.push(...parseMarkdownSegment(text, depth))
  }

  let index = 0
  while (index < lines.length) {
    const line = lines[index]!

    // Fenced code blocks are passed verbatim into the segment buffer so $$
    // inside code examples never splits into a math block.
    const fence = line.match(FENCE)
    if (fence) {
      const marker = fence[1]!
      segment.push(line)
      index += 1
      while (index < lines.length) {
        const current = lines[index]!
        segment.push(current)
        const closing = current.match(FENCE)
        index += 1
        if (closing && closing[1]![0] === marker[0] && closing[1]!.length >= marker.length && !closing[2]) {
          break
        }
      }
      continue
    }

    // Intercept closed $$...$$ display math blocks before delegating to remark.
    const mathBlock = findClosedMathBlock(lines, index)
    if (mathBlock) {
      flushSegment()
      blocks.push({ kind: 'math', value: mathBlock.value })
      if (mathBlock.trailing) {
        lines[mathBlock.closeLine] = mathBlock.trailing
        index = mathBlock.closeLine
      } else {
        index = mathBlock.closeLine + 1
      }
      continue
    }

    // Guard against deeply nested blockquotes before remark-parse can recurse.
    if (QUOTE.test(line)) {
      flushSegment()
      const { block, nextIndex } = parseQuoteAtDepth(lines, index, depth)
      blocks.push(block)
      index = nextIndex
      continue
    }

    segment.push(line)
    index += 1
  }

  flushSegment()
  return blocks
}

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(source, 0)
}

// The plain text of a parsed answer, used for the copy action and for the
// accessible summary of a code block.
export function inlineText(items: Inline[]): string {
  return items.map(item => {
    // A formula contributes its source: that is what a reader can paste into
    // a paper, and what a screen reader can at least spell out.
    if (item.kind === 'text' || item.kind === 'code' || item.kind === 'math') return item.value
    return inlineText(item.children)
  }).join('')
}
