// The constellation panel.
//
// A constellation is a reusable shape of instances and relations. This panel
// saves the current space as a template, builds a space from a template,
// replaces a space with one, and imports or exports a template as text. It
// never carries a run, a session or an account.
//
// Every template is shown as a picture of itself: a small star map of the
// instances and the relations between them. The proposal of an agent is
// previewed over the canvas as a ghost while it is read and edited.

import { useEffect, useRef, useState } from 'react'
import { productAgentIds } from '../productAgents.ts'
import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { roleNames, type Agent, type Proposal, type Role } from '../workflow/contract.ts'
import type { LayoutReview, ProposedLayout } from '../workflow/layout.ts'
import { MethodLibrary } from '../workflow/MethodLibrary'
import {
  builtinConstellations,
  parseConstellationProposal,
  proposalToTemplate,
  type ConstellationPlanet,
  type ConstellationProposal,
  type ConstellationTemplate,
} from './templates.ts'
import { CollaborationCards, type CollaborationActions } from './CollaborationCards.tsx'
import { ConstellationMiniMap } from './ConstellationMiniMap.tsx'
import { routeKindLabels, type Space } from './model.ts'
import { importVerification, ROLE_LABELS, structureLabels } from './podView.ts'

export type ConstellationProps = CollaborationActions & {
  captureKey?: string | undefined
  space: Space
  // The templates that were saved in this device.
  templates: ConstellationTemplate[]
  onSaveTemplate: (name: string, description: string) => void
  onDeleteTemplate: (id: string) => void
  onCreateFromTemplate: (template: ConstellationTemplate) => void
  onReplaceWithTemplate: (template: ConstellationTemplate) => void
  onImport: (text: string) => void
  onExport: (template: ConstellationTemplate) => string
  // A proposal the human confirmed becomes a template like any other.
  onSaveProposal: (template: ConstellationTemplate) => void
  // A copy of a template, with its own identity.
  onCopyTemplate: (template: ConstellationTemplate) => void
  // The proposal that is read right now, or null when there is none. The
  // canvas draws it as a ghost and never writes it down.
  onProposalChange?: ((proposal: ConstellationProposal | null) => void) | undefined
  // De-jargonized manual draft orchestration wired to workflow/host.ts proposeLayout().
  onProposeLayout?: ((layout: ProposedLayout, review: LayoutReview) => void) | undefined
  onAddAgent?: ((agent: Agent) => void) | undefined
  // Collaboration template library reuse wrapper (MethodLibrary).
  projectId?: number | null | undefined
  onApplyMethodProposal?: ((proposal: Proposal) => void) | undefined
  onOpenWorkflowId?: ((flowId: number) => void) | undefined
}

// A sample proposal, so the flow can be read without an agent behind it.
const SAMPLE_PROPOSAL = JSON.stringify(
  {
    goal: '把一份季度研究做成可复核的结论',
    name: '季度研究复核链',
    rationale: '先取证再推演，最后由独立的一方复核，避免同一个实例既写又审。',
    planets: [
      { key: 'p1', agent: 'codex', name: '资料取证', role: 'coordinator', goal: '收集公开数据与出处', x: 40, y: 120 },
      { key: 'p2', agent: 'codex', name: '模型推演', role: 'executor', goal: '按口径跑出结论', x: 320, y: 40 },
      { key: 'p3', agent: 'antigravity', name: '独立复核', role: 'auditor', goal: '复核推导与结论', x: 320, y: 260 },
    ],
    routes: [
      { key: 'r1', sourceKey: 'p1', targetKey: 'p2', kind: 'dependency', label: '任务依赖' },
      { key: 'r2', sourceKey: 'p2', targetKey: 'p3', kind: 'delivery', label: '成果传递' },
    ],
  },
  null,
  2,
)

// What the host declared about an instance. A field it did not declare
// says so: the view writes no default and no estimate.
const COMPLEXITY_LABELS: Record<string, string> = {
  routine: '简单',
  standard: '常规',
  complex: '复杂',
}
const PREFERENCE_LABELS: Record<string, string> = {
  balanced: '不限',
  planning: '旗舰规划',
  economy: '低成本执行',
}

