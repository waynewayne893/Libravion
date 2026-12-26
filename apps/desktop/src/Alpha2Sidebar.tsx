// Alpha.2 single left rail (LIBRAVION-UX-001 §1.2 / §4.2 #4).
//
// One column replaces the four Alpha.1 top-bar modes: brand, primary actions,
// the cross-vendor session list, the project section and the compact Agent
// status strip with its quick status card.

import { ProjectSessionTree } from './ProjectSessionTree'
import {
  Archive,
  FolderPlus,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
} from 'lucide-react'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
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
  onManage: (session: UnifiedSession) => void
  onArchiveList: () => void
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
  onManage,
  onArchiveList,
}: Alpha2SidebarProps) {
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
          <button
            type="button"
            className="icon"
            aria-label={inboxCount > 0 ? `收件箱（${inboxCount} 项待处理）` : '收件箱'}
            onClick={onOpenInbox}
          >
            <Inbox />
          </button>
        </div>
      ) : (
        <>
          <div className="alpha2-side-actions">
            <button type="button" className="primary alpha2-new-session" onClick={onNewSession}>
              <Plus />
              <span>新建会话</span>
              <kbd>{typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘N' : 'Ctrl N'}</kbd>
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
              <h2 className="alpha2-side-label">
                会话与项目
                <button type="button" className="icon" aria-label="新建通用项目" title="新建通用项目" onClick={onCreateProject}>
                  <FolderPlus />
                </button>
              </h2>
              <ProjectSessionTree projects={projects} sessions={groups.flatMap(group => group.items)}
                activeKey={activeKey} activeProjectId={activeProjectId}
                onSelectProject={onSelectProject} onSelectSession={onSelectSession} onManage={onManage} />
              <button type="button" className="control-chip" onClick={onArchiveList}>
                <Archive size={14} /> 已归档
              </button>
            </section>
          </div>

        </>
      )}
    </aside>
  )
}
