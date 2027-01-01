// A small, safe Markdown reader for the conversation surface.
//
// The renderer only ever produces React elements, never HTML, so a provider
// answer cannot inject markup. Links are limited to http and https. The
// parser is streaming safe: an answer that is still arriving is parsed with
// the same rules, and an unterminated fence becomes a code block.
//
// No dependency is added: the product ships no Markdown library today and
// this keeps the supply chain and the bundle small.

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

const SAFE_LINK = /^https?:\/\//i

function isSafeHref(href: string): boolean {
  return SAFE_LINK.test(href.trim())
}

// --------------------------------------------------------------- inline

// Only ASCII punctuation can be escaped (CommonMark). A backslash before
// anything else stays in the text: a formula such as \hat{x} has to arrive
// as it was written, not lose its command to the escape.
function isAsciiPunctuation(char: string) {
  const code = char.charCodeAt(0)
  return (code >= 0x21 && code <= 0x2f) || (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) || (code >= 0x7b && code <= 0x7e)
}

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

function findClose(text: string, marker: string, from: number): number {
  const index = text.indexOf(marker, from)
  return index
}

export function parseInline(text: string): Inline[] {
  // Copy contiguous prose once. A per-call matcher keeps nested emphasis
  // and link labels independent from their parent's position.
  const marker = /[\\$`\[*_~]/g
  const items: Inline[] = []
  let buffer = ''
  let index = 0
  const flush = () => {
    pushText(items, buffer)
    buffer = ''
  }
  while (index < text.length) {
    const char = text[index]!
    if (char === '\\' && index + 1 < text.length) {
      const next = text[index + 1]!
      if (isAsciiPunctuation(next)) {
        buffer += next
        index += 2
        continue
      }
      buffer += char
      index += 1
      continue
    }
    if (char === '$') {
      if (text.startsWith('$$', index)) {
        const close = findUnescapedDoubleDollar(text, index + 2)
        const newline = text.indexOf('\n', index + 2)
        if (close > index + 2 && (newline === -1 || close < newline)) {
          const inner = text.slice(index + 2, close).trim()
          if (inner) {
            flush()
            items.push({ kind: 'math', value: inner })
            index = close + 2
            continue
          }
        }
        buffer += '$$'
        index += 2
        continue
      }
      // Reject currency prefixes like US$10, HK$20, or trailing digits like 10$.
      const previous = index > 0 ? text[index - 1]! : ''
      if (!/[A-Za-z0-9]/.test(previous)) {
        const close = findInlineMathClose(text, index + 1)
        if (close > index) {
          flush()
          items.push({ kind: 'math', value: text.slice(index + 1, close) })
          index = close + 1
          continue
        }
      }
      buffer += char
      index += 1
      continue
    }
    if (char === '`') {
      const close = findClose(text, '`', index + 1)
      if (close > index) {
        flush()
        items.push({ kind: 'code', value: text.slice(index + 1, close) })
        index = close + 1
        continue
      }
    }
    if (char === '[') {
      const labelEnd = text.indexOf(']', index + 1)
      if (labelEnd > index && text[labelEnd + 1] === '(') {
        const hrefEnd = text.indexOf(')', labelEnd + 2)
        if (hrefEnd > labelEnd) {
          const label = text.slice(index + 1, labelEnd)
          const href = text.slice(labelEnd + 2, hrefEnd).trim().split(/\s+/)[0] ?? ''
          if (isSafeHref(href)) {
            flush()
            items.push({ kind: 'link', href: href.trim(), children: parseInline(label) })
            index = hrefEnd + 1
            continue
          }
        }
      }
    }
    if (text.startsWith('**', index) || text.startsWith('__', index)) {
      const marker = text.slice(index, index + 2)
      const close = findClose(text, marker, index + 2)
      if (close > index) {
        flush()
        items.push({ kind: 'strong', children: parseInline(text.slice(index + 2, close)) })
        index = close + 2
        continue
      }
    }
    if (text.startsWith('~~', index)) {
      const close = findClose(text, '~~', index + 2)
      if (close > index) {
        flush()
        items.push({ kind: 'strike', children: parseInline(text.slice(index + 2, close)) })
        index = close + 2
        continue
      }
    }
    if (char === '*' || char === '_') {
      const next = text[index + 1]
      const previous = index > 0 ? (text[index - 1] ?? '') : ''
      // An underscore inside a word stays part of the word.
      const insideWord = char === '_' && /[A-Za-z0-9]/.test(previous)
      if (!insideWord && next && next !== ' ') {
        const close = findClose(text, char, index + 1)
        const beforeClose = close > index ? text[close - 1] : ''
        if (close > index && beforeClose && beforeClose !== ' ') {
          flush()
          items.push({ kind: 'em', children: parseInline(text.slice(index + 1, close)) })
          index = close + 1
          continue
        }
      }
    }
    marker.lastIndex = index + 1
    const end = marker.exec(text)?.index ?? text.length
    buffer += text.slice(index, end)
    index = end
  }
  flush()
  return items
}

