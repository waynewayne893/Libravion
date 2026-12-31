// Dev-only IPC stub for the Alpha.2 UI harness.
// It answers the same commands the Rust host answers, with representative
// payloads, so the frontend can be exercised in a plain browser.
// It is NOT part of the shipped desktop bundle.

const callbacks = new Map()
let callbackId = 0

function deliver(channel, payload) {
  if (channel && typeof channel.onmessage === 'function') {
    channel.onmessage(payload)
    return 'delivered'
  }
  return 'skipped'
}

// Dev-only: the shipped provider transport.
//
// The app talks to the host through 'provider_request' / 'provider_stream'
// (see src/providers/driver.ts). This stub still implements the older
// command names, so the provider transport is mapped onto them here.
// The app no longer calls the legacy names at all, so the mapping is the
// default. Without it the harness answers nothing, every Agent reads as
// blocked, and the home surface falls back to the connect guide instead of
// the real composer.
// ?transport=legacy keeps the old path reachable for a comparison.
const PROVIDER_TRANSPORT = new URLSearchParams(window.location.search).get('transport') !== 'legacy'

// Dev-only: the state in which no Agent is usable (?agents=blocked).
//
// The home surface then shows the connect guide instead of the composer.
// The copy stays in user language and names no internal state.
const AGENTS_BLOCKED = new URLSearchParams(window.location.search).get('agents') === 'blocked'

// Dev-only amplification for the engine-cost probe (?perf=N). It gives the
// shell a long session list, so the cost of the one-second clock can be
// separated from the engine's own noise. Opt-in, and inert by default.
//
// The workspace store reports the turns of the selected session only
// (src-tauri/src/store.rs). The amplified list therefore carries no turns of
// its own; a long conversation is asked for separately with ?turns=N, which
// adds turns to the selected session.
const PERF = (() => {
  const params = new URLSearchParams(window.location.search)
  const raw = Number(params.get('perf'))
  const sessions = Number.isFinite(raw) ? Math.max(0, Math.min(120, Math.floor(raw))) : 0
  const turnsRaw = Number(params.get('turns'))
  const turns = Number.isFinite(turnsRaw) ? Math.max(0, Math.min(200, Math.floor(turnsRaw))) : 0
  return { sessions, turns }
})()

// Which surface the harness opens. The default keeps the delivered visual
// matrix reproducible: the home surface. ?view=session opens a real Codex
// conversation, which needs the session directory the host always reports.
const VIEW = new URLSearchParams(window.location.search).get('view') === 'session' ? 'session' : 'home'

// Dev-only: names that are too long for their row. A long title has to be
// truncated on screen, and the reader still has to be able to read all of
// it. Opt-in and inert by default, so the delivered visual matrix stays
// reproducible.
const LONG_NAMES = new URLSearchParams(window.location.search).get('long') === '1'
const LONG_PROJECT_NAME = '2026 年度个人研究：跨供应商对话协议、证据链与可复现的交付口径（第二稿）'
const LONG_SESSION_NAME = '把 Alpha.2 统一工作台的边界、门禁与交付口径逐条核对并留下可复核的证据'
const LONG_FILE_NAME = 'cross-vendor-evidence-index-2026-q4.md'

// The provider transport delivers { provider, event } frames. The older
// command names deliver the event itself.
function providerChannel(channel, provider) {
  if (!channel || typeof channel.onmessage !== 'function') return channel
  return { onmessage: payload => channel.onmessage({ provider, event: payload }) }
}

function providerCommand(cmd, options) {
  const request = options.request || {}
  const action = request.action || {}
  const provider = request.provider ?? null
  const op = action.op
  if (cmd === 'provider_request') {
    if (!provider && op === 'access') return { cmd: 'gui_test_mode', options: {} }
    if (provider === 'codex') {
      if (op === 'discover') return { cmd: 'adapter', options: {} }
      if (op === 'disconnect') return { cmd: 'disconnect', options: {} }
      if (op === 'cancel') return { cmd: 'cancel_turn', options: {} }
      if (op === 'reconcile') return { cmd: 'reconcile', options: {} }
      if (op === 'readAccount') return { cmd: 'agent_account_request', options: {} }
      if (op === 'send') return { cmd: 'send_text', options: { ...(action.turn?.input ?? {}) } }
    }
    if (['authStatus', 'probe', 'startLogin', 'cancelLogin', 'clearFlow'].includes(op)) {
      return { cmd: 'agent_auth_request', options: { request: { op, agent: provider } } }
    }
    return null
  }
  if (provider === 'codex') {
    if (op === 'connect') {
      return { cmd: 'connect', options: { events: providerChannel(options.events, provider) } }
    }
    if (op === 'send') {
      return {
        cmd: 'send_text',
        options: { ...(action.turn?.input ?? {}), events: providerChannel(options.events, provider) },
      }
    }
  }
  if (op === 'windowsDsh') {
    return { cmd: 'dsh_live_request', options: { request: action.request } }
  }
  const turn = op === 'send' ? action.turn : op === 'cancel' ? action.binding : op === 'reconcile' ? action.target : null
  const payload = turn ? (({ kind, ...rest }) => rest)(turn) : { ...action }
  return {
    cmd: 'native_preview_request',
    options: { request: { op, ...payload }, events: providerChannel(options.events, provider) },
  }
}

const AGY_BLOCK_REASON =
  'Antigravity 的独立目录隔离尚未通过实机验证（无法确保外部扩展不被加载），系统已保持独立阻断且不可跳过。不影响 Codex 与 DeepSeek Harness 正常使用。'

let seq = 0
let turnId = 100
let lastChannel = null