// The backup the host named. An explicit null means the host declared
// there is none; an absent field means it said nothing about it.
function declaredFallback(fallback: ConstellationPlanet['fallback']): string {
  if (fallback === undefined) return '宿主未声明'
  if (fallback === null) return '宿主声明无回退'
  return AGENT_DISPLAY_NAMES[fallback]
}

function declaredEnergy(energy: ConstellationPlanet['energy']): string {
  if (!energy) return '宿主未声明'
  const parts = [PREFERENCE_LABELS[energy.preference] ?? energy.preference]
  if (energy.complexity) parts.push(COMPLEXITY_LABELS[energy.complexity] ?? energy.complexity)
  if (energy.candidate) parts.push(AGENT_DISPLAY_NAMES[energy.candidate.agent] + ' / ' + energy.candidate.model)
  return parts.join(' · ')
}

// The editor of a proposal. The human edits it before it is used, so an
// agent never changes a space by itself. The agent and the dependency
// edges are the two things a person may change; what the host declared
// about the acceptance, the backup and the energy is shown as it stands.
function ProposalEditor({
  proposal,
  onChange,
  onConfirm,
  onCancel,
}: {
  proposal: ConstellationProposal
  onChange: (proposal: ConstellationProposal) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const setPlanet = (index: number, patch: Partial<ConstellationPlanet>) => {
    onChange({
      ...proposal,
      planets: proposal.planets.map((planet, position) =>
        position === index ? { ...planet, ...patch } : planet,
      ),
    })
  }
  const nameOf = (key: string) =>
    proposal.planets.find((planet) => planet.key === key)?.name ?? key
  // A dependency edge between two instances of the proposal. It is part of
  // the picture the human is editing, and of nothing else: it is written
  // down only when the host takes the plan.
  const addEdge = () => {
    if (!from || !to || from === to) return
    onChange({
      ...proposal,
      routes: [
        ...proposal.routes,
        {
          key: 'edge-' + proposal.routes.length + '-' + from + '-' + to,
          sourceKey: from,
          targetKey: to,
          kind: 'dependency',
          label: '任务依赖',
        },
      ],
    })
    setFrom('')
    setTo('')
  }
  const removeEdge = (key: string) => {
    onChange({ ...proposal, routes: proposal.routes.filter((route) => route.key !== key) })
  }
  return (
    <div className="uni-proposal">
      <label className="uni-field">
        方案名称
        <input
          value={proposal.name}
          onChange={(event) => onChange({ ...proposal, name: event.target.value })}
        />
      </label>
      <label className="uni-field">
        说明
        <input
          value={proposal.description}
          onChange={(event) => onChange({ ...proposal, description: event.target.value })}
        />
      </label>
      <label className="uni-field">
        Agent 的理由
        <textarea
          rows={2}
          value={proposal.rationale}
          onChange={(event) => onChange({ ...proposal, rationale: event.target.value })}
        />
      </label>
      <h5>实例（{proposal.planets.length}）</h5>
      <ul className="uni-proposal-list">
        {proposal.planets.map((planet, index) => (
          <li key={planet.key}>
            <select
              aria-label="Agent"
              value={planet.agent}
              onChange={(event) =>
                setPlanet(index, { agent: event.target.value as Agent })
              }
            >
              {productAgentIds.map((agent) => (
                <option key={agent} value={agent}>
                  {AGENT_DISPLAY_NAMES[agent]}
                </option>
              ))}
            </select>
            <input
              aria-label="实例名称"
              value={planet.name}
              onChange={(event) => setPlanet(index, { name: event.target.value })}
            />
            <select
              aria-label="角色"
              value={planet.role ?? ''}
              onChange={(event) =>
                setPlanet(index, { role: event.target.value ? (event.target.value as Role) : null })
              }
            >
              <option value="">未设定</option>
              {Object.keys(roleNames).map((role) => (
                <option key={role} value={role}>
                  {roleNames[role as Role]}
                </option>
              ))}
            </select>
            <input
              aria-label="模型"
              placeholder="模型"
              value={planet.model}
              onChange={(event) => setPlanet(index, { model: event.target.value })}
            />
            <input
              aria-label="任务目标"
              value={planet.goal}
              onChange={(event) => setPlanet(index, { goal: event.target.value })}
            />
            <span className="uni-tpl-declared">
              验收：{planet.acceptance || '宿主未声明'} · 回退：
              {declaredFallback(planet.fallback)} · 能量：
              {declaredEnergy(planet.energy)}
            </span>
          </li>
        ))}
      </ul>
      <h5>连线（{proposal.routes.length}）</h5>
      <ul className="uni-proposal-list">
        {proposal.routes.map((route) => (
          <li key={route.key}>
            {nameOf(route.sourceKey)} → {nameOf(route.targetKey)} · {routeKindLabels[route.kind]}
            <button
              tabIndex={0}
              type="button"
              className="uni-button"
              aria-label={'移除 ' + nameOf(route.sourceKey) + ' 到 ' + nameOf(route.targetKey) + ' 的依赖'}
              onClick={() => removeEdge(route.key)}
            >
              移除
            </button>
          </li>
        ))}
      </ul>
      <div className="uni-proposal-edges">
        <select
          aria-label="依赖起点"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
        >
          <option value="">起点</option>
          {proposal.planets.map((planet) => (
            <option key={planet.key} value={planet.key}>{planet.name}</option>
          ))}
        </select>
        <span>→</span>
        <select
          aria-label="依赖终点"
          value={to}
          onChange={(event) => setTo(event.target.value)}
        >
          <option value="">终点</option>
          {proposal.planets.map((planet) => (
            <option key={planet.key} value={planet.key}>{planet.name}</option>
          ))}
        </select>
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          disabled={!from || !to || from === to}
          onClick={addEdge}
        >
          添加依赖边
        </button>
      </div>
      <ProposalConstraints proposal={proposal} />
      <div className="uni-tpl-actions">
        <button
          tabIndex={0}
          type="button"
          className="uni-button is-primary"
          onClick={onConfirm}
        >
          确认并保存为模板
        </button>
        <button tabIndex={0} type="button" className="uni-button" onClick={onCancel}>
          放弃方案
        </button>
      </div>
    </div>
  )
}

// What the plan needs before it can run: the instances, the gates that
// wait for a human, and what the host declared about each instance.
function ProposalConstraints({ proposal }: { proposal: ConstellationProposal }) {
  const gates = proposal.routes.filter((route) => route.kind === 'gate').length
  const declared = (read: (planet: ConstellationPlanet) => boolean) =>
    proposal.planets.filter(read).length + ' / ' + proposal.planets.length
  return (
    <details className="uni-tpl-constraints">
      <summary>
        约束与前提 · {proposal.planets.length} 实例 · {gates} 人工门禁
      </summary>
      <ul>
        <li>模型声明：{declared((planet) => Boolean(planet.model))}</li>
        <li>验收标准：{declared((planet) => Boolean(planet.acceptance))}</li>
        <li>能量要求：{declared((planet) => Boolean(planet.energy))}</li>
        <li>回退策略：{declared((planet) => planet.fallback !== undefined)}</li>
        <li>
          {gates > 0
            ? '有 ' + gates + ' 处人工门禁，执行前须由人确认。'
            : '没有人工门禁。'}
        </li>
        <li>目标是「{proposal.goal || '宿主未声明'}」。</li>
      </ul>
    </details>
  )
}

// One template as a card: the picture of the shape and the actions that
// make it a space.
function TemplateCard({
  template,
  onCreate,
  onReplace,
  onExport,
  onEdit,
  onCopy,
  onDelete,
}: {
  template: ConstellationTemplate
  onCreate: (template: ConstellationTemplate) => void
  onReplace: (template: ConstellationTemplate) => void
  onExport: (template: ConstellationTemplate) => void
  onEdit?: ((template: ConstellationTemplate) => void) | undefined
  onCopy?: ((template: ConstellationTemplate) => void) | undefined
  onDelete?: ((id: string) => void) | undefined
}) {
  // The structure of the shape: how many instances, how many relations,
  // how many gates wait for a human and which roles it needs.
  const structure = structureLabels(template)
  return (
    <li className="uni-tpl-card">
      <ConstellationMiniMap
        planets={template.planets.map((planet) => ({
          key: planet.key,
          agent: planet.agent,
          x: planet.x,
          y: planet.y,
        }))}
        routes={template.routes.map((route) => ({
          sourceKey: route.sourceKey,
          targetKey: route.targetKey,
          kind: route.kind,
        }))}
      />
      <div className="uni-tpl-card-head">
        <strong>{template.name}</strong>
        <small>
          {template.planets.length} 实例 · {template.routes.length} 连线
        </small>
      </div>
      <p>{template.description || '没有说明。'}</p>
      <div className="uni-tpl-structure">
        <span className="uni-tpl-tag">{structure.nodes} 节点</span>
        <span className="uni-tpl-tag">{structure.links} 连线</span>
        <span className={'uni-tpl-tag' + (structure.gates > 0 ? ' is-gate' : '')}>
          {structure.gates} 人工门禁
        </span>
        <span className="uni-tpl-tag">版本 v{template.version}</span>
      </div>
      <ul className="uni-tpl-planets">
        {template.planets.map((planet) => (
          <li key={planet.key}>
            <span className="uni-tpl-planet-name">{planet.name}</span>
            <span className="uni-tpl-planet-role">
              {planet.role ? ROLE_LABELS[planet.role] ?? planet.role : '未设定角色'}
              {planet.model ? ' · ' + planet.model : ''}
            </span>
            {planet.goal && <span className="uni-tpl-planet-goal">{planet.goal}</span>}
          </li>
        ))}
      </ul>
      <div className="uni-tpl-roles">
        {structure.roles.length > 0 ? (
          structure.roles.map((role) => (
            <span className="uni-chip" key={role}>
              {ROLE_LABELS[role] ?? role}
            </span>
          ))
        ) : (
          <span className="uni-detail-muted">未设定角色</span>
        )}
      </div>
      <div className="uni-tpl-actions">
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onCreate(template)}
        >
          新建空间
        </button>
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onReplace(template)}
        >
          替换当前
        </button>
        {onEdit && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => onEdit(template)}
          >
            编辑
          </button>
        )}
        {onCopy && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => onCopy(template)}
          >
            复制
          </button>
        )}
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          onClick={() => onExport(template)}
        >
          导出
        </button>
        {onDelete && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => onDelete(template.id)}
          >
            删除
          </button>
        )}
      </div>
    </li>
  )
}

