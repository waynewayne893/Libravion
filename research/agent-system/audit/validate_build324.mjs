// Pure TypeScript validator only. No Tauri IPC, no network. Node 24+.
// Arguments: fixed #55 snapshot directory, draft JSON file(s).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const src=resolve(process.argv[2],'apps/desktop/src');
const pins = JSON.parse(readFileSync(new URL('./build324-ui-pins.json',import.meta.url),'utf8'));
for(const [path,pin] of Object.entries(pins)) {
  const data=readFileSync(resolve(src,path));
  assert.equal(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'),pin,path);
}
const {issue}=await import(pathToFileURL(resolve(src,'workflow/model.ts')));
const paths=process.argv.slice(3); assert.ok(paths.length);
let drafts=0, rejects=0, boundaryAccepted=0;
for(const path of paths){
  const {definition:d}=JSON.parse(readFileSync(path,'utf8'));
  assert.equal(issue(d),''); assert.equal(d.policy.maxAgentTurns,0); assert.equal(d.policy.delegation,false);
  assert.ok(d.nodes.filter(n=>n.kind==='agent').every(n=>n.agent===null)); drafts++;
  if(!d.nodes.some(n=>n.blindPeer))continue;
  for(const change of [
    d=>{d.nodes[2].context='answer marker'},
    d=>{d.nodes[2].dependsOn=['produce']},
    d=>{d.nodes[1].agent=d.nodes[2].agent='codex'},
    d=>{d.nodes[3].dependsOn=['produce']},
    d=>{d.nodes[1].role='planner'},
    d=>{d.nodes[2].links=['worktree:extra']}
  ]){const bad=structuredClone(d);change(bad);assert.ok(issue(bad)); rejects++}
  // Both receive identical already-contaminated text. Shape validation cannot
  // decide whether human-supplied text or an external file contains an answer.
  const common=structuredClone(d); common.nodes[1].context=common.nodes[2].context='Synthetic preceding answer marker';
  assert.equal(issue(common),'');boundaryAccepted++;
  // UI permits six labels; host routing catalog supports four (static Rust read).
  const unsupported=structuredClone(d);unsupported.nodes[1].agent='cursor';
  assert.equal(issue(unsupported),'');boundaryAccepted++;
  const duplicate=structuredClone(d);duplicate.nodes[1].dependsOn.push('freeze');duplicate.nodes[2].dependsOn.push('freeze');
  assert.equal(issue(duplicate),'');boundaryAccepted++; // Rust validate rejects duplicate deps.
  const unauthFallback=structuredClone(d);unauthFallback.nodes[1].agent='codex';unauthFallback.nodes[2].agent='antigravity';unauthFallback.nodes[2].fallback='codex';
  assert.equal(issue(unauthFallback),'');boundaryAccepted++; // assign must re-check runtime history.
}
console.log(JSON.stringify({draftsAccepted:drafts,invalidPairMutationsRejected:rejects,staticBoundaryInputsAccepted:boundaryAccepted,actualDispatch:false}));
