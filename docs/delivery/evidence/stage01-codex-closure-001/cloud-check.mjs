// Run with Node 24 from repository root. Only pure tests, no UI or native calls.
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import {test} from 'node:test'
import assert from 'node:assert/strict'
const base = pathToFileURL(process.cwd() + '/apps/desktop/')
const read = path => readFileSync(new URL(path, base), 'utf8')
const model = new URL('src/tier1aDisclosureModel.ts', base).href
const client = new URL('src/tier1aHostClient.ts', base).href
const calls = []
globalThis.capture = (name, args) => {
  calls.push([name,args])
  return Object.fromEntries(globalThis.fields.map(k=>[k,({admissionStatus:'disabled_pending_auth_b4',liveLaunchAllowed:false,disclosureVersion:'v',disclosureAccepted:false,rebootRecoveryRequired:false,knownResidualBlocked:false})[k]??null]))
}
registerHooks({resolve(spec, context, next){
  if(context.parentURL===client){
    if(spec==='./tier1aDisclosureModel') return {url:model,shortCircuit:true}
    if(spec==='@tauri-apps/api/core') return {url:'data:text/javascript,export const invoke=globalThis.capture',shortCircuit:true}
  }
  return next(spec,context)
}})
const {canonicalTier1aDisclosureContent,defaultTier1aHostPort} = await import(client)
globalThis.fields = (await import(model)).TIER1A_HOST_SNAPSHOT_FIELDS
test('canonical TS bytes match embedded Rust text',()=>{
  assert.equal(canonicalTier1aDisclosureContent(),read('src-tauri/src/tier1a_disclosure_canonical.txt'))
})
test('mocked IPC forwards only UI acknowledgement fields and project', async()=>{
  const acceptance={disclosureVersion:'v',acceptedBy:'offline',acceptedAt:'test',contentSha256:'a'.repeat(64)}
  await defaultTier1aHostPort.recordDisclosure({...acceptance,pinSha256:'x',summarySha256:'x'},7)
  assert.deepEqual(calls,[['tier1a_record_disclosure',{acceptance,projectId:7}]])
})
for (const [file,begin,end,count] of [
  ['tier1a-disclosure','const FORBIDDEN_CLAIMS','// --- status banner',10],
  ['stage01-tier1a-integration','const EXPECTED_RUST_CANONICAL_SHA256',"test('F-03: Tier1aHostSurface",2]
]) {
  const source=read('test/'+file+'.test.mjs')
  const selected=source.slice(source.indexOf(begin),source.indexOf(end))
    .replace(/const .* = await loadDesktopModule\(.*\)\n/g,'')
  assert.equal(selected.match(/^test\(/gm).length,count)
  const prelude=`import {test} from 'node:test'; import assert from 'node:assert/strict';
    import * as model from '${model}';
    import {computeTier1aDisclosureContentSha256,parseTier1aHostSnapshot} from '${client}';\n`
  await import('data:text/javascript;base64,'+Buffer.from(prelude+selected).toString('base64'))
}
