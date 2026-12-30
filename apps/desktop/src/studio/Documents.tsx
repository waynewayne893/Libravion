import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { javascript } from '@codemirror/lang-javascript'
import { DiffViewer } from '../components/DiffViewer'
import type { Panel, Reference } from './model'

type Reply = {
  entries?: { name: string; folder: boolean }[]
  full?: boolean
  bound: number
  digest?: string
  text?: string
  backup?: string
}
function Editor({
  path,
  initial,
  change,
}: {
  path: string
  initial: string
  change: (text: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          lineNumbers(),
          history(),
          highlightActiveLine(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          /\.[jt]sx?$/.test(path) ? javascript({ typescript: /\.tsx?$/.test(path), jsx: true }) : [],
          EditorState.lineSeparator.of(initial.includes('\r\n') ? '\r\n' : '\n'),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) change(u.state.sliceDoc())
          }),
        ],
      }),
    })
    return () => view.destroy()
  }, [path, initial, change])
  return <div className="studio-editor" ref={host} />
}
export function Documents({
  panel,
  reference,
  dirty,
}: {
  panel: Panel
  reference: Reference
  dirty: (id: number, active: boolean) => void
}) {
  const [path, setPath] = useState('')
  const [item, setItem] = useState<Reply>()
  const [draft, setDraft] = useState('')
  const [filter, setFilter] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const changed = item?.text !== undefined && item.text !== draft
  useEffect(() => dirty(panel.id, changed || busy), [panel.id, changed, busy, dirty])
  async function read(next: string, root = false) {
    if (changed && !confirm('放弃未保存的编辑？')) return
    setBusy(true)
    try {
      const result = await invoke<Reply>('document_request', {
        project: panel.project,
        path: next,
        bound: root ? null : item?.bound,
      })
      setItem(result)
      setDraft(result.text ?? '')
      setFilter('')
      setPath(next)
      setNotice('')
    } catch (e) {
      setNotice(String(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (panel.project) void read('', true)
  }, [panel.project])
  async function save() {
    setBusy(true)
    try {
      const result = await invoke<Reply>('document_request', {
        project: panel.project,
        path,
        bound: item?.bound,
        original: item?.digest,
        content: draft,
      })
      setItem({ ...result, text: draft })
      setNotice('已保存，备份位于 ' + result.backup)
    } catch (e) {
      setNotice(String(e))
    } finally {
      setBusy(false)
    }
  }
  if (!panel.project) return <p>请先从左侧打开已绑定目录的项目，再新建文件标签页。</p>
  return (
    <div className="studio-page studio-files">
      <div className="studio-row">
        <button
          tabIndex={0}
          disabled={!path || busy}
          onClick={() => void read(path.split('/').slice(0, -1).join('/'))}
        >
          上一级
        </button>
        <button tabIndex={0} disabled={busy} onClick={() => void read(path)}>
          刷新
        </button>
        <strong>{path || '项目目录'}</strong>
      </div>
      {notice && <p role="status">{notice}</p>}
      {item?.entries && (
        <>
          <input
            placeholder="筛选当前目录"
            aria-label="筛选文件"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {item.entries
            .filter((entry) => entry.name.toLowerCase().includes(filter.toLowerCase()))
            .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
            .map((entry) => (
              <button
                tabIndex={0}
                key={entry.name}
                disabled={busy}
                onClick={() => void read([path, entry.name].filter(Boolean).join('/'))}
              >
                {entry.folder ? '▸ ' : ''}
                {entry.name}
              </button>
            ))}
          {!item.full && <p>仅显示部分文件</p>}
        </>
      )}
      {item?.text !== undefined && (
        <>
          <div className="studio-row">
            <button tabIndex={0} disabled={busy || !changed} onClick={() => void save()}>
              保存并备份
            </button>
            <button tabIndex={0} disabled={busy} onClick={() => reference(path, draft)}>
              引用到对话
            </button>
          </div>
          <fieldset disabled={busy} inert={busy}>
            <Editor path={path} initial={item.text} change={setDraft} />
          </fieldset>
          {/\.(diff|patch)$/.test(path) && <DiffViewer text={draft} />}
        </>
      )}
    </div>
  )
}