// ---------------------------------------------------------------- blocks

const MATH_FENCE = /^\s*\$\$(.*)$/
const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/
const HEADING = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^\s*([-*_])\s*(?:\1\s*){2,}$/
const QUOTE = /^\s*>\s?(.*)$/
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const TASK_ITEM = /^(\s*)([-*+]|\d+[.)])\s+\[([ xX])\]\s*(.*)$/
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

function splitRow(line: string): string[] {
  return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(cell => cell.trim())
}

function isTableRow(line: string): boolean {
  return line.includes('|') && splitRow(line).length > 1
}

function alignOf(cell: string): 'left' | 'center' | 'right' {
  const value = cell.trim()
  const left = value.startsWith(':')
  const right = value.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  return 'left'
}

function normalizeLines(source: string) {
  return source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source
}

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(normalizeLines(source), 0)
}

type Checkpoint = { line: number; count: number }
export type MarkdownCursor = {
  source: string
  sealed: number
  offset: number
}
export type MarkdownCache = MarkdownCursor & { blocks: Block[]; reused: number }

function parseTailSource(source: string, offset: number): string {
  const tail = source.slice(offset)
  // JSC and V8 can keep the entire old input alive behind a rendered
  // substring from each append. Give short tails their own backing text.
  // A string round trip preserves UTF-16, even across a split surrogate.
  // Bound the copy cost for long unfinished fences and rewrites.
  if (!tail.length || tail.length >= offset || tail.length > 8 * 1024) return tail
  return JSON.parse(JSON.stringify(tail)) as string
}

// Keep only the last committed parse for one live answer. The parser itself
// certifies a boundary. A blank line consumed inside a code fence never
// reaches the outer loop, and a trailing newline alone is still ambiguous.
export function markdownTail(input: string, previous?: MarkdownCursor) {
  const source = normalizeLines(input)
  const prior = previous && source.startsWith(previous.source) ? previous : undefined
  const reused = prior?.sealed ?? 0
  let offset = prior?.offset ?? 0
  const cut = { line: 0, count: 0 }
  const suffix = parseBlocks(parseTailSource(source, offset), 0, cut)
  for (let i = 0; i < cut.line; i++) offset = source.indexOf('\n', offset) + 1
  return { cursor: { source, sealed: reused + cut.count, offset }, reused, suffix }
}

// Non-visual callers can retain the parsed blocks. A view that has already
// created its React nodes needs just the cursor and the next suffix.
export function extendMarkdown(input: string, previous?: MarkdownCache): MarkdownCache {
  const { cursor, reused, suffix } = markdownTail(input, previous)
  const blocks = previous && reused ? previous.blocks.slice(0, reused).concat(suffix) : suffix
  return { ...cursor, blocks, reused }
}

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

