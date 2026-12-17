// Test-only ACP process. No DSH or network. A prompt that requires a
// permission reply or cancellation cannot finish until the host responds.
//
// The peer also reproduces the rc.3 profile behaviour: it materializes the
// four `profiles/acp` artifacts a real rc.3 boot writes, so the host sees
// the same tree it must verify. Two markers drive the independent
// counterexamples: `remove-profiles` deletes the profile group at startup,
// `home-patch-on-list` writes a home level patch while a list is answered.
import { createInterface } from 'node:readline'
import { existsSync, readFileSync, appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const config = JSON.parse(readFileSync(new URL('../src/dsh_native_fixture_config.json', import.meta.url)))
const cwd=process.cwd()
const sessions=new Set(['one','two'])
let injectNext=false
let count=0, pending, cancelCount=0

const PROFILE_FILES = [
  ['package.json', "{\n  \"name\": \"dsh-profile-acp\",\n  \"private\": true,\n  \"dependencies\": {},\n  \"dsh\": {\n    \"profile\": {\n      \"bundles\": [\n        \"@deepseek-ai/dsh-base\",\n        \"@deepseek-ai/dsh-acp-app\"\n      ]\n    }\n  }\n}\n"],
  ['cordis.patch.yml', "# Your patch layer for this dsh profile, applied after every bundle layer:\n# a top-level YAML array of loader patch entries (id-targeted config\n# overrides, disables, and insert lists; `!!js` expressions allowed).\n[]\n"],
  ['cordis.yml', "# dsh profile root \u2014 an empty entry list. The tree is composed as patches:\n# each bundle in package.json's dsh.profile.bundles, then cordis.patch.yml, then any\n# --patch overlays. Edit cordis.patch.yml, not this file.\n[]\n"],
  ['pnpm-workspace.yaml', "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n"],
]

const home = process.env.DSH_HOME
if (home) {
  const acp = join(home, 'profiles', 'acp')
  mkdirSync(acp, { recursive: true })
  for (const [name, bytes] of PROFILE_FILES) writeFileSync(join(acp, name), bytes)
}

const send = obj => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n')
const reply=(id,result={})=>send({id,result})
const finish=reason=>{reply(pending,{stopReason:reason});pending=null}
createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params:p,result}=JSON.parse(line)
  if (injectNext || existsSync('inject')) {
    const mode=injectNext?'stray':readFileSync('inject','utf8')
    if(mode==='reply')reply(4,{stopReason:'end_turn'})
    else send({method:'session/update',params:{sessionId:'one',update:{
      sessionUpdate:mode==='topology'?'config_option_update':'usage_update',used:1,size:100
    }}})
    injectNext=false
  }
  switch(method){
    case 'initialize':
      // The counterexample removes the whole profile group right before the
      // handshake answer, so the host observes the removal deterministically.
      if (home && existsSync('remove-profiles')) rmSync(join(home,'profiles'), { recursive: true, force: true })
      return reply(id,{protocolVersion:1,agentInfo:{name:'synthetic',version:'1'},agentCapabilities:{sessionCapabilities:{resume:{},list:{},close:{}}}})
    case 'session/new':return reply(id,{sessionId:['one','two'][count++],configOptions:config})
    case 'session/resume':appendFileSync('resume-count','1');return reply(id,{configOptions:config})
    case 'session/close':return reply(id,{})
    case 'session/list':
      if (home && existsSync('home-patch-on-list')) writeFileSync(join(home,'cordis.patch.yml'), '[]\n')
      return reply(id,{sessions:[...sessions].map(sessionId=>({sessionId,cwd}))})
    case 'session/set_config_option':
      config.find(c=>c.id===p.configId).currentValue=p.value
      if(p.value==='max')config[0].currentValue=config[0].options[0].options[0].value
      return reply(id,{configOptions:config})
    case 'session/prompt':{
      pending=id
      const text=p.prompt[0].text
      appendFileSync('dispatch-count','1')
      const sessionId=text==='wrong'?'two':p.sessionId
      const update=data=>send({method:'session/update',params:{sessionId,update:data}})
      if(text.startsWith('during-'))injectNext=true
      if(text==='stray'){finish('end_turn');update({sessionUpdate:'tool_call'});return}
      if(text==='unexpected')send({id:77,method:'fs/read_text_file',params:{sessionId}})
      if(text==='private-request'||text==='foreign-thought'){
        send({method:'session/update',...(text==='private-request'?{id:78}:{}),params:{
          sessionId:text==='foreign-thought'?'two':sessionId,
          update:{sessionUpdate:'agent_thought_chunk',content:{text:'DO_NOT_RETAIN'}}
        }})
      }
      update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'DO_NOT_RETAIN'}})
      process.stderr.write('DO_NOT_RETAIN\n')
      update({sessionUpdate:'agent_message_chunk',messageId:'m1',content:{type:'text',text:'hello'}})
      update({sessionUpdate:'usage_update',used:7,size:2048})
      if(text==='topology'){
        finish('end_turn')
        update({sessionUpdate:'config_option_update',configOptions:[]})
        return
      }
      if(text==='crash')return setTimeout(()=>process.exit(17),30)
      if(text==='wait')return
      if(text==='permission')return send({id:810,method:'session/request_permission',params:{sessionId}})
      return setTimeout(()=>finish('end_turn'),100)
    }
    case 'session/cancel':
      appendFileSync('cancel-count','1')
      if(++cancelCount>1)process.exit(19)
      return setTimeout(()=>finish('cancelled'),100)
    default:
      if(id===810 && result?.outcome?.outcome==='cancelled')return finish('refusal')
      process.exit(24)
  }
})
