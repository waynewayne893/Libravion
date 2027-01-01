import { useRef, useState } from 'react'
import { outputNames, roleNames, type Output, type SessionChoice, type Role, type Definition, type Flow, type NodeKind, type NodeSpec, type Proposal, type Ref } from './contract'
import * as host from './host'
import { DraftAssignments, TaskEnergy } from './EnergyPanel'
import type { EnergyFrame } from './energy'
import { ProjectNotes } from './ProjectNotes'
import { estimate } from './estimate'
import { incompatible, sharedAgentInput, issue, kinds, layers, limits, lines, linkHint, newNode, policyFields } from './model'
import { AgentSelect, InputScope, NodePicker, TextField } from './Parts'

export type Draft = Proposal & { prior: Ref | null }

type EditorProps = {
  sessions?: readonly SessionChoice[]
  energy?: EnergyFrame | undefined
  projectId: number
  draft: Draft
  onSaved: (flow: Flow) => void
  onCancel: () => void
}

function NodeEditor({ projectId, nodes, node, update, remove, pair, energy }: {
  energy?: EnergyFrame | undefined
  projectId: number
  pair: () => void
  nodes: NodeSpec[]
  node: NodeSpec
  update: (changes: Partial<NodeSpec>) => void
  remove: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const excluded = incompatible(nodes, node)
  const requires = nodes.filter(item => item.dependsOn.includes(node.id))
  function kindChanged(kind: NodeKind) {
    update({ kind, outputs: kind === 'agent' || kind === 'human' ? node.outputs : undefined, energy: undefined, projectNotes: undefined, agent: null, role: undefined, fallback: undefined, blindPeer: undefined })
  }

  return <section className="lr-detail wf-stack" aria-label="编辑节点">
    <div className="wf-line">
      <strong>节点 {nodes.indexOf(node) + 1}</strong>
      <button tabIndex={0} type="button" className="wf-danger" disabled={nodes.length < 2}
        onClick={() => setConfirm(true)}>移除节点</button>
    </div>
    {confirm && <div className="wf-note wf-stack">
      <span>移除此节点{requires.length ? '将同时解除以下节点对它的依赖。' + requires.map(n => n.title || n.id).join('、') : '？'}</span>
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={() => setConfirm(false)}>保留节点</button>
        <button tabIndex={0} type="button" className="wf-danger" onClick={remove}>确认移除</button>
      </div>
    </div>}
    <TextField label="节点标题" limit={limits.name} value={node.title} onChange={title => update({ title })} />
    <div className="wf-fields">
      <label>节点类型
        <select value={node.kind} onChange={e => kindChanged(e.target.value as NodeKind)}>
          {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label>优先级
        <select value={node.priority} onChange={e => update({ priority: Number(e.target.value) })}>
          {Array.from({ length: 10 }, (_, n) => <option key={n} value={n}>{n}{n === 9 ? ' · 最高' : n === 0 ? ' · 最低' : ''}</option>)}
        </select>
      </label>
      {node.kind === 'agent' && <>
        <label>任务角色
          <select value={node.role ?? 'executor'} disabled={!!node.blindPeer} onChange={e => update({ role: e.target.value as Role })}>
            {Object.entries(roleNames).map(([key, role]) => <option key={key} value={key}>{role}</option>)}
          </select>
        </label>
        <AgentSelect value={node.agent} blocked={excluded} onChange={agent => update({ agent })} />
        <AgentSelect label="备用 Agent（可选）" value={node.fallback ?? null} blocked={node.agent ? [node.agent, ...excluded] : excluded}
          onChange={fallback => update({ fallback })} />
      </>}
    </div>
    {node.kind === 'agent' && <>
      <TaskEnergy node={node} excluded={excluded} energy={energy} update={update} />
      <small>失败后可人工切换到备用服务。改派不增加预算，也不会自动重发。</small>
      {node.blindPeer ? <p className="wf-note">与「{nodes.find(n => n.id === node.blindPeer)?.title}」使用相同资料。由不同服务在新会话独立完成，再一起交付。</p>
        : node.role === 'auditor' ? <p className="wf-note">普通复核将看到上游结果。请使用不同服务的新会话，复核意见仍需人工验收。</p>
        : (!node.role || node.role === 'executor') && !nodes.some(n => n.blindPeer === node.id) &&
          <button tabIndex={0} type="button" onClick={pair} disabled={nodes.length + (requires.length ? 1 : 2) > limits.nodes}>添加独立复算分支</button>}
    </>}
    {node.kind === 'checkpoint' && <small>启动后自动汇总当前项目的匿名计数，不调用模型。</small>}
    {node.kind === 'approval' && <small>由本人复核上游成果并批准或说明拒绝原因。</small>}
    {sharedAgentInput(nodes, node) && <p className="wf-note">
      两侧共用上游 Agent 的资料，可能带有相同结论。请核对原始材料，不能将共同输入作为独立证据。</p>}
    {node.kind === 'agent' && <small>指派后仍须选择本项目会话、预览并确认发送。可用性以实际连接为准。</small>}
    {nodes.length > 1 && <fieldset className="wf-deps">
      <legend>等待哪些节点完成</legend>
      <div className="lr-toolbar">
        {nodes.map((item, index) => {
          if (item.id === node.id) return null
          const checked = node.dependsOn.includes(item.id)
          const dependsOn = checked ? node.dependsOn.filter(id => id !== item.id) : [...node.dependsOn, item.id]
          const cyclic = !checked && !layers(nodes.map(n => n === node ? { ...node, dependsOn } : n))
          return <label key={item.id} className="wf-check">
            <input type="checkbox" checked={checked} disabled={cyclic} onChange={() => update({ dependsOn })} />
            {index + 1}. {item.title || '未命名节点'}{cyclic && '（会形成循环）'}
          </label>
        })}
      </div>
      <small>不选表示无前置依赖。同层节点能否并行由实际运行限制决定。</small>
      <InputScope nodes={nodes} node={node} editing />
    </fieldset>}
    <TextField label="节点目标" rows={2} limit={limits.goal} value={node.goal} onChange={goal => update({ goal })} />
    {(node.kind === 'agent' || node.kind === 'human') && <fieldset className="wf-deps">
      <legend>预期交付物（可多选）</legend>
      <div className="lr-toolbar">
        {(Object.keys(outputNames) as Output[]).map(key => <label key={key} className="wf-check">
          <input type="checkbox" checked={node.outputs?.includes(key) ?? false}
            onChange={e => update({ outputs: e.target.checked
              ? [...(node.outputs ?? []), key] : node.outputs?.filter(item => item !== key) })} />
          {outputNames[key]}
        </label>)}
      </div>
    </fieldset>}
    <TextField label="验收标准" rows={2} limit={limits.acceptance} value={node.acceptance}
      onChange={acceptance => update({ acceptance })} />
    <TextField label="节点上下文（可选）" rows={3} limit={limits.context} value={node.context}
      onChange={context => update({ context })} hint="只填写本节点需要的背景，不要包含凭据。" />
    {node.kind === 'agent' && <ProjectNotes projectId={projectId} items={node.projectNotes ?? []}
      change={items => update({ projectNotes: items.length ? items : undefined })} />}
    <TextField label="工程引用（可选）" rows={2} value={node.links.join('\n')} hint={linkHint}
      onChange={text => update({ links: text.split('\n') })} />
  </section>
}

// Only the original generated list can opt in. Preserve all scope,
// approval and review edges. Edits make the one-click shortcut expire.
function independentList({ prior, definition, parallelItems, parallelSources }: Draft): Definition | null {
  if (prior || !parallelItems) return null
  const nodes = definition.nodes.map(node => {
    const index = parallelItems.indexOf(node.id)
    if (index <= 0 || node.kind !== 'agent') return node
    const preceding = (parallelSources ?? parallelItems)[index - 1]
    return { ...node, dependsOn: node.dependsOn.filter(id => id !== preceding) }
  })
  return { ...definition, nodes, policy: { ...definition.policy, parallel: 2 } }
}

export function Editor({ projectId, sessions = [], energy, draft, onSaved, onCancel }: EditorProps) {
  const [independent] = useState(() => independentList(draft))
  const [def, setDef] = useState(draft.definition)
  const [origin, remember] = useState(draft.origin)
  const [selected, setSelected] = useState(def.nodes[0]!.id)
  const [discard, setDiscard] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const { nodes, policy } = def
  const active = nodes.find(node => node.id === selected)!
  const validation = issue(def)
  const plan = validation ? null : estimate(def)
  const agents = nodes.filter(node => node.kind === 'agent').length

  function patch(changes: Partial<Definition>) {
    setDef({ ...def, ...changes })
    setDiscard(false)
    setError('')
  }

  function add() {
    const node = newNode(nodes, selected)
    patch({ nodes: [...nodes, node] })
    setSelected(node.id)
  }

  function pair() {
    const sibling: NodeSpec = { ...active, id: newNode(nodes).id, title: '独立复算', agent: null,
      role: 'auditor', fallback: undefined, energy: undefined, blindPeer: active.id }
    const next = nodes.map(n => n.dependsOn.includes(selected)
      ? { ...n, dependsOn: [...n.dependsOn, sibling.id] } : n)
    next.push(sibling)
    if (!next.some(n => n.dependsOn.includes(sibling.id))) {
      next.push({ ...newNode(next), kind: 'approval', title: '对照两份结果', goal: '确认两次计算的依据，核对分歧。',
        acceptance: '分别核对两份原始交付，不一致时拒绝并说明差异。', dependsOn: [selected, sibling.id] })
    }
    patch({ nodes: next })
    setSelected(sibling.id)
  }

  function remove() {
    const next = nodes.filter(node => node.id !== selected).map(node =>
      ({ ...node, dependsOn: node.dependsOn.filter(id => id !== selected),
        ...(node.blindPeer === selected ? { blindPeer: undefined, role: 'executor' as const } : {}) }))
    patch({ nodes: next })
    setSelected(next[0]!.id)
  }

  async function save() {
    if (validation || lock.current) return
    lock.current = true
    setSaving(true)
    setError('')
    const definition = {
      ...def, name: def.name.trim(), goal: def.goal.trim(),
      nodes: nodes.map(node => ({ ...node, title: node.title.trim(), links: lines(node.links) })),
    }
    try {
      onSaved(await host.save(projectId, draft.prior, definition, origin))
    } catch (e) {
      setError(host.problem(e, '未能确认保存结果。请返回列表核对，避免重复创建。'))
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  return <div className="wf-stack">
    <div className="lr-page-head wf-line">
      <strong>{draft.prior ? '编辑草稿 · 版本 ' + draft.prior.revision : '新建工作流'}</strong>
      <button tabIndex={0} type="button" disabled={saving} onClick={() => def === draft.definition ? onCancel() : setDiscard(true)}>取消编辑</button>
    </div>
    {discard && <div className="wf-note wf-line">
      <span>放弃未保存的修改？</span>
      <div className="lr-toolbar">
        <button tabIndex={0} type="button" onClick={() => setDiscard(false)}>继续编辑</button>
        <button tabIndex={0} type="button" className="wf-danger" disabled={saving} onClick={onCancel}>放弃修改</button>
      </div>
    </div>}
    {draft.reasons.length > 0 && <div className="wf-note">
      <strong>初始建议</strong>
      {draft.reasons.map((item, i) => <p key={i}>{item}</p>)}
    </div>}
    <fieldset className="wf-stack" disabled={saving}>
      {draft.origin && <label className="wf-check">
        <input type="checkbox" checked={!!origin} onChange={e => remember(e.target.checked ? draft.origin : undefined)} />
        记录星座第 {draft.origin.edition} 版为起点。修改角色、依赖、并发或交付类型后，可取消关联另存。
      </label>}
      {independent && (def === draft.definition || def === independent) && <div className="wf-note">
        <label className="wf-check">
          <input type="checkbox" aria-label="确认清单各项互不依赖" checked={def === independent}
            onChange={e => {
              setDef(e.target.checked ? independent : draft.definition)
              setDiscard(false)
              setError('')
            }} />
          我已核对清单，各项互不依赖，也不会争用同一资源
        </label>
        <small>勾选后最多并行两项，清单各项不再接收上一项成果。修改草稿后可在节点中逐项调整依赖。</small>
        <ol>{nodes.filter(node => draft.parallelItems?.includes(node.id)).map(node => <li key={node.id}>{node.goal}</li>)}</ol>
      </div>}
      <TextField label="工作流名称" value={def.name} limit={limits.name} onChange={name => patch({ name })} />
      <TextField label="工作流目标" rows={2} value={def.goal} limit={limits.goal} onChange={goal => patch({ goal })} />
      <section className="lr-card wf-stack" aria-label="权限与预算">
        <strong>权限与预算</strong>
        <div className="wf-fields">
          {policyFields.map(([key, label, min, max]) => <label key={key}>{label}
            <input type="number" min={min} max={max} step={1} value={Number.isFinite(policy[key]) ? policy[key] : ''}
              onChange={e => patch({ policy: { ...policy, [key]: e.target.value === '' ? NaN : Number(e.target.value) } })} />
            <small>{min} – {max}</small>
          </label>)}
        </div>
        {(policy.delegation || nodes.some(n => n.role === 'planner' || n.role === 'coordinator')) && <label className="wf-check">
          <input type="checkbox" checked={policy.delegation ?? false}
            onChange={e => patch({ policy: { ...policy, delegation: e.target.checked } })} />
          允许规划者或协调者提出一项补充任务
        </label>}
        {policy.delegation && <small>仅在人工交付或审批前提出。你确认后才会插入，不会增加预算。请预留一轮和一层依赖。</small>}
        <small>轮次只限制本流程可发送的次数。每次发送都要确认，不授予文件、命令或额外付费权限。</small>
        {plan && plan.planned > 0 && <details>
          <summary>估算 · 至少 {plan.minimum} 个服务 · {plan.planned} 轮请求 · {plan.unassigned} 项待指派</summary>
          <p>按依赖排列有 {plan.layers} 层，人工交付或审批 {plan.manual} 次。串行需 {plan.planned} 批，
            按层最多并行 {plan.width} 项时需 {plan.passes} 批。实际并行还受可用服务和共享账户限制。</p>
          <p>本轮最多可为现有节点再试 {plan.retries} 次，追加任务也会占用剩余轮次。预计传递 {plan.handoffs} 份上游资料。</p>
          <p>节点目标、验收条件和已填资料合计约 {plan.inputBytes} 字节。尚未计入引用的项目资料、会话历史、上游结果和模型回复，费用与耗时未知。</p>
        </details>}
        {agents > policy.maxAgentTurns && <p className="wf-note">共有 {agents} 个 Agent 节点。
          {policy.maxAgentTurns === 0 ? '零轮次可保存草稿，启动前需调整预算或改为人工交付。' : '当前轮次不足，增加预算后才能启动。'}
        </p>}
      </section>
      {!validation && plan && plan.unassigned > 0 && <DraftAssignments projectId={projectId} definition={def}
        sessions={sessions} energy={energy} apply={nodes => patch({ nodes })} />}
      <div className="wf-line">
        <strong>节点与依赖 · {nodes.length} / {limits.nodes}</strong>
        <button tabIndex={0} type="button" disabled={nodes.length >= limits.nodes} onClick={add}>添加后续节点</button>
      </div>
      <div className="wf-columns">
        <NodePicker nodes={nodes} selected={selected} choose={setSelected} />
        <NodeEditor energy={energy?.projectId === projectId ? energy : undefined} key={projectId + '/' + selected} projectId={projectId} node={active} nodes={nodes} remove={remove} pair={pair}
          update={changes => patch({ nodes: nodes.map(node => node === active ? { ...node, ...changes } : node) })} />
      </div>
    </fieldset>
    {error && <p className="wf-error" role="alert">{error}</p>}
    <div className="wf-line">
      <small role="status">{validation || '保存后可在详情页手动启动。'}</small>
      <button tabIndex={0} type="button" className="wf-primary" disabled={!!validation || saving} onClick={save}>
        {saving ? '正在保存…' : '保存草稿'}
      </button>
    </div>
  </div>
}
