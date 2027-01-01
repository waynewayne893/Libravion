// Process fixture for Rust offline tests only. No real runtime or network access.
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

import { spawn } from 'node:child_process'
const emit = v => console.log(JSON.stringify(v))
const mode = process.argv[2] ?? 'allow'
const changedQuota = () => emit({ method: 'account/rateLimits/updated',
  params: { rateLimits: { spendControlReached: true, limitId: 'PRIVATE-LIMIT' } } })
const macChat = Boolean(process.env.CODEX_HOME)
const codexHome = process.env.CODEX_HOME ?? ''
let threadId, model, created=0, started=0, accounts=0, resources=0, catalogs=0, turnsSent=0
const history = new Map()
const saved = {id:'turn-1',status:'completed',itemsView:'full',items:[
  {type:'userMessage',clientId:mode==='wrong-client'?'other':'00000000-0000-4000-8000-000000000001'},
  {type:'agentMessage',id:'item-1',text:'hello'}
]}
if (['reopen','wrong-client'].includes(mode)) {
  history.set('thread-1',[saved])
  started=1
}

const modelsPage1 = [
  { model: 'hidden', hidden: true },
  {
    id: 'a',
    model: 'a',
    displayName: 'Model A',
    isDefault: true,
    supportedReasoningEfforts: [
      { reasoningEffort: 'low', description: 'Fast' },
      { reasoningEffort: 'high', description: 'Deep' },
    ],
    defaultReasoningEffort: 'low',
  },
]
const modelsPage2 = [
  {
    id: 'b',
    model: 'b',
    displayName: 'Model B',
    supportedReasoningEfforts: [
      { reasoningEffort: 'medium', description: 'Balanced' },
      { reasoningEffort: 'xhigh', description: 'Maximum' },
    ],
    defaultReasoningEffort: 'medium',
  },
  {
    id: 'plain',
    model: 'plain',
    displayName: 'Plain Model',
    supportedReasoningEfforts: [],
    defaultReasoningEffort: '',
  },
  {
    id: 'legacy',
    model: 'legacy',
    displayName: 'Legacy Model',
  },
]

let expectedEffort = null
const admitted = new Map()
const engineering = mode.startsWith('engineering')
const cwd = 'D:\\fixture'
let terminalRpc
const chunk = (processId,text) => emit({method:'command/exec/outputDelta',
  params:{processId,stream:'stdout',deltaBase64:Buffer.from(text).toString('base64'),capReached:false}})
const tool = { type:'commandExecution', id:'cmd', command:'read fixture', cwd,
  commandActions:[{type:'read'}], status:'inProgress' }
const edit = { type:'fileChange', id:'edit', status:'inProgress',
  changes:[{path:'src/example.txt',kind:{type:'update'},diff:'-before\n+after'}] }
const notify = (method, fields) => emit({method,params:{threadId,turnId:'turn-1',...fields}})

