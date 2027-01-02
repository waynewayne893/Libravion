import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as host from '../workflow/host'
import type { CollaborationTemplate } from '../workflow/collaboration'
import { type Agent, type EventPage, type Flow, type Proposal, type WorkflowPanelProps } from '../workflow/contract'
import type { LayoutReview, ProposedLayout } from '../workflow/layout'
import { Editor, type Draft } from '../workflow/Editor'
import { Run } from '../workflow/Run'
import { currentSpace, expired, inspect, prepareCanvasRejection, suggestFirst, type WorkflowScope } from './workflowScope'
import { projectProductivity, type PanelObservation } from './adapters/productivity'
import { nodeActionLabels } from './adapters/workflow'
import './workflowDialog.css'
import type { UnifiedSession } from '../unifiedSession'
import { createHostWorkflowAdapter } from './adapters/hostWorkflow'
import { projectStorage, workflowSession } from './desktopBinding'
import { browserStorage } from './persistence'
import { UniverseView } from './Universe'

type Props = {
  projectId: number | null
  projectName: string | null
  sessions: readonly UnifiedSession[]
  workflowHost?: WorkflowPanelProps | undefined
  openSession: (session: UnifiedSession) => void
}

type Page =
  | { view: 'edit'; scope: WorkflowScope; draft: Draft }
  | { view: 'run'; scope: WorkflowScope; flow: Flow; selected?: string | undefined; action?: string | undefined; reason?: string | undefined }

function WorkflowDialog({ page, panel, close, edit, saved, map }: {
  page: Page
  panel: WorkflowPanelProps
  close: () => void
  edit: (draft: Draft) => void
  saved: (value: Flow) => void
  map: (value: Flow) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => el?.close()
  }, [])
  useLayoutEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0
  }, [page.view])
  return <dialog ref={dialog} className="workflow-panel universe-workflow-dialog"
    aria-label={page.view === 'edit' ? '审阅工作流方案' : '任务与验收'}
    onCancel={e => { e.preventDefault(); if (page.view === 'run') close() }}>
    <div className="lr-page">
      {page.view === 'edit' ?
        <Editor sessions={panel.sessions} energy={panel.energy} projectId={panel.projectId} draft={page.draft} onSaved={saved} onCancel={close} /> :
        <>
          {page.action && <p className="wf-note" role="status">
            已定位“{nodeActionLabels[page.action]}”对应的任务。请核对当前状态后操作。
          </p>}
          {page.reason && <p className="wf-note" role="status">
            待核对原因：{page.reason}
          </p>}
          <Run {...panel} key={page.flow.id} id={page.flow.id} initial={page.flow}
            visible selectedNode={page.selected} onBack={close} onEdit={edit} onMap={map} />
        </>}
    </div>
  </dialog>
}

