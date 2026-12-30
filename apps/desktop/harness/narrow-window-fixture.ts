// Offline fixture for the narrow-window layout check (dev only).
//
// Every string is invented here: no session, path or error comes from a real
// Agent or from this machine. The content is deliberately hostile to layout:
// a long Chinese title without spaces, a path without spaces and an error
// line without spaces.

import {
  buildAgyManifest,
  buildCodexManifest,
  buildDshManifest,
  type AgentCapabilityManifest,
} from '../src/agentCapability.ts'
import type { PendingDecision } from '../src/GlobalActivityDrawer.tsx'
import type { HarnessCapabilityState } from '../src/harness.ts'
import type { PreviewAgentState } from '../src/nativePreviewModel.ts'
import { groupUnifiedSessions, type UnifiedMessage, type UnifiedSession } from '../src/unifiedSession.ts'

export const LONG_ZH_TITLE =
  '跨厂商统一会话列表在窄窗口下的布局回归与底栏输入框互不遮挡验收记录补充说明第二版修订稿终稿请逐条核对后再签收'
export const LONG_PATH =
  'C:\\Projects\\Libravion\\worktrees\\track-a-agent-bottom-dock\\Libravion\\apps\\desktop\\src-tauri\\target\\debug\\build\\libravion_desktop-0123456789abcdef0123456789abcdef\\out\\artifacts\\windows-portable\\LibravionAlpha2.exe'
export const LONG_ERROR =
  'Error:ECONNRESETSTREAMCLOSEDWHILEREADINGRESPONSEHEADERSFROMhttps://agent.example.invalid/v1/threads/thread-0123456789abcdef0123456789abcdef/responses?request_id=req-0123456789abcdef0123456789abcdef&elapsed_ms=123456'

/** The session the check opens: the second to last row of a long list. */
export const ACTIVE_SESSION_KEY = 'dsh:fixture-older-49'
/** A Codex session: the path that can report the local Agent process exiting. */
export const CODEX_SESSION_KEY = 'codex:fixture-done-1'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const capabilityState: HarnessCapabilityState = {
  status: 'ready',
  capabilities: {
    version: 1,
    profiles: [
      { profile: 'chatOnly', available: true },
      { profile: 'engineeringReadOnly', available: false },
      { profile: 'controlledWorkspaceWrite', available: false },
      { profile: 'controlledToolExecution', available: false },
    ],
    nativeApproval: false,
    fileAccess: false,
    tools: false,
    engineeringDispatch: false,
    cancelActiveTurn: true,
    strictMediumVerified: false,
  },
}

const codexModel = {
  id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'gpt-6.3-astra',
  reasoningCapability: 'supported',
  supportedReasoningEfforts: [{ value: 'low', description: 'Low' }, { value: 'high', description: 'High' }],
  defaultReasoningEffort: 'high',
}
const plainModel = {
  id: 'gpt-5-codex', model: 'gpt-5-codex', displayName: 'gpt-5-codex',
  reasoningCapability: 'unsupported',
  supportedReasoningEfforts: [],
  defaultReasoningEffort: null,
}
const dshCatalog = {
  modelConfigId: 'model', effortConfigId: 'effort',
  models: [{ group: 'deepseek', groupName: 'DeepSeek', value: 'deepseek-r1', name: 'DeepSeek-R1' }],
  efforts: [{ value: 'medium', name: '中' }, { value: 'high', name: '高' }],
  currentModel: 'deepseek-r1', currentEffort: 'high',
}
const agyCatalog = {
  modelConfigId: 'model', effortConfigId: 'thought_level',
  models: [{ group: 'gemini', groupName: 'Gemini', value: 'gemini-4-neon', name: 'Gemini 4 Neon' }],
  efforts: [{ value: 'low', name: '低' }, { value: 'high', name: '高' }],
  currentModel: 'gemini-4-neon', currentEffort: 'high',
}
const agyIsolation = { safe: true, proven: true, quotaAllowed: false, verifiedCliVersion: '1.5.32' }

function hostState(label: string): PreviewAgentState {
  return {
    label, connected: true, blocked: false, reason: null, runtime: 'rt', transport: 'acp',
    hello: null, jobActive: 1, connecting: false, lastError: null, safeToStart: true, startAttempts: 1,
    autoReconnectUsed: false, manualDisconnect: false, next: 'fixture-next',
    install: { available: true, detail: 'fixture', isolation: agyIsolation },
    quota: { status: 'unknown', detail: '', buckets: [] },
  }
}

