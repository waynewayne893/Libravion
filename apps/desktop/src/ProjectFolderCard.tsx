import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import { ProjectGitPanel } from './ProjectGitPanel'
import { imagePreview } from './appearance'

type GitState = 'not_git' | 'unsupported_gitdir' | 'inaccessible' | 'unborn_or_unresolved' | 'branch' | 'detached'
const markerLabels = {
  merge: '合并', rebase: '变基', apply: '应用补丁', cherryPick: '拣选提交',
  revert: '还原提交', bisect: '二分查找', indexLock: '索引锁',
} as const
type LocalStatus = { markers: string[]; linked: string[]; partial: boolean }
type GitSummary = { state: GitState; branch: string | null; head: string | null; remote: string | null; local: LocalStatus | null; canInspect: boolean }

// These are repository registrations only. Never interpret a worktree name
// as a path, or the absence of operation markers as an unmodified tree.
function parseLocal(data: unknown): LocalStatus | null {
  if (!data || typeof data !== 'object') return null
  const { linked, markers, partial } = data as Record<string, unknown>
  if (typeof partial !== 'boolean' || !Array.isArray(linked) || linked.length > 32 ||
      !Array.isArray(markers) || markers.length > 7) return null
  const result: LocalStatus = { linked: [], markers: [], partial }
  for (const key of markers) {
    if (typeof key !== 'string' || !Object.hasOwn(markerLabels, key)) return null
    result.markers.push(markerLabels[key as keyof typeof markerLabels])
  }
  for (const row of linked) {
    if (!row || typeof row !== 'object') return null
    const { branch, detached } = row
    if (typeof branch === 'string' && branch.length <= 768 && detached === null &&
        branch.split('/').every((part: string) => /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/.test(part) && !part.includes('..'))) {
      result.linked.push(branch)
    } else if (branch === null && typeof detached === 'string' &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(detached) && !/^0+$/.test(detached)) {
      result.linked.push('未在分支上 · ' + detached.slice(0, 12))
    } else return null
  }
  return result
}
function parseGit(value: unknown): GitSummary | null {
  if (!value || typeof value !== 'object') return null
  const git = value as Partial<GitSummary>
  const state = git.state
  if (state !== 'not_git' && state !== 'unsupported_gitdir' && state !== 'inaccessible' &&
    state !== 'unborn_or_unresolved' && state !== 'branch' && state !== 'detached') return null
  return {
    state,
    canInspect: git.canInspect === true && state !== 'not_git' && state !== 'inaccessible',
    local: ['branch', 'detached', 'unborn_or_unresolved'].includes(state) ? parseLocal(git.local) : null,
    branch: typeof git.branch === 'string' && /^[A-Za-z0-9._/-]{1,768}$/.test(git.branch) ? git.branch : null,
    head: typeof git.head === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(git.head) ? git.head : null,
    remote: typeof git.remote === 'string' && /^[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._-]+){1,12}$/.test(git.remote) && git.remote.length <= 1024 ? git.remote : null,
  }
}

function gitLabel(git: GitSummary | null): string {
  switch (git?.state) {
    case 'not_git': return '普通目录'
    case 'branch': return git.branch ? 'Git 分支：' + git.branch : 'Git 分支未读到'
    case 'detached': return 'Git：当前未在分支上'
    case 'unborn_or_unresolved': return 'Git：当前提交未确认'
    case 'unsupported_gitdir': return git.canInspect ? 'Git 目录链接待核对' : 'Git：此布局暂不读取'
    case 'inaccessible': return 'Git：无法安全读取'
    default: return 'Git 状态未读取'
  }
}

type BoundFolder = { projectId: number; canonicalPath: string; boundAtMs: number; git: GitSummary | null }

function parseBinding(value: unknown, projectId: number): BoundFolder | null {
  if (value === null) return null
  if (typeof value !== 'object' || !value) throw new Error('invalid folder result')
  const item = value as Partial<BoundFolder>
  if (item.projectId !== projectId || typeof item.canonicalPath !== 'string' ||
      !item.canonicalPath.trim() || typeof item.boundAtMs !== 'number' ||
      !Number.isFinite(item.boundAtMs) || item.boundAtMs < 0) {
    throw new Error('invalid folder result')
  }
  // Optional metadata can be absent without invalidating the folder.
  return { projectId, canonicalPath: item.canonicalPath, boundAtMs: item.boundAtMs, git: parseGit(item.git) }
}

export function folderBasename(canonicalPath: string): string {
  const parts = canonicalPath.split(/[/\\\\]/).filter(Boolean)
  return parts.at(-1) ?? canonicalPath.trim()
}

export function resolveProjectNameFromFolder(
  currentName: string,
  lastAutoName: string,
  canonicalPath: string,
): { name: string; autoName: string } {
  const base = folderBasename(canonicalPath).slice(0, 80)
  const trimmed = currentName.trim()
  if (!base) return { name: currentName, autoName: lastAutoName }
  if (!trimmed || trimmed === lastAutoName) {
    return { name: base, autoName: base }
  }
  return { name: currentName, autoName: lastAutoName }
}

