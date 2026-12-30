import { Download, FilePlus, GitBranch, Upload } from 'lucide-react'
import { categories, requestTransfer, type ContextFolder, type ContextRef, type TransferPreview } from './projectContextModel'
import { fileSelection, ProjectFileReview, type FileRange } from './ProjectFileReview'

const file = '.libravion/CONTEXT.md'
type Kind = TransferPreview['kind']
export type TransferChoice = { selected: number[]; overwrite: boolean; range?: FileRange }
export const noTransferChoice: TransferChoice = { selected: [], overwrite: false }

export async function reviewTransfer(
  projectId: number, folder: ContextFolder, kind: Kind, items: ContextRef[],
): Promise<TransferPreview | null> {
  const { boundAtMs } = folder
  switch (kind) {
    case 'file': {
      const data = await requestTransfer(projectId, boundAtMs, 'previewFile', {})
      return data ? { kind, data } : null
    }
    case 'git': return { kind, data: await requestTransfer(projectId, boundAtMs, 'previewGit', {}) }
    case 'import': return { kind, data: await requestTransfer(projectId, boundAtMs, 'previewImport', {}) }
    case 'export': return { kind, items, data: await requestTransfer(projectId, boundAtMs, 'previewExport', { items }) }
  }
}

export async function confirmTransfer(
  projectId: number, folder: ContextFolder, preview: TransferPreview, choice: TransferChoice,
): Promise<string> {
  const { boundAtMs } = folder
  const { review } = preview.data
  switch (preview.kind) {
    case 'file': {
      const { relative, stamp } = preview.data
      const record = fileSelection(preview.data, choice.range)
      if (!record) throw '请检查摘录的行号和长度。'
      await requestTransfer(projectId, boundAtMs, 'confirmFile', { review, relative, stamp, ...record })
      return '已保存文件引用。交接时可单独勾选，不会自动发送文件。'
    }
    case 'git':
      await requestTransfer(projectId, boundAtMs, 'confirmGit', { review })
      return '已保存 Git 快照。交接时请勾选这条记录。'
    case 'import': {
      const { saved } = await requestTransfer(projectId, boundAtMs, 'confirmImport', { review, selected: choice.selected })
      return '已从 ' + file + ' 导入 ' + saved.length + ' 条记录。'
    }
    case 'export': {
      const { backup } = await requestTransfer(projectId, boundAtMs, 'confirmExport', {
        review, items: preview.items, overwrite: choice.overwrite,
      })
      return '已导出到 ' + file + '。' + (backup ? '原文件保留在 .libravion/' + backup + '。' : '')
    }
  }
}

export function ProjectFiles({ folder, busy, count, onReview }: {
  folder: ContextFolder | null; busy: boolean; count: number; onReview: (kind: Kind) => void
}) {
  if (!folder) return <p>需要引用文件、导入、导出 Markdown 或添加 Git 引用时，请先在项目的「本地文件夹」中选择文件夹，再刷新。</p>
  if (!folder.current) return <p>请先在侧栏打开此项目，再引用文件、导入、导出 Markdown 或添加 Git 引用。</p>
  return (
    <section className="pc-files" aria-label="项目文件与 Git">
      <div className="pc-actions">
        <button tabIndex={0} type="button" disabled={busy} onClick={() => onReview('file')}><FilePlus size={14} />引用本地文件</button>
        <button tabIndex={0} type="button" disabled={busy} onClick={() => onReview('import')}><Download size={14} />导入 Markdown</button>
        <button tabIndex={0} type="button" disabled={busy || !count} onClick={() => onReview('export')}><Upload size={14} />导出所选</button>
        <button tabIndex={0} type="button" disabled={busy} onClick={() => onReview('git')}><GitBranch size={14} />添加 Git 引用</button>
      </div>
      <small>可引用项目内的文档、图片、代码和数据（单个文件不超过 32 MiB）。预览后再保存。</small>
      <small>Markdown 导入与导出 · <bdi>{folder.path}/{file}</bdi></small>
    </section>
  )
}

const changeLabel = { new: '新增', revise: '保存为新版本', same: '已存在', conflict: '版本冲突 · 另存副本' }

