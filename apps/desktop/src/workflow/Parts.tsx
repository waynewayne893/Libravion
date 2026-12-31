import { productForDisplay } from '../productAgents.ts'
import { agents, type Agent, type Execution, type NodeRun, type NodeSpec, type NodeState, type RunState } from './contract'
import { agentName, executor, indirectInputs, layers, lengthOf, routable } from './model'

const states: Record<RunState | NodeState, [string, string]> = {
  draft: ['草稿', 'neutral'], pending: ['未开始', 'neutral'],
  active: ['已启动', 'running'], running: ['运行中', 'running'],
  submitted: ['待验收', 'governance'], paused: ['已暂停', 'waiting'], waiting: ['等待中', 'waiting'],
  stopping: ['停止中', 'waiting'], stopped: ['已停止', 'neutral'],
  failed: ['失败', 'danger'], done: ['已完成', 'ready'],
  blocked: ['等待上游', 'waiting'], unknown: ['状态未知', 'unknown'],
}

// The host uses blocked for unmet dependencies, waiting for a ready
// human/approval/agent task. Only an actual approval uses governance styling.
export function statusPresentation(state: RunState | NodeState, approval: boolean,
  phase?: Execution['phase'], compact = false): [string, string] {
  if (state === 'waiting' && approval) return ['待批准', 'governance']
  if (state === 'running') {
    if (phase === 'dispatched') return [compact ? '已派发' : '已派发 · 等待宿主进度', 'waiting']
    if (phase !== 'running') return [compact ? '在途' : '在途 · 进度未核对', 'neutral']
  }
  if (state === 'done' && phase === 'accepted') return ['已验收', 'ready']
  return states[state]
}

export function Status({ state, approval = false, execution }: {
  state: RunState | NodeState; approval?: boolean; execution?: Pick<Execution, 'phase'> | undefined
}) {
  const [label, tone] = statusPresentation(state, approval, execution?.phase)
  return <span className={'lr-status is-' + tone}>{label}</span>
}

const localDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })

export function InputScope({ nodes, node, editing = false }: {
  nodes: NodeSpec[]; node: NodeSpec; editing?: boolean
}) {
  if (node.kind !== 'agent' || !node.dependsOn.length) return null
  const omitted = indirectInputs(nodes, node)
  return <div className="wf-note">
    <small>只交接直接依赖的结果和证据。审批意见不会自动附带被审批的原文。</small>
    {omitted.length > 0 && <p>以下间接依赖的结果不会发送
      <strong> {omitted.map(n => n.title || n.id).join('、')}。</strong>
      {editing ? '如需交接，请核对范围后在上方直接勾选对应节点。'
        : '如需原文，请在发送前复制为草稿并勾选相应节点。'}
    </p>}
  </div>
}

export function Stamp({ time }: { time: number }) {
  const date = new Date(time)
  return Number.isFinite(date.getTime()) ? <time dateTime={date.toISOString()}>{localDate.format(date)}</time> : '时间未知'
}

export function AgentSelect({ value, onChange, disabled = false, label = '执行 Agent', blocked = [] }: {
  label?: string
  blocked?: Agent[]
  value: Agent | null
  onChange: (agent: Agent | null) => void
  disabled?: boolean
}) {
  return <label>{label}
    <select value={productForDisplay(value ?? '')} disabled={disabled} onChange={e => {
      const next = e.target.value as Agent | ''
      if (!next) onChange(null)
      else if (routable(next) && !blocked.includes(next)) onChange(next)
    }}>
      <option value="">待指派</option>
      {agents.map(id => <option key={id} value={id} disabled={!routable(id) || blocked.includes(id)}>
        {agentName(id)}{!routable(id) ? '（暂不可用）' : blocked.includes(id) ? '（不可选）' : ''}
      </option>)}
    </select>
  </label>
}

type TextProps = {
  label: string
  value: string
  onChange: (value: string) => void
  rows?: number
  limit?: number
  hint?: string
  disabled?: boolean
}

export function TextField({ label, value, onChange, rows, hint, limit, disabled }: TextProps) {
  const size = lengthOf(value)
  const invalid = !!limit && size > limit
  const props = {
    'aria-label': label, 'aria-invalid': invalid, value, disabled,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value),
  }
  return <label>
    <span className="wf-line">{label}
      {limit && size >= limit * 0.8 && <small className={invalid ? 'wf-error' : ''}>{size} / {limit}</small>}
    </span>
    {rows ? <textarea {...props} rows={rows} /> : <input {...props} type="text" />}
    {hint && <small>{hint}</small>}
  </label>
}

type PickerProps = { nodes: NodeSpec[]; runs?: NodeRun[]; selected: string; choose: (id: string) => void }

export function NodePicker({ nodes, runs, selected, choose }: PickerProps) {
  const grouped = layers(nodes) ?? [nodes]
  return <nav aria-label="节点与依赖" className="wf-stack">
    {grouped.map((group, layer) => <div className="wf-group" key={layer}>
      <small>第 {layer + 1} 层{group.length > 1 && ' · ' + group.length + ' 个节点'}</small>
      {group.map(node => {
        const run = runs?.find(item => item.id === node.id)
        const index = nodes.indexOf(node) + 1
        return <button tabIndex={0} type="button" key={node.id} className="lr-row" aria-pressed={selected === node.id}
          onClick={() => choose(node.id)}>
          <span className="wf-field">
            <strong>{index}. {node.title.trim() || '未命名节点'}</strong>
            <small>{executor(node)}{node.dependsOn.length > 0 &&
              ' · 依赖 ' + node.dependsOn.map(id => nodes.findIndex(n => n.id === id) + 1).join('、')}</small>
          </span>
          {run && <Status state={run.state} execution={run.execution} approval={node.kind === 'approval'} />}
        </button>
      })}
    </div>)}
  </nav>
}
