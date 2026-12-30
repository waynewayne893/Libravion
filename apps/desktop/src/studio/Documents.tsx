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
  conflict?: boolean
  size?: number
  modified?: number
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
  const view = useRef<EditorView | null>(null)
  const notify = useRef(change)
  notify.current = change
  useEffect(() => {
    const instance = new EditorView({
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
            if (u.docChanged) notify.current(u.state.sliceDoc())
          }),
        ],
      }),
    })
    view.current = instance
    return () => {
      instance.destroy()
      view.current = null
    }
    // The buffer is created once per file. A reload from disk replaces the
    // text below instead of recreating the editor, so the caret and the undo
    // history survive a conflict resolution.
  }, [path])
  useEffect(() => {
    const instance = view.current
    if (!instance || instance.state.doc.toString() === initial) return
    instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: initial } })
  }, [initial])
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
  const [pending, setPending] = useState<{ path: string; root: boolean } | null>(null)
  const [conflict, setConflict] = useState(false)
  const changed = item?.text !== undefined && item.text !== draft
  useEffect(() => {
    dirty(panel.id, changed)
  }, [panel.id, changed, dirty])
  useEffect(
    () => () => {
      dirty(panel.id, false)
    },
    [panel.id, dirty],
  )
  async function load(next: string, root: boolean) {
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
      setConflict(false)
    } catch (e) {
      setNotice(String(e))
    } finally {
      setBusy(false)
    }
  }
  async function read(next: string, root = false) {
    // Unsaved work is never dropped without an explicit answer.
    if (changed) {
      setPending({ path: next, root })
      return
    }
    await load(next, root)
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
      if (result.conflict) {
        // The file changed on disk. The draft stays in the editor.
        setConflict(true)
        setNotice('磁盘文件已变化，未覆盖。草稿仍保留在编辑器中。')
        return
      }
      setItem({ ...result, text: draft })
      setConflict(false)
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
        {item?.size !== undefined && <span>{(item.size / 1024).toFixed(1)} KiB</span>}
      </div>
      {notice && <p role="status">{notice}</p>}
      {pending && (
        <div className="studio-confirm" role="alertdialog" aria-label="确认放弃未保存的修改">
          <span>当前文件有未保存的修改，切换后会丢失这些修改。</span>
          <button
            tabIndex={0}
            onClick={() => {
              const next = pending
              setPending(null)
              void load(next.path, next.root)
            }}
          >
            放弃并切换
          </button>
          <button tabIndex={0} onClick={() => setPending(null)}>
            继续编辑
          </button>
        </div>
      )}
      {conflict && (
        <div className="studio-confirm" role="alertdialog" aria-label="文件已被其他程序修改">
          <span>磁盘上的文件已被其他程序修改，未覆盖。当前草稿仍在编辑器中。</span>
          <button tabIndex={0} disabled={busy} onClick={() => void load(path, false)}>
            载入磁盘版本
          </button>
          <button tabIndex={0} disabled={busy} onClick={() => setConflict(false)}>
            保留草稿
          </button>
        </div>
      )}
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
