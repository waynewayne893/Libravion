import { Activity, ArrowRight, Cpu, Folder, ListChecks, TriangleAlert, Users } from 'lucide-react'
import { Compute, Environment, Mark } from './parts'
import type { Snapshot } from './workbench'
import type { Panel } from './Workspace'

export function ControlCenter({ data, panel }: { data: Snapshot; panel: (name: Panel) => void }) {
  return <div className="control">
    <div className="between page-heading">
      <h1>Command Center</h1><small>跨项目工程控制总览 · 仅显示模拟数据</small>
      <button tabIndex={0} className="outline" onClick={() => panel('projects')}><Folder />查看项目</button>
    </div>
    <div className="alert badge warning">
      <TriangleAlert size={17} /><strong>算力提醒</strong>
      Codex 模拟余量约 12%，低于 15% 阈值。协调者尚未切换。
      <button tabIndex={0} onClick={() => panel('compute')}>查看算力 <ArrowRight /></button>
    </div>
    <div className="metrics">
      <button tabIndex={0} className="panel" onClick={() => panel('decisions')}>待 Human 决策事项<b>{data.decisions.length} <small>项 Pending</small></b>1 项待确认 · 1 项建议</button>
      <button tabIndex={0} className="panel" onClick={() => panel('library')}>会话记录<b>{data.sessions.length} <small>个会话</small></b>含未关联项目的独立会话</button>
      <button tabIndex={0} className="panel" onClick={() => panel('agents')}>工程协调者互斥态<b>1 / 1 <small>Codex</small></b>libravion-core · 模拟协调</button>
      <button tabIndex={0} className="panel" onClick={() => panel('projects')}>已关联项目<b>{data.projects.length} <small>个项目</small></b>GitHub · Metadata-only</button>
    </div>
    <div className="control-grid">
      <section>
        <div className="panel">
          <h2><ListChecks />Action Required — 待 Human 处理队列</h2>
          <table><thead><tr><th>编号</th><th>待处理事项与技术语境</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>{data.decisions.map(d => <tr key={d.id}><td><code>{d.id}</code></td>
              <td><strong>{d.title}</strong><small>{d.detail}</small></td>
              <td><span className="badge warning">{d.state}</span></td>
              <td><button tabIndex={0} className="outline" onClick={() => panel('decisions')}>查看</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="panel">
          <h2><Folder />活跃项目</h2>
          <table><thead><tr><th>项目</th><th>资源</th><th>会话</th></tr></thead>
            <tbody>{data.projects.map(p => <tr key={p.name}><td><strong>{p.name}</strong><small>{p.note}</small></td>
              <td>{p.resources.join(' / ')}</td><td>{data.sessions.filter(s => s.project === p.name).length}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="panel">
          <h2><Activity />最近会话动态</h2>
          {data.sessions.slice(0, 5).map(s => <div key={s.id} className="activity">
            <Mark preset={s.preset} /><span>{s.title}</span><Environment preset={s.preset} /><small>{s.time}</small>
          </div>)}
        </div>
      </section>
      <aside>
        <div className="panel"><h2><Users />协调者与 Agent 可用性</h2>
          {data.presets.map(p => <div key={p.code} className="agent-line">
            <Mark preset={p} /><div><strong>{p.name}</strong><small>{p.description}</small></div>
            <span className="badge unknown">模拟</span>
          </div>)}
        </div>
        <div className="panel"><h2><Cpu />算力与额度概览</h2><Compute data={data} /></div>
      </aside>
    </div>
  </div>
}
