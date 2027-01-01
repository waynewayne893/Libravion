import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Workflow } from 'lucide-react'
import type { Domain, Flow, Summary, WorkflowPanelProps } from './workflow/contract'
import { Editor, type Draft } from './workflow/Editor'
import { layers, lengthOf, limits } from './workflow/model'
import { Stamp, Status, TextField } from './workflow/Parts'
import { Run } from './workflow/Run'
import { MethodLibrary } from './workflow/MethodLibrary'
import { ManageMethods } from './workflow/SharedMethods'
import { EnergyPanel } from './workflow/EnergyPanel'
import { BudgetPanel } from './workflow/ProjectBudget'
import { Queue } from './workflow/Queue'
import { Relay } from './workflow/Relay'
import { blank, templates } from './workflow/templates'
import * as host from './workflow/host'
import './workflow/panel.css'

export type { WorkflowPanelProps } from './workflow/contract'

type Page = { view: 'list' } | { view: 'relay' } | { view: 'edit'; draft: Draft } | { view: 'run'; id: number; initial?: Flow; node?: string }

function Library({ projectId, visible, navigate, energy }: Pick<WorkflowPanelProps, 'energy'> & {
  projectId: number
  visible: boolean
  navigate: (page: Page) => void
}) {
  const [rows, setRows] = useState<Summary[] | null>(null)
  const [version, setVersion] = useState(0)
  const [loading, setLoading] = useState(false)
  const [goal, setGoal] = useState('')
  const [domain, setDomain] = useState<Domain | ''>('')
  const [splitItems, setSplitItems] = useState(false)
  const [planning, setPlanning] = useState(false)
  const [queue, setQueue] = useState(false)
  const [error, setError] = useState('')
  const [planError, setPlanError] = useState('')
  const planningRef = useRef(false)

  useEffect(() => {
    if (!visible) return
    let current = true
    setLoading(true)
    setError('')
    host.list(projectId).then(result => {
      if (current) setRows(result)
    }).catch(e => {
      if (current) setError(host.problem(e, '暂时无法读取工作流，请刷新列表。'))
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [projectId, version, visible])

  async function plan(review: boolean | 'productivity' = false) {
    if (planningRef.current || !goal.trim() || lengthOf(goal) > limits.goal) return
    planningRef.current = true
    setPlanning(true)
    setPlanError('')
    try {
      const proposal = review === 'productivity'
        ? await host.proposeProductivity(projectId, goal.trim(), domain || null, splitItems)
        : await host.propose(projectId, goal.trim(), review)
      navigate({ view: 'edit', draft: { ...proposal, prior: null } })
    } catch (e) {
      setPlanError(host.problem(e, '暂时无法生成建议，可直接手动创建。'))
    } finally {
      planningRef.current = false
      setPlanning(false)
    }
  }

  function create(definition = blank(goal)) {
    navigate({ view: 'edit', draft: {
      definition: { ...definition, goal: goal.trim() || definition.goal },
      reasons: [], prior: null,
    } })
  }

  // Preserve the local goal across collapse without mounting an inactive
  // editor into a project that may have no connected chat session.
  if (!visible) return null
  return <div className="wf-stack">
    <div className="wf-stack">
      <TextField label="想完成什么？" rows={2} limit={limits.goal}
        value={goal} disabled={planning} onChange={setGoal}
        hint="按本地规则拆分目标，不调用模型。可先调整节点和预算，再保存草稿。" />
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" className="wf-primary" disabled={planning || !goal.trim() || lengthOf(goal) > limits.goal}
          onClick={() => plan()}>{planning ? '正在规划…' : '生成建议计划'}</button>
        <button tabIndex={0} type="button" disabled={planning || !goal.trim() || lengthOf(goal) > limits.goal}
          onClick={() => plan(true)}>双 Agent 交接与复核</button>
        <button tabIndex={0} type="button" disabled={planning} onClick={() => create()}>手动新建</button>
      </div>
      <div className="lr-toolbar">
        <label>生产力场景
          <select aria-label="生产力场景" disabled={planning} value={domain} onChange={e => setDomain(e.target.value as Domain | '')}>
            <option value="">从目标识别</option>
            <option value="software">软件研发</option>
            <option value="empirical">金融实证</option>
            <option value="research">学术研究</option>
          </select>
        </label>
        <label className="wf-check">
          <input type="checkbox" aria-label="按清单逐项交付" disabled={planning} checked={splitItems}
            onChange={e => setSplitItems(e.target.checked)} />
          按清单逐项交付
        </label>
        <button tabIndex={0} type="button" disabled={planning || !goal.trim() || lengthOf(goal) > limits.goal}
          onClick={() => plan('productivity')}>生成分工与复核计划</button>
      </div>
      <small>生成分工与复核计划时，可单独写一行「验收标准：…」。执行与复核节点会沿用该要求。所有 Agent 都会看到总目标。</small>
      {splitItems && <small>共同要求写在前面，再用连续编号或同一种项目符号逐行列出 2 至 4 项。可在单项任务的下一行写「本项验收：列出全部假设」。每项单独执行和人工交接，计划共需 5 至 7 轮。</small>}
      {planError && <p className="wf-error" role="alert">{planError}</p>}
    </div>
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={planning} aria-expanded={queue} onClick={() => setQueue(!queue)}>
        {queue ? '收起任务队列' : '本项目任务队列'}
      </button>
      <button tabIndex={0} type="button" disabled={planning} onClick={() => navigate({ view: 'relay' })}>任务接续卡</button>
    </div>
    <EnergyPanel energy={energy} projectId={projectId} />
    <MethodLibrary projectId={projectId} open={id => navigate({ view:'run', id })}
      choose={proposal => navigate({ view: 'edit', draft: { ...proposal, prior: null } })} />
    <ManageMethods projectId={projectId} />
    <BudgetPanel key={projectId} projectId={projectId} disabled={planning} />
    {queue && <Queue projectId={projectId} open={(id, node) => navigate({ view: 'run', id, node })} />}
    <details>
      <summary>从模板创建 · {templates.length}</summary>
      <div className="wf-templates">
        {templates.map(template => <button tabIndex={0} className="lr-card" type="button" key={template.name} disabled={planning}
          onClick={() => create(template)}>
          <strong>{template.name} · {template.nodes.length} 个节点</strong>
          <small>{layers(template.nodes)?.map(group => group.map(node => node.title).join('、')).join(' → ')}</small>
        </button>)}
      </div>
    </details>
    <div className="wf-line">
      <strong>本项目的工作流{rows && ' · ' + rows.length}</strong>
      <button tabIndex={0} type="button" disabled={loading || planning} onClick={() => setVersion(value => value + 1)}>刷新列表</button>
    </div>
    {error && <p className="wf-error" role="alert">{error}{rows && ' 当前显示上次读取的记录。'}</p>}
    {loading && <small role="status">正在读取工作流…</small>}
    {rows?.length === 0 && !error && !loading &&
      <p className="lr-empty">还没有保存的工作流。可以先试用「通用交付」，由你提交成果并验收。</p>}
    <div>
      {rows?.map(row => row.unavailable ? <div className="lr-row" key={row.id} role="status">
        <span className="wf-field">
          <strong>工作流 #{row.id} 暂不可用</strong>
          <small>记录无法核对。已保留原始数据和未结请求，请核对备份。</small>
        </span>
      </div> : <button tabIndex={0} className="lr-row" key={row.id} type="button" disabled={planning}
        onClick={() => navigate({ view: 'run', id: row.id })}>
        <span className="wf-field">
          <strong>{row.name}</strong>
          <small>#{row.id} · 版本 {row.revision} · <Stamp time={row.updatedAt} /></small>
        </span>
        <Status state={row.state} />
      </button>)}
    </div>
  </div>
}

function ProjectWorkflows(props: WorkflowPanelProps) {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<Page>({ view: 'list' })
  const id = useId()
  const home = () => setPage({ view: 'list' })
  return <section className="alpha2-card workflow-panel" aria-label="项目工作流">
    <button tabIndex={0} type="button" className="wf-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Workflow aria-hidden="true" />
      <strong>工作流</strong>
      <small>{page.view === 'edit' ? '草稿编辑' : page.view === 'run' ? '运行详情' : page.view === 'relay' ? '任务接续卡' : '规划任务、交接与验收'}</small>
      {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
    </button>
    <div id={id} className="lr-page" hidden={!open}>
      {page.view === 'list' && <Library energy={props.energy} projectId={props.projectId} visible={open} navigate={setPage} />}
      {open && page.view === 'relay' && <Relay projectId={props.projectId} back={home} />}
      {page.view === 'edit' && <Editor sessions={props.sessions} energy={props.energy} projectId={props.projectId} draft={page.draft}
        onSaved={flow => setPage({ view: 'run', id: flow.id, initial: flow })}
        onCancel={() => page.draft.prior ? setPage({ view: 'run', id: page.draft.prior.id }) : home()} />}
      {page.view === 'run' && <Run {...props} visible={open} id={page.id} selectedNode={page.node} initial={page.initial}
        onBack={home} onEdit={draft => setPage({ view: 'edit', draft })} />}
    </div>
  </section>
}

export function WorkflowPanel(props: WorkflowPanelProps) {
  return <ProjectWorkflows key={props.projectId} {...props} />
}
