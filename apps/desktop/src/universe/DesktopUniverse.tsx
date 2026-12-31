import { useEffect, useRef, useState } from 'react'
import type { UnifiedSession } from '../unifiedSession'
import { createHostWorkflowAdapter } from './adapters/hostWorkflow'
import { projectStorage, workflowSession } from './desktopBinding'
import { browserStorage } from './persistence'
import { UniverseView } from './Universe'

type Props = {
  projectId: number | null
  projectName: string | null
  sessions: readonly UnifiedSession[]
  openSession: (session: UnifiedSession) => void
}

// The shell keys this boundary by project. An unrelated desktop render must
// neither reset the editor nor start another round of IPC reads.
export default function DesktopUniverse({ projectId, projectName, sessions, openSession }: Props) {
  const [reader] = useState(createHostWorkflowAdapter)
  const [storage] = useState(() => projectStorage(browserStorage(), projectId))
  const surface = useRef<HTMLElement>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (!surface.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width <= 820)
    })
    observer.observe(surface.current)
    return () => observer.disconnect()
  }, [])

  return (
    <section className="workbench-universe" aria-label="协作空间" ref={surface}>
      <UniverseView projectId={projectId} projectName={projectName} storage={storage}
        adapter={reader} narrow={narrow}
        sessionAction={node => {
          const session = workflowSession(sessions, projectId, node.agent, node.sessionId)
          return session ? () => openSession(session) : undefined
        }}
      />
    </section>
  )
}
