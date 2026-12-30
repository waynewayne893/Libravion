// Design prototype for the workflow surfaces.
//
// This file is a design prototype, not a product surface. It is not imported
// by the shipped entry (src/main.tsx) and it is not part of the desktop
// bundle. It renders the proposed workflow experience against the Meridian
// Atelier design system so the layout, the states and the wording can be
// reviewed before the runtime exists.
//
// Every state shown here is static sample data. Nothing is executed, no
// Agent is contacted and no scheduler is involved. The banner below says so
// in the surface itself.

import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AlertTriangle, Check, CircleDashed, GitBranch, Pause, Play, RefreshCw, Square, Users } from 'lucide-react'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/patterns.css'
import './workflow-prototype.css'

type NodeState = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'blocked'

type FlowNode = {
  id: string
  title: string
  agent: string
  state: NodeState
  dependsOn: string[]
  detail: string
  session?: string
  artifacts?: string[]
  approval?: { question: string; from: string }
}

const NODES: FlowNode[] = [
  {
    id: 'n1',
    title: '梳理需求与验收口径',
    agent: 'DeepSeek Harness',
    state: 'done',
    dependsOn: [],
    detail: '已产出需求清单与验收口径，共 12 条。',
    session: '会话 39 · 核对第 39 批接口契约',
    artifacts: ['需求清单.md', '验收口径.md'],
  },
  {
    id: 'n2',
    title: '接口契约评审',
    agent: 'Codex',
    state: 'running',
    dependsOn: ['n1'],
    detail: '正在逐条对照契约与清单，第 4 / 12 条。',
    session: '会话 40 · 接口契约评审',
  },
  {
    id: 'n3',
    title: '视觉回归截图比对',
    agent: 'Antigravity',
    state: 'waiting',
    dependsOn: ['n2'],
    detail: '等待上游完成后开始。',
  },
  {
    id: 'n4',
    title: '发布说明与证据归档',
    agent: 'MiniMax Code',
    state: 'blocked',
    dependsOn: ['n2', 'n3'],
    detail: '等待人工批准后才能写入正式目录。',
    approval: { question: '是否允许把证据写入项目的正式发布目录？', from: '发布说明与证据归档' },
  },
]

const EVENTS = [
  { time: '10:04:12', label: '节点「接口契约评审」开始', tone: 'is-running' },
  { time: '10:04:31', label: '已核对第 4 条契约', tone: 'is-ready' },
  { time: '10:05:02', label: '额度剩余低于 20%，等待下一窗口', tone: 'is-warning' },
  { time: '10:05:07', label: '节点「发布说明与证据归档」等待人工批准', tone: 'is-governance' },
]

const STATE_LABEL: Record<NodeState, string> = {
  pending: '未开始',
  running: '运行中',
  waiting: '等待中',
  done: '已完成',
  failed: '失败',
  blocked: '待批准',
}

function StatusPill({ state }: { state: NodeState }) {
  const tone = state === 'done' ? 'is-ready'
    : state === 'running' ? 'is-running'
    : state === 'failed' ? 'is-danger'
    : state === 'blocked' ? 'is-governance'
    : state === 'waiting' ? 'is-warning'
    : 'is-blocked'
  return <span className={'lr-status ' + tone}>{STATE_LABEL[state]}</span>
}

function PrototypeBanner() {
  return (
    <div className="wp-banner" role="note">
      <AlertTriangle size={15} aria-hidden="true" />
      <div>
        <strong>设计原型</strong>
        <span>这里展示的是拟定的工作流界面与状态，尚未接入真实执行引擎。所有内容均为静态样例，不发起任何请求。</span>
      </div>
    </div>
  )
}

