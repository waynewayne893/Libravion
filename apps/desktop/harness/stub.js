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

const AGY_BLOCK_REASON =
  'Antigravity 的独立目录隔离尚未通过实机验证（无法确保外部扩展不被加载），系统已保持独立阻断且不可跳过。不影响 Codex 与 DeepSeek Harness 正常使用。'

let seq = 0
let turnId = 100
let lastChannel = null

const workspace = {
  project: 1,
  projects: [
    { id: 1, name: 'Libravion' },
    { id: 2, name: 'Q1 个人研究笔记' },
  ],
  session: 11,
  sessions: [
    { id: 11, name: '梳理 Alpha.2 统一工作台边界' },
    { id: 12, name: '审阅接口契约设计' },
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

const adapter = { executable: 'C:\\Program Files\\Codex\\codex.exe', warning: null, blocked: false }

function applyEdit(edit) {
  if (!edit) return
  if (edit.kind === 'select') {
    workspace.project = edit.project ?? null
    workspace.session = edit.session ?? null
    workspace.sessions = workspace.sessions.filter(item => item.id !== 999)
  }
  if (edit.kind === 'session') {
    turnId += 1
    const id = 20 + turnId
    workspace.sessions.unshift({ id, name: edit.name })
    workspace.project = edit.project ?? null
    workspace.session = id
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

function runtimeEvent(kind, data, sessionId, requestId) {
  seq += 1
  return {
    version: 1,
    runtimeId: catalog.runtimeId,
    seq,
    kind,
    sessionId: sessionId ?? null,
    requestId: requestId ?? null,
    threadId: 'thread-harness-1',
    turnId: 'turn-harness-' + seq,
    data: data ?? null,
  }
}

window.__harness = {
  failNewSession: false,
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
    const options = args || {}
    if (cmd === 'workspace') {
      applyEdit(options.edit)
      return JSON.parse(JSON.stringify(workspace))
    }
    if (cmd === 'harness_capabilities') return capabilities
    if (cmd === 'adapter') return adapter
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
