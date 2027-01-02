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
  currentSlot,
  signal as energySignals,
  status as sampleStatus,
  type EnergySlot as WorkflowEnergySlot,
  type Sample as WorkflowSample,
} from '../workflow/energy.ts'
import {
  budgetPreviewHint,
  budgetSummary,
  slotQuotaGroups,
  slotSummary,
  slotWindows,
  UNKNOWN,
  type EnergySlot,
  type BudgetInfo,
  type EnergyCandidate,
  type EnergyEvidence,
  type EnergyQuota,
  type EnergyStats,
  type EnergySuggestion,
} from './podView.ts'

export type {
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
  budget?: BudgetInfo | null | undefined
  stats?: EnergyStats | null | undefined
  // A suggestion to hand the work over. It is a note, never an action.
  suggestion?: EnergySuggestion | null | undefined
  // The compact form drops the notes that are not the quota evidence.
  compact?: boolean | undefined
  // The products of the project, as the host reports them.
  slots?: readonly EnergySlot[] | null | undefined
  // The candidates of the handover, in the order the host ranked them.
  candidates?: readonly EnergyCandidate[] | null | undefined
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

export type SlotSignalCode = 'available' | 'stale' | 'restricted' | 'unknown'
export type SlotSignalEvaluation = {
  code: SlotSignalCode
  label: string
  warning: string | null
}

// Evaluates a host slot strictly through workflow/energy.ts without inventing
// resets, balances or fallback grants. Unbound or unready slots stay unknown.
export function evaluateSlotSignal(
  slot: (EnergySlot & Partial<Pick<WorkflowEnergySlot, 'runtimeId' | 'catalogEpoch' | 'subscriptionCheckedAt'>>) | null | undefined,
  now = Date.now(),
): SlotSignalEvaluation {
  if (!slot || !slot.ready || (Object.hasOwn(slot, 'runtimeId') && !slot.runtimeId)) {
    return {
      code: 'unknown',
      label: energySignals.unknown,
      warning: '未绑定作用域或运行时未就绪，禁止作为放行凭据。',
    }
  }
  const checked = slot.agent && Object.hasOwn(slot, 'runtimeId')
    ? currentSlot(slot as WorkflowEnergySlot, now)
    : slot
  if (!checked.ready) {
    return {
      code: 'stale',
      label: energySignals.stale,
      warning: '订阅核验已过期，请刷新账号与额度状态。',
    }
  }
  const samples = Array.isArray(checked.samples) ? checked.samples : []
  if (samples.length === 0) {
    return {
      code: 'unknown',
      label: energySignals.unknown,
      warning: '额度未知，发送前须核对套餐。',
    }
  }
  const states = samples.map((sample) => {
    const s = sample as Partial<WorkflowSample>
    if (!Array.isArray(s.windows)) return 'unknown'
    return sampleStatus(s as WorkflowSample, now)
  })
  if (states.includes('restricted')) {
    return {
      code: 'restricted',
      label: energySignals.restricted,
      warning: '额度受限或已用尽，请切换其他 Agent 或核对套餐。',
    }
  }
  if (states.includes('stale')) {
    return {
      code: 'stale',
      label: energySignals.stale,
      warning: '额度读数已过期或时钟异常，请刷新后再核对。',
    }
  }
  if (states.includes('available')) {
    return {
      code: 'available',
      label: energySignals.available,
      warning: null,
    }
  }
  return {
    code: 'unknown',
    label: energySignals.unknown,
    warning: '额度未知，发送前须核对套餐。',
  }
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
  candidates,
}: EnergyCardProps) {
  const capabilityText = capability ?? (agent ? AGENT_CAPABILITIES[agent] : null)
  const quotaLabel = quota?.label?.trim() ? quota.label.trim() : '未知'
  const quotaState = quota?.state?.trim() ? quota.state.trim() : '未知'
  const quotaSource = quota?.source?.trim() ? quota.source.trim() : UNKNOWN
  const quotaSeen = quota?.observedAt ? moment(quota.observedAt) : UNKNOWN
  const quotaReset = quota?.resetAt ? moment(quota.resetAt) : UNKNOWN
  // A number the host did not report is never counted as zero.
  const statsParts: string[] = []
  if (typeof stats?.submitted === 'number') statsParts.push('待验收 ' + stats.submitted)
  if (typeof stats?.accepted === 'number') statsParts.push('已验收 ' + stats.accepted)
  const statsText = statsParts.length > 0 ? statsParts.join(' · ') : UNKNOWN
  const unboundWarning = !agent && (!slots || slots.length === 0)
  const quotaAlert =
    quotaState.includes('过期') || quotaState.includes('时钟')
      ? { code: 'stale' as const, text: '额度读数已过期或时钟异常，请刷新后再核对。' }
      : quotaState.includes('受限') || quotaState.includes('用尽')
        ? { code: 'restricted' as const, text: '额度受限或已用尽，请切换其他 Agent 或核对套餐。' }
        : quotaState === '未知'
          ? { code: 'unknown' as const, text: unboundWarning ? '未绑定作用域，额度未知。' : '额度未知，发送前须核对套餐。' }
          : null
  return (
    <section className="uni-energy" aria-label="算力与额度证据">
      <header className="uni-energy-head">
        <span>算力证据</span>
        <small>只读</small>
      </header>
      {quotaAlert && (
        <p className="uni-energy-alert" data-signal={quotaAlert.code} role="status">
          {quotaAlert.text}
        </p>
      )}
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
            <Row label="轮次预算" value={budgetSummary(budget)} />
            {budgetPreviewHint(budget) && (
              <p className="uni-energy-hint">{budgetPreviewHint(budget)}</p>
            )}
            <Row label="历史耗时" value={stats ? duration(stats.elapsedMs) : UNKNOWN} />
            <Row label="验收统计" value={statsText} />
          </>
        )}
      </div>
      {slots && slots.length > 0 && (
        <div className="uni-energy-slots">
          {slots.map((slot, index) => {
            const slotAgent = slot.agent as Agent | undefined
            const windows = slotWindows(slot)
            const groups = slotQuotaGroups(slot)
            const sig = evaluateSlotSignal(slot)
            return (
              <div className="uni-energy-slot" key={slotAgent ?? index}>
                <div className="uni-energy-slot-head">
                  <strong>{slotAgent ? AGENT_DISPLAY_NAMES[slotAgent] : UNKNOWN}</strong>
                  <span>{slotSummary(slot)}</span>
                  <span className="uni-energy-signal" data-signal={sig.code}>
                    {sig.label}
                  </span>
                </div>
                {sig.warning && (
                  <p className="uni-energy-signal-warn" data-signal={sig.code} role="status">
                    {sig.warning}
                  </p>
                )}
                {(groups.length > 0 || windows.length > 0) && (
                  <div className="uni-energy-windows">
                    {[...groups, ...windows].map((line) => (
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
      <div className="uni-energy-candidates">
        <div className="uni-energy-candidates-head">
          <span>主选与备用</span>
          <small>宿主排序</small>
        </div>
        {candidates && candidates.length > 0 ? (
          candidates.map((candidate, index) => (
            <div className="uni-energy-candidate" key={candidate.agent ?? index}>
              <strong>
                {index === 0 ? '主选 · ' : '备用 · '}
                {candidate.agent ? AGENT_DISPLAY_NAMES[candidate.agent as Agent] : UNKNOWN}
              </strong>
              <span>
                {candidate.model ?? UNKNOWN}
                {candidate.checked === true ? ' · 有可用额度证据' : ''}
                {candidate.matches === true ? ' · 符合手动标定的模型' : ''}
              </span>
            </div>
          ))
        ) : (
          <p className="uni-energy-candidates-empty">宿主未报告主选与备用排序</p>
        )}
      </div>
      {suggestion && (
        <div className="uni-energy-suggest">
          <div className="uni-energy-suggest-head">
            <span>建议接棒</span>
            <strong>
              {suggestion.agent ? AGENT_DISPLAY_NAMES[suggestion.agent as Agent] : UNKNOWN}
              {suggestion.model ? ' · ' + suggestion.model : ''}
            </strong>
          </div>
          <p className="uni-energy-suggest-reason">
            {suggestion.checked === true
              ? '匹配当前运行时和额度窗口'
              : suggestion.checked === false
                ? '额度受限或已用尽，发送前须核对套餐'
                : '额度未知，发送前须核对套餐'}
            {suggestion.matches === true ? '；符合手动标定的模型' : ''}
          </p>
          <p className="uni-energy-suggest-note">
            这只是一条建议：不会自动切换，也不会发起计费调用。
          </p>
        </div>
      )}
    </section>
  )
}


// ---- the perspective of the compute (the x-ray) ---------------------------

// The read-only perspective of one instance, as the host reported it. Every
// part is what the host said: a field it did not report says so, and the
// view writes no estimate of its own.
export type XrayView = {
  // The capability of the model, in the host's own words.
  capability: string
  // The state of the quota window, in the host's own words.
  window: string
  // The agent the host recommends to hand the work over to.
  suggestion: string
  // The budget of the project, as the host counts it.
  budget: string
}

// The note that says the suggestion is a note and never an action.
export const XRAY_SUGGESTION_NOTE = '只读建议，不自动切换'

// The field that has the focus keeps its own keys: the perspective of the
// compute must not open while somebody is writing.
export function isTextField(target: {
  tagName?: string | null | undefined
  isContentEditable?: boolean | null | undefined
} | null | undefined): boolean {
  if (!target) return false
  const tag = (target.tagName || '').toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true
}

// What a key does to the perspective of the compute: the key holds it while
// it is down and lets it go when it comes up.
export function xrayKeyIntent(input: {
  key: string
  phase: 'down' | 'up'
  target?: { tagName?: string | null | undefined; isContentEditable?: boolean | null | undefined } | null
}): 'hold' | 'release' | null {
  if ((input.key || '').toLowerCase() !== 'e') return null
  if (input.phase === 'down') return isTextField(input.target) ? null : 'hold'
  return 'release'
}

// What a gesture of the reader does to the follow: it steps back, and it
// says so only when the follow was on.
export function followAfterGesture(followOn: boolean): {
  follow: boolean
  notice: string | null
} {
  return followOn
    ? { follow: false, notice: '已暂停跟焦：画布交给你了。' }
    : { follow: false, notice: null }
}

// The room the perspective of the compute takes under the card of an
// instance. The card grows by it, so a card never lies on another one.
export const XRAY_HEIGHT = 92

// The capability of the model the host reported. The words are the host's.
export function xrayCapability(evidence: EnergyEvidence | null | undefined): string {
  if (!evidence) return UNKNOWN
  if (evidence.capability) return evidence.capability
  if (evidence.model) return evidence.model
  return UNKNOWN
}

// The state of the quota window, in the host's own words. The view does not
// turn it into a balance and does not count down to a reset.
export function xrayWindow(evidence: EnergyEvidence | null | undefined): string {
  const quota = evidence?.quota
  if (!quota) return UNKNOWN
  const parts = [quota.label, quota.state].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0,
  )
  return parts.length > 0 ? parts.join(' · ') : UNKNOWN
}

// The agent the host recommends to hand the work over to. The order is the
// host's: the recommendation comes first, and the first candidate is the
// next thing it named.
export function xraySuggestion(evidence: EnergyEvidence | null | undefined): string {
  const suggestion = evidence?.suggestion ?? evidence?.candidates?.[0]
  if (!suggestion) return UNKNOWN
  const agent = suggestion.agent
    ? AGENT_DISPLAY_NAMES[suggestion.agent as Agent] ?? suggestion.agent
    : null
  const parts = [agent, suggestion.model ?? null].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0,
  )
  return parts.length > 0 ? parts.join(' / ') : UNKNOWN
}

export default EnergyCard