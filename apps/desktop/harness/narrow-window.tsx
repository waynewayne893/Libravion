// Dev-only entry for the narrow-window layout check. It mounts the real
// Alpha.2 shell (rail, top bar, workspace, activity drawer, bottom dock) on an
// offline fixture, with no host IPC. Not referenced by index.html.
//
// Stylesheets load in the same order as the shipped bundle: styles.css and
// alpha2-narrow-window.css (main.tsx), then desktop.css and alpha2.css
// (Desktop.tsx). The new sheet therefore always precedes alpha2.css and must
// win on specificity, never on order.
//
// URL parameters set the starting state the way a user would reach it:
//   view=session | home (default), drawer=open | closed (default),
//   sidebar=collapsed | expanded (default), theme=light | dark (default),
//   cycle=collapse (collapse the rail, then expand it again before measuring),
//   empty=all (no session and nothing pending, so every list shows its empty
//   state; use with view=home) | empty=messages (the open session has no
//   message yet),
//   notice=pending | notice | disconnected | failed | loading (a boundary
//   state with a long host reason; see below).

import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { HarnessCapabilityState } from '../src/harness'
import { isPreviewHostAgent } from '../src/agentCapability'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import {
  Alpha2App,
  type Alpha2AppProps,
  type CodexSessionViewModel,
  type PreviewSessionViewModel,
} from '../src/Alpha2App'
import '../src/desktop.css'
import '../src/alpha2.css'
import {
  ACTIVE_SESSION_KEY,
  CODEX_SESSION_KEY,
  LONG_ERROR,
  capabilityState,
  fixtureGroups,
  fixtureManifests,
  fixtureMessages,
  fixturePendingDecisions,
  fixtureSessions,
} from './narrow-window-fixture'

const params = new URLSearchParams(location.search)
const manifests = fixtureManifests()
const empty = params.get('empty')
// The clock of the fixture can be pinned (?now=<epoch ms>). Without it the
// times of the fixture are relative to the moment of the run, and a picture
// of the same state is a different picture the next minute.
const nowParam = Number(params.get('now'))
const fixtureNow = Number.isFinite(nowParam) && nowParam > 0 ? nowParam : Date.now()
const sessions = empty === 'all' ? [] : fixtureSessions(fixtureNow)
const pendingDecisions = empty === 'all' ? [] : fixturePendingDecisions()
const messages = empty === 'messages' ? [] : fixtureMessages()
// "Failed" is the Codex path: the local Agent process has exited.
const notice = params.get('notice')
const startingKey = notice === 'failed' ? CODEX_SESSION_KEY : ACTIVE_SESSION_KEY

function nextFrame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}

function click(selector: string): void {
  const node = document.querySelector<HTMLElement>(selector)
  if (!node) throw new Error('harness: missing ' + selector)
  node.click()
}

function clickText(selector: string, text: string): void {
  const node = [...document.querySelectorAll<HTMLElement>(selector)].find(item => (item.textContent ?? '').includes(text))
  if (!node) throw new Error('harness: missing ' + selector + ' with ' + text)
  node.click()
}

