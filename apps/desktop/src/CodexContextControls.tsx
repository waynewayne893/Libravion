import { useRef, useState, type ChangeEvent } from 'react'
import { FilePlus, Link2 } from 'lucide-react'
import { appendCodexContext, projectFileReference, readSelectedText } from './composerContext'

export function CodexContextControls({ draft, sessionTitle, projectName, disabled, onDraftChange }: {
  draft: string
  sessionTitle: string
  projectName: string | null
  disabled: boolean
  onDraftChange: (draft: string) => void
}) {
  const [preview, setPreview] = useState<{ name: string; text: string } | null>(null)
  const [reference, setReference] = useState<string | null>(null)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    if (disabled) return
    const target = event.currentTarget
    const file = target.files?.[0]
    target.value = ''
    if (!file) return
    const id = ++sequence.current
    setPreview(null)
    setReference(null)
    setError('')
    try {
      const result = await readSelectedText(file)
      if (sequence.current === id) setPreview(result)
    } catch (e) {
      if (sequence.current === id) setError(e instanceof Error ? e.message : '无法读取文件。')
    }
  }

  function cancel() {
    ++sequence.current
    setError('')
    setPreview(null)
    setReference(null)
  }

  function insert() {
    if (disabled) return
    try {
      if (preview) onDraftChange(appendCodexContext(draft, { kind: 'text', ...preview }))
      else if (projectName && reference !== null) {
        onDraftChange(appendCodexContext(draft, { kind:'reference', path:projectFileReference(reference) }))
      } else return
      cancel()
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法加入草稿。')
    }
  }

  return (
    <fieldset className="alpha2-context-control" disabled={disabled}>
      <legend className="sr-only">Codex 消息引用</legend>
      <div className="alpha2-context-actions">
        <button tabIndex={0} type="button" className="control-chip alpha2-context-file" disabled={disabled}
          onClick={() => fileInput.current?.click()}>
          <FilePlus size={14} aria-hidden="true" />
          导入文件文本
        </button>
        <input ref={fileInput} hidden type="file" disabled={disabled}
          accept=".txt,.md,.csv,.json,.yaml,.yml,.log" onChange={readFile} />
        {projectName && <button tabIndex={0} type="button" className="control-chip" onClick={() => {
          cancel()
          setReference('')
        }}><Link2 size={14} aria-hidden="true" />引用项目路径</button>}
      </div>
      {(preview || reference !== null) && <div className="alpha2-context-preview">
        <strong>接收方：Codex · {sessionTitle}</strong>
        {preview ? <>
          <small>{preview.name} · 加入草稿不会发送；点击发送后，文本将随消息发送并保存在对话记录。</small>
          <pre>{preview.text}</pre>
        </> : <>
          <small>{projectName} · 只加入相对路径，不会打开或发送文件内容。</small>
          <input aria-label="项目相对路径" placeholder="例如 docs/notes.md" maxLength={512}
            value={reference ?? ''} onChange={event => setReference(event.target.value)} />
        </>}
        <div className="alpha2-context-actions">
          <button tabIndex={0} type="button" className="control-chip" onClick={insert}>加入草稿</button>
          <button tabIndex={0} type="button" className="control-link" onClick={cancel}>取消</button>
        </div>
      </div>}
      {error && <p className="alpha2-compose-hint is-warning" role="alert">{error}</p>}
    </fieldset>
  )
}
