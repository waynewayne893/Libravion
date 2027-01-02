import type { ContextUsage } from './providers/contextUsage'
// Alpha.2 Unified Workspace shell (LIBRAVION-UX-001 1.2).
//
// Single left rail + 48px top bar + fluid main workspace + a switchable
// 320px global activity drawer. The view state (home / session / project /
// settings) lives here; the Codex runtime, the multi-agent host and the
// workspace store stay in Desktop.tsx.

import { lazy, Suspense, useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { pageScrollProps, useScrollSurface } from './useOverflowFocus'
import { invoke } from '@tauri-apps/api/core'
import { imagePreview, nativeMac, type Appearance } from './appearance'
import { WorkbenchEntry, EmptyInbox } from './WorkbenchEntry'
import { useProjectContext } from './ProjectContext'
import { discardApproval, type ContextRoute, type ProjectHandoff } from './projectContextModel'
import { LocalResources } from './LocalResources'
import { Inbox, SlidersHorizontal, X } from 'lucide-react'
import { SessionSearchDialog } from './SessionSearchDialog'
import { SessionOrganization } from './SessionOrganization'
import { projectLabels } from './projectSessionTreeModel'
import type { WorkspaceLocation } from './workspaceNavigation'
import type { ChangeSession } from './sessionLifecycle'
import { Alpha2Sidebar } from './Alpha2Sidebar'
import { AgentBottomDock } from './AgentBottomDock'
import type { GoogleIdentityControls } from './googleIdentity'
import { Alpha2Topbar } from './Alpha2Topbar'
import { EngineeringWorkbench } from './EngineeringWorkbench'
import { GlobalActivityDrawer, type PendingDecision } from './GlobalActivityDrawer'
import { HomeComposer } from './HomeComposer'
import { trapOverlayFocus } from './overlayFocus'
import { CodexContextControls } from './CodexContextControls'
import { SettingsView, type SettingsTab } from './SettingsView'
import { UnifiedSessionView } from './UnifiedSessionView'
import type { ConversationExecution, WorkbenchActivity } from './workbenchActivity'
import { AgentBadge } from './AgentPicker'
import {
  composerUnavailable,
  defaultThinkingFor,
  findModel,
  isModelSelectionValid,
  reconcileCapabilitySelection,
  type AgentCapabilityManifest,
  type AgentId,
  type HostAgentId,
  findComposerManifest,
  isPreviewHostAgent,
  presentAgentStatus,
} from './agentCapability'
import type { HarnessCapabilityState } from './harness'
import type { PreviewSnapshot } from './nativePreviewModel'
import type { UnifiedMessage, UnifiedSession, UnifiedSessionGroup } from './unifiedSession'
import { focusAgent } from './agentFocusStore'

export type CodexSessionViewModel = {
  canCheck: boolean
  canReconnect: boolean
  notice: string
  title: string
  draft: string
  messages: readonly UnifiedMessage[]
  modelId: string
  thinking: string
  canSend: boolean
  sendHint: string
  quotaRestricted?: boolean
  streamingText: string | null
  /** True while the Agent is producing an answer. */
  streaming: boolean
  unknownOutcome: { detail: string } | null
  processExit: { exitCode: number | null } | null
  manifest: AgentCapabilityManifest
}

export type PreviewSessionViewModel = {
  historyOffset?: number
  loadEarlier?: () => Promise<boolean>
  historyBusy?: boolean
  contextUsage?: ContextUsage | null
  controls: Record<'connect' | 'disconnect' | 'resume' | 'recheck' | 'reconcile' | 'select', boolean>
  /** The agent that owns this session. */
  agentId: HostAgentId
  id: string
  editorKey: string
  stopToken: string | null
  title: string
  draft: string
  messages: readonly UnifiedMessage[]
  modelId: string
  thinking: string
  canSend: boolean
  sendHint: string
  quotaRestricted?: boolean
  streamingText: string | null
  /** True while the Agent is producing an answer. */
  streaming: boolean
  /** True once a cancel request was registered. It is not a stop proof. */
  cancelPending: boolean
  unknownOutcome: { detail: string } | null
  lockedNotice: string
  /** The local Agent runtime is not connected. */
  connected: boolean
  /** The historical session is known but not open yet. */
  needsResume: boolean
  /** The session carries an unconfirmed turn and stays locked. */
  needsReconcile: boolean
  needsConfigRecheck: boolean
  manifest: AgentCapabilityManifest
}

export type Alpha2AppProps = {
  light: boolean
  onToggleTheme: () => void
  manifests: readonly AgentCapabilityManifest[]
  composerBlock?: (agent: AgentId, model?: string) => string
  contextRoute?: (agent: AgentId, effort: string) => ContextRoute | null
  googleIdentity?: GoogleIdentityControls
  macConnectionPrompt?: ReactNode
  codexAccountRequired?: boolean
  noProviderMode?: boolean | null
  appearance?: Appearance
  onAppearance?: (next: Appearance) => void
  sessions: readonly UnifiedSession[]
  workbench: WorkbenchActivity
  execution: ConversationExecution | null
  groups: readonly UnifiedSessionGroup[]
  activeSessionKey: string | null
  destination?: WorkspaceLocation | undefined
  switching?: boolean
  navigationError?: string
  partialWorkspace?: boolean
  partialHistory?: boolean
  archivedSessions?: readonly UnifiedSession[]
  onChangeSession?: ChangeSession
  onNewConversation?: () => void
  onSelectSession: (session: UnifiedSession) => void
  projects: readonly import('./sessionSearch').SearchProject[]
  activeProjectId: number | null
  onSelectProject: (projectId: number | null) => void
  onCreateProject: () => void
  onSendCodex: (text: string, model: string, effort: string) => Promise<boolean>
  onSendPreview: (text: string, model: string, effort: string) => Promise<boolean>
  onStartCodexSession: (text: string, model: string, effort: string, projectId: number | null, onCreated: () => void, handoff?: ProjectHandoff) => Promise<boolean | 'unknown'>
  onStartPreviewSession: (
    text: string,
    model: string,
    effort: string,
    agent: HostAgentId,
    projectId: number | null,
    onCreated: () => void,
    handoff?: ProjectHandoff,
  ) => Promise<boolean | 'unknown'>
  onStopCodex: (sessionId: string, stopToken: string) => void
  onStopPreview: (agent: HostAgentId, id: string, request: string) => void
  onPreviewConnect: (agent: HostAgentId) => void
  onPreviewDisconnect: (agent: HostAgentId) => void
  onPreviewResume: (agent: HostAgentId, id: string) => void
  onPreviewReconcile: (agent: HostAgentId, id: string) => void
  onPreviewRecheckConfig: (agent: HostAgentId, id: string) => void
  onCheckStatus: () => void
  onReconnect: () => void
  onOpenDiagnostics: () => void
  codexView: CodexSessionViewModel | null
  previewView: PreviewSessionViewModel | null
  /** The last blocked host operation, per agent. Shown in the default surface. */
  previewNotice: { agent: AgentId; text: string } | null
  onCodexDraftChange: (value: string) => void
  onPreviewDraftChange: (value: string) => void
  onCodexModelChange: (model: string, effort: string) => void
  onPreviewModelChange: (model: string, effort: string | null) => void
  pendingDecisions: readonly PendingDecision[]
  onCopyDiagnosticBundle: () => void
  diagnosticCopyState: string
  agentAccountPanel: ReactNode
  diagnosticsPanel: ReactNode
  updatePanel?: ReactNode
  projectPanel: ReactNode
  projectSettingsPanel?: ReactNode
  workflowHost?: import('./workflow/contract').WorkflowPanelProps | undefined
  capabilityState: HarnessCapabilityState
  previewSnapshot: PreviewSnapshot | null
  projectName: string | null
}

type View = 'home' | 'session' | 'project' | 'settings' | 'agents' | 'resources' | 'universe'

// Codex can overlap with one preview-host agent; preview-host agents share a
// single active slot in native_preview.rs and serialize against each other.
function canStart(pending: ReadonlySet<AgentId>, agent: AgentId) {
  if (pending.size === 0) return true
  if (pending.size !== 1) return false
  const [active] = pending
  if (!active) return false
  return (agent === 'codex' && isPreviewHostAgent(active)) ||
    (isPreviewHostAgent(agent) && active === 'codex')
}

const DesktopUniverse = lazy(() => import('./universe/DesktopUniverse'))
const Studio = lazy(() => import('./studio/Studio'))
const lastComposer = 'libravion.composer.last'
function previousChoice() {
  try {
    const value = JSON.parse(localStorage.getItem(lastComposer) ?? 'null')
    if (typeof value?.agent === 'string' && typeof value.model === 'string' && typeof value.effort === 'string') return value as { agent: string; model: string; effort: string }
  } catch { /* Preferences are optional. */ }
  return null
}

export function Alpha2App(props: Alpha2AppProps) {
  const [view, setView] = useState<View>('home')
  const previousView = useRef<View>('home')
  const [preferencesFailure, setPreferencesFailure] = useState(false)
  const nativeShell = nativeMac()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false)
  const projectSettingsBtnRef = useRef<HTMLButtonElement>(null)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general')
  const projects = useMemo(() => projectLabels(props.projects), [props.projects])
  const [manage, setManage] = useState<UnifiedSession | 'archive' | null>(null)
  const content = useRef<HTMLElement>(null)
  // The workspace page is a scroll surface of its own. While it fits, it is
  // no tab stop; once it scrolls, the keyboard has to reach it, because the
  // panels it holds are buttons, and the engine the app ships with does not
  // put a button in the Tab order.
  const workspaceScrolls = useScrollSurface(content, view !== 'session')
  const focusConversation = useRef(false)
  const newConversation = useRef(props.onNewConversation)
  newConversation.current = props.onNewConversation
  const [searchOpen, setSearchOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const overlayReturnFocusRef = useRef<{ focus?: () => void } | null>(null)
  function captureOverlayOrigin() {
    const active = typeof document !== 'undefined'
      ? (document.activeElement as { focus?: () => void } | null)
      : null
    overlayReturnFocusRef.current = active && typeof active.focus === 'function' ? active : null
  }
  function restoreOverlayFocus() {
    const target = overlayReturnFocusRef.current
    overlayReturnFocusRef.current = null
    if (target && typeof target.focus === 'function') target.focus()
  }
  function openSearchOverlay() {
    if (manage || searchOpen) return
    captureOverlayOrigin()
    setInboxOpen(false)
    setSearchOpen(true)
  }
  function closeSearchOverlay() {
    setSearchOpen(false)
    restoreOverlayFocus()
  }
  function openInboxOverlay() {
    captureOverlayOrigin()
    setSearchOpen(false)
    setInboxOpen(true)
  }
  function closeInboxOverlay() {
    setInboxOpen(false)
    restoreOverlayFocus()
  }
  const [preferredComposerAgent, setPreferredComposerAgent] = useState<AgentId | null>(null)
  const [composerFailure, setComposerFailure] = useState<{ agentId: AgentId; scope: string } | null>(null)
  const availableAgents = useMemo(() => props.manifests.filter(manifest =>
    props.noProviderMode !== true && !composerUnavailable(manifest, props.codexAccountRequired)),
  [props.manifests, props.noProviderMode, props.codexAccountRequired])
  // Never silently move a draft or a chosen connection to a different provider.
  const choices = useMemo(() => preferredComposerAgent ? availableAgents :
    availableAgents.filter(m => !props.composerBlock?.(m.agentId)),
  [preferredComposerAgent, availableAgents, props.composerBlock])
  const candidates = useMemo(() => choices.length ? choices : availableAgents, [choices, availableAgents])
  const restored = useMemo(previousChoice, [])
  const last = useRef(restored)
  const [composerModelId, setComposerModelId] = useState('')
  const [composerThinking, setComposerThinking] = useState('')
  const [composerDrafts, setComposerDrafts] = useState<Record<string, { text: string }>>({})
  const [composerProjectId, setComposerProjectId] = useState<number | null>(null)
  const [requestedProjectId, setRequestedProjectId] = useState<number | null>(null)
  const projectComposer = view === 'project'
  const targetProjectId = projectComposer ? requestedProjectId : composerProjectId
  const draftScope = (agent: AgentId | null, project = targetProjectId) => 'new:' + String(project) + ':' + agent
  const preferredHasDraft = Boolean(preferredComposerAgent && composerDrafts[draftScope(preferredComposerAgent)]?.text)
  const lastReady = candidates.find(m => m.agentId === last.current?.agent)
  const preferredReady = preferredComposerAgent
    ? candidates.find(m => m.agentId === preferredComposerAgent)
    : undefined
  const composerAgentId = preferredComposerAgent
    ? (preferredReady?.agentId ?? (preferredHasDraft ? null : (lastReady?.agentId ?? candidates.find(m => m.agentId === 'deepseek-harness')?.agentId ?? candidates[0]?.agentId ?? null)))
    : (lastReady?.agentId ?? candidates.find(m => m.agentId === 'deepseek-harness')?.agentId ?? candidates[0]?.agentId ?? null)
  useLayoutEffect(() => {
    const location = props.destination
    if (!location) return
    setRequestedProjectId(location.projectId)
    setView(location.view)
    if (location.view === 'home') setComposerProjectId(null)
  }, [props.destination])

  useLayoutEffect(() => {
    // All four sections share the workspace scroller, even after a long account list.
    if (view !== 'session' && content.current) content.current.scrollTop = 0
    if (view !== 'project') setProjectSettingsOpen(false)
  }, [view, settingsTab])

  useLayoutEffect(() => {
    if (!focusConversation.current || props.switching || view !== 'session' || searchOpen || inboxOpen || manage) return
    const region = content.current
    if (!region || !(props.codexView || props.previewView || props.navigationError)) return
    focusConversation.current = false
    const editor = region.querySelector?.<HTMLTextAreaElement>('textarea:not(:disabled)')
    const target = editor ?? region
    target.focus?.({ preventScroll: true })
  }, [props.activeSessionKey, props.switching, props.navigationError, props.codexView, props.previewView, view, searchOpen, inboxOpen, manage])

  // The sidebar keeps a long session list. A stable opener keeps the rows
  // memoized instead of rebuilding them on every clock tick.
  const openSession = useCallback((session: UnifiedSession) => {
    overlayReturnFocusRef.current = null
    focusConversation.current = true
    if (nativeMac()) window.dispatchEvent(new Event('libravion:show-chat'))
    props.onSelectSession(session)
    setView('session')
  }, [props.onSelectSession])

  function openHome() {
    if (nativeShell) window.dispatchEvent(new Event('libravion:show-chat'))
    newConversation.current?.()
    setView('home')
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => content.current?.querySelector?.<HTMLTextAreaElement>('.alpha2-composer-input')?.focus?.())
    }
    setComposerProjectId(null)
    setComposerFailure(null)
    setPreferredComposerAgent(null)
    setSearchOpen(false)
    setInboxOpen(false)
  }

  function openProject(projectId: number | null) {
    if (projectId === null) {
      openHome()
      return
    }
    setRequestedProjectId(projectId)
    props.onSelectProject(projectId)
    setView('project')
  }

  const [sending, setSending] = useState<ReadonlySet<AgentId>>(() => new Set())
  const sendingRef = useRef(sending)
  // Reserve synchronously: two Enter/click handlers may run before a render.
  function claim(agent: AgentId) {
    if (!canStart(sendingRef.current, agent)) return false
    sendingRef.current = new Set(sendingRef.current).add(agent)
    setSending(sendingRef.current)
    return true
  }

  function release(agent: AgentId) {
    const remaining = new Set(sendingRef.current)
    remaining.delete(agent)
    sendingRef.current = remaining
    setSending(remaining)
  }

  // A local binding keeps the null check of the session view valid inside the
  // callbacks of the rendered actions.
  const previewView = props.previewView
  const codexContextSession = props.sessions.find(session => session.key === props.activeSessionKey && session.agentId === 'codex')
  const codexContextProject = projects.find(project => project.id === codexContextSession?.projectId)

  const taskFor = useCallback(
    (item: UnifiedSession) => props.workbench?.bySession.get(item.key),
    [props.workbench],
  )
  const isActive = useCallback((item: UnifiedSession) => {
    const state = taskFor(item)?.status
    if (state === undefined) return item.status === 'running'
    return state === 'RUNNING' || state === 'WAITING' || state === 'STOPPING' ||
      item.activity?.stage === 'submitting'
  }, [taskFor])
  const runningSessions = useMemo(() => props.sessions.filter(isActive), [props.sessions, isActive])
  const activeSession = props.sessions.find(item => item.key === props.activeSessionKey)
  const stopReady = !!activeSession && props.workbench?.canStop(activeSession) === true

  function stopSession(session: UnifiedSession) {
    if (!session.stopToken || !props.workbench?.stillOwnsStop(session)) return
    if (session.agentId === 'codex') props.onStopCodex(session.sourceId, session.stopToken)
    else if (isPreviewHostAgent(session.agentId)) {
      props.onStopPreview(session.agentId, session.sourceId, session.stopToken)
    }
  }
  const pendingKeys = useMemo(
    () => new Set(props.pendingDecisions.map(item => item.id)),
    [props.pendingDecisions],
  )
  const recentSessions = useMemo(() => props.sessions.filter(item => !isActive(item) && !pendingKeys.has(item.key) &&
    (taskFor(item) || item.activity || item.status === 'error')),
  [props.sessions, isActive, pendingKeys, taskFor])


  const composerManifest = composerAgentId ? findComposerManifest(props.manifests, composerAgentId) : undefined

  function navigate(next: View) {
    if (manage) return
    setSearchOpen(false)
    setInboxOpen(false)
    setView(next)
  }
  function openAgents() {
    navigate('agents')
  }
  function openSettingsTab(tab: SettingsTab) {
    if (manage) return
    setSettingsTab(tab)
    navigate('settings')
  }
  // The identity of this handler reaches the bottom dock, which keeps its
  // window listeners on it. A new function on every render would take the
  // listeners down and set them up again on every render.
  const openPreferences = useCallback(() => {
    if (manage) return
    setPreferencesFailure(false)
    if (!nativeShell) {
      setSettingsTab('general')
      setSearchOpen(false)
      setInboxOpen(false)
      setView('settings')
      return
    }
    void invoke('open_preferences').catch(() => {
      setPreferencesFailure(true)
      setSettingsTab('general')
      setSearchOpen(false)
      setInboxOpen(false)
      setView('settings')
    })
  }, [manage, nativeShell])
  function openNav(next: 'agents' | 'resources' | 'quota' | 'universe' | 'settings') {
    if (next === 'quota') window.dispatchEvent(new Event('libravion:open-quota'))
    else if (next === 'agents') openAgents()
    else if (next === 'settings') openPreferences()
    else if (next === 'universe') {
      if (view === 'universe') return navigate(previousView.current)
      if (nativeShell) window.dispatchEvent(new Event('libravion:show-chat'))
      previousView.current = view
      navigate('universe')
    } else navigate('resources')
  }

  useEffect(() => {
    // The agent that was asked about travels with the event, so the account
    // centre and the quota centre answer about the right one.
    const onOpenAgentSettings = (event: Event) => {
      focusAgent((event as CustomEvent<string>).detail)
      openAgents()
    }
    const routes: Record<string, (event: Event) => void> = {
      'libravion:open-resources': () => navigate('resources'),
      'libravion:open-updates': () => openSettingsTab('updates'),
      'libravion:open-identity': () => openSettingsTab('identity'),
      'libravion:open-diagnostics': () => openSettingsTab('diagnostics'),
      'libravion:new-session': () => { if (!manage) openHome() },
      'libravion:open-quota': (event) => {
        focusAgent((event as CustomEvent<string>).detail)
        setSearchOpen(false); setInboxOpen(false)
      },
    }
    for (const [key, handler] of Object.entries(routes)) window.addEventListener(key, handler)
    function onOpenSearch() {
      openSearchOverlay()
    }
    function onNewSessionShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || manage) return
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (nativeShell && !event.metaKey) return
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openSearchOverlay()
        return
      }
      if (event.key.toLowerCase() !== 'n') return
      event.preventDefault()
      openHome()
    }
    window.addEventListener('libravion:open-agent-settings', onOpenAgentSettings)
    window.addEventListener('libravion:open-search', onOpenSearch)
    window.addEventListener('keydown', onNewSessionShortcut)
    return () => {
      for (const [key, handler] of Object.entries(routes)) window.removeEventListener(key, handler)
      window.removeEventListener('libravion:open-agent-settings', onOpenAgentSettings)
      window.removeEventListener('libravion:open-search', onOpenSearch)
      window.removeEventListener('keydown', onNewSessionShortcut)
    }
  }, [manage, searchOpen])

  // Keep the Composer selection valid against the manifest of the chosen
  // Agent: the model list only exists once the adapter reports it.
  useEffect(() => {
    const manifest = props.manifests.find(item => item.agentId === composerAgentId)
    const saved = last.current?.agent === composerAgentId && !composerModelId ? last.current : null
    const next = reconcileCapabilitySelection(manifest, saved?.model ?? composerModelId, saved?.effort ?? composerThinking)
    if (next.modelId !== composerModelId) setComposerModelId(next.modelId)
    if (next.thinking !== composerThinking) setComposerThinking(next.thinking)
  }, [props.manifests, composerAgentId, composerModelId, composerThinking])

  function pickAgent(agentId: AgentId) {
    setPreferredComposerAgent(agentId)
    setComposerFailure(null)
    const manifest = props.manifests.find(item => item.agentId === agentId)
    const first = manifest?.models[0]
    const nextModel = first?.id ?? ''
    const nextEffort = defaultThinkingFor(first)
    setComposerModelId(nextModel)
    setComposerThinking(nextEffort)
    if (manifest && !composerUnavailable(manifest, props.codexAccountRequired)) {
      last.current = { agent: agentId, model: nextModel, effort: nextEffort }
      try { localStorage.setItem(lastComposer, JSON.stringify(last.current)) } catch { /* local preference */ }
    }
  }

  function pickModel(modelId: string) {
    setPreferredComposerAgent(composerAgentId)
    setComposerFailure(null)
    setComposerModelId(modelId)
    const model = composerManifest?.models.find(item => item.id === modelId)
    setComposerThinking(defaultThinkingFor(model))
  }

  // One readiness rule for the button and for Enter: the Agent must be
  // selectable, connected and idle, and the message must not be empty.
  const projectSelectionMatches = !props.switching && !props.navigationError &&
    (!projectComposer || targetProjectId === props.activeProjectId)
  const composerScope = draftScope(composerAgentId)
  const composerDraft = composerDrafts[composerScope]
  const composerText = composerDraft?.text ?? ''
  const activeDraft = useRef(composerDraft)
  const latestSubmission = useRef(0)
  const composerScopeRef = useRef(composerScope)
  const quickFocus = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (quickFocus.current === composerScope && view === 'home') {
      content.current?.querySelector?.<HTMLTextAreaElement>('.alpha2-home textarea')?.focus()
    }
    quickFocus.current = null
    activeDraft.current = composerDraft
    composerScopeRef.current = view === 'project' || view === 'home' ? composerScope : ''
  }, [composerDraft, composerScope, view])
  const projectTargetValid = projectSelectionMatches && (targetProjectId === null ? !projectComposer :
    Number.isSafeInteger(targetProjectId) && targetProjectId > 0 && props.projects.some(project => project.id === targetProjectId))
  const blockedReason = composerAgentId && props.composerBlock?.(composerAgentId, composerModelId)
  // An existing conversation may collect facts but never silently inherit
  // a selection, a draft or a one-shot handoff intended for a new session.
  const sessionProject = view === 'session' && !props.switching && !props.navigationError &&
    activeSession?.projectId != null && activeSession.projectId === props.activeProjectId &&
    projects.some(project => project.id === activeSession.projectId) ? activeSession.projectId : null
  // Only offer a new draft. No text, pending turn, tool result, account
  // choice or one-shot context ticket can change recipients here.
  const origin = props.codexView ?? previewView
  const browserScope = props.switching || props.navigationError ? undefined
    : view === 'session' && activeSession && origin && activeSession.agentId === origin.manifest.agentId &&
      (props.codexView || activeSession.sourceId === previewView?.id) ? 'session:' + activeSession.key
    : view === 'home' || projectComposer ? composerScope : undefined
  const latestMessage = origin?.messages.at(-1)
  const browserReply = view === 'session' && browserScope && !origin?.streaming && !origin?.unknownOutcome &&
    latestMessage?.role === 'assistant' && latestMessage.state === 'normal' ? latestMessage.text : undefined
  const settledQuota = view === 'session' && origin?.quotaRestricted && activeSession &&
    activeSession.agentId === origin.manifest.agentId &&
    (props.codexView ? !props.codexView.processExit : activeSession.sourceId === previewView?.id &&
      !previewView.needsReconcile && !previewView.lockedNotice && !previewView.cancelPending) &&
    !props.switching && !props.navigationError && !origin.streaming && !origin.unknownOutcome &&
    !activeSession.lifecycle?.blocked && !activeSession.lifecycle?.archived && !isActive(activeSession) &&
    !pendingKeys.has(activeSession.key) && activeSession.status !== 'needs_human' && !sending.size &&
    (sessionProject !== null || (activeSession.projectId === null && props.activeProjectId === null))
  const alternatives = settledQuota ? availableAgents.filter(m => m.agentId !== activeSession.agentId &&
    !props.composerBlock?.(m.agentId)) : []
  let liveSessionAction = false
  useLayoutEffect(() => {
    liveSessionAction = true
    return () => { liveSessionAction = false }
  })
  const quotaChoice = alternatives.length > 0 ? <details className="alpha2-quota-choice">
    <summary>改用其他 Agent 新建会话</summary>
    <small>{sessionProject === null ? '新会话不属于项目。' : '保留当前项目。需要交接时，请在新会话里选择项目记录并预览。'}
      原会话和草稿保留，不会复制内容或自动发送。</small>
    <div>{alternatives.map(m => <button tabIndex={0} className="control-chip" type="button" key={m.agentId}
      onClick={() => {
        if (!liveSessionAction || sendingRef.current.size || props.composerBlock?.(m.agentId)) return
        liveSessionAction = false
        if (sessionProject === null) openHome()
        else {
          setRequestedProjectId(sessionProject)
          props.onSelectProject(sessionProject)
          setView('project')
        }
        pickAgent(m.agentId)
      }}>{m.displayName} · 新会话</button>)}</div>
  </details> : null
  // Codex threads are ephemeral. A local continuation always goes into an
  // editable draft, never thread/resume, and cannot cross a project boundary.
  const source = props.codexView
  const lastReply = source?.messages.at(-1)
  const lastQuestion = source?.messages.at(-2)
  const continuationScope = draftScope('codex', sessionProject)
  const codexContinuation = view === 'session' && activeSession?.agentId === 'codex' && source &&
    !props.partialHistory && !props.switching && !props.navigationError &&
    !source.streaming && !source.streamingText && !source.unknownOutcome && !source.processExit &&
    !activeSession.lifecycle?.blocked && !activeSession.lifecycle?.archived && activeSession.status === 'idle' &&
    !isActive(activeSession) && !pendingKeys.has(activeSession.key) && !sending.size &&
    !composerDrafts[continuationScope]?.text && !props.composerBlock?.('codex') &&
    availableAgents.some(m => m.agentId === 'codex' && isModelSelectionValid(m, source.modelId, source.thinking)) &&
    (sessionProject !== null || (activeSession.projectId === null && props.activeProjectId === null)) &&
    lastQuestion?.role === 'user' && lastQuestion.state === 'normal' && lastQuestion.text.trim() &&
    lastReply?.role === 'assistant' && lastReply.state === 'normal' && lastReply.text.trim() &&
    lastReply.id === lastQuestion.id.replace(/^codex-user-/, 'codex-assistant-') &&
    lastQuestion.id.startsWith('codex-user-') &&
    lastQuestion.text.length + lastReply.text.length <= 7000
    ? <details className="alpha2-quota-choice">
        <summary>在新 Codex 会话中接续</summary>
        <small>将最后一轮已完成的问答复制到同项目的新草稿。请检查引用内容并补充问题，再手动发送。</small>
        <button tabIndex={0} type="button" className="control-chip" onClick={() => {
          if (!liveSessionAction || sendingRef.current.size || props.composerBlock?.('codex')) return
          liveSessionAction = false
          const excerpt = (text: string) => text.split(/\r\n|\r|\n/).map(line => '> ' + line).join('\n')
          const text = ['上一轮提问', excerpt(lastQuestion.text), '', 'Codex 回复', excerpt(lastReply.text), '', '继续讨论：'].join('\n')
          if (text.length > 10000) return
          setComposerDrafts(current => current[continuationScope]?.text ? current
            : { ...current, [continuationScope]: { text } })
          if (sessionProject === null) openHome()
          else openProject(sessionProject)
          setPreferredComposerAgent('codex')
          setComposerModelId(source.modelId)
          setComposerThinking(source.thinking)
          quickFocus.current = continuationScope
        }}>将末轮问答加入新草稿</button>
      </details> : null
  const context = useProjectContext(sessionProject !== null ? {
    projectId: sessionProject, scope: 'session:' + props.activeSessionKey, agentId: null, modelId: '', text: '', route: null,
  } : {
    projectId: projectTargetValid && (projectComposer || view === 'home') ? targetProjectId : null,
    agentId: composerAgentId, modelId: composerAgentId ? composerModelId : '', scope: composerScope, text: composerText,
    route: composerAgentId ? props.contextRoute?.(composerAgentId, composerThinking) ?? null : null,
  }, sessionProject === null ? undefined : () => {
    setRequestedProjectId(sessionProject)
    props.onSelectProject(sessionProject)
    setView('project')
  })
  const composerReady =
    composerAgentId !== null && !context.blocked && !blockedReason && projectTargetValid &&
    composerText.trim().length > 0 &&
    composerManifest?.availability === 'ready' &&
    composerManifest.capabilities.plainTextChat &&
    (composerAgentId === 'codex' || isPreviewHostAgent(composerAgentId)) &&
    isModelSelectionValid(composerManifest, composerModelId, composerThinking) &&
    canStart(sending, composerAgentId)

  async function submitComposer() {
    const text = composerText.trim()
    if (!text || !composerReady || !composerAgentId) return
    if (!claim(composerAgentId)) return
    const submission = ++latestSubmission.current
    // Creation is confirmed before the first stream finishes. Do not wait for
    // a whole turn, and do not steal focus after a newer choice or edit.
    function consumeDraft() {
      setComposerDrafts(current => {
        if (current[composerScope] !== composerDraft) return current
        const { [composerScope]: _sent, ...remaining } = current
        return remaining
      })
    }
    const created = () => {
      last.current = { agent: composerAgentId, model: composerModelId, effort: composerThinking }
      try { localStorage.setItem(lastComposer, JSON.stringify(last.current)) } catch { /* local preference */ }
      // The newly bound editor owns this revision, even on a failed send.
      consumeDraft()
      if (submission === latestSubmission.current && activeDraft.current === composerDraft &&
          composerScopeRef.current === composerScope) {
        focusConversation.current = true
        setView('session')
      }
    }
    setComposerFailure(null)
    let handoff: ProjectHandoff | null | undefined
    try {
      handoff = context.take()
      if (handoff === null) return
      const sent =
        composerAgentId === 'codex'
          ? await props.onStartCodexSession(text, composerModelId, composerThinking, targetProjectId, created, handoff)
          : isPreviewHostAgent(composerAgentId)
            ? await props.onStartPreviewSession(text, composerModelId, composerThinking, composerAgentId, targetProjectId, created, handoff)
            : false
      // An uncertain first turn owns its draft in the locked session. Do
      // not leave a second, sendable copy in the new-conversation composer.
      const stillEditing = activeDraft.current === composerDraft && composerScopeRef.current === composerScope
      if (sent === true || sent === 'unknown') {
        consumeDraft()
        if (submission === latestSubmission.current && stillEditing) setView('session')
      } else if (stillEditing) {
        setComposerFailure({ agentId: composerAgentId, scope: composerScope })
      }
    } finally {
      // A declined creation may have returned before redeeming its one-use ticket.
      if (handoff) discardApproval(handoff.projectId, handoff.ticket)
      release(composerAgentId)
    }
  }

  async function sendInSession(agent: AgentId) {
    if (!claim(agent)) return
    try {
      if (agent === 'codex') {
        const view = props.codexView
        if (!view?.canSend) return
        await props.onSendCodex(view.draft, view.modelId, view.thinking)
        return
      }
      const view = previewView
      if (!view?.canSend || view.agentId !== agent || !isPreviewHostAgent(agent)) return
      await props.onSendPreview(view.draft, view.modelId, view.thinking)
    } finally {
      release(agent)
    }
  }

  // A blocked host operation is reported for the agent it belongs to, so a
  // note about Antigravity never appears under a DeepSeek Harness session.
  function noticeFor(agentId: AgentId): string {
    return props.previewNotice && props.previewNotice.agent === agentId
      ? props.previewNotice.text
      : ''
  }

  const composerHint = !composerManifest
    ? ''
    : composerManifest.availability === 'blocked_by_gate'
      ? presentAgentStatus(composerManifest).reason ?? '该 Agent 当前不可用。'
      : composerManifest.models.length > 0 && !isModelSelectionValid(composerManifest, composerModelId, composerThinking)
        ? '请选择有效的模型与思考强度后再发送。'
        : composerManifest.availability === 'ready'
          ? ''
          : presentAgentStatus(composerManifest).label

  const universeProject = projects.find(project => project.id === props.activeProjectId && !project.archived)
  const title =
    view === 'home'
      ? '新对话'
      : view === 'settings'
        ? '设置'
        : view === 'universe' ? '协作空间'
        : view === 'agents' ? 'Agents 与额度'
        : view === 'resources' ? 'Skills 中心'
        : view === 'project'
          ? projects.find(p => p.id === requestedProjectId)?.name ?? props.projectName ?? '项目'
          : (props.codexView?.title ?? previewView?.title ?? '会话')

  return (
    <div className={'alpha2' + (sidebarCollapsed ? ' is-collapsed' : '') + (nativeShell ? ' mac-shell' : '')}>
      <Alpha2Sidebar
        collapsed={sidebarCollapsed}
        light={props.light}
        onToggleCollapsed={() => setSidebarCollapsed(value => !value)}
        groups={props.groups}
        activeView={!props.destination && view === 'home' ? undefined : view}
        onWorkbench={openNav}
        activeKey={view === 'session' || (!props.destination && view === 'home') ? props.activeSessionKey : null}
        onSelectSession={openSession}
        onNewSession={openHome}
        onManage={setManage}
        onArchiveList={() => setManage('archive')}
        onOpenSearch={() => {
          if (searchOpen) closeSearchOverlay()
          else openSearchOverlay()
        }}
        onOpenInbox={openInboxOverlay}
        inboxCount={props.pendingDecisions.length}
        activityOpen={activityOpen}
        activityCount={runningSessions.length + props.pendingDecisions.length}
        onToggleActivity={() => {
          setProjectSettingsOpen(false)
          setActivityOpen(value => !value)
        }}
        onOpenSettings={openPreferences}
        projects={projects}
        activeProjectId={props.activeProjectId}
        onSelectProject={openProject}
        onCreateProject={props.onCreateProject}
      />

      <div className="alpha2-main">
        <Alpha2Topbar
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() => setSidebarCollapsed(value => !value)}
          light={props.light}
          onToggleTheme={props.onToggleTheme}
          appearance={props.appearance}
          onAppearance={props.onAppearance}
          title={title}
          chips={
            view === 'universe' ? (
              <button tabIndex={0} type="button" className="control-chip" onClick={() => navigate(previousView.current)}>返回工作台</button>
            ) : view === 'session' && props.codexView ? (
              <span className="control-chip is-static">
                <AgentBadge manifest={props.codexView.manifest} />
                <span>Codex</span>
                <span className="alpha2-chip-dot">·</span>
                <span>{findModel(props.codexView.manifest, props.codexView.modelId)?.label ?? '未选择模型'}</span>
              </span>
            ) : view === 'session' && previewView ? (
              <span className="control-chip is-static">
                <AgentBadge manifest={previewView.manifest} />
                <span>{previewView.manifest.displayName}</span>
                <span className="alpha2-chip-dot">·</span>
                <span>{findModel(previewView.manifest, previewView.modelId)?.label ?? '未选择模型'}</span>
              </span>
            ) : null
          }
          trailing={<>
            <EngineeringWorkbench capabilities={props.capabilityState}
              target={view === 'session' && props.codexView && codexContextSession?.projectId != null &&
                props.activeProjectId === codexContextSession.projectId ? {
                  session: Number(codexContextSession.sourceId), project: codexContextSession.projectId,
                  model: props.codexView.modelId, effort: props.codexView.thinking, name: props.codexView.title,
                  ready: !props.partialHistory && !props.codexView.streaming && !props.codexView.unknownOutcome && !props.codexView.processExit,
                } : null} />
            {view === 'project' && projectSelectionMatches && props.projectSettingsPanel ? (
              <button tabIndex={0}
                ref={projectSettingsBtnRef}
                type="button"
                className={`control-chip${projectSettingsOpen ? ' is-active' : ''}`}
                aria-label="项目设置（高级）"
                aria-expanded={projectSettingsOpen}
                onClick={() => {
                  setActivityOpen(false)
                  setProjectSettingsOpen(value => !value)
                }}
              >
                <SlidersHorizontal size={13} aria-hidden="true" />
                <span>项目设置</span>
              </button>
            ) : null}
            {view === 'session' ? (
              <span className="control-chip is-static" title="纯文本对话；不会修改本地文件或自动执行任务">
                对话模式 · 本地
              </span>
            ) : null}
          </>}
          runningCount={runningSessions.length}
          pendingCount={props.pendingDecisions.length}
          activityOpen={activityOpen}
          onToggleActivity={() => {
            setProjectSettingsOpen(false)
            setActivityOpen(value => !value)
          }}
        />

        {imagePreview() && <div className="alpha2-image-preview" role="status">
          <strong>离线预览</strong>不会打开个人工作区。退出后不保留本次内容。
        </div>}
        {props.partialWorkspace && <div className="workspace-notice" role="status">
          有些本地记录无法核对，已保留原数据。其他记录仍可使用，请先检查备份。
        </div>}
        {nativeShell && typeof document !== 'undefined' && typeof document.createElement === 'function' &&
          (imagePreview() || props.noProviderMode === false) && <Suspense fallback={null}>
          <Studio browserScope={browserScope} browserReply={browserReply} previewOnly={imagePreview()} manifests={props.manifests} project={props.activeProjectId} projectName={projects.find(p => p.id === props.activeProjectId)?.name}
            resources={() => openNav('resources')}
            workflow={() => {
              if (!props.activeProjectId) return
              openProject(props.activeProjectId)
              requestAnimationFrame(() => content.current?.querySelector('.workflow-panel')?.scrollIntoView({ block: 'start' }))
            }}
            append={text => {
              if (props.switching || props.navigationError) return false
              const inSession = view === 'session'
              const editor = props.codexView ?? previewView
              if (inSession ? !editor || editor.streaming : !(view === 'home' || projectComposer)) return false
              if (!inSession && !composerAgentId) return false
              const next = [inSession ? editor?.draft : composerText, text].filter(Boolean).join('\n\n')
              if (next.length > 10000) return false
              if (inSession) (props.codexView ? props.onCodexDraftChange : props.onPreviewDraftChange)(next)
              else {
                setPreferredComposerAgent(composerAgentId)
                setComposerDrafts(current => ({ ...current, [composerScope]: { text: next } }))
              }
              return true
            }}/>
        </Suspense>}
        <div className="alpha2-body">
          <main className="alpha2-content" ref={content} {...pageScrollProps(workspaceScrolls, '工作区内容')}>
            {props.navigationError && <p className="workspace-notice" role="alert">{props.navigationError}</p>}
            {(view === 'home' || (projectComposer && projectTargetValid)) && !composerAgentId && (
              <WorkbenchEntry project={projectComposer} light={props.light}
                hasDraft={!!preferredComposerAgent && !!composerDrafts[draftScope(preferredComposerAgent)]?.text}
                local={props.noProviderMode === true} alternatives={availableAgents}
                context={context.control} connection={props.macConnectionPrompt}
                onCreateProject={props.onCreateProject} onSearch={openSearchOverlay}
                onChoose={pickAgent} onAgents={openAgents} />
            )}
            {(view === 'home' || (projectComposer && projectTargetValid)) && composerAgentId && (
              <HomeComposer
                key={composerScope}
                contextControl={context.control}
                codexAccountRequired={props.codexAccountRequired === true}
                connectionPrompt={composerAgentId === 'codex' ? props.macConnectionPrompt : null}
                manifests={props.manifests}
                agentId={composerAgentId}
                modelId={composerModelId}
                thinking={composerThinking}
                onAgentChange={pickAgent}
                onModelChange={pickModel}
                onThinkingChange={setComposerThinking}
                text={composerText}
                onTextChange={(value, agent, source) => {
                  if (value) setPreferredComposerAgent(current => current ?? agent)
                  setComposerFailure(null)
                  const key = draftScope(agent)
                  if (source === 'quickStart' && key !== composerScope) quickFocus.current = key
                  setComposerDrafts(current => source === 'quickStart' && current[key]?.text
                    ? current : { ...current, [key]: { text: value } })
                }}
                onSubmit={submitComposer}
                canSubmit={composerReady}
                submitHint={composerFailure?.agentId === composerAgentId && composerFailure.scope === composerScope
                  ? noticeFor(composerAgentId) || '这条消息未发送，草稿已保留。'
                  : context.blocked ? '请重新预览或移除已更改的交接。' : blockedReason || composerHint}
                projects={projects}
                projectId={targetProjectId}
                projectLocked={projectComposer}
                onProjectChange={setComposerProjectId}
                light={props.light}
              />
            )}

            {(view === 'home' || view === 'project') && previewView?.needsConfigRecheck &&
              previewView.agentId === composerAgentId && (
                <div className="alpha2-project">
                  <button tabIndex={0} type="button" className="control-chip" onClick={() => setView('session')}>
                    打开会话核对设置
                  </button>
                </div>
              )}
            {view === 'session' && props.codexView && (
              <UnifiedSessionView
                projectRecords={context.control}
                actions={codexContinuation ?? quotaChoice}
                key={props.activeSessionKey}
                sessionKey={props.activeSessionKey ?? ''}
                manifest={props.codexView.manifest}
                title={props.codexView.title}
                messages={props.codexView.messages}
                modelId={props.codexView.modelId}
                thinking={props.codexView.thinking}
                onModelChange={model => props.onCodexModelChange(model, props.codexView?.thinking ?? '')}
                onThinkingChange={effort => props.onCodexModelChange(props.codexView?.modelId ?? '', effort)}
                agentId="codex"
                draft={props.codexView.draft}
                onDraftChange={props.onCodexDraftChange}
                onSend={() => sendInSession('codex')}
                canSend={props.codexView.canSend && canStart(sending, 'codex')}
                sendHint={props.codexView.sendHint}
                notice={props.codexView.notice}
                composerContext={codexContextSession ? <CodexContextControls
                  key={codexContextSession.key + ':' + String(codexContextSession.projectId)}
                  draft={props.codexView.draft}
                  sessionTitle={props.codexView.title}
                  projectName={codexContextProject?.name ?? null}
                  disabled={Boolean(!canStart(sending, 'codex') || props.codexView.streaming || props.codexView.unknownOutcome || props.codexView.processExit)}
                  onDraftChange={props.onCodexDraftChange}
                /> : null}
                streamingText={props.codexView.streamingText}
                streaming={props.codexView.streaming}
                execution={props.execution}
                stopReady={stopReady}
                cancelPending={props.execution?.stage === 'cancelling'}
                onStop={() => {
                  if (activeSession?.agentId === 'codex') stopSession(activeSession)
                }}
                unknownOutcome={props.codexView.unknownOutcome}
                {...(props.codexView.canCheck && { onCheckStatus: props.onCheckStatus })}
                processExit={props.codexView.processExit}
                {...(props.codexView.canReconnect && { onReconnect: props.onReconnect })}
                onOpenDiagnostics={() => {
                  props.onOpenDiagnostics()
                  openSettingsTab('diagnostics')
                }}
              />
            )}
            {view === 'session' && !props.codexView && previewView && (
              <UnifiedSessionView
                projectRecords={context.control}
                key={previewView.editorKey}
                sessionKey={previewView.editorKey}
                manifest={previewView.manifest}
                title={previewView.title}
                messages={previewView.messages}
                {...(previewView.loadEarlier && { loadEarlier: previewView.loadEarlier,
                  historyOffset: previewView.historyOffset ?? 0, historyBusy: !!previewView.historyBusy })}
                modelId={previewView.modelId}
                thinking={previewView.thinking}
                onModelChange={model =>
                  props.onPreviewModelChange(model, null)
                }
                onThinkingChange={effort =>
                  props.onPreviewModelChange(previewView?.modelId ?? '', effort)
                }
                agentId={previewView.agentId}
                draft={previewView.draft}
                onDraftChange={props.onPreviewDraftChange}
                onSend={() => sendInSession(previewView.agentId)}
                canSend={previewView.canSend && canStart(sending, previewView.agentId)}
                sendHint={previewView.sendHint}
                notice={noticeFor(previewView.agentId)}
                streamingText={previewView.streamingText}
                contextUsage={previewView.contextUsage ?? null}
                streaming={previewView.streaming}
                cancelPending={previewView.cancelPending}
                execution={props.execution}
                stopReady={stopReady}
                onStop={() => {
                  if (activeSession?.agentId === previewView.agentId && activeSession.sourceId === previewView.id &&
                      activeSession.stopToken === previewView.stopToken) stopSession(activeSession)
                }}
                unknownOutcome={previewView.unknownOutcome}
                lockedNotice={previewView.lockedNotice}
                selectionDisabled={!previewView.controls?.select}
                actions={
                  <>
                    {quotaChoice}
                    {!previewView.connected && (
                      <button tabIndex={0}
                        type="button"
                        className="control-chip"
                        disabled={!previewView.controls?.connect}
                        onClick={() => props.onPreviewConnect(previewView.agentId)}
                      >
                        连接 {previewView.manifest.displayName}
                      </button>
                    )}
                    {previewView.connected && (
                      <button tabIndex={0}
                        type="button"
                        className="control-chip"
                        disabled={!previewView.controls?.disconnect}
                        onClick={() => props.onPreviewDisconnect(previewView.agentId)}
                      >
                        断开 {previewView.manifest.displayName}
                      </button>
                    )}
                    {previewView.needsConfigRecheck && previewView.connected && !previewView.needsReconcile && (
                      <button tabIndex={0}
                        type="button"
                        className="control-chip"
                        disabled={!previewView.controls?.recheck}
                        onClick={() => props.onPreviewRecheckConfig(previewView.agentId, previewView.id)}
                      >
                        重新核对设置
                      </button>
                    )}
                    {previewView.needsResume && !previewView.needsConfigRecheck && (
                      <button tabIndex={0}
                        type="button"
                        className="control-chip"
                        disabled={!previewView.controls?.resume}
                        onClick={() => props.onPreviewResume(previewView.agentId, previewView.id)}
                      >
                        恢复原会话
                      </button>
                    )}
                    {previewView.needsReconcile && (
                      <button tabIndex={0}
                        type="button"
                        className="control-chip"
                        disabled={!previewView.controls?.reconcile}
                        onClick={() => props.onPreviewReconcile(previewView.agentId, previewView.id)}
                      >
                        只读核对结果
                      </button>
                    )}
                  </>
                }
              />
            )}
            {view === 'session' && !props.navigationError && !props.codexView && !previewView && (
              <p className="alpha2-session-placeholder" role="status">正在打开会话…</p>
            )}
            {view === 'project' && !props.navigationError && <div className="alpha2-project">{projectSelectionMatches ? props.projectPanel : <p>正在切换项目…</p>}</div>}
            {view === 'universe' && !props.navigationError && (
              props.switching ? <p role="status">正在切换项目…</p>
              : props.activeProjectId !== null && !universeProject ? <p role="status">当前项目不可用，请重新选择项目。</p>
              : <Suspense fallback={<p role="status">正在打开协作空间…</p>}>
                  <DesktopUniverse key={props.activeProjectId ?? 'independent'}
                    projectId={props.activeProjectId} projectName={universeProject?.name ?? null}
                    sessions={props.sessions} openSession={openSession} workflowHost={props.workflowHost} />
                </Suspense>
            )}
            {view === 'agents' && (
              <section className="workbench-page workbench-agents">
                <div className="alpha2-settings-head">
                  <div>
                    <h2>Agents 与额度</h2>
                    <p>在本机管理连接，分别核对每个 Agent 的授权与用量。</p>
                  </div>
                  <button tabIndex={0} type="button" className="control-chip"
                    onClick={() => window.dispatchEvent(new Event('libravion:open-quota'))}>
                    查看额度中心
                  </button>
                </div>
                {props.agentAccountPanel}
              </section>
            )}
            {view === 'resources' && <LocalResources projects={projects} activeProjectId={props.activeProjectId} macHost={props.googleIdentity?.macHost === true} noProviderMode={props.noProviderMode ?? null} />}
            {view === 'settings' && preferencesFailure && <p role="status">未能打开独立设置窗口，已在当前窗口显示设置。</p>}
            {view === 'settings' && (
              <SettingsView
                tab={settingsTab}
                appearance={props.appearance}
                onAppearance={props.onAppearance}
                macHost={props.googleIdentity?.macHost === true}
                onTabChange={setSettingsTab}
                light={props.light}
                onToggleTheme={props.onToggleTheme}
                manifests={props.manifests}
                capabilityState={props.capabilityState}
                previewSnapshot={props.previewSnapshot}
                googleIdentity={props.googleIdentity}
                offline={props.noProviderMode !== false}
                agentAccountPanel={props.agentAccountPanel}
                diagnosticsPanel={props.diagnosticsPanel}
                updatePanel={props.updatePanel}
                onCopyDiagnosticBundle={props.onCopyDiagnosticBundle}
                diagnosticCopyState={props.diagnosticCopyState}
              />
            )}
          </main>

          <GlobalActivityDrawer
            open={activityOpen}
            onClose={() => setActivityOpen(false)}
            workbench={props.workbench}
            sessions={props.sessions}
            projects={projects}
            manifests={props.manifests}
            composerBlock={props.composerBlock}
            running={runningSessions}
            pending={props.pendingDecisions}
            recent={recentSessions}
            onOpenSession={openSession}
            onStopSession={stopSession}
            onOpenInbox={openInboxOverlay}
            onOpenAgentSettings={agentId => {
              focusAgent(agentId)
              openAgents()
            }}
            onNavigateTarget={target => {
              if (target.kind === 'session') {
                setRequestedProjectId(target.projectId)
                openSession(target.session)
              } else if (target.kind === 'project') {
                openProject(target.projectId)
              } else if (target.kind === 'agent') {
                focusAgent(target.agentId)
                openAgents()
              } else {
                openInboxOverlay()
              }
            }}
          />
          {view === 'project' && projectSelectionMatches && projectSettingsOpen && props.projectSettingsPanel && (
            <aside
              className="alpha2-drawer alpha2-project-settings-drawer"
              aria-label="项目设置（高级）"
              onKeyDown={event => {
                if (event.key !== 'Escape') return
                event.stopPropagation()
                setProjectSettingsOpen(false)
                projectSettingsBtnRef.current?.focus()
              }}
            >
              <div className="alpha2-drawer-head">
                <div className="alpha2-drawer-title">
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  <strong>项目设置（高级）</strong>
                </div>
                <button
                  tabIndex={0}
                  type="button"
                  className="icon"
                  aria-label="关闭项目设置"
                  onClick={() => {
                    setProjectSettingsOpen(false)
                    projectSettingsBtnRef.current?.focus()
                  }}
                >
                  <X />
                </button>
              </div>
              <div className="alpha2-drawer-body" tabIndex={0} role="region" aria-label="项目高级配置">
                {props.projectSettingsPanel}
              </div>
            </aside>
          )}
        </div>
      </div>

      <AgentBottomDock
        googleIdentity={props.googleIdentity}
        manifests={props.manifests}
        previewSnapshot={props.previewSnapshot}
        sessions={props.sessions}
        pendingDecisions={props.pendingDecisions}
        onSettings={openPreferences}
        onAgentSettings={openAgents}
      />

      {searchOpen && (
        <SessionSearchDialog sessions={props.sessions} projects={projects}
          onSelectSession={openSession} onSelectProject={openProject} onClose={closeSearchOverlay} />
      )}
      {manage && (
        <SessionOrganization target={manage} archived={props.archivedSessions ?? []} projects={projects}
          onChange={props.onChangeSession} onClose={() => setManage(null)} />
      )}

      {inboxOpen && (
        <div
          className="alpha2-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="收件箱"
          tabIndex={-1}
          onClick={event => { if (event.target === event.currentTarget) closeInboxOverlay() }}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.stopPropagation(); closeInboxOverlay(); return }
            // The overlay claims to be modal, so the keyboard stays inside it.
            trapOverlayFocus(event.currentTarget, event)
          }}
        >
          <div className="alpha2-palette">
            <div className="alpha2-palette-head">
              <Inbox size={15} />
              <strong>收件箱</strong>
              <button tabIndex={0}
                type="button"
                className="icon"
                aria-label="关闭收件箱"
                autoFocus
                onClick={closeInboxOverlay}
              >
                <X />
              </button>
            </div>
            <div className="alpha2-palette-list">
              {props.pendingDecisions.length === 0 && (
                <EmptyInbox onSearch={openSearchOverlay} />
              )}
              {props.pendingDecisions.map(item => {
                const targetSession = props.sessions.find(session =>
                  session.key === item.id && session.agentId === item.agentId)
                return (
                  <div key={item.id} className="alpha2-activity-card">
                    <div className="alpha2-activity-card-head">
                      <span className="alpha2-risk-badge">{item.typeLabel}</span>
                      <span className="alpha2-activity-risk">{item.risk}</span>
                    </div>
                    <strong className="alpha2-activity-title">{item.title}</strong>
                    <small>{item.source}</small>
                    {targetSession && (
                      <div className="alpha2-activity-card-foot">
                        <button tabIndex={0}
                          type="button"
                          className="control-link"
                          onClick={() => {
                            openSession(targetSession)
                            setInboxOpen(false)
                            overlayReturnFocusRef.current = null
                          }}
                        >
                          前往会话
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
