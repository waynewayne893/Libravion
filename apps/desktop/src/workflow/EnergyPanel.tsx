import { useEffect, useState } from 'react'
import { formatPercent } from '../agentAccountModel'
import { conversationText } from '../conversationText'
import type { Advice, Agent, Definition, Flow, NodeRun, NodeSpec, Requirement, SessionChoice } from './contract'
import { currentSlot, recommend, sampleDeadline, signal, status, suggestDraft, type EnergyFrame, type EnergySlot } from './energy'
import { agentName } from './model'
import { Stamp } from './Parts'
import { advise, problem } from './host'

type Snapshot = { energy?: EnergyFrame | undefined }
const complexity = { routine: '简单', standard: '常规', complex: '复杂' }
const preference = { balanced: '不限', planning: '旗舰规划', economy: '低成本执行' }

export function RequirementLine({ value }: { value: Requirement }) {
  return <small>任务复杂度 · {complexity[value.complexity]} · 模型偏好 · {preference[value.preference]}
    {value.candidate && ' · ' + agentName(value.candidate.agent) + ' / ' + value.candidate.model}</small>
}

export function TaskEnergy({ node, excluded, energy, update }: Snapshot & {
  node: NodeSpec; excluded: Agent[]; update: (changes: Partial<NodeSpec>) => void
}) {
  const value: Requirement = node.energy ?? { complexity: 'standard', preference: 'balanced' }
  const now = useObservedTime(energy)
  const options = energy?.slots.map(s => currentSlot(s,now)).flatMap(s => s.ready && !excluded.includes(s.agent)
    ? s.models.map(model => ({ agent: s.agent, model })) : []) ?? []
  const selected = options.findIndex(m => m.agent === value.candidate?.agent && m.model === value.candidate.model)
  return <details>
    <summary>分配偏好 · {node.energy ? complexity[value.complexity] + ' / ' + preference[value.preference] : '未设置'}</summary>
    <div className="wf-stack">
      <small>仅用于人工排序。请按实际套餐标定模型，价格与能力未经测量。偏好不会切换模型、改变预算或写入提示。</small>
      <div className="wf-fields">
        <label>任务复杂度
          <select aria-label="任务复杂度" value={value.complexity}
            onChange={e => update({ energy: { ...value, complexity: e.target.value as Requirement['complexity'] } })}>
            {Object.entries(complexity).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>模型偏好
          <select aria-label="模型偏好" value={value.preference}
            onChange={e => update({ energy: { ...value, preference: e.target.value as Requirement['preference'] } })}>
            {Object.entries(preference).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </div>
      <label>优先模型
        <select aria-label="优先模型" value={selected < 0 && value.candidate ? 'previous' : String(selected)}
          onChange={e => {
            const candidate = options[Number(e.target.value)]
            update({ energy: { preference: value.preference, complexity: value.complexity, ...(candidate ? { candidate } : {}) } })
          }}>
          <option value="-1">未标定 · 仅记录需求</option>
          {value.candidate && selected < 0 && <option value="previous" disabled>当前不可用 · {value.candidate.model}</option>}
          {options.map((m, i) => <option key={i} value={i}>{agentName(m.agent)} / {m.model}</option>)}
        </select>
      </label>
      {!options.length && <small>暂无当前项目可核对的模型目录。</small>}
      {node.energy && <button tabIndex={0} type="button" onClick={() => update({ energy: undefined })}>清除分配偏好</button>}
    </div>
  </details>
}

// Re-evaluate at the earliest local deadline, even when no turn is running.
// This timer never refreshes a provider, modifies a selection or sends.
export function useObservedTime(frame?: EnergyFrame, deadline?: number | null) {
  const [, refresh] = useState(0)
  const now = Date.now()
  let next = deadline && deadline > now ? deadline : Infinity
  for (const slot of frame?.slots ?? []) {
    for (const sample of slot.samples) {
      const end = sampleDeadline(sample)
      if (end > now) next = Math.min(next, end)
    }
    // Wake just past the account host's 15 minute display window.
    // currentSlot still uses the host's isStale predicate at every read.
    if (slot.subscriptionCheckedAt) {
      const wake = slot.subscriptionCheckedAt * 1000 + 15 * 60_000 + 1
      if (wake > now) next = Math.min(next, wake)
    }
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => refresh(t => t + 1), Math.max(1, next - Date.now()))
    return () => clearTimeout(timer)
  }, [next])
  return now
}