export type CleanupDraftProjectOptions = {
  projectId: number | null
  projectName: string
  archiveRevision?: number
  hasFolder: boolean
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>
}

export async function cleanupDraftProject({
  projectId,
  projectName,
  archiveRevision = 0,
  hasFolder,
  invoke: call,
}: CleanupDraftProjectOptions): Promise<boolean> {
  if (projectId === null) return false
  if (hasFolder) {
    try {
      await call('unbind_project_folder', { projectId })
    } catch {
      // Best-effort cleanup: still archive the uncommitted placeholder draft.
    }
  }
  await call('workspace', {
    edit: {
      kind: 'projectArchive',
      id: projectId,
      expectedName: projectName,
      expectedRevision: archiveRevision,
      archived: true,
    },
  })
  return true
}

export type CreateLocalProjectFormProps = {
  name: string
  onNameChange: (value: string) => void
  folder: { canonicalPath: string; name: string } | null
  picking: boolean
  busy: boolean
  error: string
  previewOnly?: boolean
  onPickFolder: () => void | Promise<void>
  onSubmit: () => void
  onCancel?: () => void
}

export function CreateLocalProjectForm({
  name,
  onNameChange,
  folder,
  picking,
  busy,
  error,
  previewOnly = false,
  onPickFolder,
  onSubmit,
  onCancel,
}: CreateLocalProjectFormProps) {
  const canSubmit = !busy && !picking && (name.trim().length > 0 || folder !== null)
  return (
    <form
      className="edit create-local-project"
      onSubmit={event => {
        event.preventDefault()
        if (canSubmit) onSubmit()
      }}
    >
      <label>
        项目名称
        <input
          autoFocus
          aria-label="项目名称"
          maxLength={80}
          placeholder="例如：锂电碳足迹研究（选文件夹后自动回填）"
          value={name}
          disabled={busy || picking}
          onChange={event => onNameChange(event.target.value)}
        />
      </label>
      <div className="create-local-project-folder">
        <span className="create-local-project-label">本地文件夹</span>
        <div className="create-local-project-folder-row">
          <button
            tabIndex={0}
            type="button"
            className="control-chip"
            disabled={busy || picking || previewOnly}
            onClick={() => void onPickFolder()}
          >
            {picking ? '正在选择…' : folder ? '更换文件夹' : '选择本地文件夹'}
          </button>
          <span className="create-local-project-folder-value">
            {previewOnly
              ? '离线预览模式暂不支持选择本地文件夹'
              : folder
                ? folder.name
                : '可选 · 选择后自动回填默认项目名'}
          </span>
        </div>
        {folder && (
          <small className="create-local-project-path">
            <bdi>{folder.canonicalPath}</bdi>
          </small>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      {onCancel ? (
        <div className="alpha2-activity-actions">
          <button tabIndex={0} type="submit" className="primary" disabled={!canSubmit}>
            {busy ? '正在创建…' : '创建并开始'}
          </button>
          <button tabIndex={0} type="button" className="control-chip" disabled={busy || picking} onClick={onCancel}>
            取消
          </button>
        </div>
      ) : (
        <button tabIndex={0} type="submit" className="primary" disabled={!canSubmit}>
          {busy ? '正在创建…' : '创建并开始'}
        </button>
      )}
    </form>
  )
}

export function ProjectFolderCard({ projectId }: { projectId: number | null }) {
  if (projectId === null || !Number.isSafeInteger(projectId) || projectId <= 0) return null
  if (imagePreview()) return <section className="alpha2-card" aria-label="项目本地文件夹">
    <div className="alpha2-card-row"><div><strong>本地文件夹</strong>
      <small>从磁盘映像预览时无法关联本地目录。安装后可在此选择文件夹。</small>
    </div></div>
  </section>
  // Different project means a different selection lifetime, including A → B → A.
  return <ProjectFolderSelection key={projectId} projectId={projectId} />
}

function ProjectFolderSelection({ projectId }: { projectId: number }) {
  const [binding, setBinding] = useState<BoundFolder | null>(null)
  const [operation, setOperation] = useState<'read' | 'pick' | 'unbind' | null>('read')
  const [error, setError] = useState('')
  const [known, setKnown] = useState(false)
  const [gitBusy, setGitBusy] = useState(false)
  const [changedTree, setChangedTree] = useState<false | 'done' | 'pending'>(false)
  const alive = useRef(false)
  const busy = useRef(true)
  const epoch = useRef(0)

  function readBinding(afterSwitch: false | 'done' | 'pending' = false) {
    const token = ++epoch.current
    busy.current = true
    setOperation('read')
    setChangedTree(false)
    setError('')
    void invoke<unknown>('read_project_folder', { projectId })
      .then(value => {
        if (!alive.current || epoch.current !== token) return
        setBinding(parseBinding(value, projectId))
        setChangedTree(afterSwitch)
        setKnown(true)
      })
      .catch(() => {
        if (!alive.current || epoch.current !== token) return
        setBinding(null)
        setKnown(false)
        setError('未能读取本地文件夹绑定。')
      })
      .finally(() => {
        if (!alive.current || epoch.current !== token) return
        busy.current = false
        setOperation(null)
      })
  }

  useEffect(() => {
    alive.current = true
    readBinding()
    return () => { alive.current = false; epoch.current += 1 }
  }, [projectId])

  async function change(kind: 'pick' | 'unbind') {
    if (!alive.current || busy.current || gitBusy) return
    const token = ++epoch.current
    busy.current = true
    setOperation(kind)
    setChangedTree(false)
    setError('')
    try {
      const value = await invoke<unknown>(
        kind === 'pick' ? 'pick_project_folder' : 'unbind_project_folder', { projectId },
      )
      if (!alive.current || epoch.current !== token) return
      if (kind === 'unbind') {
        setBinding(null)
        setKnown(true)
      } else {
        // The picker returns null for cancel; keep the last confirmed binding.
        const confirmed = parseBinding(value, projectId)
        if (confirmed) {
          setBinding(confirmed)
          setKnown(true)
        }
      }
    } catch {
      if (!alive.current || epoch.current !== token) return
      setError(kind === 'pick' ? '未能绑定文件夹，原有绑定未更改。' : '未能解除绑定。')
    } finally {
      if (alive.current && epoch.current === token) {
        busy.current = false
        setOperation(null)
      }
    }
  }

  return (
    <section className="alpha2-card" aria-label="项目本地文件夹">
      <div className="alpha2-card-row">
        <div>
          <strong>本地文件夹</strong>
          <small>关联目录不会授权 Agent 访问文件，也不会更改 Agent 的工作目录。</small>
          <small>{operation === 'read' ? '正在读取绑定…'
            : binding ? (binding.canonicalPath.split(/[/\\\\]/).filter(Boolean).at(-1) ?? binding.canonicalPath)
            : known ? '尚未绑定本地文件夹。' : '绑定状态暂未确认。'}</small>
          {binding && operation !== 'read' && <small>{gitLabel(binding.git)}</small>}
          {binding && operation === null && changedTree && <small role="status">工作树已切换，原目录已保留。{changedTree === 'pending' && '请查看工作树，核对剩余恢复记录。'}</small>}
          {binding?.git?.local && binding.git.local.markers.length > 0 && operation !== 'read' &&
            <small>检测到 Git 标记 · {binding.git.local.markers.join('、')}</small>}
        </div>
        <div className="alpha2-activity-actions">
          {(binding || (!known && error)) && <button tabIndex={0} type="button" className="control-chip"
            disabled={operation !== null || gitBusy} onClick={() => { if (alive.current && !busy.current && !gitBusy) readBinding() }}>
            刷新目录信息
          </button>}
          <button tabIndex={0} type="button" className="control-chip" disabled={operation !== null || gitBusy} onClick={() => void change('pick')}>
            {operation === 'pick' ? '正在选择…' : binding ? '更换文件夹' : '选择文件夹'}
          </button>
          {binding && (
            <button tabIndex={0} type="button" className="control-chip" disabled={operation !== null || gitBusy} onClick={() => void change('unbind')}>
              {operation === 'unbind' ? '正在解除…' : '解除绑定'}
            </button>
          )}
        </div>
      </div>

      {binding && operation !== 'read' && (
        <details className="project-git-summary">
          <summary>目录与 Git 详情</summary>
          <dl>
            <dt>本地文件夹完整路径</dt><dd>{binding.canonicalPath}</dd>
            {binding.git?.head && <><dt>当前提交</dt><dd>{binding.git.head}</dd></>}
            {binding.git?.remote && <><dt>远端标识</dt><dd>{binding.git.remote}</dd></>}
          </dl>
          {binding.git?.local && <>
            <strong>关联工作树登记</strong>
            {binding.git.local.linked.length > 0 ?
              <ul>{binding.git.local.linked.map((head, i) => <li key={i}><bdi>{head}</bdi></li>)}</ul>
              : !binding.git.local.partial && <p>未发现其他工作树登记。</p>}
            {binding.git.local.partial && <p role="status">部分 Git 记录无法安全读取，列表可能不完整。</p>}
            <small>此处仅显示 Git 登记信息，未检查远端状态。</small>
          </>}
        </details>
      )}
      {binding?.git?.canInspect && operation !== 'read' &&
        <ProjectGitPanel key={binding.boundAtMs} projectId={projectId} boundAtMs={binding.boundAtMs}
          disabled={operation !== null} onBusy={setGitBusy} onBound={pending => readBinding(pending ? 'pending' : 'done')} />}
      {error && <p role="status">{error}</p>}
    </section>
  )
}
