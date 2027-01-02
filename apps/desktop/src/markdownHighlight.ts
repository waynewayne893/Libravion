// Pure-JS syntax highlighter backed by highlight.js (BSD-3-Clause).
// The original token adapter used lowlight (MIT). The current emitter reads
// highlight.js directly. Both licenses are in licenses/RUNTIME-FRONTEND-LICENSES.txt.
// Produces structured React-safe token nodes instead of HTML strings, so
// provider output never uses dangerouslySetInnerHTML, WASM, or unsafe-eval.

import hljs from 'highlight.js/lib/core'
import type { Emitter } from 'highlight.js'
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

const languages = {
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
}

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

// The first segment is the primary scope, e.g. 'title' in 'title.function'.
function tokenClass(name: string): string | undefined {
  const dot = name.indexOf('.')
  const primary = dot === -1 ? name : name.slice(0, dot)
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

// Project the same scopes directly into inert React tokens. A new emitter
// belongs to each complete parse, including sublanguages. No HTML is built.
// Keep the adapter local: highlight.js 11 exposes Emitter but its grammar
// engine also calls openNode / closeNode. Check both on dependency upgrades.
class TokenEmitter implements Emitter {
  readonly tokens: HighlightToken[] = []
  private readonly scopes: (string | undefined)[] = []

  openNode(name: string) { this.scopes.push(tokenClass(name) ?? this.scopes.at(-1)) }
  closeNode() { this.scopes.pop() }
  startScope(name: string) { this.openNode(name) }
  endScope() { this.closeNode() }
  finalize() {}
  toHTML() { return '' }

  addText(text: string, className = this.scopes.at(-1)) {
    if (!text) return
    const last = this.tokens.at(-1)
    if (last && last.className === className) last.text += text
    else this.tokens.push(className ? { text, className } : { text })
  }

  __addSublanguage(other: Emitter) {
    if (!(other instanceof TokenEmitter)) throw new Error('unexpected syntax emitter')
    for (const token of other.tokens) this.addText(token.text, token.className)
  }
}

const highlighter = hljs.newInstance()
for (const [lang, grammar] of Object.entries(languages)) highlighter.registerLanguage(lang, grammar)
highlighter.configure({ __emitter: TokenEmitter })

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
    const parsed = highlighter.highlight(value, { language: resolved, ignoreIllegals: true })
    if (parsed.errorRaised || !(parsed._emitter instanceof TokenEmitter)) return [{ text: value }]
    const tokens = parsed._emitter.tokens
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