function HarnessShell() {
  const [light, setLight] = useState(params.get('theme') === 'light')
  const [activeKey, setActiveKey] = useState<string | null>(startingKey)
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
  }, [light])

  useEffect(() => {
    void (async () => {
      // The activity drawer is put in place first, then a session or a project
      // is opened from the rail, then the rail is collapsed if wanted: the
      // state a user reaches by picking something with the panes in place.
      // Collapsing the rail last only widens the conversation, so what was
      // scrolled to its end stays there; a drawer opened after a session would
      // narrow it and push that end below the fold.
      if (params.get('drawer') === 'open') {
        click('.alpha2-activity-pill')
        await nextFrame()
      }
      if (params.get('view') === 'session') {
        click('.alpha2-session-row.is-active')
        await nextFrame()
      }
      if (params.get('view') === 'project') {
        clickText('.alpha2-project-row', 'Libravion')
        await nextFrame()
      }
      if (params.get('sidebar') === 'collapsed') {
        click('.alpha2-brand [aria-label="收起侧栏"]')
        await nextFrame()
      }
      if (params.get('cycle') === 'collapse') {
        click('.alpha2-brand [aria-label="收起侧栏"]')
        await nextFrame()
        click('.alpha2-topbar [aria-label="展开侧栏"]')
        await nextFrame()
      }
      // What the drawer has to offer, stated before the check looks at the
      // screen: how many sessions are running, and how many of them may be
      // stopped. The offline fixture carries no host evidence, so the product
      // is right to offer no stop control here.
      document.documentElement.dataset.harnessRunningCount = String(sessions.filter(item => item.status === 'running').length)
      document.documentElement.dataset.harnessStopCount = '0'
      document.documentElement.dataset.harnessReady = '1'
    })().catch((error: unknown) => {
      document.documentElement.dataset.harnessError = String(error)
    })
  }, [])

  const active = sessions.find(item => item.key === activeKey) ?? null
  const manifest = active ? manifests.find(item => item.agentId === active.agentId) : undefined
  // Boundary states carry a long, real-looking host reason, each through the
  // field the real view model uses for it.
  const disconnected = notice === 'disconnected'
  // "Loading": the session is current but the host has not delivered its view
  // model yet, which is what the shell shows while a session opens.
  const noViewModel = notice === 'loading'
  let codexView: CodexSessionViewModel | null = null
  let previewView: PreviewSessionViewModel | null = null
  if (active && manifest && !noViewModel) {
    const model = manifest.models[0]
    const shared = {
      title: active.title,
      draft,
      messages,
      modelId: model?.id ?? '',
      thinking: 'high',
      canSend: !disconnected,
      sendHint: disconnected ? '本地 Agent 运行时已断开，重新连接后才能发送。' : '',
      streamingText: null,
      streaming: false,
      unknownOutcome: notice === 'pending' ? { detail: '上一条指令的回执未确认：' + LONG_ERROR } : null,
      manifest,
    }
    if (active.agentId === 'codex') {
      codexView = {
        ...shared,
        processExit: notice === 'failed' ? { exitCode: 1 } : null,
      }
    } else if (isPreviewHostAgent(active.agentId)) {
      previewView = {
        ...shared,
        agentId: active.agentId,
        id: active.sourceId,
        stopToken: active.stopToken ?? null,
        cancelPending: false,
        lockedNotice: '',
        connected: !disconnected,
        needsResume: disconnected,
        needsReconcile: false,
        needsConfigRecheck: false,
      }
    }
  }

  const projects = [{ id: 1, name: 'Libravion' }, { id: 2, name: 'Q1 个人研究笔记' }]
  const props: Alpha2AppProps = {
    light,
    onToggleTheme: () => setLight(value => !value),
    manifests,
    sessions,
    groups: fixtureGroups(sessions, fixtureNow),
    activeSessionKey: activeKey,
    onSelectSession: item => { setActiveKey(item.key); setDraft('') },
    projects,
    activeProjectId,
    onSelectProject: setActiveProjectId,
    onCreateProject() {},
    onSendCodex: async () => true,
    onSendPreview: async () => true,
    onStartCodexSession: async () => true,
    onStartPreviewSession: async () => true,
    onStopCodex() {},
    onStopPreview() {},
    onPreviewConnect() {},
    onPreviewDisconnect() {},
    onPreviewResume() {},
    onPreviewReconcile() {},
    onPreviewRecheckConfig() {},
    onCheckStatus() {},
    onReconnect() {},
    onOpenDiagnostics() {},
    codexView,
    previewView,
    previewNotice: notice === 'notice' && active
      ? { agent: active.agentId, text: '这条消息未发送，草稿已保留。' + LONG_ERROR }
      : null,
    onCodexDraftChange: setDraft,
    onPreviewDraftChange: setDraft,
    onCodexModelChange() {},
    onPreviewModelChange() {},
    pendingDecisions,
    onCopyDiagnosticBundle() {},
    diagnosticCopyState: '',
    agentAccountPanel: null,
    diagnosticsPanel: null,
    projectPanel: (
      <div className="alpha2-narrow-window-project-panel">
        <h2>项目资源</h2>
        <p>离线占位：真实项目面板由 Desktop 提供，这里只验证布局。</p>
      </div>
    ),
    capabilityState,
    previewSnapshot: null,
    projectName: projects.find(project => project.id === activeProjectId)?.name ?? null,
  }
  return <Alpha2App {...props} />
}

createRoot(document.getElementById('root')!).render(<HarnessShell />)
