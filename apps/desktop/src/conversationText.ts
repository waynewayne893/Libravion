// Render only answer text. Leave the host ledger untouched, including any
// control markup a provider accidentally put in its answer.
const marker = /<\s*(\/?)\s*(system[-_]reminder|analysis|think|tool_call|tool_result|internal)(?=[\s/>])[^>]*>/gi
const partialMarker = /^<\s*\/?\s*([a-z_-]*)$/i
const names = ['system-reminder', 'system_reminder', 'analysis', 'think', 'tool_call', 'tool_result', 'internal']

export function conversationText(value: string, streaming = false): string {
  // Both whole and partial control markers start with '<'. Only a line
  // containing a JSON object can be a transport envelope.
  if (!value.includes('<') && !value.includes('{')) return value
  const open: string[] = []
  let visible = ''
  let offset = 0
  for (const match of value.matchAll(marker)) {
    if (!open.length) visible += value.slice(offset, match.index)
    const name = match[2]!.toLowerCase()
    if (match[1]) {
      if (open.at(-1) === name) open.pop()
    } else if (!match[0].endsWith('/>')) open.push(name)
    offset = match.index + match[0].length
  }
  if (!open.length) visible += value.slice(offset)
  const tail = visible.lastIndexOf('<')
  if (tail >= 0) {
    const fragment = visible.slice(tail)
    const pending = fragment.match(partialMarker)?.[1]?.toLowerCase()
    if ((streaming && pending !== undefined && names.some(name => name.startsWith(pending))) ||
        /^<\s*\/?\s*(system[-_]reminder|analysis|think|tool_call|tool_result|internal)\b[^>]*$/i.test(fragment)) {
      visible = visible.slice(0, tail)
    }
  }
  // Whole transport envelopes are not assistant prose. Do not interpret or
  // render the contents, and keep ordinary JSON in a user's code block intact.
  return visible.replace(/^[ \t]*\{[ \t]*"jsonrpc"\s*:\s*"2\.0"[^\n]*/gm, '')
}