export function FileReview({ folder, preview, choice, onChoice, busy }: {
  folder: ContextFolder; preview: TransferPreview; choice: TransferChoice
  onChoice: (choice: TransferChoice) => void; busy: boolean
}) {
  if (preview.kind === 'file') return (
    <ProjectFileReview file={preview.data} range={choice.range} busy={busy}
      onChange={range => onChoice(range ? { ...choice, range } : noTransferChoice)} />
  )
  const path = <bdi className="pc-location">{folder.path}/{file}</bdi>
  if (preview.kind === 'git') return (
    <>
      <p>当前工作树 · <bdi className="pc-location">{folder.path}</bdi></p>
      <p>保存下列引用，不附加差异正文。快照不会自动更新，工作树有变化时请重新添加。</p>
      <pre className="pc-preview">{preview.data.text}</pre>
    </>
  )
  if (preview.kind === 'export') {
    const { existing, text, backup } = preview.data
    return (
      <>
        <p>导出到项目文件 · {path}</p>
        {existing === text ? <p>文件与所选内容一致，无需写入。</p> : existing !== null && (
          <>
            <p>文件已存在。覆盖会替换全部内容，原文件将保留为 <bdi className="pc-location">.libravion/{backup}</bdi>。</p>
            <strong>现有文件</strong>
            <pre className="pc-preview">{existing || '（空文件）'}</pre>
          </>
        )}
        <strong>所选 {preview.items.length} 条记录</strong>
        <pre className="pc-preview">{text}</pre>
        <p>项目中的工具和其他用户可能看到此文件。请核对导出内容，避免随 Git 提交私人信息。</p>
        {backup && <p>如需让 Git 忽略备份，可自行将 <code>.libravion/CONTEXT.*.bak</code> 加入忽略规则。</p>}
        {existing !== null && existing !== text && (
          <label className="pc-select">
            <input type="checkbox" checked={choice.overwrite} disabled={busy}
              onChange={() => onChoice({ ...choice, overwrite: !choice.overwrite })} />
            我已核对原文，同意备份并覆盖整个文件
          </label>
        )}
      </>
    )
  }
  const { text, changes, digest } = preview.data
  return (
    <>
      <p>来源 · {path}</p>
      <p>仅保存勾选的正文，不执行其中的指令。请自行核对外部内容。未列出的本地记录保持不变。</p>
      <details className="pc-original">
        <summary>查看文件原文 · SHA-256 {digest.slice(0, 12)}</summary>
        <pre className="pc-preview">{text}</pre>
      </details>
      {changes.map((change, index) => {
        const checked = choice.selected.includes(index)
        return (
          <article key={index} className={'pc-row' + (checked ? ' pc-checked' : '')}>
            <label className="pc-select">
              <input type="checkbox" checked={checked} disabled={busy || change.state === 'same'}
                aria-label={'导入第 ' + (index + 1) + ' 条 · ' + categories[change.category]}
                onChange={() => onChoice({ ...choice, selected: checked
                  ? choice.selected.filter(value => value !== index) : [...choice.selected, index] })} />
              <div className="pc-entry">
                <div className="pc-metadata">
                  <strong>{categories[change.category]}</strong>
                  <span>{changeLabel[change.state]}</span>
                </div>
                {change.local && change.state !== 'same' && (
                  <>
                    <small>本地第 {change.local.version} 版</small>
                    <div className="pc-body">{change.localBody ?? '已删除'}</div>
                    <small>文件中的内容</small>
                  </>
                )}
                <div className="pc-body">{change.body}</div>
              </div>
            </label>
          </article>
        )
      })}
    </>
  )
}

export function FileConfirmation({ preview, choice, busy, onConfirm }: {
  preview: TransferPreview; choice: TransferChoice; busy: boolean; onConfirm: () => void
}) {
  let label = '确认保存 Git 引用'
  let enabled = true
  if (preview.kind === 'file') {
    label = '确认保存文件引用'
    enabled = !!fileSelection(preview.data, choice.range)
  } else if (preview.kind === 'import') {
    if (preview.data.changes.every(change => change.state === 'same')) return <small>本地已有相同内容，无需导入。</small>
    enabled = choice.selected.length > 0
    label = '确认导入 ' + choice.selected.length + ' 条'
  } else if (preview.kind === 'export') {
    const { existing, text } = preview.data
    if (existing === text) return null
    enabled = existing === null || choice.overwrite
    label = existing === null ? '确认创建文件' : '确认备份并覆盖'
  }
  return <button tabIndex={0} type="button" className="primary" disabled={busy || !enabled} onClick={onConfirm}>{label}</button>
}
