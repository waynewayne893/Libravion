import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { conversationText } from '../conversationText'
import type { Citation, Flow, NodeSpec, FileReference, LocalFile, HandoffMaterial, HandoffSelection } from './contract'
import { inspectFile, originalLines, selectedText, validLocalFiles, verifyFiles, type FileCheck } from './material'
import { TextField } from './Parts'
import { lengthOf } from './model'

export function CitedText({ items }: { items: readonly Citation[] }) {
  return <div className="wf-stack" aria-label="人工选定引文">
    {items.map(item => <div key={item.sourceId}>
      <small>引文 · {item.sourceId} · 第 {item.sourceAttempt} 次</small>
      <pre className="wf-text">{item.excerpt}</pre>
    </div>)}
  </div>
}

export function SelectCitations({ flow, node, items, change, disabled }: {
  flow: Flow; node: NodeSpec; items: Citation[]; change: (items: Citation[]) => void; disabled: boolean
}) {
  const sources = node.dependsOn.flatMap(id => {
    const spec = flow.definition.nodes.find(n => n.id === id)
    const source = flow.nodes.find(n => n.id === id)
    return spec?.kind === 'agent' && source?.state === 'done' && source.result &&
      conversationText(source.result) === source.result ? [{ spec, source }] : []
  })
  if (!sources.length) return null
  return <section className="wf-stack" aria-label="选取引文">
    <strong>附上已验收的原文（可选）</strong>
    <small>交付说明由你填写。可另选至多 5 个来源，每份一段，合计不超过 4,000 字。只附选中的文字与来源，不附上游文件。</small>
    {sources.map(({ spec, source }) => {
      const entry = items.find(item => item.sourceId === spec.id)
      const update = (excerpt: string) => change(items.map(item => item === entry ? { ...item, excerpt } : item))
      return <div key={spec.id} className="wf-stack">
        <label className="wf-check">
          <input type="checkbox" checked={!!entry} aria-label={'引用 ' + spec.id + ' 的原文'}
            disabled={disabled || (!entry && (!!flow.suspended || items.length >= 5))}
            onChange={e => change(e.target.checked
              ? [...items,{ sourceId:spec.id, sourceAttempt:source.attempt, excerpt:'' }]
              : items.filter(item => item.sourceId !== spec.id))} />
          {spec.title}（{spec.id}） · 第 {source.attempt} 次
        </label>
        {entry && <>
          <textarea rows={3} readOnly disabled={disabled || !!flow.suspended} value={source.result} aria-label={'上游原文 · ' + spec.id}
            onSelect={e => update(selectedText(source.result,e.currentTarget).trim())} />
          <TextField label={'引文 · ' + spec.id} rows={2} value={entry.excerpt} limit={1000} disabled={disabled || !!flow.suspended}
            onChange={v => update(originalLines(source.result,v))} />
        </>}
      </div>
    })}
  </section>
}

function FileLabel({ file }: { file: FileReference }) {
  return <div className="wf-stack">
    <small>{file.name} · {file.bytes} 字节</small>
    <code className="wf-text">SHA-256 {file.sha256}</code>
    {file.excerpt && <pre className="wf-text">{file.excerpt}</pre>}
  </div>
}

const fileStatus: Record<FileCheck, string> = {
  matched: '本次选择与文件标识及所附摘录一致',
  missing: '本次未选择此文件或文件名不符',
  ambiguous: '选中了多个同名文件，请只保留一个重新核对',
  different: '不一致，请检查原始文件',
  unreadable: '无法核对，请确认文件可读且不超过 16 MiB。',
}

// Count the references actually displayed at this gate. Two sources may
// use the same filename. Each mounted picker reports its own status only.
type Observed = FileCheck | 'unchecked' | 'checking'
type Report = (id: string, values?: Observed[]) => void
export const FileReviewContext = createContext<Report | undefined>(undefined)

export function useFileReview(active: boolean) {
  const [groups, setGroups] = useState(() => new Map<string, Observed[]>())
  const report = useCallback<Report>((id, values) => {
    setGroups(prior => {
      const next = new Map(prior)
      if (values) next.set(id,values)
      else next.delete(id)
      return next
    })
  },[])
  const all = active ? [...groups.values()].flat() : []
  const count = (state: Observed) => all.filter(item => item === state).length
  const matched = count('matched'), waiting = count('unchecked') + count('missing'), checking = count('checking')
  const issues = all.length - matched - waiting - checking
  return {
    report: active ? report : undefined,
    busy: checking > 0,
    summary: all.length > 0 && <div className="wf-note wf-stack" role="group" aria-label="审批文件核对">
      <strong>本次查看 · {all.length} 条文件引用</strong>
      <small role="status">一致 {matched} · 未核对 {waiting} · 核对中 {checking} · 异常 {issues}</small>
      {issues > 0 && <small role="alert" className="wf-error">
        文件核对异常，请展开上方记录检查原件，必要时要求补查或拒绝。
      </small>}
      <small>按来源分别统计。文件匹配只核对登记信息与所附摘录，内容仍需本人验收。</small>
    </div>,
  }
}

