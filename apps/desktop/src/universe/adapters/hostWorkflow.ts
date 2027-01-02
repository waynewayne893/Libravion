// The adapter that reads the real host.
//
// It asks the host for the list of workflows, for one workflow and for the
// shared context of the project. Those are the only calls it makes: it never
// proposes, saves, changes, previews or dispatches anything, and the
// confirmation and the interlock stay with the host and with the human.

import { list as listWorkflows, read as readWorkflow, problem } from '../../workflow/host.ts'
import { categories, contextRequest } from '../../projectContextModel.ts'
import { projectProductivity, type PanelObservation } from './productivity.ts'
import { projectContextEntries } from './workflowProjection.ts'
import type { UniverseAdapter, UniverseProjection, WorkflowSummary } from './workflow.ts'
import type { Space } from '../model.ts'

const NO_BINDING = '这个空间没有绑定工作流，实例状态未知。'
const NO_FLOW = '宿主没有报告这个工作流，实例状态未知。'
const READ_FAILED = '工作流状态读取失败，实例状态未知。'
const UNAVAILABLE = '宿主报告该工作流暂时不可用，实例状态未知。'
const CONTEXT_FAILED = '共享上下文读取失败。'

async function readSnapshot(projectId: number, flowId: number, list: typeof listWorkflows) {
  let note: string | null = null
  let flow = null
  try {
    const rows = await list(projectId)
    const summary = rows.find((row) => row.id === flowId)
    if (!summary) {
      note = NO_FLOW
    } else if (summary.unavailable) {
      note = UNAVAILABLE
    } else {
      flow = await readWorkflow(projectId, flowId)
    }
  } catch (error) {
    note = problem(error, READ_FAILED)
  }

  let context = null
  try {
    const records = await contextRequest(projectId, 'list', {})
    if (records?.projectId !== projectId || !Array.isArray(records.entries)) throw new Error(CONTEXT_FAILED)
    context = {
      entries: projectContextEntries(records.entries, categories),
      note: null,
    }
  } catch (error) {
    context = { entries: [], note: problem(error, CONTEXT_FAILED) }
  }

  return { flow, note, context }
}

type Snapshot = Awaited<ReturnType<typeof readSnapshot>>

export function view(space: Space, { flow, note, context }: Snapshot, panel?: PanelObservation): UniverseProjection {
  const projection = projectProductivity(flow, space, panel)
  return {
    mode: 'live',
    ...(flow && { observed: {
      id: flow.id, projectId: flow.projectId, revision: flow.revision, state: flow.state,
      watch: flow.state === 'active' || flow.state === 'stopping' || flow.nodes.some(n => n.state === 'running'),
    } }),
    choices: projection.choices,
    planets: projection.planets,
    routes: projection.routes,
    nodes: projection.nodes,
    details: projection.details,
    controls: projection.controls.filter(action => action !== 'delete'),
    gates: projection.gates,
    issues: projection.issues,
    progress: projection.progress,
    timeline: projection.timeline,
    // The budget of the project, as the host reported it. The capsule reads
    // it; it is never computed here.
    projectBudget: projection.projectBudget,
    context,
    note: note ?? (flow?.budgetUnavailable ? '项目预算无法核对，暂时不能按轮次与并发上限判断派发。' :
      flow?.requirementsUnavailable ? '任务要求无法核对，暂时不能按偏好标定模型。' :
      flow?.executionUnavailable ? '执行身份无法核对，已阻止新派发。请在任务与验收中核对在途请求。' :
      flow?.publicationsUnavailable ? '项目摘录记录无法核对，暂时无法保存新摘录。' : null),
  }
}

export function createHostWorkflowAdapter(): UniverseAdapter {
  // A bound space and the workflow picker mount together. Share only
  // simultaneous reads; never keep a settled list as a permission check.
  const pending = new Map<number, ReturnType<typeof listWorkflows>>()
  const list: typeof listWorkflows = id => {
    const current = pending.get(id)
    if (current) return current
    const read = listWorkflows(id).finally(() => pending.delete(id))
    pending.set(id, read)
    return read
  }
  let cached: { key: string; read: ReturnType<typeof readSnapshot> } | undefined
  return {
    async project(space: Space, projectId: number | null, refresh?: number, panel?: PanelObservation): Promise<UniverseProjection> {
      const binding = space.workflow
      if (!binding || projectId === null || space.projectId !== projectId || binding.projectId !== projectId) {
        cached = undefined
        return {
          mode: 'live',
          planets: {},
          routes: {},
          nodes: {},
          details: {},
          controls: [],
          gates: [],
          issues: [],
          progress: null,
          timeline: null,
          context: null,
          note: projectId === null ? '未选择项目。可编辑本地布局，工作流与会话未连接。' : NO_BINDING,
        }
      }

      // A move or zoom changes only geometry. Reproject the same checked
      // snapshot until the binding changes or the user requests a refresh.
      const key = JSON.stringify([projectId, space.id, binding.flowId, refresh])
      if (refresh === undefined || cached?.key !== key) {
        cached = { key, read: readSnapshot(projectId, binding.flowId, list) }
      }
      return view(space, await cached.read, panel)
    },

    async poll(space, projectId, refresh, panel) {
      const binding = space.workflow
      const key = JSON.stringify([projectId, space.id, binding?.flowId, refresh])
      if (!binding || projectId !== space.projectId || projectId !== binding.projectId || cached?.key !== key)
        return { mode: 'live', note: NO_BINDING, planets: {}, routes: {}, gates: [], issues: [], progress: null, timeline: null }
      const previous = cached.read
      // Share the in-flight read with any drag/zoom, not a new list or a
      // full context fetch. A change of binding discards this cache object.
      cached.read = previous.then(async ({ context, flow }): Promise<Snapshot> => {
        try {
          if (!flow) throw new Error(READ_FAILED)
          const current = await readWorkflow(projectId, binding.flowId)
          if (current.revision < flow.revision) throw new Error(READ_FAILED)
          return { flow: current, note: null, context }
        } catch (error) {
          return { flow: null, note: problem(error, READ_FAILED), context: { entries: [], note: CONTEXT_FAILED } }
        }
      })
      return view(space, await cached.read, panel)
    },

    async flows(projectId: number): Promise<WorkflowSummary[]> {
      try {
        const rows = await list(projectId)
        return rows.map((row) => ({
          id: row.id,
          name: row.name,
          state: row.state,
          revision: row.revision,
          unavailable: row.unavailable === true,
        }))
      } catch {
        // A list that cannot be read is an empty list, not a guess.
        return []
      }
    },
  }
}
