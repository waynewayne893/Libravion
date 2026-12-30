import { previewPermissionDenied, previewPlan, type PreviewPlan, type PreviewStreamEvent } from './nativePreviewModel.ts'
import {
  createActivityState, eventCursor, reduceRuntimeEvent,
  type RecordedEvent, type RuntimeEvent,
} from './runtime.ts'
import {
  ACTIVITY_STAGES, RUNTIME_TURN_PROGRESS_KINDS, RUNTIME_TURN_SCOPED_KINDS,
  acceptPreviewStreamFrame, previewStreamObservedStage, previewStreamProgress, turnEventDisposition,
  type RuntimeTurnStatus,
} from './stateContract.ts'
import type { ActivityStage, UnifiedSession } from './unifiedSession.ts'

type RuntimeInput = {
  kind: 'runtime'
  scope: Pick<RuntimeEvent, 'runtimeId' | 'sessionId' | 'requestId' | 'threadId' | 'turnId'>
  /** Ordered channel events. The compact RecordedEvent timeline only retains the first delta. */
  events: readonly (RuntimeEvent | RecordedEvent)[]
}

type PreviewInput = {
  kind: 'preview'
  scope: Pick<PreviewStreamEvent, 'agent' | 'runtime' | 'transport' | 'session' | 'nativeSession' | 'request'>
  frames: readonly PreviewStreamEvent[]
}

export type ExecutionInput = RuntimeInput | PreviewInput |
  { kind: 'session'; session: Pick<UnifiedSession, 'activity'> }

type ExecutionRecord = {
  seq: number
  category: 'tool' | 'approval' | 'stop' | 'error' | 'message'
  title: string
  detail: string
}

export type ExecutionVisibility = {
  stage: ActivityStage
  reply: string | null
  publicSummary?: string
  plan?: PreviewPlan | null
  partial: boolean
  records: readonly ExecutionRecord[]
  /** Per-event counts only. A start and an end can describe the same change. */
  changes: readonly { seq: number; count: number }[]
}

const runtimeStages: Record<RuntimeTurnStatus, ActivityStage> = {
  idle: 'unknown', checking: 'checking', running: 'replying', completed: 'completed',
  failed: 'failed', rejected: 'notSent', unknown: 'unknown', reconciling: 'reconciling',
  reconciled: 'reconciled', reconciliation_blocked: 'unknown',
}

const stopLabels = new Map([
  ['cancel.requested', '已请求中断'], ['cancel.deferred', '中断已推迟'],
  ['cancel.sent', '已发送中断请求'], ['cancel.rejected', '中断请求被拒绝'],
  ['cancel.acknowledged', '已收到中断请求，等待终态'], ['cancel.timeout', '等待中断超时'],
  ['turn.terminated', '原生轮次已结束'], ['stop.confirmed', '已确认停止'],
  ['stop.unknown', '停止结果未知'],
])

const toolStates = new Map([
  ['inProgress', '执行中'], ['completed', '已完成'], ['failed', '失败'], ['declined', '被拒绝'],
])
const actions = new Map([
  ['command', '命令'], ['read', '读取文件'], ['write', '写入文件'], ['permissions', '权限'],
])
const decisions = new Map([
  ['allowed', '允许'], ['denied', '拒绝'], ['expired', '已过期'], ['cancelled', '已取消'],
])

function hasId(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0
}

function empty(stage: ActivityStage = 'unknown'): ExecutionVisibility {
  return { stage, reply: null, partial: false, records: [], changes: [] }
}

/** Only public assistant deltas may enter the conversation or the standalone view. */
export function publicReplyDelta({ kind, data }: RuntimeEvent): string | null {
  if (kind !== 'text.delta' || typeof data?.text !== 'string' || data.kind !== undefined ||
      (data.itemType !== undefined && data.itemType !== 'agentMessage')) return null
  return data.text
}

