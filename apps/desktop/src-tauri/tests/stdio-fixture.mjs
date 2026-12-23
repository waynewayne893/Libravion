// Process fixture for Rust offline tests only. No real runtime or network access.
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

import { spawn } from 'node:child_process'
const emit = v => console.log(JSON.stringify(v))
const mode = process.argv[2] ?? 'allow'
let threadId, model, created=0, started=0, accounts=0, resources=0, catalogs=0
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
      respond({})
      break
    case 'initialized':
      break
    case 'account/login/start':
      assert.deepEqual(params, {type:'chatgpt'})
      respond({type:'chatgpt', loginId:'fixture', authUrl:'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback'})
      emit({method:'account/login/completed',params:{loginId:'foreign',success:true}})
      if (mode==='login-success'||mode==='login-rejected')
        emit({method:'account/login/completed',params:{loginId:'fixture',success:mode==='login-success'}})
      break
    case 'account/login/cancel':
      assert.equal(params.loginId,'fixture')
      respond({status:'canceled'})
      break
    case 'model/list':
      if (!params.cursor) catalogs++
      if (mode==='drift' && catalogs>=3) modelsPage1[1].supportedReasoningEfforts.pop()
      respond(
        params.cursor
          ? { data: modelsPage2, nextCursor: null }
          : { data: modelsPage1, nextCursor: 'page2' },
      )
      break
    case 'account/read':
      accounts++
      respond({ account: { type: mode==='logout' && accounts>1 ? 'apiKey' : 'chatgpt' } })
      break
    case 'account/rateLimits/read':
      resources++
      respond({ ordinaryUsageAllowed: mode !== 'deny' && !(mode==='exhaust' && resources>1) })
      break
    case 'thread/turns/list':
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
      respond({thread:{id:params.threadId,status:{type:busy?'active':'idle'},turns:[]}})
      break
    case 'thread/resume':
      if (mode === 'invalid' || (mode === 'loaded' && history.has(params.threadId))) {
        emit({ id, error: { code: -32600, message: 'thread already loaded' } })
        break
      }
    case 'thread/start': {
      assert.equal(params.approvalPolicy, engineering?'untrusted':'never')
      if (engineering) assert.equal(params.cwd,cwd)
      assert.equal(params.sandbox, 'read-only')
      if (engineering) assert.equal(params.approvalsReviewer,'user')
      if (method === 'thread/start' && !engineering) assert.deepEqual(params.environments, [])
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
      admitted.set(threadId, { model: params.model, effort: reqEffort })
      respond({
        model: params.model,
        cwd:mode==='engineering-drift'?'other':params.cwd,
        thread: { cwd:params.cwd, id: history.has(threadId)?threadId:'unexpected', status: { type: mode==='active' && started?'active':'idle' } },
        modelProvider: 'openai',
        sandbox: { type: 'readOnly', networkAccess: false },
        approvalPolicy: engineering?'untrusted':'never',
        approvalsReviewer: mode==='engineering-auto' ? 'auto_review' : params.approvalsReviewer,
        reasoningEffort: echoedEffort,
      })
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
      if (mode==='cancel-terminal' || mode==='cancel-early' || mode==='engineering-stop') {
        emit({method:'turn/completed',params:{threadId,turn:{id:'turn-1',status:'interrupted'}}})
      }
      break
    case 'turn/start': {
      if (mode==='persistent') {
        assert.equal(accounts,started+1)
        assert.equal(resources,started+1)
        assert.equal(catalogs,started+2)
      }
      const turnId='turn-'+(++started)
      const admittedThread = admitted.get(params.threadId)
      assert.ok(admittedThread, 'turn/start requires an admitted thread')
      assert.equal(params.model, admittedThread.model)
      assert.equal(params.approvalPolicy,engineering?'untrusted':'never')
      assert.deepEqual(params.sandboxPolicy,{type:'readOnly',networkAccess:false})
      if (engineering) assert.equal(params.approvalsReviewer,'user')
      else assert.deepEqual(params.environments, [])
      if (mode!=='desktop') assert.deepEqual(params.input, [{ type: 'text', text: 'hi', text_elements: [] }])
      assert.equal(params.effort ?? null, admittedThread.effort)
      if (mode==='forbidden') {
        emit({id:900,method:'item/commandExecution/requestApproval',params:{}})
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
      respond({turn:{id:turnId,status:'inProgress'}})
      if (engineering) {
        assert.equal(params.cwd,cwd)
        send('item/started',{item:tool})
        emit({id:800,method:'item/commandExecution/requestApproval',params:{kind:'command',startedAtMs:Date.now(),threadId,turnId,itemId:'cmd',command:tool.command,cwd}})
        continue
      }
      if (mode==='cancel-early') {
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
      if (mode==='failed') {
        send('turn/completed',{turn:{id:turnId,status:'failed'}})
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
