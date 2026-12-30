import { BookOpenText, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { ProjectContextDialog } from './ProjectContextDialog'
import {
  discardApproval, matchesDestination, sameRoute, type ProjectHandoff, type ProjectScope,
} from './projectContextModel'
import './projectContext.css'

// The send handler and the visible control must use the same approval. Keep it
// separate from reusable text drafts and invalidate on the first scope change.
export function useProjectContext(target: ProjectScope, onNewInProject?: () => void) {
  const [openedOn, setOpenedOn] = useState<ProjectScope | null>(null)
  const [attached, setAttached] = useState<ProjectHandoff | null>(null)
  const [stale, setStale] = useState(false)
  const pending = useRef<ProjectHandoff | null>(null)
  const previous = useRef(target)
  const { projectId, agentId, modelId, scope, text, route } = target
  // Never mount a fresh dialog for a new scope on the way to closing
  // the old one. Child layout effects run before the parent cleanup.
  const open = !!openedOn && openedOn.projectId === projectId && openedOn.scope === scope &&
    openedOn.agentId === agentId && openedOn.modelId === modelId && openedOn.text === text &&
    sameRoute(openedOn.route, route)
  const visible = attached && matchesDestination(attached, target) ? attached : null

  function detach() {
    const active = pending.current
    if (active) discardApproval(active.projectId, active.ticket)
    pending.current = null
    setAttached(null)
    setStale(false)
  }

  useLayoutEffect(() => {
    const old = previous.current
    previous.current = target
    const moved = old.projectId !== projectId || old.scope !== scope || old.agentId !== agentId
    const changed = old.modelId !== modelId || old.text !== text || !sameRoute(old.route, route)
    if (!moved && !changed) return
    setOpenedOn(null)
    const needsReview = !moved && (pending.current !== null || stale)
    detach()
    setStale(needsReview)
  }, [projectId, agentId, scope, modelId, text, route?.runtimeId, route?.catalogEpoch, route?.effort])

  useLayoutEffect(() => () => {
    const active = pending.current
    if (active) discardApproval(active.projectId, active.ticket)
    pending.current = null
  }, [])

  useLayoutEffect(() => {
    if (!attached) return
    const expiry = window.setTimeout(() => {
      if (pending.current !== attached) return
      detach()
      setOpenedOn(null)
      setStale(true)
    }, 10 * 60 * 1000)
    return () => window.clearTimeout(expiry)
  }, [attached])

  function attach(value: ProjectHandoff) {
    if (!matchesDestination(value, previous.current)) {
      discardApproval(value.projectId, value.ticket)
      return
    }
    pending.current = value
    setAttached(value)
    setStale(false)
    setOpenedOn(null)
  }

  let current = false
  useLayoutEffect(() => {
    current = true
    return () => { current = false }
  })

  const blocked = open || stale || (attached !== null && !visible)
  function take(): ProjectHandoff | null | undefined {
    if (!current || !agentId || blocked || (pending.current !== null && pending.current !== visible)) return null
    if (!visible) return undefined
    // A second submit in the same render must not reuse this attachment.
    if (pending.current !== visible) return null
    pending.current = null
    setAttached(null)
    return visible
  }

  return {
    take, blocked,
    control: projectId === null ? null : (
      <div className="pc-control">
        <button tabIndex={0} type="button" className="pc-open" aria-haspopup="dialog" aria-expanded={open}
          title={stale ? '交接已过期或内容有变动，请重新预览或移除' : '管理项目记录，选择要交接的内容'}
          onClick={() => setOpenedOn({ ...target })}>
          <BookOpenText size={15} aria-hidden="true" />
          {stale ? '重新预览交接' : visible?.destination.purpose === 'independent' ? '已确认独立分析'
            : visible?.destination.purpose === 'review' ? '已确认审阅材料'
            : visible?.destination.brief ? '已附交接说明' : visible?.destination.resources?.length
            ? '已附 ' + (visible.items.length + visible.destination.resources.length) + ' 项'
            : visible ? '已附 ' + visible.items.length + ' 条记录' : '项目上下文'}
        </button>
        {(stale || visible) && (
          <button tabIndex={0} type="button" className="pc-detach" aria-label="移除本次交接" title="移除本次交接" onClick={detach}>
            <X size={14} aria-hidden="true" />
          </button>
        )}
        {open && (
          <ProjectContextDialog key={String(projectId) + '-' + scope} projectId={projectId}
            destination={agentId && route ? { agentId, modelId, text: text.trim(), route } : null} attached={visible}
            onClose={() => setOpenedOn(null)} onAttach={attach} onDetach={detach}
            onNewInProject={onNewInProject} />
        )}
      </div>
    ),
  }
}