function VerifyFiles({ files }: { files: FileReference[] }) {
  const [checks, setChecks] = useState<FileCheck[]>()
  const [busy, setBusy] = useState(false)
  const version = useRef(0)
  useEffect(() => () => { version.current++ }, [])
  const report = useContext(FileReviewContext)
  const id = useId()
  useEffect(() => {
    if (!report) return
    report(id,checks ?? Array<Observed>(files.length).fill(busy ? 'checking' : 'unchecked'))
    return () => report(id)
  },[report,id,files.length,checks,busy])
  const multiple = files.length > 1
  async function check(input: HTMLInputElement) {
    const candidates = Array.from(input.files ?? [])
    input.value = ''
    if (!candidates.length || busy) return
    const request = ++version.current
    const current = () => request === version.current
    setBusy(true)
    setChecks(undefined)
    try {
      const result = await verifyFiles(files, candidates, current)
      if (current()) setChecks(result)
    } finally {
      if (current()) setBusy(false)
    }
  }
  function statusAt(index: number) {
    const state = checks?.[index]
    if (!state) return busy ? '正在本机核对…' : '文件引用，尚未在本次查看时核对'
    if (state === 'matched' && !files[index]!.excerpt) return '本次文件名、大小和 SHA-256 一致'
    return fileStatus[state]
  }
  return <div className="wf-stack">
    {files.map((file, i) => <div className="wf-stack" key={file.name}>
      <FileLabel file={file} />
      <small role="status">{statusAt(i)}</small>
    </div>)}
    <label>{multiple ? '选择这组交接文件复核（可多选）' : '选择本地文件复核'}
      <input type="file" multiple={multiple} disabled={busy}
        aria-label={multiple ? '批量核对本地文件' : '复核 ' + files[0]!.name}
        onChange={e => check(e.currentTarget)} />
    </label>
    <small>仅在本机核对，选择框随后清空。{multiple && '重新选择会更新整组结果。'}验收须另行确认。</small>
    {multiple && checks && <small role="status">
      本次核对 {checks.filter(v => v === 'matched').length} / {files.length} 份一致
    </small>}
  </div>
}

export type LocalEvidence = { files: LocalFile[]; pending?: true; failed?: true }

// One local read at a time. Discard the result when the user cancels or
// the task, project or intended recipients change while the picker is open.
export function SelectLocalFiles({ draft, change, disabled }: {
  draft: LocalEvidence | undefined; change: (value?: LocalEvidence) => void; disabled: boolean
}) {
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  async function add(input: HTMLInputElement) {
    const selected = input.files?.[0]
    input.value = ''
    if (!selected || disabled || !draft || draft.pending || draft.files.length >= 4) return
    const token = ++generation.current
    const { files } = draft
    change({ files, pending:true })
    try {
      const { reference:{ name, bytes, sha256 } } = await inspectFile(selected, false)
      if (token === generation.current) change({ files:[...files, { name, bytes, sha256 }] })
    } catch {
      if (token === generation.current) change({ files, failed:true })
    }
  }
  return <div className="wf-stack">
    <label className="wf-check">
      <input type="checkbox" aria-label="登记本地交付文件" checked={!!draft} disabled={disabled}
        onChange={e => { generation.current++; change(e.target.checked ? { files:[] } : undefined) }} />
      登记本地交付文件（可选，仅供本项目人工复查）
    </label>
    {draft && <>
      <small>只记录文件名、字节数和 SHA-256。文件内容不保存，登记不会自动发给 Agent。交付结果、证据与引文仍可传给下游。请保留原件。</small>
      {draft.files.map((file,i) => <div key={i} className="wf-stack">
        <FileLabel file={file} />
        <button type="button" tabIndex={0} disabled={disabled || draft.pending}
          onClick={() => change({ files:draft.files.filter((_,index) => index !== i) })}>移除 {file.name}</button>
      </div>)}
      {draft.files.length < 4 && <label>选择本地交付文件（最多 4 份，每份 16 MiB 以内）
        <input type="file" aria-label="选择本地交付文件" disabled={disabled || draft.pending} onChange={e => add(e.currentTarget)} />
      </label>}
      {draft.pending && <small role="status">正在本机计算校验值…</small>}
      {draft.failed && <small role="alert">无法登记。请核对文件名与大小后重新选择，或取消登记。</small>}
      {!!draft.files.length && !validLocalFiles(draft.files) && <small role="alert">请核对文件名。同名文件只保留一份。</small>}
    </>}
  </div>
}

