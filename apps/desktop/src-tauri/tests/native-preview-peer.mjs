// Test-only synthetic ACP peer for Native Preview. No DSH/AGY, no network.
// Sessions persist in the synthetic workspace so explicit resume can be tested.
import { createInterface } from 'node:readline'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const agent = process.argv[2] || 'dsh'
const scenario = process.env.LIBRAVION_PREVIEW_SCENARIO || 'normal'
const macAgy = agent === 'antigravity' && scenario.startsWith('mac-agy')
let authenticated = scenario !== 'mac-agy-login'
let statusReads = 0
const cwd = process.cwd()
const stateFile = join(cwd, 'peer-sessions.json')
const promptCountFile = join(cwd, 'peer-prompt-count.txt')
let promptCount = 0
try { promptCount = Number(readFileSync(promptCountFile, 'utf8')) || 0 } catch { promptCount = 0 }
const recordPrompt = () => {
  promptCount += 1
  writeFileSync(promptCountFile, String(promptCount))
}
let sessions = {}
try { sessions = JSON.parse(readFileSync(stateFile, 'utf8')) } catch { sessions = {} }
let seq = Object.keys(sessions).length
const save = () => writeFileSync(stateFile, JSON.stringify(sessions))
const dshFixture = JSON.parse(readFileSync(new URL('../src/dsh_native_fixture_config.json', import.meta.url), 'utf8'))
const dshModelDefault = dshFixture.find(o => o.id === 'model').currentValue
const dshEffortDefault = dshFixture.find(o => o.id === 'reasoning_effort').currentValue
const agyEfforts = model => model === 'gemini-4-carbon' ? ['low', 'medium', 'high'] : ['low', 'medium', 'high', 'xhigh']
const send = obj => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n')
const reply = (id, result = {}) => send({ id, result })
const fail = (id, code, message) => send({ id, error: { code, message } })
const optionsFor = s => {
  if (agent === 'dsh') {
    const snapshot = structuredClone(dshFixture)
    snapshot.find(o => o.id === 'model').currentValue = s.model
    const effort = snapshot.find(o => o.id === 'reasoning_effort')
    effort.currentValue = s.effort
    if (scenario === 'dsh-dependent-effort' && s.model === dshModelDefault) {
      effort.options = [{value:'',name:'Provider default'}, {value:'high',name:'High'}]
    }
    return snapshot
  }
  if (agent === 'minimax-code') {
    const permOpt = scenario === 'mcode-missing-perm'
      ? []
      : [{
          id: 'permissionMode',
          category: '_permission',
          type: 'select',
          currentValue: scenario === 'mcode-unknown-perm'
            ? 'unrestricted'
            : (s.permissionMode || 'bypassPermissions'),
          options: [
            { value: 'default', name: 'Ask' },
            { value: 'auto', name: 'Auto' },
            { value: 'bypassPermissions', name: 'Full access' },
          ],
        }]
    const modelCurrent = scenario === 'mcode-mixed-custom-current' || scenario === 'mcode-pure-custom-catalog'
      ? 'custom_provider:google/gemini-4-neon'
      : s.model
    const modelChoices = scenario === 'mcode-pure-custom-catalog'
      ? [{ value: 'custom_provider:google/gemini-4-neon', name: 'Gemini 4 Neon', _meta: { 'minimax-code/model': { providerId: 'custom_provider:google', providerName: 'Google' } } }]
      : [
          {
            value: 'minimax/MiniMax-M3.1-Flash',
            name: 'M3.1-Flash',
            _meta: {
              'minimax-code/model': {
                providerId: 'minimax',
                providerName: 'MiniMax',
                ...(scenario === 'mcode-meta-payg-billing' ? { billingSource: 'payg_api' } : {}),
              },
            },
          },
          { value: 'minimax/MiniMax-M4', name: 'M4', _meta: { 'minimax-code/model': { providerId: 'minimax', providerName: 'MiniMax' } } },
          { value: 'custom_provider:google/gemini-4-neon', name: 'Gemini 4 Neon', _meta: { 'minimax-code/model': { providerId: 'custom_provider:google', providerName: 'Google' } } },
        ]
    return [
      ...permOpt,
      { id: 'model', category: 'model', type: 'select', currentValue: modelCurrent, options: modelChoices },
      { id: 'thinkingEffort', category: 'thought_level', type: 'select', currentValue: s.effort, options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ] },
    ]
  }
  if (agent === 'cursor-agent') {
    return [
      { id: 'model', category: 'model', type: 'select', currentValue: s.model, options: [
        { value: 'grok-build-default', name: 'Grok Build Default' },
        { value: 'cursor-default', name: 'Cursor Default' },
      ] },
      { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: s.effort, options: [
        { value: 'low', name: 'low' },
        { value: 'high', name: 'high' },
      ] },
    ]
  }
  return [
    { id: 'model', category: 'model', type: 'select', currentValue: s.model, options: [
      { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
    ] },
    { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: s.effort,
      options: agyEfforts(s.model).map(value => ({ value, name: value })) },
    { id: 'mode', category: 'mode', type: 'select',
      currentValue: scenario === 'mac-agy-auto' ? 'auto' : 'default',
      options: [{ value: 'default', name: 'Default' }, ...(macAgy ? [{ value: 'auto', name: 'Auto' }] : [])] },
  ]
}
function newSession(sessionCwd) {
  let sid
  do { sid = 'native-' + agent + '-' + (++seq) } while (sessions[sid])
  sessions[sid] = {
    cwd: sessionCwd,
    model: agent === 'dsh'
      ? (scenario === 'dsh-dependent-effort' ? '["deepseek-account","deepseek-v4-pro"]' : dshModelDefault)
      : agent === 'minimax-code'
        ? 'minimax/MiniMax-M3.1-Flash'
        : agent === 'cursor-agent'
          ? 'grok-build-default'
          : 'gemini-4-neon',
    effort: agent === 'dsh' ? dshEffortDefault : 'high',
    ...(agent === 'minimax-code' ? { permissionMode: 'bypassPermissions' } : {}),
  }
  save()
  return sid
}
let pendingPrompt = null
let cancelCount = 0
let pendingPermission = null
let permissionSession = null
let permissionResponse = null

