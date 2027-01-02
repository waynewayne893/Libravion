// Alpha.2 single left rail (LIBRAVION-UX-001 §1.2 / §4.2 #4).
//
// One column replaces the four Alpha.1 top-bar modes: brand, primary actions,
// the cross-vendor session list, the project section and the compact Agent
// status strip with its quick status card.

import { useMemo } from 'react'
import { ProjectSessionTree } from './ProjectSessionTree'
import {
  Activity,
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
import { WorkspaceNavigation } from './WorkbenchEntry'
import { composerPlatform } from './composerShortcutModel'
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
  onToggleActivity?: () => void
  activityOpen?: boolean
  activityCount?: number
  onOpenSettings?: () => void
  projects: readonly import('./sessionSearch').SearchProject[]
  activeProjectId: number | null
  onSelectProject: (projectId: number | null) => void
  onCreateProject: () => void
  onManage: (session: UnifiedSession) => void
  onArchiveList: () => void
  activeView?: string | undefined
  onWorkbench?: (view: 'agents' | 'resources' | 'quota' | 'universe' | 'settings') => void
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
  onToggleActivity,
  activityOpen = false,
  activityCount,
  onOpenSettings,
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onManage,
  onArchiveList,
  activeView,
  onWorkbench,
}: Alpha2SidebarProps) {
  // The groups are memoized by the shell. Flattening them once keeps the
  // session list out of the clock's path as well.
  const listedSessions = useMemo(() => groups.flatMap(group => group.items), [groups])
  // The shortcut the rail advertises has to be the one that works: on macOS
  // only the command key opens a new session, so claiming the control key
  // there would be a promise the app does not keep.
  const macShortcuts = composerPlatform(globalThis.navigator?.platform) === 'macos'
  const badgeCount = activityCount ?? inboxCount
  const handleActivity = onToggleActivity ?? onOpenInbox
  return (
    <aside
      className={`alpha2-sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="主导航"
    >
      <div className="alpha2-brand">
        <button tabIndex={0}
          type="button"
          className="alpha2-brand-button"
          onClick={onNewSession}
          aria-label="返回首页"
        >
          <img alt="" src={light ? lightMark : darkMark} width={22} height={22} />
          <span>Libravion</span>
        </button>
        <button tabIndex={0}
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
        <>
          <div className="alpha2-rail-collapsed">
            <button tabIndex={0} type="button" className="icon" aria-label="新建对话"
              aria-keyshortcuts={macShortcuts ? 'Meta+N' : 'Control+N'} onClick={onNewSession}>
              <Plus />
            </button>
            <button tabIndex={0} type="button" className="icon" aria-label="搜索"
              aria-keyshortcuts={macShortcuts ? 'Meta+K' : 'Control+K'} onClick={onOpenSearch}>
              <Search />
            </button>
            <button tabIndex={0}
              type="button"
              className="icon"
              aria-label={badgeCount > 0 ? `全局活动中心（${badgeCount} 项待关注）` : '全局活动中心'}
              aria-expanded={onToggleActivity ? activityOpen : undefined}
              onClick={handleActivity}
            >
              <Activity />
            </button>
            <button tabIndex={0}
              type="button"
              className="icon"
              aria-label={inboxCount > 0 ? `收件箱（${inboxCount} 项待处理）` : '收件箱'}
              onClick={onOpenInbox}
            >
              <Inbox />
            </button>
          </div>
          {(onWorkbench || onOpenSettings) && (
            <footer className="alpha2-side-footer is-compact">
              <WorkspaceNavigation
                active={activeView ?? ''}
                onOpen={view => {
                  if (view === 'settings') onOpenSettings?.()
                  else onWorkbench?.(view)
                }}
                onOpenSettings={onOpenSettings}
                compact
              />
            </footer>
          )}
        </>
      ) : (
        <>
          <div className="alpha2-side-actions">
            <button tabIndex={0} type="button" className="primary alpha2-new-session" aria-current={activeView === 'home' ? 'page' : undefined}
              aria-keyshortcuts={macShortcuts ? 'Meta+N' : 'Control+N'} onClick={onNewSession}>
              <Plus />
              <span>新建对话</span>
              <kbd>{macShortcuts ? '⌘N' : 'Ctrl N'}</kbd>
            </button>
            <div className="alpha2-side-actions-row">
              <button tabIndex={0} type="button" className="control-chip" aria-keyshortcuts={macShortcuts ? 'Meta+K' : 'Control+K'}
                title="搜索会话（⌘K / Ctrl K）" onClick={onOpenSearch}>
                <Search size={13} />
                <span>搜索</span>
              </button>
              <button tabIndex={0} type="button" className={'control-chip' + (activityOpen ? ' is-active' : '')}
                aria-label="全局活动中心" title="全局活动中心"
                aria-expanded={onToggleActivity ? activityOpen : undefined}
                onClick={handleActivity}>
                <Activity size={13} />
                <span>全局活动</span>
                {badgeCount > 0 && <span className="alpha2-inbox-badge">{badgeCount}</span>}
              </button>
              <button tabIndex={0} type="button" className="icon alpha2-side-inbox-icon"
                aria-label={inboxCount > 0 ? `收件箱（${inboxCount} 项待处理）` : '收件箱'}
                title="收件箱" onClick={onOpenInbox}>
                <Inbox size={13} />
                <span className="sr-only">收件箱</span>
                {inboxCount > 0 && <span className="alpha2-inbox-badge sr-only">{inboxCount}</span>}
              </button>
            </div>
          </div>

          {/* The session list is a scroll container of its own. A long list
              has to be scrollable with the keyboard, so the container takes
              the focus instead of waiting for an engine default. */}
          <div className="alpha2-side-scroll" tabIndex={0} role="group" aria-label="最近对话与项目列表">
            <section className="alpha2-side-section">
              <h2 className="alpha2-side-label">
                最近对话与项目
                <button tabIndex={0} type="button" className="icon" aria-label="新建本地项目" title="新建本地项目" onClick={onCreateProject}>
                  <FolderPlus />
                </button>
              </h2>
              <ProjectSessionTree projects={projects} sessions={listedSessions}
                activeKey={activeKey} activeProjectId={activeProjectId} highlightProject={activeView === undefined || activeView === 'project'}
                onSelectProject={onSelectProject} onSelectSession={onSelectSession} onManage={onManage} />
              <button tabIndex={0} type="button" className="control-chip archive-entry" onClick={onArchiveList}>
                <Archive size={14} /> 已归档
              </button>
            </section>
          </div>

          {(onWorkbench || onOpenSettings) && (
            <footer className="alpha2-side-footer">
              <WorkspaceNavigation
                active={activeView ?? ''}
                onOpen={view => {
                  if (view === 'settings') onOpenSettings?.()
                  else onWorkbench?.(view)
                }}
                onOpenSettings={onOpenSettings}
                compact={false}
              />
            </footer>
          )}
        </>
      )}
    </aside>
  )
}