// Dev-only: the workflow library of a project asks the host for the saved
// workflows. Without an answer the panel can only show its error state, so
// the harness answers with a fixture: a few saved workflows of the project.
// The fixture runs nothing and stands for no real work.
const workflowFixtures = projectId => ([
  { id: 101, projectId, revision: 3, name: '通用交付', state: 'done', updatedAt: 1767225600000 },
  { id: 102, projectId, revision: 1, name: '研究核查', state: 'active', updatedAt: 1767312000000 },
])

// Dev-only: the run view of one saved workflow, with its nodes and its
// event log. The fixture stands for no real work: nothing ran, no agent
// turned and no session was opened.
// Dev-only: the scale of the workflow fixture. The product accepts up to
// 32 nodes (src/workflow/model.ts), so a scaled fixture measures the front
// end at the largest workflow the product allows.
const workflowScale = (() => {
  const search = typeof window !== 'undefined' && window.location ? window.location.search : ''
  const raw = Number(new URLSearchParams(search).get('workflow_scale') || 0)
  return Number.isFinite(raw) && raw > 0 ? Math.min(32, Math.floor(raw)) : 0
})()

// Dev-only: a workflow of the given number of nodes, in four dependency
// layers, with an event log. The fixture stands for no real work.
const scaledWorkflowParts = scale => {
  const perLayer = Math.ceil(scale / 4)
  const definitionNodes = []
  const nodes = []
  for (let index = 0; index < scale; index += 1) {
    const layer = Math.floor(index / perLayer)
    const kind = index % 3 === 0 ? 'agent' : index % 3 === 1 ? 'approval' : 'human'
    definitionNodes.push({
      id: 'node-' + index,
      title: '节点 ' + (index + 1),
      kind,
      agent: kind === 'agent' ? 'codex' : null,
      dependsOn: layer === 0 ? [] : ['node-' + ((layer - 1) * perLayer)],
      goal: '压力夹具：验证 ' + scale + ' 个节点时的前端表现',
      context: '这不是真实工作。',
      acceptance: '界面仍然可用',
      priority: 5,
      links: [],
    })
    const state = index < scale - 3 ? 'done' : index === scale - 3 ? 'waiting' : 'pending'
    nodes.push({
      id: 'node-' + index,
      state,
      detail: state === 'done' ? '已完成' : state === 'waiting' ? '等待人工复核' : '尚未开始',
      attempt: state === 'done' ? 1 : 0,
      result: '', evidence: [], requestId: null, sessionId: null,
      allowed: state === 'waiting' ? ['complete', 'reject', 'retry'] : [],
    })
  }
  const events = []
  for (let index = 0; index < 120; index += 1) {
    const node = nodes[index % nodes.length]
    events.push({
      seq: index + 1,
      time: 1767225600000 + index * 60000,
      nodeId: node.id,
      label: '压力夹具事件 ' + (index + 1),
      state: node.state,
      attempt: node.attempt,
      agent: null,
      evidence: [],
    })
  }
  return { definitionNodes, nodes, events }
}

const workflowFlowFixture = (projectId, id) => {
  if (id !== 101) return null
  const scaled = workflowScale > 0 ? scaledWorkflowParts(workflowScale) : null
  const definition = {
    name: '通用交付',
    goal: '把交付物整理好，交给人工验收。',
    policy: { parallel: 2, maxAgentTurns: scaled ? 32 : 8, maxRetries: 1, ttlMinutes: 120, maxDepth: 4 },
    nodes: scaled ? scaled.definitionNodes : [
      { id: 'prepare', title: '整理交付物', kind: 'agent', agent: 'codex', dependsOn: [],
        goal: '整理本次交付的产物', context: '本次交付的上下文与约束', acceptance: '产物齐全且可读', priority: 5, links: [] },
      { id: 'review', title: '独立复核', kind: 'approval', agent: null, dependsOn: ['prepare'],
        goal: '复核交付物是否达标', context: '复核的范围与标准', acceptance: '复核意见明确', priority: 3, links: [] },
      { id: 'deliver', title: '验收交付物', kind: 'human', agent: null, dependsOn: ['review'],
        goal: '人工验收并回传结论', context: '验收清单', acceptance: '验收通过', priority: 1, links: [] },
    ],
  }
  const nodes = scaled ? scaled.nodes : [
    { id: 'prepare', state: 'done', detail: '产物已整理', attempt: 1, result: '已交付 3 个文件',
      evidence: ['产物清单'], requestId: null, sessionId: null, allowed: [] },
    { id: 'review', state: 'waiting', detail: '等待人工复核', attempt: 0, result: '',
      evidence: [], requestId: null, sessionId: null, allowed: ['complete', 'reject', 'retry'] },
    { id: 'deliver', state: 'pending', detail: '尚未开始', attempt: 0, result: '',
      evidence: [], requestId: null, sessionId: null, allowed: [] },
  ]
  const events = scaled ? scaled.events : [
    { seq: 1, time: 1767225600000, nodeId: null, label: '工作流已创建', state: 'draft', attempt: 0, agent: null, evidence: [] },
    { seq: 2, time: 1767225660000, nodeId: 'prepare', label: '开始整理交付物', state: 'running', attempt: 1, agent: 'codex', evidence: [] },
    { seq: 3, time: 1767225720000, nodeId: 'prepare', label: '交付物已整理', state: 'done', attempt: 1, agent: 'codex',
      evidence: ['产物清单'], result: '已交付 3 个文件' },
    { seq: 4, time: 1767225780000, nodeId: 'review', label: '等待人工复核', state: 'waiting', attempt: 0, agent: null, evidence: [] },
  ]
  return {
    id, projectId, revision: 3, name: '通用交付', state: 'active', updatedAt: 1767225780000,
    definition, nodes, events, usedAgentTurns: 1, expiresAt: 1767234180000,
    controls: ['pause', 'stop', 'delete'],
  }
}