function FlowList() {
  const templates = [
    { name: '发布一次候选版本', detail: '评审 → 回归 → 归档证据，共 4 个节点' },
    { name: '从一份需求到一次交付', detail: '梳理 → 实现 → 验证，共 3 个节点' },
    { name: '跨 Agent 交接一次重构', detail: '按项目上下文交接，共 2 个节点' },
  ]
  const mine = [
    { name: 'Build 308 交付收口', detail: '上次运行 12 分钟 · 3 个节点完成', tone: 'is-ready' },
    { name: '接口契约全量核对', detail: '运行中 · 第 4 / 12 条', tone: 'is-running' },
  ]
  return (
    <div className="lr-page">
      <header className="lr-page-head">
        <h1>工作流</h1>
        <p>把一件要做的事拆成节点，交给不同的 Agent 去跑，你在关键处决定是否继续。</p>
      </header>
      <div className="lr-toolbar">
        <button type="button" className="primary">新建工作流</button>
        <button type="button" className="control-chip">从模板开始</button>
        <span className="lr-status is-governance"><GitBranch size={12} aria-hidden="true" />2 个待批准</span>
      </div>
      <section className="lr-section">
        <h2 className="lr-section-title">我的工作流 <small>2</small></h2>
        <div className="wp-cards">
          {mine.map(item => (
            <article className="lr-card" key={item.name}>
              <div className="lr-card-head">
                <strong>{item.name}</strong>
                <span className={'lr-status ' + item.tone}>{item.tone === 'is-running' ? '运行中' : '已完成'}</span>
              </div>
              <p className="lr-card-body">{item.detail}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="lr-section">
        <h2 className="lr-section-title">模板 <small>{templates.length}</small></h2>
        <div className="wp-cards">
          {templates.map(item => (
            <article className="lr-card" key={item.name}>
              <div className="lr-card-head"><strong>{item.name}</strong></div>
              <p className="lr-card-body">{item.detail}</p>
              <div className="lr-toolbar">
                <button type="button" className="control-chip">用此模板新建</button>
                <button type="button" className="control-link">预览</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}

function RunView() {
  const [selected, setSelected] = useState('n2')
  const node = NODES.find(item => item.id === selected) ?? NODES[0]!
  return (
    <div className="lr-page wp-run">
      <header className="lr-page-head">
        <h1>接口契约全量核对</h1>
        <p>第 4 / 12 条 · 已用时 12 分钟 · 由 3 个 Agent 协作</p>
      </header>
      <div className="lr-toolbar">
        <button type="button" className="control-chip"><Pause size={13} aria-hidden="true" />暂停</button>
        <button type="button" className="control-chip"><Play size={13} aria-hidden="true" />继续</button>
        <button type="button" className="control-chip"><Square size={12} aria-hidden="true" />停止</button>
        <button type="button" className="control-chip"><RefreshCw size={13} aria-hidden="true" />重试失败节点</button>
        <span className="lr-status is-governance">1 项待人工批准</span>
      </div>
      <div className="wp-run-body">
        <section className="lr-section wp-nodes">
          <h2 className="lr-section-title">节点 <small>{NODES.length}</small></h2>
          {NODES.map(item => (
            <button
              key={item.id}
              type="button"
              className={'lr-row wp-node' + (item.id === selected ? ' is-active' : '')}
              aria-current={item.id === selected ? 'true' : undefined}
              onClick={() => setSelected(item.id)}
            >
              <span className={'wp-dot is-' + item.state} aria-hidden="true" />
              <span className="lr-row-title">{item.title}</span>
              <span className="wp-node-agent">{item.agent}</span>
              <StatusPill state={item.state} />
            </button>
          ))}
          <h2 className="lr-section-title">事件</h2>
          <ol className="wp-events">
            {EVENTS.map(event => (
              <li key={event.time}>
                <span className="wp-event-time">{event.time}</span>
                <span className={'lr-status ' + event.tone}>{event.label}</span>
              </li>
            ))}
          </ol>
        </section>
        <aside className="lr-detail">
          <h3>{node.title}</h3>
          <div className="lr-detail-facts">
            <div className="lr-detail-fact"><small>执行 Agent</small><span>{node.agent}</span></div>
            <div className="lr-detail-fact"><small>依赖节点</small><span>{node.dependsOn.length ? node.dependsOn.join('、') : '无'}</span></div>
            <div className="lr-detail-fact"><small>当前状态</small><span>{STATE_LABEL[node.state]}</span></div>
            {node.session && <div className="lr-detail-fact"><small>对应会话</small><span>{node.session}</span></div>}
          </div>
          <p className="lr-card-body">{node.detail}</p>
          {node.artifacts?.length ? (
            <div className="lr-detail-facts">
              <div className="lr-detail-fact"><small>产物</small><span>{node.artifacts.join('、')}</span></div>
            </div>
          ) : null}
          {node.approval ? (
            <div className="wp-approval">
              <span className="lr-status is-governance">需要你决定</span>
              <p className="lr-card-body">{node.approval.question}</p>
              <div className="lr-toolbar">
                <button type="button" className="primary">批准</button>
                <button type="button" className="control-chip">拒绝</button>
              </div>
            </div>
          ) : null}
          <div className="lr-toolbar">
            <button type="button" className="control-chip">打开会话</button>
            <button type="button" className="control-chip">查看产物</button>
          </div>
        </aside>
      </div>
    </div>
  )
}

function App() {
  const [view, setView] = useState<'list' | 'run'>('list')
  return (
    <div className="wp-shell">
      <PrototypeBanner />
      <nav className="wp-nav" aria-label="原型页面">
        <button type="button" className={view === 'list' ? 'is-active' : ''} onClick={() => setView('list')}>工作流列表</button>
        <button type="button" className={view === 'run' ? 'is-active' : ''} onClick={() => setView('run')}>运行视图</button>
      </nav>
      {view === 'list' ? <FlowList /> : <RunView />}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>
)