export function fixtureManifests(): AgentCapabilityManifest[] {
  return [
    buildCodexManifest({
      models: [codexModel, plainModel],
      capabilityState,
      adapterBlocked: false,
      adapterWarning: null,
      connected: true,
    }),
    buildDshManifest({
      state: hostState('DeepSeek Harness'),
      catalog: dshCatalog,
      installedVersion: '0.3.0-rc.4',
    }),
    buildAgyManifest({ state: hostState('Antigravity'), catalog: agyCatalog, isolation: agyIsolation }),
  ]
}

type Seed = Pick<UnifiedSession, 'key' | 'agentId' | 'sourceId' | 'title'> & Partial<UnifiedSession>

function session(seed: Seed): UnifiedSession {
  return { status: 'idle', updatedAt: null, projectId: null, pinned: false, ...seed }
}

/** Same key prefix as the real projections: `codex:<id>`, `dsh:<id>`, `antigravity:<id>`. */
const KEY_PREFIX: Record<UnifiedSession['agentId'], string> = {
  codex: 'codex', 'deepseek-harness': 'dsh', antigravity: 'antigravity',
  'minimax-code': 'minimax', 'cursor-agent': 'cursor',
}

export function fixtureSessions(now = Date.now()): UnifiedSession[] {
  const running: UnifiedSession[] = [
    session({
      key: 'codex:fixture-run-1', agentId: 'codex', sourceId: '9001', title: LONG_ZH_TITLE,
      status: 'running', stopToken: 'fixture-codex-turn', updatedAt: now - 4 * SECOND,
      activity: { requestId: 'fixture-request-1', stage: 'replying', startedAt: now - 4_200, finishedAt: null },
    }),
    session({
      key: 'dsh:fixture-run-2', agentId: 'deepseek-harness', sourceId: 'fixture-run-2', title: LONG_PATH,
      status: 'running', stopToken: 'fixture-dsh-turn', updatedAt: now - 9 * SECOND,
      activity: { requestId: 'fixture-request-2', stage: 'saving', startedAt: now - 9 * SECOND, finishedAt: null },
    }),
    session({
      key: 'antigravity:fixture-run-3', agentId: 'antigravity', sourceId: 'fixture-run-3', title: LONG_ERROR,
      status: 'running', stopToken: 'fixture-agy-turn', updatedAt: now - 12 * SECOND,
      activity: { requestId: 'fixture-request-3', stage: 'checking', startedAt: now - 12 * SECOND, finishedAt: null },
    }),
  ]
  const recent: UnifiedSession[] = [
    session({
      key: 'codex:fixture-done-1', agentId: 'codex', sourceId: '9002', title: LONG_ZH_TITLE + '（已完成）',
      updatedAt: now - HOUR,
      activity: { requestId: 'fixture-request-4', stage: 'completed', startedAt: now - 2 * HOUR, finishedAt: now - 2 * HOUR + 3 * SECOND },
    }),
    session({
      key: 'dsh:fixture-done-2', agentId: 'deepseek-harness', sourceId: 'fixture-done-2',
      title: '修复连接中断 ' + LONG_ERROR, status: 'error', updatedAt: now - 2 * HOUR,
      activity: { requestId: 'fixture-request-5', stage: 'failed', startedAt: now - 3 * HOUR, finishedAt: now - 3 * HOUR + 1 * SECOND },
    }),
    session({
      key: 'antigravity:fixture-done-3', agentId: 'antigravity', sourceId: 'fixture-done-3', title: '整理 ' + LONG_PATH,
      updatedAt: now - 3 * HOUR,
      activity: { requestId: 'fixture-request-6', stage: 'incomplete', startedAt: now - 4 * HOUR, finishedAt: now - 4 * HOUR + 1 * SECOND },
    }),
    session({
      key: 'codex:fixture-done-4', agentId: 'codex', sourceId: '9003', title: '未发出 ' + LONG_ZH_TITLE,
      status: 'error', updatedAt: now - 4 * HOUR,
      activity: { requestId: 'fixture-request-7', stage: 'notSent', startedAt: now - 5 * HOUR, finishedAt: now - 5 * HOUR },
    }),
  ]

  // A long list. Every third row carries an unbroken string so the rail has to
  // truncate; the rest are ordinary short names.
  const rows: UnifiedSession[] = []
  const agents: UnifiedSession['agentId'][] = ['codex', 'deepseek-harness', 'antigravity']
  const push = (index: number, bucket: 'undated' | 'today' | 'yesterday' | 'older') => {
    const agentId = agents[index % agents.length]
    const title = index % 3 === 0
      ? (index % 2 === 0 ? `${index} 号会话 ` + LONG_ZH_TITLE : `${index} 号会话 ` + LONG_PATH)
      : `${index} 号会话：核对第 ${index} 批接口契约与验收口径`
    const updatedAt = bucket === 'undated' ? null
      : bucket === 'today' ? now - 5 * HOUR - index * MINUTE
      : bucket === 'yesterday' ? now - DAY - index * MINUTE
      : now - 5 * DAY - index * MINUTE
    rows.push(session({
      key: `${KEY_PREFIX[agentId]}:fixture-${bucket}-${index}`,
      agentId, sourceId: `fixture-${bucket}-${index}`, title, updatedAt,
    }))
  }
  for (let index = 1; index <= 14; index += 1) push(index, 'undated')
  for (let index = 15; index <= 26; index += 1) push(index, 'today')
  for (let index = 27; index <= 38; index += 1) push(index, 'yesterday')
  for (let index = 39; index <= 50; index += 1) push(index, 'older')

  const sessions = [...running, ...recent, ...rows]
  if (!sessions.some(item => item.key === ACTIVE_SESSION_KEY)) throw new Error('fixture: active session missing')
  if (!sessions.some(item => item.key === CODEX_SESSION_KEY && item.agentId === 'codex')) throw new Error('fixture: Codex session missing')
  return sessions
}