// Dev-only: the host keeps the project it is on, as the database does.
// Without it a reload puts the workspace back on the first project and the
// shell cannot resolve a session of no project.
const HOST_PROJECT_KEY = 'libravion.harness.project'
const rememberedProject = (() => {
  const raw = new URLSearchParams(window.location.search).get('project')
  if (raw !== null) return Number(raw) || null
  try {
    const stored = localStorage.getItem(HOST_PROJECT_KEY)
    return stored === null ? 1 : Number(stored) || null
  } catch (error) {
    return 1
  }
})()

const workspace = {
  project: rememberedProject,
  projects: [
    // Dev-only: the filing evidence of a project. The real host reports
    // whether a project is archived and a revision that moves with it; the
    // interface refuses to archive a project whose evidence is missing.
    { id: 1, name: LONG_NAMES ? LONG_PROJECT_NAME : 'Libravion', archived: false, archiveRevision: 0 },
    { id: 2, name: 'Q1 个人研究笔记', archived: false, archiveRevision: 0 },
  ],
  session: 11,
  sessions: [
    { id: 11, name: LONG_NAMES ? LONG_SESSION_NAME : '梳理 Alpha.2 统一工作台边界' },
    { id: 12, name: LONG_NAMES ? '审阅接口契约设计：跨供应商协议差异与回退口径的第二稿复核' : '审阅接口契约设计' },
  ],
  resources: [{ id: 5, name: '设计规范', text: 'LIBRAVION-UX-001 交付规范' }],
  turns: [
    {
      id: 1,
      prompt: '帮我对比 Alpha.1 暴露的工程页面与 Alpha.2 P0 的最小闭环。',
      reply: '已按「默认工作台零工程术语、取证能力不断链」原则整理。',
      model: 'gpt-6.3-astra',
      requestedEffort: 'high',
      effectiveEffort: 'high',
      runtimeId: 'rt-harness-0001',
      requestId: 'req-harness-1',
      threadId: 'thread-harness-1',
      turnId: 'turn-harness-1',
      state: 'completed',
    },
  ],
}

const catalog = {
  runtimeId: 'rt-harness-0001',
  epoch: 3,
  models: [
    {
      id: 'gpt-6.3-astra',
      model: 'gpt-6.3-astra',
      displayName: 'gpt-6.3-astra',
      reasoningCapability: 'supported',
      supportedReasoningEfforts: [
        { value: 'low', description: '快速' },
        { value: 'high', description: '深入' },
      ],
      defaultReasoningEffort: 'high',
    },
    {
      id: 'gpt-5-codex',
      model: 'gpt-5-codex',
      displayName: 'gpt-5-codex',
      reasoningCapability: 'unsupported',
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
    },
  ],
}

const dshCatalog = {
  modelConfigId: 'model',
  effortConfigId: 'reasoning_effort',
  models: [
    { group: 'deepseek', groupName: 'DeepSeek', value: 'deepseek-r1', name: 'DeepSeek-R1' },
    { group: 'deepseek', groupName: 'DeepSeek', value: 'deepseek-v3', name: 'DeepSeek-V3' },
  ],
  efforts: [
    { value: 'medium', name: '中' },
    { value: 'high', name: '高' },
  ],
  currentModel: 'deepseek-r1',
  currentEffort: 'high',
}

let preview = {
  schema: 3,
  mode: 'persistent-preview',
  autoStartDone: true,
  closed: false,
  noProviderMode: false,
  providerStarts: { codex: 1, dsh: 1, antigravity: 0, agyUsage: 0 },
  productionAdmission: false,
  autoDispatch: false,
  strongIsolation: false,
  stopConfirmed: false,
  storeError: null,
  agents: {
    dsh: {
      label: 'DeepSeek Harness',
      connected: true,
      blocked: false,
      reason: null,
      runtime: 'rt-dsh-harness',
      transport: 'acp-stream',
      hello: {
        protocolVersion: 1,
        agentName: 'deepseek-harness',
        agentVersion: '0.3.0-rc.4',
        sessionList: true,
        sessionResume: true,
        sessionClose: true,
      },
      jobActive: 1,
      connecting: false,
      startAttempts: 1,
      lastError: null,
      safeToStart: true,
      autoReconnectUsed: false,
      manualDisconnect: false,
      next: 'dsh-turn-1',
      install: {
        available: true,
        detail: '已找到固定启动入口',
        probe: { state: 'ok', packageVersion: '0.3.0-rc.4', detail: '版本与证据一致' },
      },
      quota: { status: 'notRead', detail: '未读取', buckets: [] },
    },
    antigravity: {
      label: 'Antigravity',
      connected: false,
      blocked: true,
      reason: '隔离未证明，保持独立阻断',
      runtime: null,
      transport: null,
      hello: null,
      jobActive: 0,
      connecting: false,
      startAttempts: 0,
      lastError: null,
      safeToStart: false,
      autoReconnectUsed: false,
      manualDisconnect: false,
      next: null,
      install: {
        available: true,
        detail: '已找到固定启动入口',
        isolation: {
          safe: true,
          proven: false,
          blockedReason: AGY_BLOCK_REASON,
          geminiDir: 'workspace-v1/native-preview/antigravity/gemini',
          appDataDir: 'workspace-v1/native-preview/antigravity/appdata',
          globalHooksPresent: false,
          note: '官方隔离目录尚未实机证明',
        },
      },
      quota: { status: 'unknown', buckets: [] },
    },
  },
  sessions: [
    {
      id: 'dsh-session-1',
      agent: 'dsh',
      title: 'DeepSeek Harness 跨厂商对话协议对比',
      nativeSessionId: 'dsh-native-1',
      cwd: 'workspace-v1/native-preview/dsh',
      createdAt: 1766000000,
      model: 'deepseek-r1',
      effort: 'high',
      config: dshCatalog,
      open: true,
      present: true,
      locked: false,
      history: [
        {
          request: 'dsh-turn-0',
          prompt: '如果用户把思考强度切到不支持思考强度的模型，界面控件应该如何响应？',
          state: 'completed',
          outcome: {
            runtimeId: 'rt-dsh-harness',
            sessionId: 'dsh-session-1',
            requestId: 'dsh-turn-0',
            jsonRpcId: 1,
            text: '遵循「控件由真实能力决定」：当模型不声明思考强度支持时，选择器应直接隐藏，而不是置灰。',
            messageId: 'm-1',
            stopReason: 'end_turn',
            businessResult: 'text',
            usageUpdates: [],
            textChunks: 4,
            permissionRequested: false,
            stopConfirmed: true,
          },
          cancelRegistered: false,
          reconciled: false,
        },
      ],
    },
  ],
}

