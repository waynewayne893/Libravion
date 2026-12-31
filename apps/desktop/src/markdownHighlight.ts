// Pure-JS syntax highlighter backed by lowlight (MIT) and highlight.js (BSD-3-Clause).
// Produces structured React-safe token nodes instead of HTML strings, so
// provider output never uses dangerouslySetInnerHTML, WASM, or unsafe-eval.

import { createLowlight } from 'lowlight'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

export type HighlightToken = {
  text: string
  className?: string
}

const MAX_HIGHLIGHT_CHARS = 65_536
const MAX_CACHE_ENTRIES = 64
// A few long, growing fences can otherwise occupy all entries with
// successive revisions. Bound both short dense tokens and huge comments.
const MAX_CACHED_UNITS = 256 * 1024
const MAX_CACHED_TOKENS = 16 * 1024

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  javascript: 'javascript',
  rs: 'rust',
  rust: 'rust',
  py: 'python',
  python: 'python',
  json: 'json',
  jsonc: 'json',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  bash: 'bash',
  sql: 'sql',
  html: 'xml',
  xml: 'xml',
  svg: 'xml',
  css: 'css',
  scss: 'css',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  md: 'markdown',
  markdown: 'markdown',
  diff: 'diff',
  patch: 'diff',
  go: 'go',
  golang: 'go',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
}

const highlighter = createLowlight({
  bash,
  c,
  cpp,
  css,
  diff,
  go,
  ini,
  javascript,
  json,
  markdown,
  python,
  rust,
  sql,
  typescript,
  xml,
  yaml,
})

const cache = new Map<string, HighlightToken[]>()
let cachedUnits = 0
let cachedTokens = 0

function remember(key: string, tokens: HighlightToken[]) {
  if (tokens.length > MAX_CACHED_TOKENS || key.length > MAX_CACHED_UNITS) return
  while (cache.size >= MAX_CACHE_ENTRIES || cachedUnits + key.length > MAX_CACHED_UNITS ||
    cachedTokens + tokens.length > MAX_CACHED_TOKENS) {
    const oldest = cache.entries().next().value
    if (!oldest) return
    cache.delete(oldest[0])
    cachedUnits -= oldest[0].length
    cachedTokens -= oldest[1].length
  }
  cache.set(key, tokens)
  cachedUnits += key.length
  cachedTokens += tokens.length
}

type HastNode =
  | { type: 'text'; value: string }
  | { type: 'element'; properties?: { className?: string[] | string }; children?: HastNode[] }
  | { type: 'root'; children?: HastNode[] }

function mapHljsClass(rawClass?: string): string | undefined {
  if (!rawClass) return undefined
  const classes = rawClass.split(/\s+/).filter(c => c.startsWith('hljs-'))
  if (!classes.length) return undefined
  const primary = classes[0]!.slice('hljs-'.length)
  switch (primary) {
    case 'keyword':
    case 'selector-tag':
    case 'doctag':
    case 'meta-keyword':
      return 'lr-tok-keyword'
    case 'string':
    case 'regexp':
    case 'template-variable':
    case 'meta-string':
      return 'lr-tok-string'
    case 'comment':
    case 'quote':
      return 'lr-tok-comment'
    case 'number':
    case 'literal':
      return 'lr-tok-number'
    case 'title':
    case 'section':
    case 'name':
    case 'selector-id':
    case 'selector-class':
      return 'lr-tok-title'
    case 'built_in':
    case 'type':
    case 'class':
      return 'lr-tok-type'
    case 'attr':
    case 'attribute':
    case 'variable':
    case 'property':
    case 'selector-attr':
      return 'lr-tok-attr'
    case 'symbol':
    case 'bullet':
    case 'link':
      return 'lr-tok-symbol'
    case 'addition':
      return 'lr-tok-addition'
    case 'deletion':
      return 'lr-tok-deletion'
    case 'meta':
    case 'params':
      return 'lr-tok-meta'
    default:
      return undefined
  }
}

function flatten(node: HastNode, inheritedClass: string | undefined, out: HighlightToken[]) {
  if (node.type === 'text') {
    if (!node.value) return
    const last = out.at(-1)
    if (last && last.className === inheritedClass) {
      last.text += node.value
    } else if (inheritedClass) {
      out.push({ text: node.value, className: inheritedClass })
    } else {
      out.push({ text: node.value })
    }
    return
  }
  let nextClass = inheritedClass
  if (node.type === 'element' && node.properties?.className) {
    const raw = Array.isArray(node.properties.className)
      ? node.properties.className.join(' ')
      : String(node.properties.className)
    nextClass = mapHljsClass(raw) ?? inheritedClass
  }
  if (node.children) {
    for (const child of node.children) {
      flatten(child, nextClass, out)
    }
  }
}

export function resolveHighlightLanguage(lang: string): string | null {
  const key = lang.trim().toLowerCase()
  if (!key) return null
  return LANGUAGE_ALIASES[key] ?? null
}

/**
 * Tokenize source code into safe React-renderable token spans.
 * Falls back to a single plain-text token for unknown languages, oversized
 * inputs, or any unexpected highlighter error.
 */
export function highlightCode(lang: string, value: string): HighlightToken[] {
  if (!value) return []
  const resolved = resolveHighlightLanguage(lang)
  if (!resolved || value.length > MAX_HIGHLIGHT_CHARS) {
    return [{ text: value }]
  }
  const cacheKey = resolved + '\0' + value
  const cached = cache.get(cacheKey)
  if (cached) return cached
  try {
    const tree = highlighter.highlight(resolved, value) as HastNode
    const tokens: HighlightToken[] = []
    flatten(tree, undefined, tokens)
    const result = tokens.length ? tokens : [{ text: value }]
    remember(cacheKey, result)
    return result
  } catch {
    return [{ text: value }]
  }
}

export function supportedHighlightLanguages(): string[] {
  return [...new Set(Object.values(LANGUAGE_ALIASES))].sort()
}
