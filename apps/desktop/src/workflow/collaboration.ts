// Version 2 is a portable vocabulary, never a serialized workflow or a
// runnable graph of canvas lines. Reject unknown fields at every level.
import { roleNames, type Definition, type Role } from './contract.ts'
import { issue } from './model.ts'

type Task = { kind:'agent'; needs:'plainText'|'freshText'; role:Role; blindPeer?:number }
  | { kind:'human'; purpose:'input'|'handoff'|'synthesis' } | { kind:'approval' } | { kind:'checkpoint' }
export type Step = { task: Task; dependsOn: number[] }

const boundary = { maxAgentTurns:0, maxRetries:0, ttlMinutes:120, delegation:false, tools:false, extraBilling:false } as const
export type CollaborationTemplate = {
  format:1; version:2; collaboration:{ steps:Step[]; policy: typeof boundary & { parallel:number } }
}

export function collaborationPlan(steps:Step[], parallel:number): CollaborationTemplate {
  const template: CollaborationTemplate = { format:1, version:2, collaboration:{steps, policy:{...boundary,parallel}} }
  if (!isCollaboration(template)) throw '请核对循环依赖、复核来源及人工步骤。整个计划不能超过 16 层。'
  return template
}

export function reviewTemplate(): CollaborationTemplate {
  return { format:1, version:2, collaboration:{ policy:{ ...boundary, parallel:1 }, steps:[
    {task:{kind:'agent',role:'executor',needs:'plainText'},dependsOn:[]},
    {task:{kind:'human',purpose:'handoff'},dependsOn:[0]},
    {task:{kind:'agent',role:'auditor',needs:'freshText'},dependsOn:[1]},
    {task:{kind:'approval'},dependsOn:[0,1,2]},
  ] } }
}

const exact = (value: unknown, ...keys: string[]) => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v,i) => v === b[i])

function validStep(step: Step, count:number) {
  if (!exact(step, 'task','dependsOn') || !Array.isArray(step.dependsOn) || step.dependsOn.length >= count ||
      new Set(step.dependsOn).size !== step.dependsOn.length ||
      !step.dependsOn.every(n => Number.isInteger(n) && n >= 0 && n < count)) return false
  const t=step.task
  switch(t?.kind) {
    case 'agent': return exact(t,'kind','role','needs',...(t.blindPeer === undefined ? [] : ['blindPeer'])) &&
      typeof t.role === 'string' && Object.hasOwn(roleNames,t.role) &&
      (t.needs === 'plainText' || t.needs === 'freshText') && (t.blindPeer === undefined ||
        (t.role === 'auditor' && Number.isInteger(t.blindPeer) && t.blindPeer >= 0 && t.blindPeer < count))
    case 'human': return exact(t,'kind','purpose') && ['input','handoff','synthesis'].includes(t.purpose)
    case 'approval': case 'checkpoint': return exact(t,'kind')
    default: return false
  }
}

export function isCollaboration(value: unknown): value is CollaborationTemplate {
  const doc=value as CollaborationTemplate
  if (!exact(doc,'format','version','collaboration') || doc.version !== 2 || doc.format !== 1 ||
      !exact(doc.collaboration,'steps','policy')) return false
  const {steps, policy}=doc.collaboration
  if (!exact(policy,'parallel',...Object.keys(boundary)) || !Number.isInteger(policy.parallel) ||
      policy.parallel < 1 || policy.parallel > 4 ||
      Object.entries(boundary).some(([k,v]) => policy[k as keyof typeof boundary] !== v) ||
      !Array.isArray(steps) || steps.length < 2 || steps.length > 32 || !steps.every(s => validStep(s,steps.length))) return false

  // Each node must contribute to a single final human decision. There is
  // no ordering assumption, including for a later appended blind peer.
  const parents = steps.map(s=>s.dependsOn)
  const children = steps.map((_,i)=>steps.flatMap((s,j)=>s.dependsOn.includes(i)?[j]:[]))
  const sinks = steps.filter((_,i)=>!children[i]!.length)
  if (sinks.length !== 1 || sinks[0]?.task.kind !== 'approval' || !steps.some(s=>s.task.kind === 'agent')) return false
  const done = new Set<number>()
  for (let round=0; round<16 && done.size<steps.length; round++) {
    const ready = parents.flatMap((p,i)=>!done.has(i) && p.every(j=>done.has(j))?[i]:[])
    if (!ready.length) return false
    for (const i of ready) done.add(i)
  }
  if (done.size !== steps.length) return false
  return steps.every(({task:t,dependsOn:p},i) => {
    if (t.kind === 'human') return t.purpose === (!p.length ? 'input' :
      p.length === 1 && steps[p[0]!]!.task.kind === 'agent' ? 'handoff' : 'synthesis')
    if (t.kind !== 'agent') return true
    const peers = steps.filter(s=>s.task.kind === 'agent' && s.task.blindPeer === i)
    if (peers.length > 1 || t.needs !== (t.role === 'auditor' || peers.length ? 'freshText' : 'plainText')) return false
    if (t.role !== 'auditor') return true
    if (t.blindPeer !== undefined) {
      const other = steps[t.blindPeer]!
      return other.task.kind === 'agent' && other.task.role === 'executor' &&
        same(p,other.dependsOn) && same(children[i]!,children[t.blindPeer]!)
    }
    const ancestors=new Set(p)
    for (const j of ancestors) {
      if (steps[j]!.task.kind === 'agent') return true
      for (const k of parents[j]!) ancestors.add(k)
    }
    return false
  })
}

// Personalization may not change just one side of a blind comparison.
// Approvals and checkpoints remain separate from task inputs.
export function parameterStep(template: CollaborationTemplate, index: number) {
  const steps = template.collaboration.steps
  const task = steps[index]?.task
  return task?.kind === 'human' || task?.kind === 'agent' && task.blindPeer === undefined &&
    !steps.some(s => s.task.kind === 'agent' && s.task.blindPeer === index)
}

// When a template contains a blind comparison, expose a single joint
// field in the editor but require both explicit indices at the host boundary.
export function parameterPeer(template: CollaborationTemplate, index: number) {
  const steps = template.collaboration.steps
  const task = steps[index]?.task
  if (task?.kind !== 'agent') return undefined
  if (task.blindPeer !== undefined) return task.blindPeer
  const other = steps.findIndex(s => s.task.kind === 'agent' && s.task.blindPeer === index)
  return other < 0 ? undefined : other
}

export function matchesShape(t: CollaborationTemplate, def: Definition) {
  const {steps,policy} = t.collaboration
  const nodes = def.nodes
  return nodes.length === steps.length && def.policy.parallel === policy.parallel &&
    steps.every(({task,dependsOn},i) => {
      const n=nodes[i]!
      return n.kind === task.kind && same(dependsOn,n.dependsOn.map(id=>nodes.findIndex(x=>x.id===id))) &&
        (task.kind !== 'agent' || (n.role ?? 'executor') === task.role &&
          n.blindPeer === (task.blindPeer === undefined ? undefined : nodes[task.blindPeer]!.id))
    })
}

export function emptyDraft(t: CollaborationTemplate, goal:string, def:Definition) {
  const p=def.policy
  return !issue(def) && matchesShape(t,def) && def.goal === goal && p.maxAgentTurns === 0 &&
    p.maxRetries === 0 && !p.delegation && p.ttlMinutes === t.collaboration.policy.ttlMinutes &&
    def.nodes.every((n,i)=>n.agent === null && !n.fallback && n.id === 'step' + (i+1) &&
      !n.energy && !n.links.length && !n.context && !n.projectNotes?.length)
}