// Dev-only: a long session list for the engine-cost probe. The host reports
// the turns of the selected session only, so the extra list rows carry none.
if (PERF.sessions > 0) {
  for (let i = 0; i < PERF.sessions; i += 1) {
    workspace.sessions.push({ id: 1000 + i, name: '压测会话 ' + (i + 1) })
  }
}

// Dev-only: a long conversation for the engine-cost probe. Its turns belong to
// the selected session, the only session the host reports turns for.
//
// The answer is a few kilobytes, the length a real answer has. The
// conversation surface scans every answer for control markup on every render,
// so a short answer would hide the cost of a long conversation.
const LONG_ANSWER = '这是一段用于测量的较长回答内容，模拟真实会话中一条 KB 量级的回复。'.repeat(60)

if (PERF.turns > 0) {
  for (let t = 0; t < PERF.turns; t += 1) {
    workspace.turns.push({
      id: 200000 + t,
      prompt: '长对话提示 ' + (t + 1),
      reply: '长对话回复 ' + (t + 1) + ' ' + LONG_ANSWER,
      model: 'gpt-6.3-astra',
      requestedEffort: 'high',
      effectiveEffort: 'high',
      runtimeId: catalog.runtimeId,
      requestId: 'req-perf-turn-' + t,
      threadId: 'thread-harness-1',
      turnId: 'turn-harness-perf-turn-' + t,
      state: 'completed',
    })
  }
}

// Dev-only: an answer whose code block and table overflow their own box, so
// the keyboard behaviour of the reading surface can be measured (?code=1).
// Opt-in and inert by default, so the delivered visual matrix stays
// reproducible.
const WIDE_CONTENT = new URLSearchParams(window.location.search).get('code') === '1'

if (WIDE_CONTENT) {
  const cells = ['文件', '路径', '大小', '修改时间', '校验和', '状态', '备注']
  const longLine = 'const workspace = { root: "/Users/brantwayne/Desktop/Libravion", files: ['
    + Array.from({ length: 40 }, (_, index) => '"workspace/package-' + index + '.json"').join(', ')
    + '] }'
  const rows = Array.from({ length: 3 }, (_, row) => cells.map((cell, column) =>
    cell + ' ' + row + '-' + column + ' /Users/brantwayne/Desktop/Libravion/apps/desktop/src').join(' | '))
  workspace.turns.push({
    id: 190000,
    prompt: '这段代码和这张表都超出了它们的盒子',
    reply: [
      '下面是一段超出宽度的代码：',
      '',
      '```ts',
      longLine,
      '```',
      '',
      '下面是一张超出宽度的表：',
      '',
      '| ' + cells.join(' | ') + ' |',
      '| ' + cells.map(() => '---').join(' | ') + ' |',
      ...rows.map(row => '| ' + row + ' |'),
      '',
    ].join('\n'),
    model: 'gpt-6.3-astra',
    requestedEffort: 'high',
    effectiveEffort: 'high',
    runtimeId: catalog.runtimeId,
    requestId: 'req-harness-wide',
    threadId: 'thread-harness-1',
    turnId: 'turn-harness-wide',
    state: 'completed',
  })
}

// Dev-only: an answer that carries formulas, so the state of the formula
// rendering is visible in the evidence instead of assumed. Opt-in and inert
// by default, so the delivered visual matrix stays reproducible.
const MATH_CONTENT = new URLSearchParams(window.location.search).get('math') === '1'

// Dev-only: a turn that stays running, so the stop control and the cancel
// path are on screen. Opt-in and inert by default, so the delivered visual
// matrix stays reproducible.
const RUNNING_TURN = new URLSearchParams(window.location.search).get('running') === '1'

if (MATH_CONTENT) {
  workspace.turns.push({
    id: 190001,
    prompt: '把回归的闭式解写成公式',
    reply: [
      '最小二乘的闭式解是 $\\hat{\\beta} = (X^\\top X)^{-1} X^\\top y$，其中 $X$ 是设计矩阵。',
      '',
      '$$',
      '\\hat{\\beta} = (X^\\top X)^{-1} X^\\top y',
      '$$',
      '',
      '残差平方和记作 $\\sum_{i=1}^{n} (y_i - \\hat{y}_i)^2$。',
      '',
      '一条很长的公式，用来量它在窄窗口里会不会把会话记录撑破：',
      '',
      '$$',
      '\\hat{\\beta} = \\left( X^\\top X + \\lambda I \\right)^{-1} X^\\top y + \\sum_{j=1}^{m} \\gamma_j z_j - \\frac{1}{n} \\sum_{i=1}^{n} \\left( y_i - X_i^\\top \\hat{\\beta} \\right)^2',
      '$$',
    ].join('\n'),
    model: 'gpt-6.3-astra',
    requestedEffort: 'high',
    effectiveEffort: 'high',
    runtimeId: catalog.runtimeId,
    requestId: 'req-harness-math',
    threadId: 'thread-harness-1',
    turnId: 'turn-harness-math',
    state: 'completed',
  })

  workspace.turns.push({
    id: 190002,
    prompt: '把金额和公式放在一起看看',
    reply: [
      '本期成本 $12,000-$15,000，单价 $250。成本记作 $C = c + v$。',
      '',
      '金额不会被当成公式：$5-$10、US$100 与 $250 都按原样读。',
    ].join('\n'),
    model: 'gpt-6.3-astra',
    requestedEffort: 'high',
    effectiveEffort: 'high',
    runtimeId: catalog.runtimeId,
    requestId: 'req-harness-money',
    threadId: 'thread-harness-1',
    turnId: 'turn-harness-money',
    state: 'completed',
  })
}

