// Process fixture for Rust tests only. No runtime or network access.
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
const emit = v => console.log(JSON.stringify(v))
const threadId = 'thread-1', turnId = 'turn-1'
for await (const line of createInterface({input: process.stdin})) {
  const {method,id,params} = JSON.parse(line)
  const respond = result => emit({id,result})
  switch (method) {
    case 'initialize': respond({}); break
    case 'initialized': break
    case 'model/list':
      respond(params.cursor ? {data:[{model:'b'},{model:'a'}],nextCursor:null}
        : {data:[{model:'hidden',hidden:true},{model:'a'}],nextCursor:'page2'})
      break
    case 'account/read': respond({account:{type:'chatgpt'}}); break
    case 'account/rateLimits/read': respond({ordinaryUsageAllowed:process.argv[2] === 'allow'}); break
    case 'thread/resume':
    case 'thread/start':
      assert.equal(params.approvalPolicy, 'never')
      assert.equal(params.sandbox, 'read-only')
      if (method === 'thread/start') assert.deepEqual(params.environments, [])
      respond({model:params.model,thread:{id:threadId,status:{type:'idle'}},modelProvider:'openai',
        sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never'})
      break
    case 'turn/start':
      assert.equal(params.threadId, threadId)
      assert.deepEqual(params.environments, [])
      assert.deepEqual(params.input,[{type:'text',text:'hi',text_elements:[]}])
      respond({turn:{id:turnId}})
      emit({method:'item/agentMessage/delta',params:{turnId,threadId,delta:'hel'}})
      emit({method:'item/completed',params:{turnId,threadId,item:{type:'agentMessage',text:'hello'}}})
      emit({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}})
      break
    default: throw Error('unexpected method')
  }
}