export function fixtureGroups(sessions: readonly UnifiedSession[], now = Date.now()) {
  return groupUnifiedSessions(sessions, now)
}

export function fixturePendingDecisions(): PendingDecision[] {
  return [
    {
      id: 'pending-1', typeLabel: '状态待确认', risk: '需要人工核对',
      title: '「' + LONG_ZH_TITLE + '」存在尚未确认的指令结果',
      source: '会话：' + LONG_PATH, agentId: 'codex',
    },
    {
      id: 'pending-2', typeLabel: '状态待确认', risk: '需要人工核对',
      title: '「' + LONG_PATH + '」存在尚未确认的指令结果',
      source: '会话：' + LONG_ERROR, agentId: 'deepseek-harness',
    },
    {
      id: 'pending-3', typeLabel: '状态待确认', risk: '需要人工核对',
      title: '「' + LONG_ERROR + '」存在尚未确认的指令结果',
      source: '会话：' + LONG_ZH_TITLE, agentId: 'antigravity',
    },
  ]
}

// A rendered answer, so the reading surface is exercised at every width.
const MARKDOWN_ANSWER = [
  '核对结果如下。',
  '',
  '## 构建产物清单',
  '',
  '- 入口文件已生成',
  '- 资源目录缺失',
  '- [x] 校验哈希',
  '- [ ] 重新打包',
  '',
  '打包命令：',
  '',
  '```bash',
  'npm run build --workspace @libravion/desktop && cd apps/desktop/src-tauri && cargo build --release',
  '```',
  '',
  '| 产物 | 状态 | 大小 |',
  '| --- | --- | ---: |',
  '| index.html | 已生成 | 0.5 kB |',
  '| assets | 缺失 | - |',
  '',
  '细节见 [构建说明](https://example.com/build)。',
].join('\n')

export function fixtureMessages(): UnifiedMessage[] {
  return [
    { id: 'fixture-message-1', role: 'user', text: '请核对这个路径下的构建产物是否完整：' + LONG_PATH, state: 'normal' },
    { id: 'fixture-message-2', role: 'assistant', text: '已核对。目录存在，但构建产物不完整，需要重新打包后再验证一次。', state: 'normal' },
    { id: 'fixture-message-3', role: 'user', text: '打包时出现了这条错误：' + LONG_ERROR, state: 'normal' },
    { id: 'fixture-message-3b', role: 'assistant', text: MARKDOWN_ANSWER, state: 'normal' },
    // Enough turns for the conversation pane to scroll on its own in a short window.
    ...Array.from({ length: 6 }, (_, index) => ({
      id: 'fixture-message-' + (4 + index),
      role: (index % 2 === 0 ? 'assistant' : 'user') as UnifiedMessage['role'],
      text: '第 ' + (index + 4) + ' 轮：继续核对第 ' + (index + 4) + ' 批接口契约与验收口径，逐条对照清单，确认没有遗漏后再进入下一项。',
      state: 'normal' as const,
    })),
  ]
}