// Dev-only: the lifecycle of a session in the harness — renamed, archived,
// moved, restored. The real host owns this state and reports it; the
// fixture answers with the same fields so the shell can be exercised.
const sessionLife = new Map()
// Dev-only: the GitHub read-only binding per project.
const githubBindings = new Map()
function lifeOf(id) {
  if (!sessionLife.has(id)) sessionLife.set(id, { archived: false, revision: 1, projectId: workspace.project })
  return sessionLife.get(id)
}
function refreshSessionDirectory() {
  workspace.sessionDirectory = workspace.sessions.map(row => {
    const life = lifeOf(row.id)
    return {
      id: row.id,
      name: row.name,
      projectId: life.projectId ?? workspace.project,
      archived: life.archived,
      lifecycleRevision: life.revision,
      turnCount: row.id === workspace.session ? workspace.turns.length : 0,
      needsReview: false,
      lifecycleBlocked: false,
    }
  })
}

// The host always reports the session directory
// (src-tauri/src/session_lifecycle.rs), and the shell reads it to decide
// which surface to open. Without it the harness never reaches a conversation.
if (VIEW === 'session') {
  // Dev-only: ?free=1 makes the host report no current session. The shell
  // then has to restore the conversation from its own hint, which is the
  // path a preview session takes.
  if (new URLSearchParams(window.location.search).get('free') === '1') workspace.session = null
  refreshSessionDirectory()
}

// Dev-only: the inventory of the local resource library. The real list comes
// from a native scan of the shared directory and the agent directories; the
// fixture answers with a small list so the page has something to read in
// development. The shapes are the ones the committed tests use, so the page
// is exercised with the same payload the unit tests check.
//
// Opt-in and inert by default, so the delivered visual matrix stays
// reproducible: without it the page keeps telling the truth, that the scan
// has not finished.
const RESOURCE_INVENTORY = new URLSearchParams(window.location.search).get('resources') === '1'
const resourceSkill = {
  id: '1'.repeat(64), revision: '2'.repeat(64), name: 'docs', kind: 'skill',
  source: 'shared', bytes: 100, modifiedAt: 1800000000,
}
resourceSkill.name = LONG_NAMES ? LONG_FILE_NAME : resourceSkill.name
const resourceMcp = {
  ...resourceSkill, id: '3'.repeat(64), name: 'mcp.json', source: 'cursor', kind: 'mcp',
  bytes: 240, modifiedAt: 1800003600,
}
const resourceServer = {
  id: '4'.repeat(64), name: 'notes', transport: 'command', disabled: null,
  tools: ['read_notes'], excludedTools: ['edit_notes'],
}
const resourceInventory = { items: [resourceSkill, resourceMcp], partial: false }

// Dev-only: a task relay card. The real cards come from a repository the
// native side reads; the fixture answers with the same envelope the
// committed panel test uses, so the card is read with the same payload the
// unit tests check.
//
// Opt-in and inert by default, so the delivered visual matrix stays
// reproducible: without it the card keeps telling the truth, that the
// relay record cannot be read.
const RELAY_RECORDS = new URLSearchParams(window.location.search).get('relay') === '1'
const relayTopic = {
  issue: 'https://github.com/example/demo/issues/42', title: '核对布局', inputSha: 'a'.repeat(40),
  goal: '检查菜单', criteria: '提供证据', limits: '离线', next: '核对宽度',
  issuer: 'alice', receiver: 'bob', ttlMinutes: 60,
}
const relayCard = { uid: 'c'.repeat(32), created: 1700000000000, topic: relayTopic, events: [] }
const relayInfo = {
  uid: relayCard.uid, revision: 1, title: relayTopic.title, issue: relayTopic.issue,
  updatedAt: 1700000000000, actor: 'bob', issuer: false, expired: false,
  status: {
    state: 'offered', receiver: 'bob', attempt: 1, until: 1700000000000 + 60 * 60_000,
    confirmed: false, uncertain: false, complete: false,
  },
}
const relayDigest = 'e'.repeat(64)
const relayPacket = JSON.stringify({ protocol: 'libravion.task.v1', card: relayCard, digest: relayDigest })
const relayPreview = {
  info: relayInfo, card: relayCard, digest: relayDigest, inspected: 1700000000000,
  review: 'f'.repeat(64), new: true,
}
const relayRecord = {
  info: relayInfo, card: relayCard, digest: relayDigest, version: '1'.repeat(64),
  allowed: ['claim'], first: 1, packet: relayPacket,
}
const relayList = { repository: 'example/demo', binding: 'd'.repeat(64), paused: false, items: [] }

function relayRequest(request) {
  if (request.op === 'list') return JSON.parse(JSON.stringify(relayList))
  if (request.op === 'inspect') return JSON.parse(JSON.stringify(relayPreview))
  if (request.op === 'import') return JSON.parse(JSON.stringify(relayRecord))
  if (request.op === 'read') return JSON.parse(JSON.stringify(relayRecord))
  if (request.op === 'change') return JSON.parse(JSON.stringify(relayRecord))
  if (request.op === 'export') return { digest: relayDigest, revision: 1, packet: relayPacket }
  throw '暂时无法处理接续卡，请刷新列表。'
}

const capabilities = {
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
}