// The shell keys this boundary by project. An unrelated desktop render must
// neither reset the editor nor start another round of IPC reads.
export default function DesktopUniverse({ projectId, projectName, sessions, openSession, workflowHost }: Props) {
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

  const panel = projectId !== null && workflowHost?.projectId === projectId ? workflowHost : undefined
  const [page, setPage] = useState<Page>()
  const [notice, setNotice] = useState('')
  const locked = useRef(false)
  const alive = useRef(false)
  const latest = useRef({ sessions, openSession, panel, page })
  useLayoutEffect(() => {
    latest.current = { sessions, openSession, panel, page }
  })
  useLayoutEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  function close() {
    if (!alive.current) return
    setPage(undefined)
    page?.scope.refresh()
    setNotice('')
  }

  // Check both the current UI binding and a fresh host observation. Opening
  // a node never sends a message, accepts an output or confirms a preview.
  async function perform(scope: WorkflowScope,
    operation: (id: number, current: () => boolean) => Promise<void>) {
    if (locked.current || projectId === null || !alive.current) return
    const current = () => alive.current && scope.current() && latest.current.page === page
    if (!current()) return
    locked.current = true
    setNotice('正在核对工作流…')
    try {
      currentSpace(scope, projectId)
      await operation(projectId, current)
      if (alive.current) setNotice('')
    } catch {
      if (alive.current) {
        setNotice(expired)
        if (page?.view === 'run') setPage(undefined)
        scope.refresh()
      }
    } finally {
      locked.current = false
    }
  }
  function onRequestAction(planetId: string, action: string, scope: WorkflowScope, reason?: string) {
    void perform(scope, async (project, current) => {
      const { flow, node } = await inspect(scope, project, { kind: 'node', planetId, action }, host.read)
      if (current() && node && latest.current.panel?.projectId === project)
        setPage({ view: 'run', scope, flow, selected: node.id, action, reason })
    })
  }
  function onRequestControl(control: string, scope: WorkflowScope) {
    void perform(scope, async (project, current) => {
      const checked = await inspect(scope, project, { kind: 'control', control }, host.read)
      if (!checked.control || !current() || latest.current.panel?.projectId !== project) return
      const { id, revision } = checked.flow
      const next = await host.change(project, { op: 'control', flow: { id, revision }, action: checked.control })
      if (!next || next.revision <= revision) throw new Error(expired)
      if (current()) scope.refresh()
    })
  }
  function onTakeOverNode(planetId: string, scope: WorkflowScope) {
    void perform(scope, async (project, current) => {
      const { flow } = await inspect(scope, project, { kind: 'open' }, host.read)
      const previous = scope.projection.nodes?.[planetId]
      const projected = projectProductivity(flow, scope.space, latest.current.panel).nodes[planetId]
      if (!previous || !projected || !projected.canTakeOver || projected.id !== previous.id) {
        throw new Error(expired)
      }
      const next = await host.change(project, {
        op: 'takeOver',
        flow: { id: flow.id, revision: flow.revision },
        nodeId: projected.id,
      })
      if (!next || next.revision <= flow.revision) throw new Error(expired)
      if (current()) scope.refresh()
    })
  }
  function onOpenWorkflow(scope: WorkflowScope, handoffFrom?: string) {
    void perform(scope, async (project, current) => {
      const { flow, node } = await inspect(scope, project,
        handoffFrom ? { kind: 'handoff', planetId: handoffFrom } : { kind: 'open' }, host.read)
      if (current()) setPage({ view: 'run', scope, flow, selected: node?.handoffNodeId })
    })
  }
  function onProposeGoal(agent: Agent, goal: string, scope: WorkflowScope, review: boolean) {
    void perform(scope, async (project, current) => {
      const proposal = await host.propose(project, goal.trim(), review)
      if (current() && latest.current.panel?.projectId === project)
        setPage({ view: 'edit', scope, draft: { ...suggestFirst(proposal, agent), prior: null } })
    })
  }
  async function onCaptureTemplate(scope: WorkflowScope) {
    let result:CollaborationTemplate | undefined
    await perform(scope, async (project,current) => {
      const { flow }=await inspect(scope,project,{kind:'open'},host.read)
      if (!current() || flow.state !== 'done') throw new Error(expired)
      const doc=await host.captureTemplate(project,flow)
      if (current()) result=doc
    })
    return result
  }
  function onProposeTemplate(template: CollaborationTemplate, goal:string, scope:WorkflowScope) {
    void perform(scope, async (project,current) => {
      const draft=await host.proposeTemplate(project,template,goal)
      if (current() && latest.current.panel?.projectId === project)
        setPage({view:'edit',scope,draft:{...draft,prior:null}})
    })
  }
  function onProposeLayout(layout: ProposedLayout, review: LayoutReview, scope: WorkflowScope) {
    void perform(scope, async (project, current) => {
      const draft = await host.proposeLayout(project, layout, review)
      if (current() && latest.current.panel?.projectId === project)
        setPage({ view: 'edit', scope, draft: { ...draft, prior: null } })
    })
  }
  function onApplyMethodProposal(proposal: Proposal, scope: WorkflowScope) {
    if (projectId === null || !alive.current || latest.current.panel?.projectId !== projectId) return
    setPage({ view: 'edit', scope, draft: { ...proposal, prior: null } })
  }
  function onOpenWorkflowId(flowId: number, scope: WorkflowScope) {
    void perform(scope, async (project, current) => {
      const flow = await host.read(project, flowId)
      if (current() && latest.current.panel?.projectId === project)
        setPage({ view: 'run', scope, flow })
    })
  }
  async function onPrepareRejection(planetId: string, reason: string, scope: WorkflowScope) {
    if (projectId === null || !alive.current || latest.current.panel?.projectId !== projectId) {
      throw new Error(expired)
    }
    return prepareCanvasRejection(scope, projectId, planetId, reason, host)
  }
  async function onLoadEarlierEvents(before: number, scope: WorkflowScope): Promise<EventPage> {
    if (projectId === null || !alive.current) throw new Error(expired)
    currentSpace(scope, projectId)
    const ref = scope.projection.observed
    if (!ref || ref.projectId !== projectId) throw new Error(expired)
    return host.earlierEvents(projectId, { id: ref.id, revision: ref.revision }, before)
  }
  function map(flow: Flow) {
    if (!page || page.view !== 'run') return
    const scope = page.scope
    void perform(scope, async (project, current) => {
      const fresh = await host.read(project, flow.id)
      if (!current() || fresh.revision !== flow.revision) throw new Error(expired)
      scope.map(fresh)
      close()
    })
  }
  const panelObservation = useMemo<PanelObservation | undefined>(() => (
    panel ? { projectId: panel.projectId, sessions: panel.sessions, energy: panel.energy } : undefined
  ), [panel?.projectId, panel?.sessions, panel?.energy])
  return (
    <section className="workbench-universe" aria-label="协作空间" ref={surface}>
      {notice && !page && <span className="universe-workflow-notice" role="status">{notice}</span>}
      <UniverseView projectId={projectId} projectName={projectName} storage={storage}
        adapter={reader} narrow={narrow} covered={!!page && !!panel}
        energy={panel?.energy}
        panelObservation={panelObservation}
        {...(panel ? { onRequestAction, onRequestControl, onTakeOverNode, onOpenWorkflow, onProposeGoal, onCaptureTemplate, onProposeTemplate, onProposeLayout, onApplyMethodProposal, onOpenWorkflowId, onPrepareRejection, onLoadEarlierEvents } : {})}
        sessionAction={(node, scope) => {
          const id = scope.space.planets.find(planet => planet.nodeId === node.id)?.id
          if (!id || !workflowSession(sessions, projectId, node.agent, node.sessionId)) return
          return () => void perform(scope, async (project, current) => {
            const result = await inspect(scope, project, { kind: 'session', planetId: id }, host.read)
            const next = result.node
            const session = next && workflowSession(latest.current.sessions, project, next.agent, next.sessionId)
            if (!session || !current()) throw new Error(expired)
            latest.current.openSession(session)
          })
        }}
      />
      {page && panel && <WorkflowDialog page={page} panel={panel} close={close} map={map}
        edit={draft => setPage({ view: 'edit', scope: page.scope, draft })}
        saved={flow => {
          if (alive.current && page === latest.current.page && flow.projectId === projectId)
            setPage({ view: 'run', scope: page.scope, flow })
        }} />}
    </section>
  )
}
