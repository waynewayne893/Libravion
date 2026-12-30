import { useEffect, useState } from 'react'
import Papa from 'papaparse'
import { unzipSync, strFromU8 } from 'fflate'
import type { Launch, Panel, Reference } from './model'
import { ATTACHMENT_EXCERPT } from '../referenceFormat.ts'

type Preview = { text: string; rows?: string[][]; image?: string; note?: string }
// One reference stays inside the draft budget of the conversation.
export const REFERENCE_LIMIT = ATTACHMENT_EXCERPT
const xml = (data: Uint8Array) => {
  const doc = new DOMParser().parseFromString(strFromU8(data), 'application/xml')
  if (doc.querySelector('parsererror') || doc.doctype) throw Error('无法解析文档')
  return doc
}
function office(bytes: Uint8Array, word: boolean): Preview {
  let budget = 12 * 1024 * 1024
  const parts = unzipSync(bytes, {
    filter: (f) => {
      if (!['word/document.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml'].includes(f.name))
        return false
      budget -= f.originalSize
      if (budget < 0 || f.originalSize > 300 * f.size) throw Error('文档解压后过大')
      return true
    },
  })
  const data = parts[word ? 'word/document.xml' : 'xl/worksheets/sheet1.xml']
  if (!data) throw Error('无法读取此文档的正文或首张工作表')
  const doc = xml(data)
  if (word)
    return {
      text: Array.from(doc.getElementsByTagNameNS('*', 'p'), (p) => p.textContent).join('\n'),
      note: 'Word 正文摘录',
    }
  const shared = parts['xl/sharedStrings.xml']
  const strings = shared
    ? Array.from(xml(shared).getElementsByTagNameNS('*', 'si'), (e) => e.textContent ?? '')
    : []
  const rows = Array.from(doc.getElementsByTagNameNS('*', 'row'))
    .slice(0, 200)
    .map((row) => {
      const fields: string[] = []
      for (const cell of row.getElementsByTagNameNS('*', 'c')) {
        const letters = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0]
        const i = letters
          ? Array.from(letters).reduce((n, a) => 26 * n + a.charCodeAt(0) - 64, 0) - 1
          : fields.length
        if (i >= 40) continue
        const value = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent ?? ''
        while (fields.length < i) fields.push('')
        const t = cell.getAttribute('t')
        fields[i] =
          t === 's' && value
            ? (strings[Number(value)] ?? '')
            : t === 'inlineStr'
              ? (cell.textContent ?? '')
              : value
      }
      return fields
    })
  return {
    rows,
    text: rows.map((r) => r.join('\t')).join('\n'),
    note: '工作表 1 · 前 200 行、40 列，使用存储值，未计算公式或转换日期',
  }
}
export async function preview(file: File): Promise<Preview> {
  if (file.size > 10 * 1024 * 1024) throw Error('单个文件上限为 10 MiB')
  if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
    const bitmap = await createImageBitmap(file)
    try {
      if (bitmap.width * bitmap.height > 16000000) throw Error('请缩小图片后重试')
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext('2d')
      if (!context) throw Error('无法读取图片')
      context.drawImage(bitmap, 0, 0)
      return {
        text: '',
        image: canvas.toDataURL('image/png'),
        note: '本地预览仅保留图片像素。',
      }
    } finally {
      bitmap.close()
    }
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.(docx|xlsx)$/i.test(file.name)) return office(bytes, /\.docx$/i.test(file.name))
  if (/\.pdf$/i.test(file.name)) {
    const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
    pdf.GlobalWorkerOptions.workerSrc = (
      await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    ).default
    const task = pdf.getDocument({ data: bytes, useWasm: false })
    try {
      const doc = await task.promise
      const pages = []
      for (let i = 1; i <= Math.min(doc.numPages, 20); i++) {
        const page = await doc.getPage(i)
        pages.push(
          (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' '),
        )
      }
      return { text: pages.join('\n\n'), note: 'PDF 文本层 · ' + pages.length + ' / ' + doc.numPages + ' 页' }
    } finally {
      await task.destroy()
    }
  }
  if (bytes.includes(0)) throw Error('此二进制格式暂不支持，请选择 UTF-8、PDF、DOCX 或 XLSX')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/\.csv$/i.test(file.name)) {
    const rows = Papa.parse<string[]>(text, { preview: 200 }).data.map((r) => r.slice(0, 40))
    return { text: rows.map((r) => r.join('\t')).join('\n'), rows, note: 'CSV · 前 200 行、40 列' }
  }
  return { text }
}
export function Attachments({
  panel,
  reference,
  launch,
  onReferenced,
}: {
  panel: Panel
  reference: Reference
  launch?: (label: string, options: Launch) => void
  /** Reports a file whose content reached the draft. */
  onReferenced?: (name: string) => void
}) {
  const files = panel.files ?? []
  const [index, setIndex] = useState(0)
  const [view, setView] = useState<Preview>()
  const file = files[index]
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let stale = false
    setView(undefined)
    setError('')
    if (file)
      void preview(file).then(
        (v) => {
          if (!stale) setView(v)
        },
        (e) => {
          if (!stale) setError(String(e))
        },
      )
    return () => {
      stale = true
    }
  }, [file, attempt])
  const name = (f: File) => f.webkitRelativePath || f.name
  return (
    <div className="studio-page">
      <div className="studio-row">
        <select
          aria-label="选择附件"
          value={index}
          onChange={(e) => {
            setView(undefined)
            setIndex(Number(e.target.value))
          }}
        >
          {files.map((f, i) => (
            <option key={i} value={i}>
              {name(f)}
            </option>
          ))}
        </select>
        {file && <span>{(file.size / 1024).toFixed(1)} KiB</span>}
        {files.length > 1 && (
          <button tabIndex={0} onClick={() => reference('目录清单', files.map(name).join('\n'))}>
            引用清单
          </button>
        )}
      </div>
      {error && (
        <div className="studio-row">
          <p role="alert">{error}</p>
          <button tabIndex={0} onClick={() => setAttempt((n) => n + 1)}>
            重试预览
          </button>
        </div>
      )}
      {file && view && (
        <>
          <p>{view.note}</p>
          {view.image ? (
            <>
              <img className="studio-picture" src={view.image} alt={file.name} />
              {launch && (
                <button
                  tabIndex={0}
                  onClick={() =>
                    launch('Codex · 附图', {
                      tool: 'codex',
                      project: panel.project,
                      image: view.image!.split(',')[1]!,
                    })
                  }
                >
                  在 Codex CLI 中附图
                </button>
              )}
            </>
          ) : (
            <>
              <button
                tabIndex={0}
                disabled={!view.text.trim()}
                onClick={() => {
                  reference(name(file), view.text.slice(0, REFERENCE_LIMIT))
                  onReferenced?.(name(file))
                }}
                title={`最多引用 ${REFERENCE_LIMIT} 字，剩余内容请分段引用`}
              >
                引用{view.text.length > REFERENCE_LIMIT ? `前 ${REFERENCE_LIMIT.toLocaleString('zh-CN')} 字` : '正文'}
              </button>
              {view.rows ? (
                <table>
                  <tbody>
                    {view.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td key={j}>{c}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <pre>
                  {view.text.slice(0, 50000)}
                  {view.text.length > 50000 ? '…' : ''}
                </pre>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
