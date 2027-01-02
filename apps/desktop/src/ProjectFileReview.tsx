import { useState } from 'react'
import type { PickedFile } from './projectContextModel'
import { FILE_EXCERPT_BYTES } from './referenceFormat.ts'

export type FileRange = { first: string; last: string }
type RecordPreview = { lines: [number, number] | null; body: string }

function split(text: string) {
  // The host normalizes CRLF and CR, and counts actual lines only.
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n')
}

/** The host independently reconstructs the same bytes from the reviewed file.
 * No native file content is copied to the record without a positive range. */
export function fileSelection(file: PickedFile, range?: FileRange): RecordPreview | null {
  if (!range) return { lines: null, body: file.text }
  if (!file.content || ![range.first, range.last].every(s => /^[1-9]\d{0,5}$/.test(s))) return null
  const first = Number(range.first), last = Number(range.last)
  const lines = split(file.content)
  if (first > last || last > lines.length || last - first > 1365) return null
  const chosen = lines.slice(first - 1, last)
  if (!chosen.some(line => line.trim())) return null
  const quote = chosen.map(line => '> ' + line).join('\n')
  if (new TextEncoder().encode(quote).length > FILE_EXCERPT_BYTES) return null
  return { lines: [first, last], body: file.text + '\n原文摘录（第 ' + first + '–' + last + ' 行）\n' + quote }
}

export function ProjectFileReview({ file, range, busy, onChange }: {
  file: PickedFile; range: FileRange | undefined; busy: boolean; onChange: (value?: FileRange) => void
}) {
  const [start, setStart] = useState(0)
  const lines = file.content ? split(file.content) : []
  const record = fileSelection(file, range)
  const page = 40
  return (
    <>
      <p>请核对相对路径和指纹。保存后只保留本次记录，后续文件变动需重新选择。原文件不会发送，也不会授予 Agent 访问权限。</p>
      {lines.length > 0 ? (
        <label className="pc-select">
          <input type="checkbox" disabled={busy} checked={!!range}
            onChange={e => onChange(e.target.checked ? { first: '', last: '' } : undefined)} />
          一并保存选定的文本行
        </label>
      ) : <small>本次仅保存引用。非空 UTF-8 文本不超过 256 KiB 时可以选择摘录。</small>}
      {range && (
        <>
          <div className="pc-actions">
            <label>起始行 <input aria-label="起始行" type="number" min={1} max={lines.length} value={range.first}
              disabled={busy} onChange={e => onChange({ ...range, first: e.target.value })} /></label>
            <label>结束行 <input aria-label="结束行" type="number" min={1} max={lines.length} value={range.last}
              disabled={busy} onChange={e => onChange({ ...range, last: e.target.value })} /></label>
            <small>共 {lines.length} 行 · 包含首尾两行</small>
          </div>
          <div className="pc-actions">
            <small>本机原文 · 第 {start + 1}–{Math.min(start + page, lines.length)} 行</small>
            {lines.length > page && <>
              <button tabIndex={0} type="button" disabled={busy || !start}
                onClick={() => setStart(Math.max(0, start - page))}>上一页</button>
              <button tabIndex={0} type="button" disabled={busy || start + page >= lines.length}
                onClick={() => setStart(start + page)}>下一页</button>
              <button tabIndex={0} type="button" disabled={busy || !record?.lines}
                onClick={() => { if (record?.lines) setStart(Math.floor((record.lines[0] - 1) / page) * page) }}>定位摘录</button>
            </>}
          </div>
          <pre key={start} className="pc-preview pc-file-lines" aria-label="本机原文" tabIndex={0}>
            {lines.slice(start, start + page).map((line, i) => (start + i + 1) + ' │ ' + line).join('\n')}
          </pre>
        </>
      )}
      <strong>即将写入项目记录</strong>
      <pre className="pc-preview" aria-label="文件引用预览">{record?.body ?? file.text}</pre>
      {!record && <small role="alert">请选择连续、非空的文本。带引用符号的摘录不能超过 {FILE_EXCERPT_BYTES.toLocaleString('zh-CN')} 字节。</small>}
      <small>请移除含有个人信息或凭据的材料。仅在后续交接中明确勾选并确认后，才会发送这条记录。</small>
    </>
  )
}
