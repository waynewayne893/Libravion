import { Activity, FileDiff, ListChecks, MessageSquareText, ShieldCheck, Wrench } from 'lucide-react'
import type { ActivityStage } from './unifiedSession'
import { projectExecutionVisibility, type ExecutionInput } from './executionVisibilityModel'
import { previewPlanLabel } from './nativePreviewModel'
import { conversationText } from './conversationText'
import type { ConversationExecution } from './workbenchActivity'
import './executionVisibility.css'

const statusLabels: Record<ActivityStage, string> = {
  submitting: '正在提交', checking: '正在核查', registered: '请求已登记', replying: '执行中',
  saving: '原生轮次已结束，正在保存', cancelling: '已请求取消，等待确认', cancelled: '已取消',
  completed: '已完成', incomplete: '回复不完整', failed: '失败或中断', notSent: '未发送',
  unknown: '状态未知', reconciling: '正在核对结果', reconciled: '已核对',
}

const icons = { message: MessageSquareText, tool: Wrench, approval: ShieldCheck, error: Activity, stop: Activity }

/** A read-only view of one caller-selected request. No IPC, controls, or timers. */
export function ExecutionVisibilityPanel({ input, conversation }: {
  input: ExecutionInput | null
  conversation?: Pick<ConversationExecution, 'stage' | 'waitingApproval'>
}) {
  const view = projectExecutionVisibility(input)
  const { reply, records, partial, changes } = view
  const stage = conversation?.stage ?? view.stage
  const status = <span role="status" data-stage={stage}>
    {conversation?.waitingApproval ? '等待审批' : statusLabels[stage]}
  </span>
  const latest = records.at(-1)
  const body = (
      <div className="execution-visibility__body">
        {!conversation && <>
          <h3><MessageSquareText aria-hidden="true" size={14} />流式回复</h3>
          <p dir="auto" className="execution-visibility__reply">{reply && conversationText(reply) || '未报告'}</p>
        </>}
        {partial && <p className="execution-visibility__warning">{conversation
          ? '仅展示保留的执行事件，回复见对话正文。' : '事件记录不完整，仅展示已收到的内容。'}</p>}
        {records.length > 0 && (
          <ol aria-label="执行事件">
            {records.map(record => {
              const Icon = icons[record.category]
              return (
                <li key={record.seq} data-event={record.category}>
                  <Icon aria-hidden="true" size={14} />
                  <div>
                    <span>{record.title}</span>
                    <p>{record.detail}</p>
                  </div>
                  <span className="execution-visibility__seq">#{record.seq}</span>
                </li>
              )
            })}
          </ol>
        )}
        <dl>
          <div><dt><ListChecks aria-hidden="true" size={14} />执行计划</dt><dd>{view.plan ? previewPlanLabel(view.plan) : '未报告'}</dd></div>
          <div><dt><MessageSquareText aria-hidden="true" size={14} />公开思考摘要</dt><dd>{view.publicSummary && conversationText(view.publicSummary) || '未报告'}</dd></div>
          {!records.some(record => record.category === 'tool') &&
            <div><dt><Wrench aria-hidden="true" size={14} />工具调用</dt><dd>未报告</dd></div>}
          {!records.some(record => record.category === 'approval') &&
            <div><dt><ShieldCheck aria-hidden="true" size={14} />审批</dt><dd>未报告</dd></div>}
          <div>
            <dt><FileDiff aria-hidden="true" size={14} />Diff</dt>
            <dd>
              {changes.map(change => <p key={change.seq}>#{change.seq} 报告 {change.count} 项变更</p>)}
              {changes.length ? '明细不可用' : '未报告'}
            </dd>
          </div>
        </dl>
      </div>
  )
  if (conversation) {
    return (
      <details className="execution-visibility is-inline" aria-label="执行过程">
        <summary className="execution-visibility__heading">
          <span><Activity aria-hidden="true" size={15} />执行过程</span>
          {latest && <span className="execution-visibility__latest">{latest.title} · {latest.detail}</span>}
          {status}
        </summary>
        {body}
      </details>
    )
  }
  return (
    <section className="execution-visibility" aria-label="执行过程">
      <div className="execution-visibility__heading">
        <h2><Activity aria-hidden="true" size={16} />执行过程</h2>
        {status}
      </div>
      {body}
    </section>
  )
}
