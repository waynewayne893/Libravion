// The evidence of the compute an instance runs on.
//
// The card shows what the host reported and nothing else: the model, the
// capability of the agent, the quota evidence with its source and its age,
// the budget of the project and the statistics of the rounds. A field the
// host did not report says so. There is no balance, no countdown and no
// estimate here: a quota reading is not a permission to spend.

import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import type { Agent } from '../workflow/contract.ts'
import {
  slotSummary,
  slotWindows,
  UNKNOWN,
  type EnergySlot,
  type EnergyBudget,
  type EnergyEvidence,
  type EnergyQuota,
  type EnergyStats,
  type EnergySuggestion,
} from './podView.ts'

export type {
  EnergyBudget,
  EnergyEvidence,
  EnergyQuota,
  EnergyStats,
  EnergySuggestion,
}

// The capability of an agent, as the contract names it.
const AGENT_CAPABILITIES: Record<string, string> = {
  // The contract accepts only the Flash the account directory verifies.
  'deepseek-harness': 'V4.1 Flash',
  // The agent keeps the compatible entry of cursor-agent.
  'grok-build': 'Cursor 兼容入口',
}

export type EnergyCardProps = {
  // The agent the card speaks about.
  agent?: Agent | null | undefined
  // The model the host reported.
  model?: string | null | undefined
  // The capability, when it is not the one the agent has by default.
  capability?: string | null | undefined
  quota?: EnergyQuota | null | undefined
  budget?: EnergyBudget | null | undefined
  stats?: EnergyStats | null | undefined
  // A suggestion to hand the work over. It is a note, never an action.
  suggestion?: EnergySuggestion | null | undefined
  // The compact form drops the notes that are not the quota evidence.
  compact?: boolean | undefined
  // The products of the project, as the host reports them.
  slots?: readonly EnergySlot[] | null | undefined
}

// The moment a reading was taken, as a short time of the day.
function moment(at: number | null | undefined): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) return UNKNOWN
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
  )
}

// How long a round took, in a plain way.
function duration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return UNKNOWN
  if (ms < 1000) return Math.round(ms) + ' 毫秒'
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' 秒'
  return Math.round(ms / 60000) + ' 分钟'
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="uni-energy-row">
      <span className="uni-energy-key">{label}</span>
      <span className="uni-energy-value">{value}</span>
    </div>
  )
}

export function EnergyCard({
  agent,
  model,
  capability,
  quota,
  budget,
  stats,
  suggestion,
  compact,
  slots,
}: EnergyCardProps) {
  const capabilityText = capability ?? (agent ? AGENT_CAPABILITIES[agent] : null)
  const quotaLabel = quota?.label?.trim() ? quota.label.trim() : '未知'
  const quotaState = quota?.state?.trim() ? quota.state.trim() : '未知'
  const quotaSource = quota?.source?.trim() ? quota.source.trim() : UNKNOWN
  const quotaSeen = quota?.observedAt ? moment(quota.observedAt) : UNKNOWN
  const quotaReset = quota?.resetAt ? moment(quota.resetAt) : UNKNOWN
  // A number the host did not report is never counted as zero.
  const budgetParts: string[] = []
  if (typeof budget?.rounds === 'number') budgetParts.push(budget.rounds + ' 轮')
  if (typeof budget?.used === 'number') budgetParts.push('已用 ' + budget.used + ' 轮')
  const budgetText = budgetParts.length > 0 ? budgetParts.join(' · ') : UNKNOWN
  const statsParts: string[] = []
  if (typeof stats?.submitted === 'number') statsParts.push('待验收 ' + stats.submitted)
  if (typeof stats?.accepted === 'number') statsParts.push('已验收 ' + stats.accepted)
  const statsText = statsParts.length > 0 ? statsParts.join(' · ') : UNKNOWN
  return (
    <section className="uni-energy" aria-label="算力与额度证据">
      <header className="uni-energy-head">
        <span>算力证据</span>
        <small>只读</small>
      </header>
      <div className="uni-energy-rows">
        <Row label="Agent" value={agent ? AGENT_DISPLAY_NAMES[agent] : UNKNOWN} />
        <Row label="模型" value={model?.trim() ? model.trim() : UNKNOWN} />
        <Row label="运行能力" value={capabilityText ?? UNKNOWN} />
        <Row label="额度原文" value={quotaLabel} />
        <Row label="额度状态" value={quotaState} />
        <Row label="额度来源" value={quotaSource} />
        <Row label="观测时间" value={quotaSeen} />
        <Row label="重置时间" value={quotaReset} />
        {!compact && (
          <>
            <Row label="轮次预算" value={budgetText} />
            <Row label="历史耗时" value={stats ? duration(stats.elapsedMs) : UNKNOWN} />
            <Row label="验收统计" value={statsText} />
          </>
        )}
      </div>
      {slots && slots.length > 0 && (
        <div className="uni-energy-slots">
          {slots.map((slot, index) => {
            const agent = slot.agent as Agent | undefined
            const windows = slotWindows(slot)
            return (
              <div className="uni-energy-slot" key={agent ?? index}>
                <div className="uni-energy-slot-head">
                  <strong>{agent ? AGENT_DISPLAY_NAMES[agent] : UNKNOWN}</strong>
                  <span>{slotSummary(slot)}</span>
                </div>
                {windows.length > 0 && (
                  <div className="uni-energy-windows">
                    {windows.map((line) => (
                      <span className="uni-chip" key={line}>
                        {line}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {suggestion && (
        <div className="uni-energy-suggest">
          <div className="uni-energy-suggest-head">
            <span>建议接棒</span>
            <strong>
              {suggestion.agent ? AGENT_DISPLAY_NAMES[suggestion.agent as Agent] : UNKNOWN}
            </strong>
          </div>
          {suggestion.reason && (
            <p className="uni-energy-suggest-reason">{suggestion.reason}</p>
          )}
          <p className="uni-energy-suggest-note">
            这只是一条建议：不会自动切换，也不会发起计费调用。
          </p>
        </div>
      )}
    </section>
  )
}

export default EnergyCard