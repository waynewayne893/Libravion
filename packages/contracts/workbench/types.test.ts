import type {Commands, Message, ProviderResult, Entities, WorkbenchProvider} from './contract.ts'

const request = {schemaVersion:'0.1.0', dataSource:'mock', requestId:'r'} as const
const query:Message = {...request, operation:'getSnapshot', payload:{projectId:null}}
const command:Commands = {...request, operation:'closeSession', expectedRevision:1,
  commandId:'c', payload:{sessionId:'s', mode:'tab'}}
const result:ProviderResult<string> = {ok:true,value:'accepted'}
// @ts-expect-error a success must not contain a problem
const ambiguous:ProviderResult<string> = {ok:true,value:'a',problem:{code:'x',reason:'x',retryable:false,evidenceId:null}}
// @ts-expect-error a command cannot omit the revision
const incomplete:Commands = {...request, commandId:'c', operation:'closeSession', payload:{sessionId:'s',mode:'tab'}}
// @ts-expect-error wrong payload for this operation
const wrong:Commands = {...command, operation:'claim'}
// @ts-expect-error no live data in this version
const live:Message = {...query,dataSource:'live'}
// @ts-expect-error unknown quota must not be represented by zero
const fake:Entities['Quota'] = {kind:'unknown',remaining:0,reason:'missing'}
// @ts-expect-error coordinator degradation is one canonical token
const typo:Entities['Coordinator'] = 'Low Quota'
declare const provider:WorkbenchProvider
void [query,command,result,ambiguous,incomplete,wrong,live,fake,typo]
export type DispatchResult = ReturnType<typeof provider.dispatch>