// Dev-only: the host the harness claims to be. The product is macOS first, and
// the macOS admission gate has its own user copy, so the harness can be
// pointed at the macOS host (?host=mac).
const MAC_HOST = new URLSearchParams(window.location.search).get('host') === 'mac'
const CODEX_EXECUTABLE = MAC_HOST || /Macintosh|Mac OS X/.test(navigator.userAgent)
  ? '/usr/local/bin/codex'
  : 'C:\\Program Files\\Codex\\codex.exe'
const adapter = {
  executable: CODEX_EXECUTABLE,
  warning: null,
  blocked: false,
  ...(MAC_HOST ? { macHost: true } : {}),
}

// Dev-only: the state in which the environment admits no Agent at all
// (?agents=blocked). Codex loses its chat admission and the preview agents
// report no runtime, so the home surface shows the connect guide. That is
// the first answer of a fresh install, and it has to be auditable too.
if (AGENTS_BLOCKED) {
  capabilities.profiles = capabilities.profiles.map(entry =>
    entry.profile === 'chatOnly' ? { ...entry, available: false } : entry)
  preview.agents.dsh.connected = false
  preview.agents.dsh.blocked = true
  preview.agents.dsh.safeToStart = false
  preview.agents.dsh.sendBlockedReason = '尚未在本机确认 DeepSeek Harness 的运行时。'
  preview.agents.antigravity.connected = false
  preview.agents.antigravity.blocked = true
  preview.agents.antigravity.safeToStart = false
}

function applyEdit(edit) {
  if (!edit) return
  if (edit.kind === 'select') {
    workspace.project = edit.project ?? null
    workspace.session = edit.session ?? null
    workspace.sessions = workspace.sessions.filter(item => item.id !== 999)
    try { localStorage.setItem(HOST_PROJECT_KEY, String(workspace.project ?? '')) } catch (error) { /* the host keeps it in memory */ }
  }
  if (edit.kind === 'session') {
    turnId += 1
    const id = 20 + turnId
    workspace.sessions.unshift({ id, name: edit.name })
    workspace.project = edit.project ?? null
    workspace.session = id
    try { localStorage.setItem(HOST_PROJECT_KEY, String(workspace.project ?? '')) } catch (error) { /* the host keeps it in memory */ }
  }
  if (edit.kind === 'projectArchive') {
    const project = workspace.projects.find(item => item.id === Number(edit.id))
    if (!project) throw '未找到该项目。'
    if (project.name !== edit.expectedName) throw '项目已变化，请重新打开后再试。'
    if (project.archiveRevision !== edit.expectedRevision) throw '项目已变化，请重新打开后再试。'
    project.archived = edit.archived === true
    project.archiveRevision = edit.expectedRevision + 1
  }
  if (edit.kind === 'renameSession') {
    const id = Number(edit.id)
    const row = workspace.sessions.find(item => item.id === id)
    if (!row) throw '未找到该会话。'
    const life = lifeOf(id)
    const expected = edit.expected || {}
    if (typeof expected.revision === 'number' && life.revision !== expected.revision) {
      throw '会话已变化，请重新打开后再试。'
    }
    row.name = edit.name
    life.revision += 1
    refreshSessionDirectory()
  }
  if (edit.kind === 'sessionLifecycle') {
    const id = Number(edit.id)
    const row = workspace.sessions.find(item => item.id === id)
    if (!row) throw '未找到该会话。'
    const life = lifeOf(id)
    if (typeof edit.expectedRevision === 'number' && life.revision !== edit.expectedRevision) {
      throw '会话已变化，请重新打开后再试。'
    }
    if (edit.action === 'archive') life.archived = true
    else if (edit.action === 'restore') life.archived = false
    else if (edit.action === 'move') life.projectId = edit.projectId ?? null
    life.revision += 1
    refreshSessionDirectory()
  }
  if (edit.kind === 'note') {
    turnId += 1
    workspace.turns.push({
      id: turnId,
      prompt: edit.text,
      reply: null,
      model: null,
      requestedEffort: null,
      effectiveEffort: null,
      runtimeId: null,
      requestId: null,
      threadId: null,
      turnId: null,
      state: 'note',
    })
  }
}

function runtimeEvent(kind, data, sessionId, requestId, turnId) {
  seq += 1
  return {
    version: 1,
    runtimeId: catalog.runtimeId,
    seq,
    kind,
    sessionId: sessionId ?? null,
    requestId: requestId ?? null,
    threadId: 'thread-harness-1',
    // The events of one turn carry one turn id. A turn that is bound to
    // something else cannot be stopped: the binding and the running turn
    // would name two different turns.
    turnId: turnId ?? ('turn-harness-' + seq),
    data: data ?? null,
  }
}

window.__harness = {
  failNewSession: false,
  // The packet a person would receive from another agent. The checks read it
  // from here, so there is one copy of it.
  relayPacket() {
    return RELAY_RECORDS ? relayPacket : ''
  },
  transport() {
    return { providerTransport: PROVIDER_TRANSPORT, connected: !!lastChannel }
  },
  markRunning() {
    if (lastChannel) {
      deliver(lastChannel, runtimeEvent('turn.started', { text: '原生轮次已开始' }, 11, 'req-harness-running'))
    }
    const session = preview.sessions.find(item => item.agent === 'dsh')
    if (session) {
      session.history.push({
        request: 'dsh-turn-running',
        prompt: '正在生成回复…',
        state: 'pending',
        outcome: null,
        cancelRegistered: false,
        reconciled: false,
      })
    }
    return 'running'
  },
  markUnconfirmed() {
    if (workspace.turns.length > 0) {
      workspace.turns[0].state = 'unknown'
    }
    return 'unconfirmed'
  },
  exitProcess(code) {
    if (!lastChannel) return 'no-channel'
    deliver(
      lastChannel,
      runtimeEvent('process.exit', { code: code, pid: 4321, forced: false, treeConfirmed: true, reason: 'exit' }),
    )
    deliver(lastChannel, runtimeEvent('runtime.closing', { reason: 'exit' }))
    deliver(lastChannel, runtimeEvent('runtime.disconnected', { reason: 'exit' }))
    return 'sent'
  },
}