function Quota({ slot, now }: { slot: EnergySlot; now: number }) {
  if (!slot.samples.length) return <small>额度未知 · 未取得相符的宿主读数</small>
  return <>{slot.samples.map(s => <div className="wf-stack" key={s.group}>
    <small>{s.group} · {signal[status(s, now)]} · 采样于 <Stamp time={s.sampledAt} /></small>
    {s.windows.map((w, i) => <small key={i}>{w.name} · {w.remaining === null ? '已禁用' : '剩余 ' + formatPercent(w.remaining)}
      {w.reset === null ? ' · 重置时间未知' : <> · 报告重置时间 <Stamp time={w.reset} /></>}</small>)}
    {!s.windows.length && <small>未提供通用窗口或重置时间。</small>}
  </div>)}</>
}

export function EnergyPanel({ energy, projectId }: Snapshot & { projectId: number }) {
  const frame = energy?.projectId === projectId ? energy : undefined
  const now = useObservedTime(frame)
  if (!frame) return null
  const slots = frame.slots.map(s => currentSlot(s,now))
  return <details>
    <summary>算力与额度 · {slots.filter(s => s.ready).length} 个工作流连接可选</summary>
    <div className="wf-stack">
      <small>来自本机运行时、模型目录和已有额度读数。不同窗口独立列出，读数最多使用 60 秒。到点后需重新核对，不推断额度恢复。</small>
      {slots.map(s => <div className="lr-card wf-stack" key={s.agent}>
        <strong>{agentName(s.agent)} · {s.agent === 'codex' ? 'App Server' : 'ACP'}</strong>
        {s.agent === 'grok-build' ? <small>Cursor 兼容入口 · 工作流仅支持查看旧记录，不能派发。</small> : <>
          <small>{s.ready ? '本地文本连接就绪' : '连接或模型待核对'} · {s.resume === 'thread' ? '支持原生线程核对'
            : s.resume === 'acp' ? '已报告会话恢复能力' : '会话恢复待核对'} · 有取消凭据的会话 {s.stoppable}</small>
          {s.agent === 'minimax-code' && !s.ready && <small>请在「Agent 与账户」核对当前登录、订阅和可用模型。</small>}
          <small>{s.models.length ? '目录 · ' + s.models.join('、') : '暂无可用模型目录'}</small>
          <Quota slot={s} now={now} />
        </>}
      </div>)}
      <small>工作流只提交文本。取消和恢复须在对应会话核对，成功以宿主回执为准。无工具、写入或额外计费授权。</small>
    </div>
  </details>
}

export function DraftAssignments({ projectId, definition, sessions, energy, apply }: Snapshot & {
  projectId: number; definition: Definition; sessions: readonly SessionChoice[]; apply: (nodes: NodeSpec[]) => void
}) {
  const [snapshot, setSnapshot] = useState<{ source: Definition; advice: Advice; until: number }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const complete = !definition.nodes.some(n => n.kind === 'agent' && !n.agent)
  const active = snapshot?.source === definition && snapshot.advice.projectId === projectId ? snapshot : undefined
  const now = useObservedTime(energy, active?.until)
  const current = active && now < active.until && now >= active.until - 60_000
  const result = current ? suggestDraft(definition, active.advice, sessions, energy, now) : undefined
  async function inspect() {
    setBusy(true)
    setError('')
    setSnapshot(undefined)
    try {
      const until = Date.now() + 60_000
      const advice = await advise(projectId, definition)
      setSnapshot({ source: definition, advice, until })
    } catch (e) {
      setError(problem(e, '无法核对当前项目。可继续编辑或手动指派。'))
    } finally {
      setBusy(false)
    }
  }
  function accept() {
    if (!active || !result) return
    const time = Date.now()
    const next = suggestDraft(definition, active.advice, sessions, energy, time)
    if (time >= active.until || time < active.until - 60_000 || JSON.stringify(next) !== JSON.stringify(result)) {
      setError('分工依据已变化，请重新核对。')
      setSnapshot(undefined)
      return
    }
    setSnapshot(undefined)
    apply(definition.nodes.map(node => {
      const pick = next.picks.find(p => p.id === node.id)
      return pick && !node.agent ? { ...node, agent: pick.agent } : node
    }))
  }
  return <div className="wf-stack">
    <button tabIndex={0} type="button" disabled={busy} onClick={inspect}>{busy ? '核对中…' : complete ? '核对已有分工' : '按当前会话建议分工'}</button>
    {error && <small role="alert">{error}</small>}
    {active && !current && <small>建议已过期，请重新核对。</small>}
    {result && <div className="wf-note wf-stack">
      {result.assigned?.map(p => <small key={p.id}>
        已有指派 · {definition.nodes.find(n => n.id === p.id)?.title} · {agentName(p.agent)}
        {'issue' in p ? ' · ' + p.issue : ' / ' + p.model + ' · ' + (p.checked ? '额度有可用读数' : '额度未知，需核对套餐')}
      </small>)}
      {complete && result.assigned && <small>仅核对当前可用条件。模型是匹配项，不切换会话、预留轮次或提交任务。</small>}
      {result.picks.map(p => <small key={p.id}>{definition.nodes.find(n => n.id === p.id)?.title}
        {' · '}{agentName(p.agent)} / {p.model} · {p.checked ? '额度有可用读数' : '额度未知，需核对套餐'}</small>)}
      {result.problem && <small role="status">{result.problem}</small>}
      {result.picks.length > 0 && <>
        <small>分工参考连接、模型目录、独立性、项目历史与额度。保留已有指派，不切换模型。实际发送前须重新核对。</small>
        {definition.policy.parallel > 1 && <small>并发预算允许时，同层任务会尽量分给有可用额度读数的不同 Agent。建议不预留会话或轮次。</small>}
        <button tabIndex={0} type="button" onClick={accept}>填入 {result.picks.length} 项建议</button>
      </>}
    </div>}
  </div>
}