function parseBlocks(source: string, depth: number, cut?: Checkpoint): Block[] {
  const lines = source.split('\n')
  const blocks: Block[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    if (!line.trim()) {
      index += 1
      if (cut && index < lines.length) {
        cut.line = index
        cut.count = blocks.length
      }
      continue
    }
    const mathBlock = findClosedMathBlock(lines, index)
    if (mathBlock) {
      blocks.push({ kind: 'math', value: mathBlock.value })
      if (mathBlock.trailing) {
        lines[mathBlock.closeLine] = mathBlock.trailing
        index = mathBlock.closeLine
      } else {
        index = mathBlock.closeLine + 1
      }
      continue
    }
    const fence = line.match(FENCE)
    if (fence) {
      const marker = fence[1]!
      const lang = (fence[2] ?? '').toLowerCase()
      const body: string[] = []
      index += 1
      while (index < lines.length) {
        const current = lines[index]!
        const closing = current.match(FENCE)
        if (closing && closing[1]![0] === marker[0] && closing[1]!.length >= marker.length && !closing[2]) {
          index += 1
          break
        }
        body.push(current)
        index += 1
      }
      blocks.push({ kind: 'code', lang, value: body.join('\n') })
      continue
    }
    const heading = line.match(HEADING)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]!.length, children: parseInline(heading[2]!) })
      index += 1
      continue
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' })
      index += 1
      continue
    }
    const quote = line.match(QUOTE)
    if (quote) {
      const body: string[] = []
      while (index < lines.length) {
        const current = lines[index]!.match(QUOTE)
        if (!current) break
        body.push(current[1]!)
        index += 1
      }
      const inner = body.join('\n')
      blocks.push({
        kind: 'quote',
        blocks: depth + 1 >= MAX_QUOTE_DEPTH
          ? [{ kind: 'paragraph', children: [{ kind: 'text', value: stripQuoteMarks(inner) }] }]
          : parseBlocks(inner, depth + 1),
      })
      continue
    }
    if (isTableRow(line) && index + 1 < lines.length && TABLE_SEPARATOR.test(lines[index + 1]!)) {
      const header = splitRow(line).map(cell => parseInline(cell))
      const align = splitRow(lines[index + 1]!).map(alignOf)
      index += 2
      const rows: Inline[][][] = []
      while (index < lines.length && isTableRow(lines[index]!)) {
        rows.push(splitRow(lines[index]!).map(cell => parseInline(cell)))
        index += 1
      }
      blocks.push({ kind: 'table', header, rows, align })
      continue
    }
    const listMatch = line.match(LIST_ITEM)
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]!)
      const items: ListItem[] = []
      while (index < lines.length) {
        const current = lines[index]!
        const task = current.match(TASK_ITEM)
        const plain = current.match(LIST_ITEM)
        if (!plain) break
        const taskChecked = task ? task[3]!.toLowerCase() === 'x' : null
        const content = task ? task[4]! : plain[3]!
        const parts = [content]
        index += 1
        // A continuation line belongs to the item above it.
        while (index < lines.length) {
          const next = lines[index]!
          if (!next.trim() || LIST_ITEM.test(next) || TASK_ITEM.test(next) || findClosedMathBlock(lines, index) !== null) break
          parts.push(next.trim())
          index += 1
        }
        items.push({ checked: taskChecked, children: parseInline(parts.join('\n')) })
      }
      blocks.push({ kind: 'list', ordered, items })
      continue
    }
    const paragraph: string[] = []
    while (index < lines.length && lines[index]!.trim()) {
      const current = lines[index]!
      const startsTable = isTableRow(current) && index + 1 < lines.length && TABLE_SEPARATOR.test(lines[index + 1]!)
      if (HEADING.test(current) || FENCE.test(current) || RULE.test(current) || LIST_ITEM.test(current) || QUOTE.test(current) || startsTable || findClosedMathBlock(lines, index) !== null) break
      paragraph.push(current)
      index += 1
    }
    if (paragraph.length) blocks.push({ kind: 'paragraph', children: parseInline(paragraph.join('\n')) })
    else index += 1
  }
  return blocks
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
