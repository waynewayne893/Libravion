import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'


type GitState = 'not_git' | 'unsupported_gitdir' | 'inaccessible' | 'unborn_or_unresolved' | 'branch' | 'detached'
type GitSummary = { state: GitState; branch: string | null; head: string | null; remote: string | null }
function parseGit(value: unknown): GitSummary | null {
  if (!value || typeof value !== 'object') return null
  const git = value as Partial<GitSummary>
  const state = git.state
  if (state !== 'not_git' && state !== 'unsupported_gitdir' && state !== 'inaccessible' &&
    state !== 'unborn_or_unresolved' && state !== 'branch' && state !== 'detached') return null
  return {
    state,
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
    case 'unsupported_gitdir': return 'Git：此布局暂不读取'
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

export function ProjectFolderCard({ projectId }: { projectId: number | null }) {
  if (projectId === null || !Number.isSafeInteger(projectId) || projectId <= 0) return null
  // Different project means a different selection lifetime, including A → B → A.
  return <ProjectFolderSelection key={projectId} projectId={projectId} />
}

function ProjectFolderSelection({ projectId }: { projectId: number }) {
  const [binding, setBinding] = useState<BoundFolder | null>(null)
  const [operation, setOperation] = useState<'read' | 'pick' | 'unbind' | null>('read')
  const [error, setError] = useState('')
  const [known, setKnown] = useState(false)
  const alive = useRef(false)
  const busy = useRef(true)
  const epoch = useRef(0)

  function readBinding() {
    const token = ++epoch.current
    busy.current = true
    setOperation('read')
    setError('')
    void invoke<unknown>('read_project_folder', { projectId })
      .then(value => {
        if (!alive.current || epoch.current !== token) return
        setBinding(parseBinding(value, projectId))
        setKnown(true)
      })
      .catch(() => {
        if (!alive.current || epoch.current !== token) return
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
    if (!alive.current || busy.current) return
    const token = ++epoch.current
    busy.current = true
    setOperation(kind)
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
          <small>仅记录项目关联的文件夹，不授权 Agent 访问文件，也不会切换 Agent 的工作目录。</small>
          <small>{operation === 'read' ? '正在读取绑定…'
            : binding ? (binding.canonicalPath.split(/[/\\\\]/).filter(Boolean).at(-1) ?? binding.canonicalPath)
            : known ? '尚未绑定本地文件夹。' : '绑定状态暂未确认。'}</small>
          {binding && <small>{gitLabel(binding.git)}</small>}
        </div>
        <div className="alpha2-activity-actions">
          <button type="button" className="control-chip" disabled={operation !== null} onClick={() => void change('pick')}>
            {operation === 'pick' ? '正在选择…' : binding ? '更换文件夹' : '选择文件夹'}
          </button>
          {binding && (
            <button type="button" className="control-chip" disabled={operation !== null} onClick={() => void change('unbind')}>
              {operation === 'unbind' ? '正在解除…' : '解除绑定'}
            </button>
          )}
        </div>
      </div>

      {binding && (
        <details>
          <summary>高级信息（仅供核对）</summary>
          <dl>
            <dt>本地文件夹完整路径</dt><dd>{binding.canonicalPath}</dd>
            {binding.git?.head && <><dt>当前提交</dt><dd>{binding.git.head}</dd></>}
            {binding.git?.remote && <><dt>远端标识</dt><dd>{binding.git.remote}</dd></>}
          </dl>
        </details>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  )
}