window.__TAURI_INTERNALS__ = {
  transformCallback(callback) {
    callbackId += 1
    callbacks.set(callbackId, callback)
    return callbackId
  },
  unregisterCallback(id) {
    callbacks.delete(id)
  },
  convertFileSrc(path) {
    return path
  },
  async invoke(cmd, args) {
    let options = args || {}
    if (PROVIDER_TRANSPORT && (cmd === 'provider_request' || cmd === 'provider_stream')) {
      const mapped = providerCommand(cmd, options)
      if (mapped) {
        cmd = mapped.cmd
        options = mapped.options
      }
    }
    if (cmd === 'workspace') {
      applyEdit(options.edit)
      return JSON.parse(JSON.stringify(workspace))
    }
    if (cmd === 'harness_capabilities') return capabilities
    if (cmd === 'workflow_request') {
      const request = options.request || {}
      const projectId = Number(options.projectId)
      if (request.op === 'relay') {
        if (!RELAY_RECORDS) throw '暂时无法读取接续卡，请刷新列表。'
        return relayRequest(request.request || {})
      }
      if (request.op === 'list') return JSON.parse(JSON.stringify(workflowFixtures(projectId)))
      if (request.op === 'read') {
        const flow = workflowFlowFixture(projectId, Number(request.id))
        if (flow) return JSON.parse(JSON.stringify(flow))
      }
      // The harness has no workflow engine. The answers are the short
      // messages the panel shows, not a transport error.
      if (request.op === 'propose') throw '暂时无法生成建议，可直接手动创建。'
      throw '暂时无法读取工作流，请刷新列表。'
    }
    if (cmd === 'adapter') return adapter
    // Dev-only: the GitHub read-only binding of a project. The real host
    // keeps it and reads through the machine's GitHub CLI; the harness keeps
    // the binding and has neither the CLI nor the network, so a read has to
    // fail honestly instead of inventing a list.
    if (cmd === 'read_project_github_mcp') {
      const binding = githubBindings.get(Number(options.projectId))
      return binding ? { ...binding } : null
    }
    if (cmd === 'set_project_github_repository') {
      const projectId = Number(options.projectId)
      const repository = String(options.repository || '').trim().toLowerCase()
      const binding = { projectId, repository, readOnlyEnabled: false, updatedAtMs: 1700000000000 }
      githubBindings.set(projectId, binding)
      return { ...binding }
    }
    if (cmd === 'set_project_github_mcp_enabled') {
      const projectId = Number(options.projectId)
      const current = githubBindings.get(projectId)
      if (!current) throw 'not_bound'
      const binding = {
        ...current, readOnlyEnabled: options.enabled === true, updatedAtMs: current.updatedAtMs + 1,
      }
      githubBindings.set(projectId, binding)
      return { ...binding }
    }
    if (cmd === 'github_mcp_call') {
      // No GitHub CLI and no network here. The card has to say so.
      throw 'github_auth_unavailable'
    }
    if (cmd === 'local_resources_snapshot') {
      if (!RESOURCE_INVENTORY) throw '本机扫描尚未完成。'
      return JSON.parse(JSON.stringify(resourceInventory))
    }
    if (cmd === 'reveal_local_resource') {
      if (!RESOURCE_INVENTORY) return false
      return true
    }
    if (cmd === 'local_resource_request') {
      const request = options.request || {}
      if (!RESOURCE_INVENTORY) throw '本机扫描尚未完成。'
      if (request.op === 'preview') {
        if (request.id === resourceSkill.id) {
          return {
            id: resourceSkill.id, revision: resourceSkill.revision, kind: 'skill',
            name: 'writing', description: '整理需求，编写评审文档。',
          }
        }
        if (request.id === resourceMcp.id) {
          return {
            id: resourceMcp.id, revision: resourceMcp.revision, kind: 'mcp', partial: false,
            servers: [resourceServer, {
              ...resourceServer, id: '5'.repeat(64), transport: 'endpoint', name: 'inactive', disabled: true,
            }],
          }
        }
        return null
      }
      if (request.op === 'list') return { projectId: Number(request.projectId), items: [] }
      return null
    }
    if (cmd === 'gui_test_mode') return { noProvider: false }
    if (cmd === 'connect') {
      lastChannel = options.events
      deliver(options.events, runtimeEvent('account.checked', { text: '已核验登录' }))
      deliver(options.events, runtimeEvent('models.checked', { text: '已核验模型' }))
      return JSON.parse(JSON.stringify(catalog))
    }
    if (cmd === 'disconnect') return null
    if (cmd === 'cancel_turn') return null
    if (cmd === 'reconcile') return null
    if (cmd === 'send_text') {
      // Dev-only: ?running=1 leaves the turn running. The reply never settles,
      // so the stop control is on screen and the cancel path can be read the
      // way a person reads it. Opt-in and inert by default, so the delivered
      // visual matrix stays reproducible.
      //
      // The runtime pushes its events on the connected channel, not on the
      // command that asked for the turn: that is how the shell learns that a
      // turn is running at all. The events of one turn carry one turn id, or
      // the binding and the running turn would name two different turns.
      if (RUNNING_TURN) {
        const channel = options.events || lastChannel
        const runningTurnId = 'turn-harness-running'
        deliver(channel, runtimeEvent('turn.started', { text: '原生轮次已开始' }, options.session, options.requestId, runningTurnId))
        deliver(channel, runtimeEvent('text.delta', { text: '这是 Alpha.2 统一工作台返回的示例回复。' }, options.session, options.requestId, runningTurnId))
        return new Promise(() => {})
      }
      deliver(options.events, runtimeEvent('turn.started', { text: '原生轮次已开始' }, options.session, options.requestId))
      deliver(options.events, runtimeEvent('text.delta', { text: '这是 Alpha.2 统一工作台返回的示例回复。' }, options.session, options.requestId))
      deliver(options.events, runtimeEvent('turn.terminated', { text: '原生轮次已终结' }, options.session, options.requestId))
      turnId += 1
      workspace.turns.push({
        id: turnId,
        prompt: options.prompt,
        reply: '这是 Alpha.2 统一工作台返回的示例回复。',
        model: options.model,
        requestedEffort: options.effort,
        effectiveEffort: options.effort,
        runtimeId: catalog.runtimeId,
        requestId: options.requestId,
        threadId: 'thread-harness-1',
        turnId: 'turn-harness-' + seq,
        state: 'completed',
      })
      return null
    }
    if (cmd === 'native_preview_request') {
      const request = options.request || {}
      if (request.op === 'status' || request.op === 'autoStart') {
        return JSON.parse(JSON.stringify(preview))
      }
      if (request.op === 'send') {
        // The turn stays open so the running state, the stop control and the
        // cancel path can be observed.
        await new Promise(resolve => setTimeout(resolve, 4000))
        const session = preview.sessions.find(item => item.id === request.id)
        let sequence = 0
        const push = kind => {
          sequence += 1
          deliver(options.events, {
            agent: 'dsh',
            runtime: 'rt-dsh-harness',
            transport: 'acp-stream',
            session: request.id,
            nativeSession: 'dsh-native-1',
            request: request.request,
            sequence,
            kind,
            payload: kind === 'delta' ? '这是 DeepSeek Harness 在统一工作台中的示例回复。' : null,
            message: null,
          })
        }
        push('registered')
        push('delta')
        push('committed')
        if (session) {
          session.history.push({
            request: request.request,
            prompt: request.text,
            state: 'completed',
            outcome: {
              runtimeId: 'rt-dsh-harness',
              sessionId: request.id,
              requestId: request.request,
              jsonRpcId: sequence,
              text: '这是 DeepSeek Harness 在统一工作台中的示例回复。',
              messageId: 'm-' + sequence,
              stopReason: 'end_turn',
              businessResult: 'text',
              usageUpdates: [],
              textChunks: 2,
              permissionRequested: false,
              stopConfirmed: true,
            },
            cancelRegistered: false,
            reconciled: false,
          })
        }
        return JSON.parse(JSON.stringify(preview))
      }
      if (request.op === 'select') {
        const session = preview.sessions.find(item => item.id === request.id)
        if (session && session.config) {
          if (request.key === session.config.modelConfigId) session.config.currentModel = request.value
          if (request.key === session.config.effortConfigId) session.config.currentEffort = request.value
          session.model = session.config.currentModel
          session.effort = session.config.currentEffort
        }
        return JSON.parse(JSON.stringify(preview))
      }
      if (request.op === 'new') {
        if (window.__harness.failNewSession) {
          throw new Error('harness: 新建会话被宿主拒绝')
        }
        const created = {
          id: 'dsh-session-' + (preview.sessions.length + 1),
          agent: 'dsh',
          title: '新的 DeepSeek Harness 会话',
          nativeSessionId: 'dsh-native-' + (preview.sessions.length + 1),
          cwd: 'workspace-v1/native-preview/dsh',
          createdAt: 1766100000,
          model: 'deepseek-r1',
          effort: 'high',
          config: dshCatalog,
          open: true,
          present: true,
          locked: false,
          history: [],
        }
        preview.sessions.push(created)
        return JSON.parse(JSON.stringify(preview))
      }
      if (request.op === 'cancel') return JSON.parse(JSON.stringify(preview))
      if (request.op === 'quota') return JSON.parse(JSON.stringify(preview))
      return JSON.parse(JSON.stringify(preview))
    }
    if (cmd === 'dsh_native_status') {
      return {
        probe: {
          cliPath: null,
          executablePath: null,
          packageVersion: '0.3.0-rc.4',
          evidenceVersion: '0.3.0-rc.4',
          versionMatchesEvidence: true,
          installed: true,
          readMethod: 'package.json',
          state: 'ok',
          detail: '本机 DeepSeek Harness 版本与证据一致',
        },
        evidenceVersion: '0.3.0-rc.4',
        liveAdmitted: false,
        liveBlockedReason: 'live 发送未在本轮授权范围',
        adapterCapabilities: {},
        fixtureCatalog: {
          modelConfigId: null,
          effortConfigId: null,
          models: [],
          efforts: [],
          currentModel: null,
          currentEffort: null,
        },
        fixtureOnly: true,
      }
    }
    if (cmd === 'dsh_native_snapshot') {
      return {
        schema: 2,
        sessions: [],
        fixtureCatalog: {
          modelConfigId: null,
          effortConfigId: null,
          models: [],
          efforts: [],
          currentModel: null,
          currentEffort: null,
        },
        productionLiveAdmitted: false,
        fixtureAvailable: true,
        unavailableReason: null,
      }
    }
    if (cmd === 'updater_status') {
      return {
        schemaVersion: 9,
        currentVersion: '0.2.0-preview.4',
        currentCommit: 'offline-harness',
        channel: 'stable',
        signingConfigured: false,
        rollback: { available: false, targetVersion: null },
        lastOutcome: null,
        updating: false,
        warning: '离线验证模式：仅展示更新界面布局，不连接网络或安装更新。',
        activeTasks: [],
      }
    }
    if (cmd === 'continuity') throw new Error('harness: continuity 未接入')
    if (cmd === 'scheduler') throw new Error('harness: scheduler 未接入')
    throw new Error('harness: 未实现的命令 ' + cmd)
  },
}