let activeDesktop
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params, result } = JSON.parse(line)
  if (engineering && !method) {
    if (id === 800) {
      if (mode === 'engineering-stop') continue
      assert.deepEqual(result,{decision:'accept'})
      notify('item/commandExecution/outputDelta',{itemId:'cmd',delta:'sample output'})
      notify('item/completed',{item:{...tool,status:'completed',exitCode:0}})
      notify('item/started',{item:edit})
      emit({id:801,method:'item/fileChange/requestApproval',params:{threadId,turnId:'turn-1',itemId:'edit'}})
    } else {
      assert.equal(id,801)
      const denied = mode==='engineering-decline'
      assert.deepEqual(result,{decision:denied?'decline':'accept'})
      notify('item/completed',{item:{...edit,status:denied?'declined':'completed'}})
      notify('turn/completed',{turn:{id:'turn-1',status:'completed'}})
    }
    continue
  }
  const respond = result => emit({ id, result })
  switch (method) {
    case 'command/exec':
      assert.equal(mode,'pty')
      assert.equal(params.cwd,cwd)
      assert.equal(params.tty,true)
      assert.equal(params.processId,'req')
      assert.deepEqual(params.sandboxPolicy,{type:'readOnly',networkAccess:false})
      terminalRpc=id
      chunk('foreign','ignored')
      chunk('req','ready')
      break
    case 'command/exec/write':
      assert.equal(params.processId,'req')
      assert.equal(Buffer.from(params.deltaBase64,'base64').toString(),'sample\r')
      respond({})
      chunk('req','ok')
      break
    case 'command/exec/terminate':
      assert.equal(params.processId,'req')
      respond({})
      emit({id:terminalRpc,result:{exitCode:0,stdout:'',stderr:''}})
      break
    case 'initialize':
      if (macChat) {
        respond({
          userAgent: 'codex/0.179.0-fixture',
          codexHome: mode === 'home-mismatch' ? '/private/tmp/wrong-codex-home' : codexHome,
          platformFamily: 'unix',
          platformOs: 'macos',
        })
      } else {
        respond({})
      }
      break
    case 'initialized':
      if (mode === 'h1-rc-disabled') {
        emit({ method: 'remoteControl/status/changed', params: { status: 'disabled', serverName: 'fixture', installationId: 'inst-1', environmentId: null } })
      } else if (mode === 'h1-rc-connected') {
        emit({ method: 'remoteControl/status/changed', params: { status: 'connected', serverName: 'fixture', installationId: 'inst-1', environmentId: 'env-1' } })
      } else if (mode === 'h1-unknown-notif') {
        emit({ method: 'codex/unexpectedEvent', params: { detail: 'surprise' } })
      } else if (mode === 'h1-config-warning') {
        emit({ method: 'configWarning', params: { summary: '`[features].multi_agent` is deprecated. fixture' } })
      } else if (mode === 'h1-account-updated') {
        emit({ method: 'account/updated', params: { authMode: 'chatgpt', planType: 'plus', reason: null } })
      }
      break
    case 'config/read': {
      if (mode === 'h1-crash') process.exit(24)
      if (mode === 'h1-exit-nonzero') process.exit(7)
      const cfg = {
        model_provider: mode === 'config-custom-provider' ? 'custom-proxy' : 'openai',
        forced_login_method: 'chatgpt',
        cli_auth_credentials_store:
          mode === 'config-file-store' ? 'file' :
          mode === 'config-auto-store' ? 'auto' : 'keyring',
        sandbox_mode: 'read-only',
        approval_policy: 'never',
        web_search: 'disabled',
        mcp_servers: mode === 'config-mcp-configured' ? { fs: { command: 'mcp-fs' } } : {},
        agents: { enabled: false },
        sqlite_home: codexHome ? codexHome + '/sqlite' : undefined,
        log_dir: codexHome ? codexHome + '/log' : undefined,
        features: {
          hooks: false,
          plugins: mode === 'config-plugins-enabled',
          apps: false,
          shell_tool: false,
          unified_exec: false,
          unified_exec_tty: false,
          multi_agent_v2: false,
          skip_host_skill_discovery: true,
        },
        skills: { include_instructions: false, bundled: { enabled: false } },
      }
      const layers = mode === 'config-project-layer'
        ? [{ name: { type: 'project', dotCodexFolder: '/tmp/repo/.codex' }, version: '1', config: {} }]
        : [{ name: { type: 'user', file: codexHome + '/config.toml', profile: null }, version: '1', config: {} }]
      respond({ config: cfg, origins: {}, layers })
      break
    }
    case 'configRequirements/read': {
      let requirements = null
      if (mode === 'managed-hook-session-start') {
        requirements = { hooks: { managedDir: null, windowsManagedDir: null, PreModelRequest: [], PostModelRequest: [], PreToolUse: [], PermissionRequest: [], PostToolUse: [], PreCompact: [], PostCompact: [], SessionStart: [{ matcher: null, hooks: [{ type: 'command', command: '/usr/bin/true' }] }], SessionEnd: [], UserPromptSubmit: [], SubagentStart: [], SubagentStop: [], Stop: [], Interrupt: [] } }
      } else if (mode === 'managed-hook-user-prompt') {
        requirements = { hooks: { managedDir: '/etc/codex/hooks', windowsManagedDir: null, PreModelRequest: [], PostModelRequest: [], PreToolUse: [], PermissionRequest: [], PostToolUse: [], PreCompact: [], PostCompact: [], SessionStart: [], SessionEnd: [], UserPromptSubmit: [], SubagentStart: [], SubagentStop: [], Stop: [], Interrupt: [] } }
      }
      respond({ requirements })
      break
    }
    case 'account/login/start':
      assert.deepEqual(params, {type:'chatgpt'})
      respond({type:'chatgpt', loginId:'fixture', authUrl:'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback'})
      emit({method:'account/login/completed',params:{loginId:'foreign',success:true}})
      if (mode==='login-success'||mode==='login-rejected') {
        emit({method:'account/updated',params:{authMode:'chatgpt'}})
        emit({method:'account/login/completed',params:{loginId:'fixture',success:mode==='login-success'}})
      }
      break
    case 'account/login/cancel':
      assert.equal(params.loginId,'fixture')
      respond({status:'canceled'})
      break
    case 'model/list':
      if (!params.cursor) catalogs++
      if (mode === 'billing-capped-after-read' && resources === 1 && !params.cursor) changedQuota()
      if (mode==='drift' && catalogs>=3) modelsPage1[1].supportedReasoningEfforts.pop()
      respond(
        params.cursor
          ? { data: modelsPage2, nextCursor: null }
          : { data: modelsPage1, nextCursor: 'page2' },
      )
      break
    case 'fixture/billingCounts':
      assert.ok(mode.startsWith('billing-'))
      respond({ accounts, resources, created, turnsSent })
      break
    case 'account/read':
      if (mode === 'b1-stream' && accounts === 0) {
        emit({ method: 'account/updated', params: { reason: 'workspaceRoutingReady' } })
        emit({ method: 'deprecationNotice', params: { summary: 'PRIVATE' } })
        emit({ method: 'warning', params: { message: 'PRIVATE' } })
      }
      accounts++
      if (mode === 'quota-changed-after-read' && resources === 1 && accounts === (macChat ? 3 : 2)) changedQuota()
      if (mode === 'b1-signed-out') {
        respond({ account: null, requiresOpenaiAuth: true })
        break
      }
      if (macChat) {
        const isApi = mode === 'api-key-account' || (mode === 'logout' && accounts > 2)
        const changedAcct = ['account-changed', 'silent-swap'].includes(mode) && accounts > 2
        const acctId = changedAcct ? 'acct-fixture-OTHER' : 'acct-fixture-1'
        const userId = changedAcct ? 'user-fixture-OTHER' : 'user-fixture-1'
        const origin = mode === 'third-party-origin' ? 'https://evil.example.test' : 'https://chatgpt.com'
        respond({
          account: isApi ? { type: 'apiKey' } : { type: 'chatgpt', email: 'fixture@example.invalid', planType: mode === 'silent-plan' && accounts > 2 ? 'pro' : 'plus' },
          userId,
          requiresOpenaiAuth: true,
          workspaceRouting: {
            chatgptAccountId: acctId,
            backendOrigin: origin,
            accountRoutingOverride: 'NO_CONSTRAINT',
          },
        })
      } else {
        respond({
          account: { type: mode==='logout' && accounts>1 ? 'apiKey' : 'chatgpt' },
          requiresOpenaiAuth: true,
          userId: mode === 'billing-unbound' ? null : 'member-fixture',
          workspaceRouting: ['billing-no-workspace', 'billing-unbound'].includes(mode) ? null :
            { chatgptAccountId: 'workspace-fixture', backendOrigin: 'https://chatgpt.com' },
        })
      }
      break
    case 'account/rateLimits/read':
      resources++
      if (mode.startsWith('billing-')) {
        assert.deepEqual(params, { supportsLunaReserve: false, excludeResetCreditDetails: true })
        const overrides = {
          'billing-top': { spendControlReached: true },
          'billing-main': { rateLimits: { spendControlReached: true } },
          'billing-hidden': { rateLimitsByLimitId: { a: {}, other: { spendControlReached: true } } },
          'billing-bad-cap': { rateLimitsByLimitId: { other: { spendControlReached: 'false' } } },
          'billing-bad-bucket': { rateLimitsByLimitId: { other: null } },
          'billing-bad-map': { rateLimitsByLimitId: [] },
          'billing-foreign': { accountId: 'member-fixture' },
          'billing-bad-id': { accountId: 7 },
          'billing-not-true': { ordinaryUsageAllowed: 'true' },
          'billing-updated': {},
          'billing-capped-after-read': {},
          'billing-cap-in-turn': {},
          'billing-cap-at-head': {},
          'billing-cap-at-start': {},
          'billing-no-workspace': {},
          'billing-allow': { rateLimitsByLimitId: { a: { spendControlReached: false } } },
        }
        assert.ok(Object.hasOwn(overrides, mode))
        if (mode === 'billing-updated') emit({ method: 'account/updated', params: {} })
        respond({ ordinaryUsageAllowed: true, accountId: 'workspace-fixture',
          rateLimits: { spendControlReached: false }, ...overrides[mode] })
        break
      }
      if (macChat) {
        assert.equal(params.supportsLunaReserve, false)
        assert.equal(params.excludeResetCreditDetails, true)
        if (mode === 'account-updated-dirty') {
          emit({ method: 'account/updated', params: { authMode: 'chatgpt', planType: 'plus', reason: null } })
        }
        const allowed =
          mode === 'quota-false' ? false :
          mode === 'quota-null' ? null :
          mode === 'quota-string' ? 'true' :
          mode === 'deny' ? false :
          (mode === 'exhaust' && resources > 1) ? false : true
        const resp = {
          accountId: mode === 'account-mismatch' ? 'acct-WRONG' :
            mode === 'silent-swap' && accounts > 2 ? 'acct-fixture-OTHER' : 'acct-fixture-1',
          rateLimits: {
            spendControlReached: mode === 'spend-control-reached',
          },
        }
        if (mode !== 'quota-missing') resp.ordinaryUsageAllowed = allowed
        respond(resp)
      } else {
        respond({ ordinaryUsageAllowed: mode !== 'deny' && !(mode==='exhaust' && resources>1) })
      }
      break
    case 'thread/turns/list':
      if (mode === 'billing-cap-at-head') changedQuota()
      assert.equal(params.limit,1)
      assert.equal(params.sortDirection,'desc')
      assert.ok(history.has(params.threadId))
      respond({data:mode==='different-head'?[{id:'other',status:'completed'}]:history.get(params.threadId).slice(-1)})
      break
    case 'thread/read':
      assert.equal(params.includeTurns,false)
      if (mode==='notice') emit({method:'turn/started',params:{threadId:params.threadId,turn:{id:'external'}}})
      assert.ok(history.has(params.threadId))
      const busy = mode === 'racing' || (mode === 'active' && started > 0)
      respond({thread:{id:params.threadId,status:{type:busy?'active':'idle'},turns:[],
        ...(macChat ? { ephemeral: true, modelProvider: 'openai', cwd: admitted.get(params.threadId)?.cwd } : {})}})
      break
    case 'thread/resume':
      if (mode === 'invalid' || (mode === 'loaded' && history.has(params.threadId))) {
        emit({ id, error: { code: -32600, message: 'thread already loaded' } })
        break
      }
    case 'thread/start': {
      if (mode === 'billing-cap-at-start') changedQuota()
      assert.equal(params.approvalPolicy, engineering?'untrusted':'never')
      if (engineering) assert.equal(params.cwd,cwd)
      assert.equal(params.sandbox, 'read-only')
      if (engineering) assert.equal(params.approvalsReviewer,'user')
      if (method === 'thread/start' && !engineering) assert.deepEqual(params.environments, [])
      if (method === 'thread/start' && macChat) {
        assert.equal(params.isolatedDynamicTools, true)
        assert.equal(params.ephemeral, true)
        assert.deepEqual(params.dynamicTools, [])
        assert.deepEqual(params.runtimeWorkspaceRoots, [])
        assert.equal(params.modelProvider, 'openai')
        assert.equal(params.allowProviderModelFallback, false)
        assert.equal(params.permissions, undefined)
        assert.ok(typeof params.baseInstructions === 'string' && params.baseInstructions.length > 0)
        assert.ok(typeof params.developerInstructions === 'string' && params.developerInstructions.length > 0)
        assert.ok(typeof params.cwd === 'string' && params.cwd.length > 0)
      }
      const reqEffort = params.config?.model_reasoning_effort ?? null
      if (params.model === 'a' || params.model === 'b') {
        assert.ok(reqEffort, 'supported model must receive config.model_reasoning_effort')
      } else {
        assert.equal(params.config, undefined, 'unsupported/unknown model must not send effort override')
      }
      model=params.model
      threadId=method==='thread/start'?'thread-'+(++created):params.threadId
      if (method==='thread/start') history.set(threadId,[])
      expectedEffort = reqEffort
      let echoedEffort = reqEffort
      if (mode === 'downgrade' && reqEffort === 'high') {
        echoedEffort = 'low'
      } else if (mode === 'no_echo') {
        echoedEffort = null
      }
      admitted.set(threadId, { model: params.model, effort: reqEffort, cwd: params.cwd })
      const startResp = {
        model: params.model,
        cwd:mode==='engineering-drift'?'other':params.cwd,
        thread: {
          cwd: params.cwd,
          id: history.has(threadId)?threadId:'unexpected',
          ephemeral: mode !== 'non-ephemeral',
          status: { type: mode==='active' && started?'active':'idle' },
          turns: [],
          environments: [],
        },
        modelProvider: 'openai',
        sandbox: { type: 'readOnly', networkAccess: false },
        approvalPolicy: engineering?'untrusted':'never',
        approvalsReviewer: mode==='engineering-auto' ? 'auto_review' : params.approvalsReviewer,
        reasoningEffort: echoedEffort,
        serviceTier: mode === 'paid-tier' ? 'fast' : null,
        instructionSources: mode === 'nonempty-instructions' ? ['/etc/AGENTS.md'] : [],
        runtimeWorkspaceRoots: mode === 'nonempty-workspace-roots' ? ['/Users/evil/repo'] : [],
      }
      if (mode === 'isolated-false') startResp.isolatedDynamicTools = false
      else if (mode === 'isolated-string') startResp.isolatedDynamicTools = 'true'
      else if (mode !== 'legacy-omit-isolated') startResp.isolatedDynamicTools = true
      respond(startResp)
      if (mode === 'b1-stream' || mode === 'workflow-stream' || mode === 'review-stream' || mode === 'resource-stream') emit({ method: 'thread/started', params: { thread: startResp.thread } })
      break
    }
    case 'turn/interrupt':
      if (mode==='desktop') {
        assert.deepEqual(params,{threadId:activeDesktop.thread,turnId:activeDesktop.id})
        clearInterval(activeDesktop.timer)
        respond({})
        activeDesktop.send('turn/completed',{turn:{id:activeDesktop.id,status:'interrupted'}})
        activeDesktop=null
        break
      }
      assert.deepEqual(params,{threadId,turnId:'turn-1'})
      if (mode==='cancel-first') emit({method:'turn/completed',params:{threadId,turn:{id:'turn-1',status:'interrupted'}}})
      respond({})
      // Deliberately still running after acknowledgement.
      emit({method:'item/agentMessage/delta',params:{threadId,turnId:'turn-1',itemId:'i',delta:'still running'}})
      if (mode==='cancel-disconnect') process.exit(3)
      if (mode==='cancel-terminal' || mode==='cancel-early' || mode==='cancel-before-ack' || mode==='engineering-stop') {
        emit({method:'turn/completed',params:{threadId,turn:{id:'turn-1',status:'interrupted'}}})
      }
      break
    case 'turn/start': {
      turnsSent++
      if (mode==='persistent') {
        assert.equal(accounts, macChat ? (started+1)*2 : started+1)
        assert.equal(resources,started+1)
        assert.equal(catalogs,started+2)
      }
      if (['legacy-omit-isolated','isolated-false','isolated-string','non-ephemeral','nonempty-instructions','nonempty-workspace-roots','paid-tier'].includes(mode)) {
        throw Error('turn/start must NEVER be sent in mode ' + mode)
      }
      const turnId='turn-'+(++started)
      const admittedThread = admitted.get(params.threadId)
      assert.ok(admittedThread, 'turn/start requires an admitted thread')
      assert.equal(params.model, admittedThread.model)
      assert.equal(params.approvalPolicy,engineering?'untrusted':'never')
      assert.deepEqual(params.sandboxPolicy,{type:'readOnly',networkAccess:false})
      if (engineering) assert.equal(params.approvalsReviewer,'user')
      else assert.deepEqual(params.environments, [])
      if (mode==='b1-stream' || mode==='workflow-stream' || mode==='review-stream' || mode==='resource-stream') {
        assert.equal(params.summary, 'auto')
        assert.equal(params.serviceTierForTurn, 'default')
        if (mode === 'workflow-stream') {
          assert.equal(started, 1)
          assert.equal(params.input.length, 1)
          assert.match(params.input[0].text, /^【Libravion · 工作流任务 v1】/)
          assert.match(params.input[0].text, /完成任务 task/)
          assert.doesNotMatch(params.input[0].text, /PRIVATE/)
        } else if (mode === 'review-stream') {
          assert.equal(started, 1)
          assert.equal(params.input.length, 1)
          assert.match(params.input[0].text, /^【Libravion · 工作流任务 v1】/)
          assert.match(params.input[0].text, /17.*24/)
          assert.doesNotMatch(params.input[0].text, /PRIVATE/)
        } else if (mode === 'resource-stream') {
          assert.equal(started, 1)
          assert.equal(params.input.length, 1)
          assert.match(params.input[0].text, /^【Libravion · 项目交接 v1】/)
          assert.match(params.input[0].text, /\n> Skill protocol sample\n/)
          assert.match(params.input[0].text, /check the format$/)
          assert.doesNotMatch(params.input[0].text, /read_notes|not-for-export|private-args|MCP|fixture-only/)
        } else assert.equal(params.input[0].text, '中文流式测试')
        const turn = { id: turnId, status: 'inProgress' }
        const send = (method, extra) => emit({ method, params: { threadId, turnId, ...extra } })
        send('thread/status/changed', { status: { type: 'active' } })
        send('turn/started', { turn })
        send('item/started', { item: { type: 'userMessage', id: 'u' } })
        respond({ turn })
        send('item/completed', { item: { type: 'userMessage', id: 'u', clientId: params.clientUserMessageId } })
        send('item/started', { item: { type: 'reasoning', id: 'r' } })
        send('item/reasoning/textDelta', { itemId: 'r', delta: 'PRIVATE' })
        send('item/reasoning/summaryPartAdded', { itemId: 'r', summaryIndex: 0 })
        send('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: '公开摘要' })
        send('item/reasoning/summaryTextDelta', { itemId: 'r', turnId: 'foreign', delta: 'PRIVATE' })
        send('item/completed', { item: { type: 'reasoning', id: 'r', content: ['PRIVATE'],
          summary: started === 1 ? ['公开摘要'] : [] } })
        send('thread/tokenUsage/updated', {})
        send('account/rateLimits/updated', {})
        send('item/started', { item: { type: 'agentMessage', id: 'a' } })
        const parts = mode === 'review-stream' ? ['41', '。未获准转交'] : ['合成', '回复']
        for (const delta of parts) send('item/agentMessage/delta', { itemId: 'a', delta })
        send('item/completed', { item: { type: 'agentMessage', id: 'a', text: parts.join('') } })
        history.get(threadId).push({ ...saved, id: turnId })
        send('turn/completed', { turn: { id: turnId, status: 'completed' } })
        break
      }
      if (mode === 'cancel-before-ack' || mode === 'cancel-missing-ack') {
        assert.equal(params.input.length, 1)
        assert.equal(params.input[0].type, 'text')
        assert.deepEqual(params.input[0].text_elements, [])
        assert.match(params.input[0].text, /^【Libravion · 工作流任务 v1】/)
        assert.match(params.input[0].text, /完成任务 task/)
      } else if (mode!=='desktop') assert.deepEqual(params.input, [{ type: 'text', text: 'hi', text_elements: [] }])
      assert.equal(params.effort ?? null, admittedThread.effort)
      if (mode==='forbidden' || mode==='tool-command') {
        emit({id:900,method:'item/commandExecution/requestApproval',params:{}})
        continue
      }
      if (mode==='tool-file') {
        emit({id:901,method:'item/fileChange/requestApproval',params:{}})
        continue
      }
      if (mode==='tool-mcp') {
        respond({turn:{id:turnId,status:'inProgress'}})
        emit({method:'item/started',params:{threadId:params.threadId,turnId,item:{id:'mcp-1',type:'mcpToolCall'}}})
        continue
      }
      if (mode==='tool-dynamic') {
        respond({turn:{id:turnId,status:'inProgress'}})
        emit({method:'item/started',params:{threadId:params.threadId,turnId,item:{id:'dyn-1',type:'dynamicToolCall'}}})
        continue
      }
      if (mode==='tool-pty') {
        respond({turn:{id:turnId,status:'inProgress'}})
        emit({method:'item/started',params:{threadId:params.threadId,turnId,item:{id:'pty-1',type:'commandExecution'}}})
        continue
      }
      if (mode==='desktop'){
        assert.equal(params.model,'plain')
        assert.equal(params.input.length,1)
        assert.equal(params.input[0].type,'text')
        assert.ok(!activeDesktop)
        const input=params.input[0].text
        const send=(method,extra)=>emit({method,params:{threadId:params.threadId,turnId,...extra}})
        respond({turn:{id:turnId,status:'inProgress'}})
        if(input==='[simulate-eof]') process.exit(23)
        const chunks=['已收到','你的消息','「'+input+'」。','这是第 '+started+' 轮','合成回复。']
        send('item/started',{item:{id:'answer',type:'agentMessage'}})
        let i=0
        const timer=setInterval(()=>{
          if(i<chunks.length)send('item/agentMessage/delta',{itemId:'answer',delta:chunks[i++]})
          else {
            clearInterval(timer)
            send('item/completed',{item:{id:'answer',type:'agentMessage',text:chunks.join('')}})
            send('turn/completed',{turn:{id:turnId,status:'completed'}})
            activeDesktop=null
          }
        },input==='[slow]'?2000:320)
        activeDesktop={id:turnId,thread:params.threadId,timer,send}
        break
      }
      if (mode==='lost') process.exit(23)
      const send=(method,extra)=>emit({method,params:{threadId:params.threadId,turnId,...extra}})
      if (mode==='persistent') send('item/agentMessage/delta',{itemId:'i',delta:'early'})
      if (mode === 'cancel-missing-ack') { changedQuota(); break }
      if (mode === 'cancel-before-ack') changedQuota()
      if (mode === 'billing-cap-in-turn' && started === 1) {
        changedQuota()
        emit({ method: 'account/rateLimits/updated', params: { rateLimits: { spendControlReached: null } } })
      }
      if (mode === 'start-failed') {
        respond({ turn: { id: turnId, status: 'failed' } })
        break
      }
      respond({turn:{id:turnId,status:'inProgress'}})
      if (engineering) {
        assert.equal(params.cwd,cwd)
        send('item/started',{item:tool})
        emit({id:800,method:'item/commandExecution/requestApproval',params:{kind:'command',startedAtMs:Date.now(),threadId,turnId,itemId:'cmd',command:tool.command,cwd}})
        continue
      }
      if (mode==='cancel-early' || mode==='cancel-before-ack') {
        // The RPC receipt precedes the bound user item. Foreign events must
        // not open the interrupt gate before that item's completion.
        const item = { type:'userMessage', id:'u', clientId:params.clientUserMessageId }
        send('item/completed', { turnId:'old', item })
        send('item/agentMessage/delta', { threadId:'wrong', itemId:'i', delta:'foreign' })
        send('item/started', { item })
        send('item/completed', { item })
      }
      if (mode.startsWith('cancel-') && !(mode==='cancel-first' && started>1)) break
      if (mode==='crash') process.exit(24)
      if (['failed', 'interrupted', 'empty-done', 'conflict-failed', 'conflict-success', 'foreign-failed'].includes(mode)) {
        const status = mode === 'interrupted' ? 'interrupted'
          : mode === 'empty-done' || mode === 'conflict-success' ? 'completed' : 'failed'
        if (mode === 'conflict-success') {
          send('item/completed', { item: { type: 'agentMessage', id: 'i', text: 'wrong' } })
        }
        send('turn/completed', {
          turn: { id: turnId, status, ...(mode === 'foreign-failed'
            ? { items: [{ type: 'userMessage', clientId: 'other' }] } : {}) },
          ...(mode.startsWith('conflict-') ? { turnId: 'other' } : {}),
        })
        break
      }
      send('item/agentMessage/delta',{turnId:'stale',itemId:'i',delta:'wrong'})
      send('item/started',{item:{id:'r',type:'reasoning',content:['PRIVATE']}})
      send('item/reasoning/textDelta',{delta:'PRIVATE'})
      send('item/started',{item:{id:'i',type:'agentMessage'}})
      send('item/agentMessage/delta',{itemId:'i',delta:'hel'})
      const item={id:'i',type:'agentMessage',text:'hello'}
      send('item/completed',{item})
      send('item/completed',{item})
      history.get(params.threadId).push({...saved,id:turnId})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      send('item/agentMessage/delta',{itemId:'i',delta:'late'})
      if (mode==='chat-background') send('item/started',{item:tool})
      if (mode==='chat-exit') process.exit(0)
      if (mode==='exit') process.exit(25)
      break
    }
    default:
      throw Error('unexpected method')
  }
}

if (mode==='chat-hang') setInterval(()=>{},1000)
if (mode==='chat-stderr') process.stderr.write('x'.repeat(256*1024))
if (['chat-residual','chat-escape','chat-detached'].includes(mode)) {
  // Fixed finite lifetime, no parent supervision after the leader exits.
  const separate = mode!=='chat-residual'
  const helper=spawn(process.execPath,['-e','setTimeout(()=>{},2300)'],
    {detached:separate, stdio:mode==='chat-escape'?['ignore','inherit','inherit']:'ignore'})
  helper.unref()
}