export function LocalDetails({ files, scope }: { files: LocalFile[]; scope: string }) {
  return <details>
    <summary>本地交付文件 · {files.length} 份</summary>
    <small>仅本项目人工复查。重新选择原件可核对登记信息，核对结果只在本次查看时有效。</small>
    <VerifyFiles key={JSON.stringify([scope,files])} files={files} />
  </details>
}

export function MaterialDetails({ selection, scope }: { selection: HandoffSelection; scope: string }) {
  const { files, diff, acceptance } = selection.material
  return <details>
    <summary>交接材料 · 来源 {selection.sourceId} · 第 {selection.sourceAttempt} 次</summary>
    <p className="wf-text">验收要求 · {acceptance}</p>
    {diff && <pre className="wf-text">{diff}</pre>}
    {files.length > 0 && <VerifyFiles key={JSON.stringify([scope,selection.sourceId,selection.sourceAttempt,files])} files={files} />}
  </details>
}

function ChooseFile({ add }: { add: (f: FileReference) => void }) {
  const [file, setFile] = useState<Awaited<ReturnType<typeof inspectFile>>>()
  const [busy, setBusy] = useState(false)
  const [excerpt, setExcerpt] = useState('')
  const [error, setError] = useState(false)
  async function open(input: HTMLInputElement) {
    const selected = input.files?.[0]
    input.value = ''
    if (!selected || busy) return
    setBusy(true)
    setFile(undefined)
    setError(false)
    setExcerpt('')
    try {
      setFile(await inspectFile(selected))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return <div className="wf-stack">
    <label>本机查看文件（最多 16 MiB）
      <input type="file" aria-label="本机查看文件" disabled={busy} onChange={e => open(e.currentTarget)} />
    </label>
    {busy && <small role="status">正在本机计算校验值…</small>}
    {error && <small role="alert">无法读取。请核对文件大小和名称，使用字母、数字、汉字、空格或 . _ - ( )。</small>}
    {file && <>
      <FileLabel file={file.reference} />
      {file.preview ? <>
        <textarea readOnly rows={4} aria-label="文件原文，仅本机查看" value={file.preview} onSelect={e => {
          const part = selectedText(file.preview,e.currentTarget)
          setExcerpt(part.trim() ? part : '')
        }} />
        <TextField label="文件摘录（可选，须为原文）" rows={2} value={excerpt} onChange={v => setExcerpt(originalLines(file.preview,v))} limit={1000} />
      </> : <small>仅 128 KiB 以内的可显示 UTF-8 文本支持摘录。</small>}
      <button tabIndex={0} type="button" disabled={!!excerpt && (!excerpt.trim() ||
        !file.preview.includes(excerpt) || lengthOf(excerpt) > 1000)}
        onClick={() => {
          add({ ...file.reference, ...(excerpt ? { excerpt } : {}) })
          setFile(undefined)
          setExcerpt('')
        }}>加入文件引用{excerpt ? '与摘录' : ''}</button>
    </>}
  </div>
}

export function SelectMaterial({ source, value, change, disabled }: {
  source: string; value: HandoffMaterial | undefined; change: (m?: HandoffMaterial) => void; disabled: boolean
}) {
  return <fieldset className="wf-stack" disabled={disabled}>
    <label className="wf-check">
      <input type="checkbox" aria-label="附加交接材料" checked={!!value}
        onChange={e => change(e.target.checked ? { files: [], acceptance: '' } : undefined)} />
      附加交接材料
    </label>
    {value && <>
      <small>上面的摘录作为结论。加入的文件名、大小、校验值和选定原文将随结果保存并出现在下游发送预览中。请移除私人内容。</small>
      <TextField label="交接验收要求" value={value.acceptance}
        onChange={acceptance => change({ ...value, acceptance })} rows={2} limit={1000} />
      <TextField label="Diff 原文（可选）" rows={3} value={value.diff ?? ''} limit={4000}
        hint="从已验收回复中选取含 @@ 或 diff --git 行的连续原文。"
        onChange={diff => change({ files:value.files, acceptance:value.acceptance, ...(diff ? { diff:originalLines(source,diff) } : {}) })} />
      {value.diff && !source.includes(value.diff) && <small role="alert">差异与上游原文不符。</small>}
      {value.files.map((file, index) => <div key={index} className="wf-stack">
        <FileLabel file={file} />
        <button tabIndex={0} type="button" onClick={() => change({ ...value, files:value.files.filter((_, i) => i !== index) })}>
          移除 {file.name}</button>
      </div>)}
      {value.files.length < 4 && <ChooseFile add={file => change({ ...value, files:[...value.files, file] })} />}
    </>}
  </fieldset>
}