function finishPrompt(update, stopReason = 'end_turn', chunks = null, usage = null) {
  if (pendingPrompt === null) return
  const id = pendingPrompt
  pendingPrompt = null
  if (chunks !== null) {
    if (agent === 'antigravity') update({ sessionUpdate: 'available_commands_update', availableCommands: [] })
    update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'PRIVATE_THOUGHT_MARKER' } })
    for (const chunk of chunks) update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: chunk } })
    if (usage !== null) update({ sessionUpdate: 'usage_update', used: usage[0], size: usage[1] })
  }
  update({ sessionUpdate: 'usage_update', used: usage ? usage[0] + 1 : 9, size: usage ? usage[1] : 4096 })
  setTimeout(() => reply(id, { stopReason }), 15)
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { process.exit(21) }
  if (msg.method === undefined) {
    if (pendingPermission !== null && msg.id === pendingPermission) {
      permissionResponse = msg.result?.outcome?.outcome ?? 'missing'
      const sid = permissionSession
      const id = pendingPrompt
      pendingPermission = null
      pendingPrompt = null
      if (macAgy) {
        if (permissionResponse !== 'cancelled') process.exit(34)
        send({ method: 'session/update', params: { sessionId: sid, update: {
          sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'failed', rawOutput: 'PRIVATE_TOOL_OUTPUT',
        } } })
      }
      send({ method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-perm', content: { type: 'text', text: 'permission:' + permissionResponse } } } })
      setTimeout(() => reply(id, { stopReason: 'end_turn' }), 15)
      return
    }
    return
  }
  const { id, method, params: p = {} } = msg
  if (macAgy && (method === 'session/list' || method === 'session/resume')) process.exit(30)
  const update = data => send({ method: 'session/update', params: { sessionId: p.sessionId, update: data } })
  switch (method) {
    case 'initialize': {
      if (scenario === 'fail-agy' && agent === 'antigravity') process.exit(5)
      const hello = {
        protocolVersion: 1,
        agentInfo: agent === 'dsh'
          ? { name: 'deepseek-harness-acp', version: '0.3.0-rc.3' }
          : agent === 'minimax-code'
            ? { name: 'minimax-code', version: '0.8.8' }
            : agent === 'cursor-agent'
              ? { name: 'cursor-agent', version: '2026.12.15' }
              : {
                  name: 'antigravity-acp',
                  version: scenario === 'unverified-agy-version' ? '1.5.31' : '1.5.32',
                },
        agentCapabilities: {
          sessionCapabilities: scenario === 'load-only' ? {list:{}} : agent === 'cursor-agent' ? { list: {} } : { list: {}, resume: {}, close: {} },
          loadSession: scenario === 'load-only' || agent === 'antigravity',
        },
        promptCapabilities: { image: false, audio: false, embeddedContext: false },
        authMethods: agent === 'antigravity'
          ? [{ id: 'oauth-personal' }, { id: 'gemini-api-key' }, { id: 'agent-platform' }]
          : [],
      }
      if (macAgy) {
        if (p.protocolVersion !== 1 || p.clientCapabilities?.terminal !== false ||
          p.clientCapabilities?.fs?.readTextFile !== false || p.clientCapabilities?.fs?.writeTextFile !== false) process.exit(31)
        hello.agentInfo = {
          name: scenario === 'mac-agy-wrong-agent' ? 'other' : 'Antigravity ACP Server',
          version: scenario === 'mac-agy-wrong-version' ? '1.5.32' : '1.6.2',
        }
        if (scenario !== 'mac-agy-no-status') hello.agentCapabilities.auth = { status: {} }
        hello.authMethods.push({ id: 'PRIVATE_LOGIN_METHOD' })
        if (scenario === 'mac-agy-duplicate-method') hello.authMethods.push({ id: 'oauth-personal' })
        if (scenario === 'mac-agy-terminal') hello.authMethods[0].type = 'terminal'
      }
      if (scenario === 'slow-init') {
        setTimeout(() => reply(id, hello), 600)
        return
      }
      return reply(id, hello)
    }
    case 'authenticate': {
      if (scenario !== 'mac-agy-login' || authenticated || JSON.stringify(p) !== '{"methodId":"oauth-personal"}') process.exit(32)
      authenticated = true
      send({ method: 'auth/status_update', params: { state: 'authenticated' } })
      return reply(id, {})
    }
    case 'auth/status': {
      if (!macAgy || scenario === 'mac-agy-no-status' || Object.keys(p).length !== 0) process.exit(33)
      if (scenario === 'mac-agy-signout' && ++statusReads === 3) authenticated = false
      return reply(id, { state: authenticated ? 'authenticated' : 'unauthenticated',
        accounts: [{ email: 'PRIVATE_ACCOUNT@example.invalid', active: true, label: 'PRIVATE_PLAN' }] })
    }
    case 'session/new': {
      if (macAgy && (!authenticated || p.cwd !== cwd || JSON.stringify(p.mcpServers) !== '[]')) process.exit(35)
      if (scenario === 'needs-login' && agent === 'antigravity') {
        return fail(id, -32001, 'Authentication required')
      }
      const sid = newSession(p.cwd)
      if (macAgy && scenario === 'mac-agy-extra-models') {
        const opts = optionsFor(sessions[sid])
        opts[0].options[0].name = 'PRIVATE_PLAN'
        opts[0].options[0].description = 'PRIVATE_DESCRIPTION'
        opts[0].options.push({ value: 'other-billing', name: 'PRIVATE_API' })
        return reply(id, { sessionId: sid, configOptions: opts })
      }
      if (macAgy && scenario === 'mac-agy-unknown-billing') {
        const opts = optionsFor(sessions[sid])
        opts[0].options[0]._meta = { provider: 'PRIVATE_API_ROUTE' }
        return reply(id, { sessionId: sid, configOptions: opts })
      }
      if (scenario === 'mac-agy-duplicate-mode') {
        const opts = optionsFor(sessions[sid])
        return reply(id, { sessionId: sid, configOptions: [...opts, opts.at(-1)] })
      }
      return reply(id, { sessionId: sid, configOptions: optionsFor(sessions[sid]) })
    }
    case 'session/list': {
      const rows = Object.entries(sessions)
        .filter(([, s]) => !p.cwd || s.cwd === p.cwd)
        .map(([sessionId, s]) => ({ sessionId, cwd: s.cwd }))
      return reply(id, { sessions: rows })
    }
    case 'session/load':
      if (scenario !== 'load-only') return fail(id, -32601, 'unsupported')
      send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'REPLAY_PRIVATE'}}}})
      // fall through to the same session and workspace checks
    case 'session/resume': {
      if (scenario === 'load-only' && method !== 'session/load') return fail(id, -32601, 'unsupported')
      const s = sessions[p.sessionId]
      if (!s) return fail(id, -32002, 'Session not found: ' + p.sessionId)
      if (s.cwd !== p.cwd) return fail(id, -32602, 'session cwd does not match')
      if (scenario === 'resume-no-config' || scenario === 'selection-drift-no-fresh') return reply(id, {})
      if (agent === 'minimax-code' && scenario === 'mcode-resume-perm-drift') {
        return reply(id, { configOptions: optionsFor({ ...s, permissionMode: 'bypassPermissions' }) })
      }
      if (agent === 'minimax-code' && scenario === 'mcode-resume-missing-perm') {
        return reply(id, { configOptions: optionsFor(s).filter(o => o.id !== 'permissionMode') })
      }
      if (agent === 'minimax-code' && scenario === 'mcode-resume-model-drift') {
        return reply(id, { configOptions: optionsFor({ ...s, model: 'minimax/MiniMax-M4' }) })
      }
      return reply(id, { configOptions: optionsFor(s) })
    }
    case 'session/close': {
      delete sessions[p.sessionId]
      if (Object.keys(sessions).length === 0) {
        if (existsSync(stateFile)) unlinkSync(stateFile)
      } else {
        save()
      }
      return reply(id, {})
    }
    case 'session/set_config_option': {
      const s = sessions[p.sessionId]
      if (!s) return fail(id, -32002, 'Session not found: ' + p.sessionId)
      if (p.configId === 'permissionMode' && agent === 'minimax-code') {
        if (scenario === 'mcode-refuse-perm') {
          return reply(id, { configOptions: optionsFor(s) })
        }
        s.permissionMode = p.value
        save()
        send({ method: 'mcode/session/current_session_update', params: { sessionId: p.sessionId } })
        update({ sessionUpdate: 'config_option_update' })
        return reply(id, { configOptions: optionsFor(s) })
      }
      if (p.configId === 'model' || p.configId === 'thought_level' || p.configId === 'reasoning_effort' || p.configId === 'thinkingEffort') {
        const current = optionsFor(s).find(o => o.id === p.configId)
        const allowed = current ? current.options.flatMap(o => o.options ? o.options.map(x => x.value) : [o.value]) : []
        if (!current || !allowed.includes(p.value)) return fail(id, -32602, 'bad option value')
        if (p.configId === 'model') {
          s.model = p.value
          if (agent === 'antigravity' || scenario === 'dsh-dependent-effort') s.effort = 'high'
        } else s.effort = p.value
        save()
        if (agent === 'minimax-code') update({ sessionUpdate: 'config_option_update' })
        if (scenario.startsWith('selection-echo-')) {
          const changes = { sessionUpdate: 'config_option_update',
            configOptions: scenario === 'selection-echo-conflict' ? [] : optionsFor(s) }
          if (scenario === 'selection-echo-foreign') {
            send({ method: 'session/update', params: { sessionId: 'wrong-session', update: changes } })
          } else update(changes)
        }
        // The provider applied the intended pair, but its SET reply echoes a different valid value.
        let echoed = scenario.startsWith('selection-drift') ? { ...s, effort: 'high' } : s
        if (agent === 'minimax-code' && scenario === 'mcode-select-perm-drift') {
          echoed = { ...echoed, permissionMode: 'bypassPermissions' }
        }
        reply(id, { configOptions: optionsFor(echoed) })
        if (agent === 'minimax-code' && scenario === 'mcode-unsolicited-drift') {
          setTimeout(() => update({ sessionUpdate: 'config_option_update' }), 5)
        }
        return
      }
      return fail(id, -32602, 'bad option id')
    }
    case 'session/cancel': {
      cancelCount += 1
      if (cancelCount > 1) process.exit(19)
      if (pendingPrompt !== null) {
        const target = pendingPrompt
        pendingPrompt = null
        setTimeout(() => reply(target, { stopReason: 'cancelled' }), 30)
      }
      return
    }
    case 'session/prompt': {
      recordPrompt()
      pendingPrompt = id
      const text = p.prompt?.[0]?.text ?? ''
      if (scenario === 'review-stream') {
        if (agent !== 'antigravity' || promptCount !== 1 || p.prompt.length !== 1 ||
            !text.startsWith('【Libravion · 工作流任务 v1】') || !text.includes('"结果": "41"') ||
            !text.includes('17') || !text.includes('24') || /PRIVATE|未获准转交/.test(text)) process.exit(51)
        return finishPrompt(update, 'end_turn', ['17+24', '=41'])
      }
      if (scenario === 'resource-stream') {
        if (agent !== 'dsh' || promptCount !== 1 || p.prompt.length !== 1 ||
            !text.startsWith('【Libravion · 项目交接 v1】') || !text.includes('MCP 声明 · docs') ||
            !text.includes('read_notes') || !text.endsWith('review the result') ||
            /Skill protocol|edit_notes|private-args|fixture-only|not-for-export|unselected/.test(text)) process.exit(49)
        return finishPrompt(update, 'end_turn', ['declaration received'])
      }
      if (scenario === 'dual-runtime' && agent === 'dsh') {
        // Make overlap observable at the peer, and withhold the second chunk
        // until the test sees Codex's process-tree stop proof.
        update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'before ' } })
        const deadline = Date.now() + 15000
        const timer = setInterval(() => {
          if (Date.now() >= deadline) process.exit(22)
          if (!existsSync(join(cwd, 'codex-stopped'))) return
          clearInterval(timer)
          finishPrompt(update, 'end_turn', ['after'])
        }, 20)
        return
      }
      if (text === 'plan-counts') {
        const entries = (...states) => states.map(status => ({
          status, content: 'PRIVATE_PLAN_DO_NOT_EXPORT', priority: 'medium', _meta: { source: 'PRIVATE' },
        }))
        update({ sessionUpdate: 'session_info_update', title: 'PRIVATE_TITLE_DO_NOT_EXPORT' })
        update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'PRIVATE' }] })
        update({ sessionUpdate: 'plan', entries: entries('pending', 'in_progress') })
        update({ sessionUpdate: 'plan', entries: entries('pending', 'in_progress') })
        update({ sessionUpdate: 'plan', entries: entries('completed') })
        update({ sessionUpdate: 'plan', entries: [] })
        return finishPrompt(update, 'end_turn', ['independent reply'])
      }
      if (text === 'config-during-answer' || text === 'mode-during-answer') {
        update(text === 'config-during-answer'
          ? { sessionUpdate: 'config_option_update', configOptions: [] }
          : { sessionUpdate: 'current_mode_update', currentModeId: 'auto' })
        return finishPrompt(update, 'end_turn', ['UNTRUSTED_AFTER_CHANGE'])
      }
      if (text === 'crash') return setTimeout(() => process.exit(17), 20)
      if (macAgy && text === 'changed') {
        send({ method: 'auth/status_update', params: { state: 'authenticated',
          accounts: [{ email: 'PRIVATE_REPLACEMENT@example.invalid' }] } })
        return finishPrompt(update, 'end_turn', ['UNTRUSTED_LATE_REPLY'])
      }
      if (macAgy && text === 'idle-change') {
        finishPrompt(update, 'end_turn', ['ok'])
        return setTimeout(() => send({ method: 'auth/status_update', params: { state: 'unauthenticated' } }), 50)
      }
      if (macAgy && text === 'drift') return update({ sessionUpdate: 'current_mode_update', currentModeId: 'auto' })
      if (macAgy && text === 'billable') return update({ sessionUpdate: 'usage_update', used: 12, size: 3000, cost: { amount: 1, currency: 'USD' } })
      if (macAgy && text === 'rpc-failure') return fail(id, -32001, 'PRIVATE_LOGIN_URL')
      if (macAgy && text === 'executed') return update({ sessionUpdate: 'tool_call', toolCallId: 't1', status: 'completed', rawOutput: 'PRIVATE_TOOL_OUTPUT' })
      if (macAgy && text === 'cross-session') return send({ method: 'session/update', params: { sessionId: 'other', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OTHER_DATA' } } } })
      if (text === 'hang') return
      if (text === 'tool') return update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'synthetic tool' })
      if (text === 'subagent') return update({ sessionUpdate: 'subagent_update' })
      if (text === 'permission') {
        pendingPermission = 900
        permissionSession = p.sessionId
        if (macAgy) {
          update({ sessionUpdate: 'tool_call', toolCallId: 't1', status: 'pending', rawInput: 'PRIVATE_TOOL_INPUT' })
          return send({ id: 900, method: 'session/request_permission', params: {
            sessionId: p.sessionId, toolCall: { toolCallId: 't1' }, options: [{ kind: 'allow_once', optionId: 'allow' }],
          } })
        }
        return send({ id: 900, method: 'session/request_permission', params: { sessionId: p.sessionId, options: [] } })
      }
      if (text === 'empty') return finishPrompt(update, 'end_turn')
      if (text === 'max') return finishPrompt(update, 'max_tokens', ['trunc'], null)
      if (text === 'wait') return
      if (text === 'late') {
        // Text arrives first; the native terminal is delayed beyond the
        // client's test deadline and can only be recovered from the same stream.
        update({ sessionUpdate: 'agent_message_chunk', messageId: 'm-late', content: { type: 'text', text: 'late OK' } })
        return setTimeout(() => {
          if (pendingPrompt === id) pendingPrompt = null
          reply(id, { stopReason: 'end_turn' })
        }, 450)
      }
      if (text === 'duplicate-terminal') {
        finishPrompt(update, 'end_turn', ['duplicate ', 'OK'], [7, 2048])
        return setTimeout(() => reply(id, { stopReason: 'end_turn' }), 60)
      }
      if (text === 'late-after-terminal') {
        finishPrompt(update, 'end_turn', ['settled OK'], [7, 2048])
        return setTimeout(() => update({ sessionUpdate: 'agent_message_chunk', messageId: 'm-stale', content: { type: 'text', text: 'STALE_AFTER_TERMINAL' } }), 60)
      }
      if (text === 'metadata-flood') {
        // Keep non-substantive metadata arriving forever; no terminal arrives.
        const timer = setInterval(() => {
          if (pendingPrompt !== id) { clearInterval(timer); return }
          update({ sessionUpdate: 'available_commands_update', availableCommands: [] })
        }, 15)
        timer.unref()
        return
      }
      if (text === 'slow') return setTimeout(() => finishPrompt(update, 'end_turn', ['slow done'], null), 500)
      if (agent === 'dsh') return finishPrompt(update, 'end_turn', ['Hello ', 'world'], [7, 2048])
      if (agent === 'minimax-code') return finishPrompt(update, 'end_turn', ['MiniMax ', 'OK'], [7, 2048])
      if (agent === 'cursor-agent') return finishPrompt(update, 'end_turn', ['Cursor ', 'OK'], [7, 2048])
      return finishPrompt(update, 'end_turn', ['Agy ', 'OK'], [7, 2048])
    }
    default:
      return fail(id, -32601, 'unknown method')
  }
})
