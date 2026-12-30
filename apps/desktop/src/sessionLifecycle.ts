import { productByHost } from './productAgents.ts'
import { activityStageIsActive, type UnifiedSession } from './unifiedSession.ts'

export type LifecycleAction = 'archive' | 'restore' | 'move'
export type LifecycleChange = {
  action: LifecycleAction
  expectedProjectId: number | null
  projectId: number | null
  expectedRevision: number
  expectedTurns: number
}

// Titles belong to local history. Never send an ACP frame or infer a target from
// the current pane. Older preview hosts only support move/archive/restore.
export function canRenameSession(session: UnifiedSession) {
  const id = session.sourceId
  if (session.agentId === 'codex') {
    return session.key === 'codex:' + id && Number.isSafeInteger(Number(id)) && Number(id) > 0 && String(Number(id)) === id
  }
  return session.localTitleSupported === true && !!id.trim() && Object.entries(productByHost)
    .some(([host, agent]) => agent === session.agentId && session.key === host + ':' + id)
}

export type SessionOperation = LifecycleAction | { rename: string }
type RenameChange = Omit<LifecycleChange, 'action'> & { action: 'rename'; name: string }
export type ChangeSession = (target: UnifiedSession, action: SessionOperation, project: number | null) => Promise<boolean>

export function titleIssue(value: string) {
  const name = value.trim()
  if (!name) return '请输入会话名称。'
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(name)) return '会话名称不能包含控制字符。'
  if (new TextEncoder().encode(name).length > 240) return '会话名称过长，请缩短到 240 字节以内。'
  return ''
}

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
  action: SessionOperation, projectId: number | null): LifecycleChange | RenameChange | null {
  const stamp = target.lifecycle
  if (!current || !current.lifecycle || !stamp ||
      current.key !== target.key || current.agentId !== target.agentId || current.sourceId !== target.sourceId ||
      current.projectId !== target.projectId || stamp.revision !== current.lifecycle.revision ||
      stamp.turns !== current.lifecycle.turns || stamp.archived !== current.lifecycle.archived ||
      lifecycleBlock(current) || lifecycleBlock(target) ||
      (action === 'restore') !== stamp.archived || (action === 'move') !== (projectId !== target.projectId) ||
      (projectId !== null && (!Number.isSafeInteger(projectId) || projectId < 1))) return null
  const guard = {
    projectId, expectedProjectId: target.projectId,
    expectedRevision: stamp.revision, expectedTurns: stamp.turns,
  }
  if (typeof action === 'object') {
    if (!canRenameSession(current) || !canRenameSession(target) ||
        current.title !== target.title || titleIssue(action.rename) || action.rename.trim() === target.title) return null
    return { ...guard, action: 'rename', name: action.rename.trim() }
  }
  return { ...guard, action }
}

export function confirmsChange(row: { archived?: boolean; lifecycleRevision?: number; projectId?: number | null; name?: string } | undefined,
  change: LifecycleChange | RenameChange) {
  return row?.archived === (change.action === 'archive') &&
    row.lifecycleRevision === change.expectedRevision + 1 && row.projectId === change.projectId &&
    (change.action !== 'rename' || row.name === change.name)
}
