// Alpha.2 single left rail (LIBRAVION-UX-001 §1.2 / §4.2 #4).
//
// One column replaces the four Alpha.1 top-bar modes: brand, primary actions,
// the cross-vendor session list, the project section and the compact Agent
// status strip with its quick status card.

import { useState } from 'react'
import {
  Folder,
  FolderPlus,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
} from 'lucide-react'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
import { AgentBadge } from './AgentPicker'
import { AGENT_BADGE_CODES, presentAgentStatus, type AgentCapabilityManifest } from './agentCapability'
import type { UnifiedSession, UnifiedSessionGroup } from './unifiedSession'

export type Alpha2SidebarProps = {
  collapsed: boolean
  light: boolean
  onToggleCollapsed: () => void
  groups: readonly UnifiedSessionGroup[]
  activeKey: string | null
  onSelectSession: (session: UnifiedSession) => void
  onNewSession: () => void
  onOpenSearch: () => void
  onOpenInbox: () => void
  inboxCount: number
  projects: readonly { id: number; name: string }[]
  activeProjectId: number | null
  onSelectProject: (projectId: number | null) => void
  onCreateProject: () => void
  manifests: readonly AgentCapabilityManifest[]
  onOpenSettings: () => void
  onOpenAgentSettings: () => void
}

const STATUS_DOT_CLASS: Record<UnifiedSession['status'], string> = {
  running: 'is-running',
  needs_human: 'is-warning',
  idle: 'is-idle',
  error: 'is-danger',
}

