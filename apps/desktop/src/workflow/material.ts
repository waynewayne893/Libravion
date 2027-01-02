import { conversationText } from '../conversationText.ts'
import type { Citation, FileReference, Flow, HandoffMaterial, HandoffSelection, NodeSpec } from './contract.ts'

const maxBytes = 16 * 1024 * 1024
const sha = /^[a-f0-9]{64}$/
// Browsers expose textarea offsets in UTF-16 with every CRLF or CR shown
// as one LF. Apply those offsets to the source, never to a second matching
// occurrence or to a string that may have changed since the user selected it.
function sourceSlice(source: string, start: number, end: number) {
  for (const pair of source.matchAll(/\r\n/g)) {
    if (pair.index >= end) break
    if (pair.index < start) start++
    end++
  }
  const part = source.slice(start,end)
  return /[\uD800-\uDFFF]/u.test(part) ? '' : part
}

type TextRange = Pick<HTMLTextAreaElement, 'value' | 'selectionStart' | 'selectionEnd'>

export function selectedText(source: string, field: TextRange) {
  const { value, selectionStart:start, selectionEnd:end } = field
  if (start < 0 || end <= start || end > value.length || value !== source.replace(/\r\n?/g,'\n')) return ''
  return sourceSlice(source,start,end)
}

// For text typed or pasted into an excerpt field, recover line endings
// only for a unique match. Subsequent validation still requires verbatim text.
export function originalLines(source: string, value: string) {
  if (!value.includes('\n') || !source.includes('\r') || source.includes(value)) return value
  const shown = source.replace(/\r\n?/g,'\n')
  const start = shown.indexOf(value)
  if (start < 0 || start !== shown.lastIndexOf(value)) return value
  return sourceSlice(source,start,start + value.length) || value
}

function clean(text: string, limit: number) {
  return typeof text === 'string' && !!text.trim() && [...text].length <= limit && conversationText(text) === text &&
    !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/u.test(text)
}
function validFile(name: string, bytes: number) {
  return clean(name, 120) && name === name.trim() && !name.startsWith('.') && !name.endsWith('.') &&
    /^[\p{L}\p{N} ._()-]+$/u.test(name) && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= maxBytes
}

function validReferences(files: readonly FileReference[]) {
  return Array.isArray(files) && files.length <= 4 && files.every(f => f &&
      Object.keys(f).every(k => ['name','bytes','sha256','excerpt'].includes(k)) &&
      validFile(f.name, f.bytes) && typeof f.sha256 === 'string' && sha.test(f.sha256) &&
      (f.excerpt === undefined || clean(f.excerpt, 1000) && new TextEncoder().encode(f.excerpt).length <= f.bytes)) &&
    new Set(files.map(f => f.name.toLowerCase())).size === files.length
}

export function validLocalFiles(files: readonly FileReference[]) {
  return validReferences(files) && files.length > 0 && files.every(f => !('excerpt' in f))
}

export function validMaterial(m: HandoffMaterial, source?: string) {
  return !!m && Object.keys(m).every(k => ['files', 'diff', 'acceptance'].includes(k)) &&
    clean(m.acceptance, 1000) && m.acceptance === m.acceptance.trim() &&
    (m.diff === undefined || clean(m.diff, 4000) && /^(?:@@ |diff --git )/m.test(m.diff) &&
      (source === undefined || source.includes(m.diff))) &&
    validReferences(m.files)
}

// Historical entries keep the text selected at the time, even when a
// later attempt supersedes it. Current selections must match active parents.
export function validCitations(items: readonly Citation[]) {
  return Array.isArray(items) && items.length > 0 && items.length <= 5 &&
    items.every(item => item && Object.keys(item).length === 3 &&
      typeof item.sourceId === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(item.sourceId) &&
      Number.isSafeInteger(item.sourceAttempt) && item.sourceAttempt >= 1 && item.sourceAttempt <= 4 &&
      clean(item.excerpt,1000) && item.excerpt === item.excerpt.trim()) &&
    new Set(items.map(item => item.sourceId)).size === items.length &&
    items.reduce((n,item) => n + [...item.excerpt].length,0) <= 4000
}

export function citationsMatch(flow: Flow, step: NodeSpec, items: readonly Citation[]) {
  return step.kind === 'human' && validCitations(items) && items.every(item => {
    const parent = flow.nodes.find(n => n.id === item.sourceId)
    return step.dependsOn.includes(item.sourceId) &&
      flow.definition.nodes.some(n => n.id === item.sourceId && n.kind === 'agent') &&
      parent?.attempt === item.sourceAttempt &&
      (['stopping','stopped'].includes(flow.state) ||
        parent.state === 'done' && parent.result.includes(item.excerpt))
  })
}

export function validSelection(item: HandoffSelection) {
  return !!item && Object.keys(item).length === 3 && typeof item.sourceId === 'string' &&
    /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(item.sourceId) && Number.isSafeInteger(item.sourceAttempt) &&
    item.sourceAttempt > 0 && item.sourceAttempt <= 4 && validMaterial(item.material)
}

// The user chooses a file in the system picker. Never retain a path, send
// bytes to the host, or include full text in the serializable reference.
export async function inspectFile(file: File, allowExcerpt = true) {
  if (!validFile(file.name, file.size)) throw new Error('invalid file')
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength !== file.size) throw new Error('file changed')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const sha256 = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
  const reference: FileReference = { name: file.name, bytes: file.size, sha256 }
  let preview = ''
  if (allowExcerpt && file.size <= 128 * 1024) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (clean(text, 128 * 1024)) preview = text
    } catch { /* Non-text files may be referenced, never excerpted. */ }
  }
  return { reference, preview }
}

export type FileCheck = 'matched' | 'missing' | 'ambiguous' | 'different' | 'unreadable'

// A batch is scoped to one selected handoff (at most four references).
// Compare one file at a time. Only a unique exact name and matching size
// allow a read. Never retain the candidate text or pass a file to the host.
export async function verifyFiles(expected: readonly FileReference[], selected: readonly File[],
  current: () => boolean = () => true): Promise<FileCheck[] | undefined> {
  const results: FileCheck[] = []
  for (const reference of expected) {
    if (!current()) return
    const matches = selected.filter(file => file.name === reference.name)
    if (matches.length === 0) results.push('missing')
    else if (matches.length > 1) results.push('ambiguous')
    else {
      try {
        results.push(await verifyFile(matches[0]!, reference) ? 'matched' : 'different')
      } catch {
        results.push('unreadable')
      }
    }
  }
  return current() ? results : undefined
}

export async function verifyFile(file: File, expected: FileReference) {
  if (file.name !== expected.name || file.size !== expected.bytes) return false
  const { reference, preview } = await inspectFile(file, expected.excerpt !== undefined)
  return reference.name === expected.name && reference.bytes === expected.bytes &&
    reference.sha256 === expected.sha256 && (expected.excerpt === undefined || preview.includes(expected.excerpt))
}
