// Structured Git Diff viewer backed by diff2html's pure parser (MIT).
// Never calls diff2html's HTML string generator or dangerouslySetInnerHTML:
// every line is rendered as an escaped React element. Falls back cleanly to
// raw patch lines for headerless snippets.

import { useMemo, useState } from 'react'
import { parse as parseDiff } from 'diff2html'

export type DiffLineKind = 'add' | 'remove' | 'context'

export type ParsedDiffRow = {
  kind: DiffLineKind
  oldNumber?: number | undefined
  newNumber?: number | undefined
  content: string
}

export type ParsedDiffBlock = {
  header: string
  rows: ParsedDiffRow[]
}

export type ParsedDiffFile = {
  fileName: string
  blocks: ParsedDiffBlock[]
}

/**
 * Parse a unified git diff string into structured file/hunk/line objects.
 * Returns an empty array when the snippet does not contain standard diff headers.
 */
export function parseStructuredDiff(patchText: string): ParsedDiffFile[] {
  if (!patchText || !patchText.trim()) return []
  try {
    const parsed = parseDiff(patchText)
    if (!parsed.length) return []
    return parsed
      .filter(file => file.blocks && file.blocks.length > 0)
      .map(file => ({
        fileName: file.newName && file.newName !== '/dev/null' ? file.newName : file.oldName,
        blocks: file.blocks.map(block => ({
          header: block.header,
          rows: block.lines.map(line => {
            const kind: DiffLineKind = line.type === 'insert' ? 'add' : line.type === 'delete' ? 'remove' : 'context'
            return {
              kind,
              oldNumber: line.oldNumber,
              newNumber: line.newNumber,
              content: line.content,
            }
          }),
        })),
      }))
  } catch {
    return []
  }
}

export function pairSideBySide(rows: ParsedDiffRow[]): Array<{ left: ParsedDiffRow | null; right: ParsedDiffRow | null }> {
  const paired: Array<{ left: ParsedDiffRow | null; right: ParsedDiffRow | null }> = []
  let i = 0
  while (i < rows.length) {
    const row = rows[i]!
    if (row.kind === 'context') {
      paired.push({ left: row, right: row })
      i += 1
      continue
    }
    const removals: ParsedDiffRow[] = []
    const additions: ParsedDiffRow[] = []
    while (i < rows.length && rows[i]!.kind === 'remove') {
      removals.push(rows[i]!)
      i += 1
    }
    while (i < rows.length && rows[i]!.kind === 'add') {
      additions.push(rows[i]!)
      i += 1
    }
    const max = Math.max(removals.length, additions.length)
    for (let j = 0; j < max; j += 1) {
      paired.push({ left: removals[j] ?? null, right: additions[j] ?? null })
    }
  }
  return paired
}

export type DiffViewerProps = {
  text: string
  ariaLabel?: string
  preRef?: React.RefObject<HTMLPreElement | null>
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>
}

export function DiffViewer({ text, ariaLabel = '文件差异', preRef, onKeyDown }: DiffViewerProps) {
  const [mode, setMode] = useState<'unified' | 'split'>('unified')
  const files = useMemo(() => parseStructuredDiff(text), [text])

  if (!files.length) {
    return (
      <pre tabIndex={0} ref={preRef} aria-label={ariaLabel} onKeyDown={onKeyDown}>
        {text.split('\n').map((line, i) => (
          <span
            key={i}
            data-kind={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' :
              line.startsWith('@@') ? 'hunk' : undefined}
          >
            {line}{'\n'}
          </span>
        ))}
      </pre>
    )
  }

  return (
    <div className="pg-diff-structured" role="region" aria-label={ariaLabel} onKeyDown={onKeyDown}>
      <div className="pg-diff-toolbar" role="group" aria-label="差异视图模式">
        <button
          tabIndex={0}
          type="button"
          aria-pressed={mode === 'unified'}
          onClick={() => setMode('unified')}
        >
          统一视图
        </button>
        <button
          tabIndex={0}
          type="button"
          aria-pressed={mode === 'split'}
          onClick={() => setMode('split')}
        >
          并排视图
        </button>
      </div>
      <div className="pg-diff-scroll" tabIndex={0}>
        {files.map((file, fileIdx) => (
          <div key={file.fileName + ':' + fileIdx} className="pg-diff-file">
            <div className="pg-diff-filename">{file.fileName}</div>
            {file.blocks.map((block, blockIdx) => (
              <div key={blockIdx} className="pg-diff-hunk">
                <div className="pg-diff-hunk-head" data-kind="hunk">{block.header}</div>
                {mode === 'unified' ? (
                  <table className="pg-diff-table">
                    <tbody>
                      {block.rows.map((row, rowIdx) => (
                        <tr key={rowIdx} data-kind={row.kind}>
                          <td className="pg-diff-num">{row.oldNumber ?? ''}</td>
                          <td className="pg-diff-num">{row.newNumber ?? ''}</td>
                          <td className="pg-diff-code">{row.content}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="pg-diff-table pg-diff-split">
                    <tbody>
                      {pairSideBySide(block.rows).map((pair, rowIdx) => (
                        <tr key={rowIdx}>
                          <td className="pg-diff-num" data-kind={pair.left?.kind}>{pair.left?.oldNumber ?? ''}</td>
                          <td className="pg-diff-code" data-kind={pair.left?.kind}>{pair.left?.content ?? ''}</td>
                          <td className="pg-diff-num" data-kind={pair.right?.kind}>{pair.right?.newNumber ?? ''}</td>
                          <td className="pg-diff-code" data-kind={pair.right?.kind}>{pair.right?.content ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
