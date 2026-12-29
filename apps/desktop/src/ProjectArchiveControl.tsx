import { useRef, useState } from 'react'

export type ArchiveProject = {
  id: number; name: string; archived?: boolean; archiveRevision?: number
}

export type ProjectFiling = {
  kind: 'projectArchive'; id: number; expectedName: string; expectedRevision: number; archived: boolean
}

export function filingRequest(project: ArchiveProject): ProjectFiling | null {
  const { id, name, archiveRevision, archived } = project
  if (!Number.isSafeInteger(id) || id < 1 || !name || typeof archived !== 'boolean' ||
      typeof archiveRevision !== 'number' || !Number.isSafeInteger(archiveRevision) ||
      archiveRevision < 0 || archiveRevision === Number.MAX_SAFE_INTEGER ||
      archived !== (archiveRevision % 2 === 1)) return null
  return { kind: 'projectArchive', id, expectedName: name, expectedRevision: archiveRevision, archived: !archived }
}

export function ProjectArchiveControl({ project, disabled, change }: {
  project: ArchiveProject; disabled: boolean; change: (edit: ProjectFiling) => Promise<boolean>
}) {
  const [confirm, setConfirm] = useState(false)
  const [failed, setFailed] = useState(false)
  const lock = useRef(false)
  const request = filingRequest(project)
  if (!request) return null
  async function submit(edit: ProjectFiling) {
    if (lock.current || disabled) return
    lock.current = true
    setFailed(false)
    try {
      if (!await change(edit)) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setConfirm(false)
      lock.current = false
    }
  }
  return <div className="project-filing">
    {confirm ? <>
      <small>项目将移入侧栏的「已归档项目」。保留会话、文件夹和授权，任务仍可在活动中查看。</small>
      <div className="alpha2-activity-actions">
        <button tabIndex={0} type="button" className="control-chip" disabled={disabled} onClick={() => setConfirm(false)}>取消</button>
        <button tabIndex={0} type="button" className="control-chip" disabled={disabled} onClick={() => void submit(request)}>确认归档项目</button>
      </div>
    </> : <>
      {project.archived && <small>项目已归档，仍可打开原有会话。</small>}
      <button tabIndex={0} type="button" className="control-chip" disabled={disabled}
        onClick={() => { setFailed(false); if (request.archived) setConfirm(true); else void submit(request) }}>
        {project.archived ? '恢复项目' : '归档项目'}
      </button>
    </>}
    {failed && <small role="alert">未能确认归档状态，请重新打开本项目后核对。</small>}
  </div>
}
