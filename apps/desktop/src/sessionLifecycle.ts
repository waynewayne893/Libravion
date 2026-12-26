import { activityStageIsActive, type UnifiedSession } from './unifiedSession.ts'

export type LifecycleAction = 'archive' | 'restore' | 'move'
export type LifecycleChange = {
  action: LifecycleAction
  expectedProjectId: number | null
  projectId: number | null
  expectedRevision: number
  expectedTurns: number
}

export type ChangeSession = (target: UnifiedSession, action: LifecycleAction, project: number | null) => Promise<boolean>

export function lifecycleBlock(session: UnifiedSession): string {
  if (session.status === 'running' || activityStageIsActive(session.activity?.stage)) {
    return '请等待任务结束后再管理这段会话。'
  }
  if (session.status !== 'idle' || session.activity?.stage === 'unknown') {
    return '请先核对任务结果，再管理这段会话。'
  }
  if (!session.lifecycle) return '当前版本未提供会话管理能力。'
  const { blocked, turns, revision, archived } = session.lifecycle
  if (blocked !== false || typeof archived !== 'boolean' || !Number.isSafeInteger(turns) || turns < 0 ||
      !Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) {
    return '会话受保护或状态尚未确认，暂时不能更改。'
  }
  return ''
}

export function prepareChange(current: UnifiedSession | undefined, target: UnifiedSession,
  action: LifecycleAction, projectId: number | null): LifecycleChange | null {
  const stamp = target.lifecycle
  if (!current || !current.lifecycle || !stamp ||
      current.key !== target.key || current.agentId !== target.agentId || current.sourceId !== target.sourceId ||
      current.projectId !== target.projectId || stamp.revision !== current.lifecycle.revision ||
      stamp.turns !== current.lifecycle.turns || stamp.archived !== current.lifecycle.archived ||
      lifecycleBlock(current) || lifecycleBlock(target) ||
      (action === 'restore') !== stamp.archived || (action === 'move') !== (projectId !== target.projectId) ||
      (projectId !== null && (!Number.isSafeInteger(projectId) || projectId < 1))) return null
  return {
    action, projectId, expectedProjectId: target.projectId,
    expectedRevision: stamp.revision, expectedTurns: stamp.turns,
  }
}

export function confirmsChange(row: { archived?: boolean; lifecycleRevision?: number; projectId?: number | null } | undefined,
  change: LifecycleChange) {
  return row?.archived === (change.action === 'archive') &&
    row.lifecycleRevision === change.expectedRevision + 1 && row.projectId === change.projectId
}
