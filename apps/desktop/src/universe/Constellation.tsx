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
import { roleNames, type Agent, type Role } from '../workflow/contract.ts'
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

// The editor of a proposal. The human edits it before it is used, so an
// agent never changes a space by itself.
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
          </li>
        ))}
      </ul>
      <h5>连线（{proposal.routes.length}）</h5>
      <ul className="uni-proposal-list">
        {proposal.routes.map((route) => (
          <li key={route.key}>
            {nameOf(route.sourceKey)} → {nameOf(route.targetKey)} · {routeKindLabels[route.kind]}
          </li>
        ))}
      </ul>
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
  onDraft,
  onCapture,
  captureKey,
}: ConstellationProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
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
      rationale: template.rationale,
      planets: template.planets,
      routes: template.routes,
    })
    setProposalIssues([])
    setProposalSource(template.builtin ? null : template.id)
  }
  return (
    <aside className="universe-inspector uni-tpl" aria-label="星座模板">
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