export function RouteOptions({ flow, node, run, sessions, disabled, select, energy }: Snapshot & {
  flow: Flow; node: NodeSpec; run: NodeRun; disabled: boolean
  sessions: readonly SessionChoice[]; select: (agent: Agent) => void
}) {
  const now = useObservedTime(energy, flow.expiresAt)
  if (!run.routes?.length) return null
  const { options, suggestion, fresh, global } = recommend(flow, node, run, sessions, energy, now)
  const owner = options.find(o => o.agent === node.agent)
  const handover = node.agent && suggestion && node.agent !== suggestion.agent &&
    (run.state === 'failed' || !owner?.ready || (suggestion.checked && !owner.checked))
  return <details>
    <summary>{suggestion ? '候选建议 · ' + agentName(suggestion.agent) : '查看 Agent 条件 · 暂无就绪建议'}</summary>
    <div className="wf-stack">
      {suggestion && <div className="wf-note wf-stack">
        <strong>{handover ? '建议接棒' : '建议核对'} · {suggestion.model}</strong>
        <small>{suggestion.checked ? '匹配当前运行时和额度窗口' : '额度未知，发送前须核对套餐'}
          {suggestion.matches && ' · 符合手动标定的模型'}
          {suggestion.agent === node.fallback ? ' · 备用 Agent' : suggestion.agent === node.agent && ' · 当前主选'}
          {fresh && ' · 只建议新会话'}</small>
        <small>填入仅选择 Agent。确认指派后仍须核对实际会话、模型和派发预览。</small>
      </div>}
      {global && <small>请先核对工作流状态、前置依赖、可重试次数、时限与剩余预算。</small>}
      <small>先排除不独立、繁忙、状态未知、读数过期和已受限的候选。优先采用有效额度证据，再看手动标定的模型，其余沿用主备与项目历史顺序。</small>
      {options.map(o => <div key={o.agent} className="lr-card wf-stack">
        <div className="wf-line">
          <strong>{agentName(o.agent)}</strong>
          <button tabIndex={0} type="button" disabled={!!o.blocked || disabled} onClick={() => select(o.agent)}>填入选择</button>
        </div>
        <small>{o.protocol === 'app-server' ? 'App Server' : 'ACP'} · 仅文本 · 已回复 {o.replies} · 失败 {o.failures}
          {' · '}在途 {o.active} · 待核对 {o.unknown}{o.meanMs !== null && ' · 回复平均用时 ' + Math.ceil(o.meanMs / 1000) + ' 秒'}</small>
        <small>{o.reviewed && o.accepted !== undefined ? '人工验收通过 ' + o.accepted + ' / ' + o.reviewed +
          ' · ' + formatPercent(100 * o.accepted / o.reviewed) : '尚无可计算的人工验收率'}</small>
        {o.blocked ? <small>{conversationText(o.blocked)}</small> : o.models.size ?
          [...o.models].map(([model, state]) => <small key={model}>{model} · {signal[state]}</small>) :
          <small>暂无符合条件的{fresh ? '新' : ''}会话，请核对连接、模型或额度。</small>}
        {o.slot && (o.slot.samples.length > 0 || !o.models.size) && <Quota slot={o.slot} now={now} />}
      </div>)}
      <small>按本项目各服务最近 32 个已结算请求统计。平均用时从登记到回复回执，可能包含中断。验收率只统计已有明确人工决定的回复，撤销计未通过。建议不增加轮次，不授权额外付费。</small>
    </div>
  </details>
}