function projectRuntime({ scope, events }: RuntimeInput): ExecutionVisibility {
  if (!scope || !Array.isArray(events) || !hasId(scope.runtimeId) || !hasId(scope.requestId) ||
      scope.sessionId === null || !Number.isSafeInteger(scope.sessionId) || scope.sessionId <= 0 ||
      (scope.threadId !== null && !hasId(scope.threadId)) || (scope.turnId !== null && !hasId(scope.turnId))) return empty()

  const records: ExecutionRecord[] = []
  const changes: { seq: number; count: number }[] = []
  const chunks: string[] = []
  const summaries: string[] = []
  const requests = new Set<number>()
  const cursor = eventCursor()
  let state = createActivityState()
  let partial = false
  let channelGap = false
  let ended = false
  for (const event of events) {
    if (!event || event.runtimeId !== scope.runtimeId) continue
    // Sequence numbers belong to the runtime channel, including retired
    // requests. Consume them before selecting the owner of the displayed data.
    const order = cursor(event)
    if (order === 'ignored') continue
    if (order === 'gap' || ('gap' in event && event.gap)) channelGap = true
    if (event.sessionId !== scope.sessionId || event.requestId !== scope.requestId ||
        event.threadId !== scope.threadId || event.turnId !== scope.turnId) continue
    if (channelGap) partial = true
    if ('turnDisposition' in event && event.turnDisposition !== 'apply') continue
    const { kind, data, seq } = event
    // The public summary is separate from the reply. Never render raw payloads.
    if (RUNTIME_TURN_PROGRESS_KINDS.has(kind)) {
      if (ended || turnEventDisposition(state.activeTurn, event) !== 'apply') continue
      if (kind === 'provider.activity' && hasId(scope.threadId) && hasId(scope.turnId) &&
          hasId(data?.itemId) && (data?.method === 'item/started' || data?.method === 'item/completed')) {
        const done = data.method === 'item/completed'
        const title = data.itemType === 'userMessage' ? '用户消息'
          : data.itemType === 'agentMessage' ? '助手回复' : data.itemType === 'reasoning' ? '推理' : null
        if (title) records.push({ seq, category: 'message', title, detail: done ? '已完成' : '开始' })
        if (done && data.itemType === 'reasoning' && typeof data.publicSummary === 'string' &&
            data.publicSummary.trim() && data.publicSummary.length <= 65536) summaries.push(data.publicSummary)
      }
      if (kind === 'text.delta') {
        const text = publicReplyDelta(event)
        if (text === null) {
          partial = true
          continue
        }
        chunks.push(text)
        if ('turnDisposition' in event) partial = true
      }
      // Once running, progress cannot change the stage. Avoid rebuilding the
      // runtime's diagnostic state for every token in a long reply.
      if (state.activeTurn.status === 'running') continue
    }
    if (RUNTIME_TURN_SCOPED_KINDS.has(kind) || kind === 'turn.terminated' ||
        kind === 'stop.confirmed' || kind === 'stop.unknown') {
      // Reuse WS02 terminal, conflict and reconciliation policy. No timestamps
      // are inferred or displayed; this projection keeps no diagnostic log.
      const previous = state.activeTurn
      state = reduceRuntimeEvent(state, event, order, 0, { maxEvents: 0 })
      const current = state.activeTurn
      if (current.status !== previous.status) {
        if (kind === 'turn.failed') {
          records.push({ seq, category: 'error', title: '原生轮次', detail: data?.status === 'interrupted' ? '已中断' : '执行失败' })
        } else if (kind === 'reconciliation.blocked') {
          records.push({ seq, category: 'error', title: '结果核对', detail: '核对受阻' })
        }
      }
    }

    const fixture = data?.source === 'fixture' ? '合成数据 · ' : ''
    const stop = stopLabels.get(kind)
    if (stop) {
      if (kind === 'turn.terminated' || kind === 'stop.confirmed') ended = true
      const interrupted = kind === 'turn.terminated' && data?.status === 'interrupted'
      records.push({ seq, category: 'stop', title: '中断与终态', detail: interrupted ? '原生轮次已中断' : stop })
    } else if (kind === 'tool.started' || kind === 'tool.ended') {
      const name = data?.kind === 'command' ? '命令' : data?.kind === 'fileChange' ? '文件变更' : '工具类型未报告'
      const phase = kind === 'tool.started' ? '开始' : '结束'
      const status = toolStates.get(data?.status ?? '') ?? '状态未报告'
      const permission = data?.authorized === true ? '已授权' : data?.authorized === false ? '未授权' : '授权未报告'
      records.push({ seq, category: 'tool', title: fixture + name + ' · ' + phase, detail: status + ' · ' + permission })
      const count = data?.changeCount
      if (data?.kind === 'fileChange' && typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
        changes.push({ seq, count })
      }
    } else if (kind === 'approval.requested') {
      requests.add(seq)
      const action = actions.get(data?.action ?? '') ?? '操作未报告'
      records.push({ seq, category: 'approval', title: fixture + '请求审批 · ' + action,
        detail: data?.available === false ? '审批不可用' : data?.available === true ? '待审批' : '可用性未报告' })
    } else if (kind === 'approval.resolved') {
      const ref = data?.requestSeq
      const title = ref !== undefined && requests.has(ref) ? '审批结果 · #' + ref : '审批结果 · 请求未关联'
      records.push({ seq, category: 'approval', title: fixture + title, detail: decisions.get(data?.decision ?? '') ?? '决定未报告' })
    }
  }
  // Native termination alone cannot prove that the turn was committed.
  const unresolved = ended || state.stopState.stopUnknown?.active
  const stage = unresolved && state.activeTurn.status === 'running' ? 'unknown' : runtimeStages[state.activeTurn.status]
  return { stage, reply: chunks.join('') || null, partial, records, changes,
    ...(summaries.length ? { publicSummary: summaries.join('\n') } : {}) }
}