export function Constellation({
  space,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onCreateFromTemplate,
  onReplaceWithTemplate,
  onImport,
  onExport,
  onSaveProposal,
  onCopyTemplate,
  onProposalChange,
  onProposeLayout,
  onAddAgent,
  projectId = null,
  onApplyMethodProposal,
  onOpenWorkflowId,
  onDraft,
  onCapture,
  captureKey,
}: ConstellationProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [draftGoal, setDraftGoal] = useState('')
  const [draftParallel, setDraftParallel] = useState(1)
  const [draftAgent, setDraftAgent] = useState<Agent>('codex')
  const [draftError, setDraftError] = useState('')
  const [importText, setImportText] = useState('')
  const [exportText, setExportText] = useState('')
  const [proposalText, setProposalText] = useState('')
  const [proposal, setProposal] = useState<ConstellationProposal | null>(null)
  // The check of the shape that is about to be imported.
  const [verify, setVerify] = useState<{ ok: boolean; lines: string[]; reasons: string[] } | null>(null)
  const [proposalIssues, setProposalIssues] = useState<string[]>([])
  // The template the editor opened. A built in template is never changed in
  // place: editing it writes a new one.
  const [proposalSource, setProposalSource] = useState<string | null>(null)
  const builtins = builtinConstellations()
  const layouts = templates.filter(t=>!t.collaboration)
  const structures = templates.filter(t=>t.collaboration)
  // The callback is held in a reference, so the report of the proposal does
  // not depend on the identity of the function the parent passes.
  const reportRef = useRef(onProposalChange)
  reportRef.current = onProposalChange

  // The proposal that is read right now is shown over the canvas as a
  // ghost. It leaves the panel the moment it is confirmed or abandoned.
  useEffect(() => {
    reportRef.current?.(proposal)
  }, [proposal])

  // The ghost leaves the canvas with the panel that draws it.
  useEffect(() => () => reportRef.current?.(null), [])

  // A proposal is read before it is used. A broken one is reported and
  // never half applied.
  const readProposal = () => {
    let raw: unknown = null
    try {
      raw = JSON.parse(proposalText)
    } catch {
      setProposal(null)
      setProposalIssues(['方案内容不是有效的 JSON，未读取。'])
      return
    }
    const parsed = parseConstellationProposal(raw)
    setProposal(parsed.proposal)
    setProposalIssues(parsed.issues)
  }

  // The plan becomes a template of this device. The host's own interface
  // takes a collaboration structure (steps and a policy), not a layout of
  // instances and lines, so a layout plan is not handed over here: the
  // gap is written down in TRACK-C-NEXT.md as a request to Track B.
  const confirmProposal = () => {
    if (!proposal) return
    onSaveProposal(
      proposalToTemplate(proposal, proposalSource ?? 'constellation-' + Date.now()),
    )
    setProposal(null)
    setProposalSource(null)
    setProposalText('')
    setProposalIssues([])
  }

  // A template opens in the same editor: the agent, the model and the role
  // of every instance can be replaced before it is used.
  const openTemplate = (template: ConstellationTemplate) => {
    setProposal({
      name: template.name,
      description: template.description,
      goal: template.goal ?? '',
      rationale: template.rationale,
      planets: template.planets,
      routes: template.routes,
    })
    setProposalIssues([])
    setProposalSource(template.builtin ? null : template.id)
  }
  const submitManualDraft = () => {
    if (!onProposeLayout) return
    const goal = draftGoal.trim()
    if (!goal) {
      setDraftError('请填写这次协作要达成的目标。')
      return
    }
    if (space.planets.length === 0) {
      setDraftError('请先添加一个 Agent 节点。')
      return
    }
    const missingRole = space.planets.find((planet) => !planet.role)
    if (missingRole) {
      setDraftError('请先为「' + missingRole.name + '」指定角色。')
      return
    }
    setDraftError('')
    const layout: ProposedLayout = {
      goal,
      planets: space.planets.map((planet) => ({
        key: planet.id,
        name: planet.name,
        role: planet.role,
        goal: (planet.goal ?? '').trim() || planet.name,
        acceptance: '核对交付依据并确认结果',
      })),
      routes: space.routes.map((route) => ({
        key: route.id,
        sourceKey: route.sourcePlanetId,
        targetKey: route.targetPlanetId,
        kind: route.kind,
      })),
    }
    onProposeLayout(layout, { goal, issues: [], parallel: draftParallel })
  }
  return (
    <aside className="universe-inspector uni-tpl" aria-label="星座模板">
      {projectId !== null && onApplyMethodProposal && onOpenWorkflowId && (
        <section className="uni-tpl-group uni-tpl-method-library" aria-label="协作模板库">
          <h4>协作模板（Constellation）</h4>
          <p className="uni-tpl-boundary">
            不继承原项目私人文件与凭证；复用时可在草稿中为每个步骤独立重选 Agent、原生模型与推理强度。
          </p>
          <MethodLibrary
            projectId={projectId}
            choose={onApplyMethodProposal}
            open={onOpenWorkflowId}
          />
        </section>
      )}
      {onProposeLayout && (
        <section className="uni-tpl-group" aria-label="手动编排星图草稿">
          <h4>手动编排星图草稿</h4>
          <p className="uni-tpl-boundary">
            将当前画布编排为待审阅草稿：起始为零轮次，确认后仍需在草稿页核对每个步骤的 Agent、模型与预算。
          </p>
          {onAddAgent && (
            <div className="uni-tpl-actions">
              <select
                aria-label="选择要添加的 Agent"
                value={draftAgent}
                onChange={(event) => setDraftAgent(event.target.value as Agent)}
              >
                {productAgentIds.map((agent) => (
                  <option key={agent} value={agent}>
                    {AGENT_DISPLAY_NAMES[agent]}
                  </option>
                ))}
              </select>
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={() => onAddAgent(draftAgent)}
              >
                添加 Agent
              </button>
            </div>
          )}
          <div className="uni-tpl-draft-relations" aria-label="指定协作关系">
            <small>
              指定协作关系（当前 {space.planets.length} 个 Agent · {space.routes.length} 条协作连线）
            </small>
            {space.routes.length > 0 ? (
              <ul className="uni-detail-list">
                {space.routes.map((route) => {
                  const source = space.planets.find((p) => p.id === route.sourcePlanetId)?.name ?? route.sourcePlanetId
                  const target = space.planets.find((p) => p.id === route.targetPlanetId)?.name ?? route.targetPlanetId
                  return (
                    <li key={route.id}>
                      {source} → {target} · {routeKindLabels[route.kind] ?? route.kind}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="uni-cc-muted">尚未建立协作关系，可在画布中连接两个 Agent。</p>
            )}
          </div>
          <label className="uni-field">
            协作目标
            <textarea
              rows={2}
              aria-label="草稿协作目标"
              value={draftGoal}
              placeholder="用一句话说明这组 Agent 要共同完成什么"
              onChange={(event) => setDraftGoal(event.target.value)}
            />
          </label>
          <label className="uni-field">
            并发上限
            <select
              aria-label="草稿并发上限"
              value={String(draftParallel)}
              onChange={(event) => setDraftParallel(Number(event.target.value))}
            >
              {[1, 2, 3, 4].map((value) => (
                <option key={value} value={value}>
                  最多 {value} 个并行
                </option>
              ))}
            </select>
          </label>
          {draftError && <p className="uni-cc-muted" role="alert">{draftError}</p>}
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-primary"
            onClick={submitManualDraft}
          >
            生成协作草稿
          </button>
        </section>
      )}
      {(onDraft || onCapture || structures.length > 0) &&
        <CollaborationCards key={captureKey ?? space.id} templates={structures} onDraft={onDraft} onCapture={onCapture}
          save={onSaveProposal} remove={onDeleteTemplate} output={item=>setExportText(onExport(item))} />}
      <section className="uni-tpl-group">
        <h4>保存当前空间</h4>
        <p className="uni-tpl-boundary">
          模板仅复用协作结构，应用不授予执行权限，不含私人会话、账户凭据与项目预算。
        </p>
        <p className="uni-cc-muted">
          本机布局保留显示文字。导入或导出布局只保留产品、角色、位置和连线，不携带名称、目标、模型或运行信息。
        </p>
        <label className="uni-field">
          模板名称
          <input
            value={name}
            placeholder={space.name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="uni-field">
          说明
          <input
            value={description}
            placeholder="这个形状适合什么"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <button
          tabIndex={0}
          type="button"
          className="uni-button is-primary"
          onClick={() => {
            onSaveTemplate(name, description)
            setName('')
            setDescription('')
          }}
        >
          保存为模板
        </button>
      </section>

      <section className="uni-tpl-group">
        <h4>内置星座</h4>
        <ul className="uni-tpl-gallery">
          {builtins.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              onCreate={onCreateFromTemplate}
              onReplace={onReplaceWithTemplate}
              onExport={(item) => setExportText(onExport(item))}
              onEdit={openTemplate}
              onCopy={onCopyTemplate}
            />
          ))}
        </ul>
      </section>

      {layouts.length > 0 && (
        <section className="uni-tpl-group">
          <h4>我的模板</h4>
          <ul className="uni-tpl-gallery">
            {layouts.map((template) => (
              <TemplateCard
                key={template.id}
                template={template}
                onCreate={onCreateFromTemplate}
                onReplace={onReplaceWithTemplate}
                onExport={(item) => setExportText(onExport(item))}
                onEdit={openTemplate}
                onCopy={onCopyTemplate}
                onDelete={onDeleteTemplate}
              />
            ))}
          </ul>
        </section>
      )}

      <section className="uni-tpl-group">
        <h4>Agent 方案</h4>
        <p className="uni-cc-muted">
          这里预留由 Agent 按目标提出方案的接口。方案先被读取，再由你编辑，确认之后才成为模板。读取之后，画布会用虚影预览它的形状。
        </p>
        <textarea
          className="uni-tpl-text"
          aria-label="Agent 方案"
          value={proposalText}
          placeholder="粘贴一个 Agent 提出的方案（JSON）"
          onChange={(event) => setProposalText(event.target.value)}
        />
        <div className="uni-tpl-actions">
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            disabled={!proposalText.trim()}
            onClick={readProposal}
          >
            读取方案
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => setProposalText(SAMPLE_PROPOSAL)}
          >
            填入示例
          </button>
        </div>
        {proposalIssues.length > 0 && (
          <p className="uni-cc-muted">{proposalIssues.join(' ')}</p>
        )}
        {proposal && (
          <ProposalEditor
            proposal={proposal}
            onChange={setProposal}
            onConfirm={confirmProposal}
            onCancel={() => {
              setProposal(null)
              setProposalSource(null)
              setProposalIssues([])
            }}
          />
        )}
      </section>

      <section className="uni-tpl-group">
        <h4>保存为可复用方法</h4>
        <p className="uni-tpl-boundary">
          只保存协作结构：不含私人会话、账户凭据与项目预算，也不授予执行权限。
        </p>
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          disabled={!onCapture}
          title={onCapture ? undefined : '当前模式仅预览结构，连接工作流宿主后可执行/保存'}
          onClick={() => {
            if (onCapture) void onCapture()
          }}
        >
          保存为可复用方法
        </button>
        {!onCapture && (
          <p className="uni-cc-muted">当前模式仅预览结构，连接工作流宿主后可执行/保存。</p>
        )}
      </section>

      <section className="uni-tpl-group">
        <h4>导入</h4>
        <ul className="uni-tpl-verify">
          {importVerification('').lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {verify && !verify.ok && (
          <ul className="uni-tpl-verify is-error">
            {verify.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {verify && verify.ok && (
          <p className="uni-tpl-verify-ok">核验通过：只导入协作结构，不含任何权限。</p>
        )}
        <p className="uni-tpl-boundary">
          v1 只导入布局。v2 只保存协作结构，不创建工作流或授予权限：导入不授予执行权限，
          不含私人会话、账户凭据与项目预算。
        </p>
        <textarea
          className="uni-tpl-text"
          aria-label="导入模板"
          value={importText}
          placeholder="粘贴一个导出的模板"
          onChange={(event) => setImportText(event.target.value)}
        />
        <div className="uni-tpl-actions">
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            disabled={!importText.trim()}
            onClick={() => {
              const check = importVerification(importText)
              setVerify(check)
              if (!check.ok) return
              onImport(importText)
              setImportText('')
            }}
          >
            导入
          </button>
        </div>
      </section>

      {exportText && (
        <section className="uni-tpl-group">
          <h4>导出</h4>
          <textarea className="uni-tpl-text" aria-label="导出的模板" value={exportText} readOnly />
        </section>
      )}
    </aside>
  )
}
