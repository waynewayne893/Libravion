// The adapter that reads the real host.
//
// It asks the host for the list of workflows, for one workflow and for the
// shared context of the project. Those are the only calls it makes: it never
// proposes, saves, changes, previews or dispatches anything, and the
// confirmation and the interlock stay with the host and with the human.

import { list as listWorkflows, read as readWorkflow, problem } from '../../workflow/host.ts'
import { categories, contextRequest } from '../../projectContextModel.ts'
import { projectContextEntries, projectFlow } from './workflowProjection.ts'
import type { UniverseAdapter, UniverseProjection, WorkflowSummary } from './workflow.ts'
import type { Space } from '../model.ts'

const NO_BINDING = '这个空间没有绑定工作流，实例状态未知。'
const NO_FLOW = '宿主没有报告这个工作流，实例状态未知。'
const READ_FAILED = '工作流状态读取失败，实例状态未知。'
const UNAVAILABLE = '宿主报告该工作流暂时不可用，实例状态未知。'
const CONTEXT_FAILED = '共享上下文读取失败。'

async function readSnapshot(projectId: number, flowId: number) {
  let note: string | null = null
  let flow = null
  try {
    const rows = await listWorkflows(projectId)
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

export function createHostWorkflowAdapter(): UniverseAdapter {
  let cached: { key: string; read: ReturnType<typeof readSnapshot> } | undefined
  return {
    async project(space: Space, projectId: number | null, refresh?: number): Promise<UniverseProjection> {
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
          context: null,
          note: projectId === null ? '未选择项目。可编辑本地布局，工作流与会话未连接。' : NO_BINDING,
        }
      }

      // A move or zoom changes only geometry. Reproject the same checked
      // snapshot until the binding changes or the user requests a refresh.
      const key = JSON.stringify([projectId, space.id, binding.flowId, refresh])
      if (refresh === undefined || cached?.key !== key) {
        cached = { key, read: readSnapshot(projectId, binding.flowId) }
      }
      const { flow, context, note } = await cached.read
      const projection = projectFlow(flow, space)
      return {
        mode: 'live',
        choices: flow?.definition.nodes.map(({ id, title, agent, kind }) => ({ id, title, agent, kind })) ?? [],
        planets: projection.planets,
        routes: projection.routes,
        nodes: projection.nodes,
        details: projection.details,
        controls: projection.controls,
        context,
        note,
      }
    },

    async flows(projectId: number): Promise<WorkflowSummary[]> {
      try {
        const rows = await listWorkflows(projectId)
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