function projectPreview({ scope, frames }: PreviewInput): ExecutionVisibility {
  if (!scope || !Array.isArray(frames) ||
      ![scope.agent, scope.session, scope.request, scope.transport, scope.runtime, scope.nativeSession].every(hasId)) {
    return empty()
  }
  const view = empty()
  const chunks: string[] = []
  const records: ExecutionRecord[] = []
  let progress = previewStreamProgress()
  for (const frame of frames) {
    if (!frame || frame.agent !== scope.agent || frame.session !== scope.session || frame.request !== scope.request ||
        frame.runtime !== scope.runtime || frame.nativeSession !== scope.nativeSession || frame.transport !== scope.transport) continue
    const verdict = acceptPreviewStreamFrame(progress, frame)
    if (!verdict.accepted) {
      if (verdict.reason === 'out-of-order' || verdict.reason === 'unknown-kind') view.partial = true
      continue
    }
    progress = verdict.progress
    if (previewPermissionDenied(frame)) {
      records.push({ seq: frame.sequence, category: 'approval', title: '已拒绝工具权限请求', detail: '未授予执行权限' })
      continue
    }
    const plan = previewPlan(frame)
    if (plan !== undefined) {
      view.plan = plan
      continue
    }
    view.stage = previewStreamObservedStage(frame.kind, frame.payload) ?? 'unknown'
    if (frame.kind === 'delta') {
      if (typeof frame.payload === 'string') chunks.push(frame.payload)
      else view.partial = true
    }
  }
  return { ...view, records, reply: chunks.join('') || null }
}

export function projectExecutionVisibility(input: ExecutionInput | null): ExecutionVisibility {
  if (input?.kind === 'runtime') return projectRuntime(input)
  if (input?.kind === 'preview') return projectPreview(input)
  const stage = input?.kind === 'session' ? input.session?.activity?.stage : undefined
  return empty(stage && ACTIVITY_STAGES.includes(stage) ? stage : 'unknown')
}
