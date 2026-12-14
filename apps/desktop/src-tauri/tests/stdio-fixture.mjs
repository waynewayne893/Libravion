// Process fixture for Rust offline tests only. No real runtime or network access.
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

const emit = v => console.log(JSON.stringify(v))
const mode = process.argv[2] ?? 'allow'
const threadId = 'thread-1', turnId = 'turn-1'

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

for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line)
  const respond = result => emit({ id, result })
  switch (method) {
    case 'initialize':
      respond({})
      break
    case 'initialized':
      break
    case 'model/list':
      respond(
        params.cursor
          ? { data: modelsPage2, nextCursor: null }
          : { data: modelsPage1, nextCursor: 'page2' },
      )
      break
    case 'account/read':
      respond({ account: { type: 'chatgpt' } })
      break
    case 'account/rateLimits/read':
      respond({ ordinaryUsageAllowed: mode !== 'deny' })
      break
    case 'thread/resume':
    case 'thread/start': {
      assert.equal(params.approvalPolicy, 'never')
      assert.equal(params.sandbox, 'read-only')
      if (method === 'thread/start') assert.deepEqual(params.environments, [])
      const reqEffort = params.config?.model_reasoning_effort ?? null
      if (params.model === 'a' || params.model === 'b') {
        assert.ok(reqEffort, 'supported model must receive config.model_reasoning_effort')
      } else {
        assert.equal(params.config, undefined, 'unsupported/unknown model must not send effort override')
      }
      expectedEffort = reqEffort
      let echoedEffort = reqEffort
      if (mode === 'downgrade' && reqEffort === 'high') {
        echoedEffort = 'low'
      } else if (mode === 'no_echo') {
        echoedEffort = null
      }
      respond({
        model: params.model,
        thread: { id: threadId, status: { type: 'idle' } },
        modelProvider: 'openai',
        sandbox: { type: 'readOnly', networkAccess: false },
        approvalPolicy: 'never',
        reasoningEffort: echoedEffort,
      })
      break
    }
    case 'turn/start':
      assert.equal(params.threadId, threadId)
      assert.deepEqual(params.environments, [])
      assert.deepEqual(params.input, [{ type: 'text', text: 'hi', text_elements: [] }])
      assert.equal(params.effort ?? null, expectedEffort)
      respond({ turn: { id: turnId } })
      emit({ method: 'item/agentMessage/delta', params: { turnId, threadId, delta: 'hel' } })
      emit({ method: 'item/completed', params: { turnId, threadId, item: { type: 'agentMessage', text: 'hello' } } })
      emit({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } })
      break
    default:
      throw Error('unexpected method')
  }
}