export function Alpha2Sidebar({
  collapsed,
  light,
  onToggleCollapsed,
  groups,
  activeKey,
  onSelectSession,
  onNewSession,
  onOpenSearch,
  onOpenInbox,
  inboxCount,
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  manifests,
  onOpenSettings,
  onOpenAgentSettings,
}: Alpha2SidebarProps) {
  const [quickAgent, setQuickAgent] = useState<string | null>(null)
  const quick = manifests.find(manifest => manifest.agentId === quickAgent)
  const quickStatus = quick ? presentAgentStatus(quick) : null

  return (
    <aside
      className={`alpha2-sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="主导航"
    >
      <div className="alpha2-brand">
        <button
          type="button"
          className="alpha2-brand-button"
          onClick={onNewSession}
          aria-label="返回首页"
        >
          <img alt="" src={light ? lightMark : darkMark} width={22} height={22} />
          <span>Libravion</span>
        </button>
        <button
          type="button"
          className="icon"
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-expanded={!collapsed}
          onClick={onToggleCollapsed}
        >
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
      </div>

      {collapsed ? (
        <div className="alpha2-rail-collapsed">
          <button type="button" className="icon" aria-label="新建会话" onClick={onNewSession}>
            <Plus />
          </button>
          <button type="button" className="icon" aria-label="搜索" onClick={onOpenSearch}>
            <Search />
          </button>
          <button type="button" className="icon" aria-label="设置" onClick={onOpenSettings}>
            <Settings />
          </button>
        </div>
      ) : (
        <>
          <div className="alpha2-side-actions">
            <button type="button" className="primary alpha2-new-session" onClick={onNewSession}>
              <Plus />
              <span>新建会话</span>
              <kbd>^N</kbd>
            </button>
            <div className="alpha2-side-actions-row">
              <button type="button" className="control-chip" onClick={onOpenSearch}>
                <Search size={13} />
                <span>搜索</span>
              </button>
              <button type="button" className="control-chip" onClick={onOpenInbox}>
                <Inbox size={13} />
                <span>收件箱</span>
                {inboxCount > 0 && <span className="alpha2-inbox-badge">{inboxCount}</span>}
              </button>
            </div>
          </div>

          <div className="alpha2-side-scroll">
            <section className="alpha2-side-section">
              <h2 className="alpha2-side-label">最近会话</h2>
              {groups.length === 0 && <p className="alpha2-side-empty">还没有会话。从上方开始一段新对话。</p>}
              {groups.map(group => (
                <div key={group.label || 'undated'} className="alpha2-session-group">
                  {group.label && <p className="alpha2-side-label is-sub">{group.label}</p>}
                  {group.items.map(session => (
                    <button
                      key={session.key}
                      type="button"
                      className={`alpha2-session-row${session.key === activeKey ? ' is-active' : ''}`}
                      aria-current={session.key === activeKey}
                      onClick={() => onSelectSession(session)}
                    >
                      <span
                        className={`agent-badge agent-badge-sm agent-badge-${session.agentId}`}
                        aria-hidden="true"
                      >
                        {AGENT_BADGE_CODES[session.agentId]}
                      </span>
                      <span className="alpha2-session-title">{session.title}</span>
                      <span
                        className={`status-dot ${STATUS_DOT_CLASS[session.status]}`}
                        title={session.status}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              ))}
            </section>

            <section className="alpha2-side-section">
              <h2 className="alpha2-side-label">
                项目
                <button
                  type="button"
                  className="icon"
                  aria-label="新建通用项目"
                  title="新建通用项目"
                  onClick={onCreateProject}
                >
                  <FolderPlus />
                </button>
              </h2>
              <button
                type="button"
                className={`alpha2-project-row${activeProjectId === null ? ' is-active' : ''}`}
                onClick={() => onSelectProject(null)}
              >
                <Folder size={13} />
                <span>独立会话</span>
              </button>
              {projects.map(project => (
                <button
                  key={project.id}
                  type="button"
                  className={`alpha2-project-row${activeProjectId === project.id ? ' is-active' : ''}`}
                  onClick={() => onSelectProject(project.id)}
                >
                  <Folder size={13} />
                  <span>{project.name}</span>
                </button>
              ))}
              <p className="alpha2-side-hint">
                项目为通用容器，绑定代码仓库与本地目录均为可选；任务与多 Agent 协作视图将在后续版本开放。
              </p>
            </section>
          </div>

          <div className="alpha2-side-foot">
            <div className="alpha2-agent-strip">
              {manifests.map(manifest => {
                const status = presentAgentStatus(manifest)
                return (
                  <button
                    key={manifest.agentId}
                    type="button"
                    className={`alpha2-agent-chip${quickAgent === manifest.agentId ? ' is-open' : ''}`}
                    title={`${manifest.displayName} · ${status.label}`}
                    aria-label={`${manifest.displayName} 状态`}
                    onClick={() =>
                      setQuickAgent(current => (current === manifest.agentId ? null : manifest.agentId))
                    }
                  >
                    <AgentBadge manifest={manifest} />
                    <span
                      className={`status-dot ${status.tone}`}
                      aria-hidden="true"
                    />
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              className="icon"
              aria-label="设置、安全与开发者诊断"
              title="设置、安全与开发者诊断"
              onClick={onOpenSettings}
            >
              <Settings />
            </button>

            {quick && quickStatus && (
              <div className="alpha2-agent-popover" role="dialog" aria-label={`${quick.displayName} 状态`}>
                <div className="alpha2-agent-popover-head">
                  <AgentBadge manifest={quick} size="lg" />
                  <div>
                    <strong>{quick.displayName}</strong>
                    <small>{quickStatus.label}</small>
                  </div>
                </div>
                {quickStatus.reason ? (
                  <p className="alpha2-agent-popover-reason">{quickStatus.reason}</p>
                ) : (
                  <div className="alpha2-agent-popover-grid">
                    <div>
                      <small>可用模型</small>
                      <span>{quick.models.length}</span>
                    </div>
                  </div>
                )}
                <div className="alpha2-agent-popover-foot">
                  <button type="button" className="control-link" onClick={onOpenAgentSettings}>
                    管理 Agent 与账户
                  </button>
                  <button type="button" className="control-link" onClick={() => setQuickAgent(null)}>
                    关闭
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  )
}
