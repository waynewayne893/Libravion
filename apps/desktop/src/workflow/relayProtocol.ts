import { invoke } from '@tauri-apps/api/core'
import { relayEvidence } from './evidence'
import { conversationText } from '../conversationText'

export type Topic = {
  issue: string; title: string; inputSha: string; goal: string; criteria: string
  limits: string; next: string; issuer: string; receiver: string; ttlMinutes: number
}
export type StopCheck = {
  claim: string; comment: string; instance: 'exited' | 'neverStarted'; downstream: 'exited' | 'none'
  effects: 'recorded' | 'none'; source: 'hostExit' | 'externalExit' | 'noLaunch'
}
export type Change =
  | { kind: 'claim'; nonce: string }
  | { kind: 'confirm' | 'accept'; comment: string }
  | { kind: 'uncertain'; detail: string }
  | { kind: 'deliver'; complete: boolean; summary: string; effects: string; stopped: string; evidence: string[]; check?: StopCheck }
  | { kind: 'verifyStop'; effects: string; stopped: string; check: StopCheck }
  | { kind: 'return'; receiver: string; next: string }
  | { kind: 'close'; reason: string }
export type Operation = Change['kind']
type Event = { at: number; previous: string; actor: string; action: Change }
type Card = { uid: string; created: number; topic: Topic; events: Event[] }
type Phase = 'offered' | 'claimed' | 'delivered' | 'accepted' | 'returned' | 'closed'
export type Summary = {
  uid: string; revision: number; title: string; issue: string; updatedAt: number; actor: string
  issuer: boolean; expired: boolean
  status: { state: Phase; receiver: string; attempt: number; until: number; confirmed: boolean; uncertain: boolean; complete: boolean }
}
export type List = { repository: string | null; binding: string | null; paused: boolean; unavailable?: number; items: Summary[] }
type Overview = { info: Summary; card: Card; digest: string }
export type Preview = Overview & { new: boolean; inspected: number; review: string }
export type RecordView = Overview & { allowed: Operation[]; version: string; first: number; packet: string }
export type Copy = { digest: string; revision: number; packet: string }
type Request =
  | { op: 'list' }
  | { op: 'read'; uid: string }
  | { op: 'create'; binding: string; topic: Topic }
  | { op: 'inspect'; packet: string }
  | { op: 'import'; packet: string; review: string; inspected: number }
  | { op: 'change'; uid: string; version: string; action: Change }
  | { op: 'export'; uid: string; version: string; revision: number }

export function usedReference(view: RecordView, url: string) {
  return view.card.events.some(({ action }) =>
    ('comment' in action && action.comment === url) ||
    ('check' in action && action.check?.comment === url) ||
    (action.kind === 'deliver' && action.evidence.some(item => item.toLowerCase() === url.toLowerCase())))
}

export const operations: Record<Operation, string> = {
  claim: '申请领取', confirm: '确认领取人', uncertain: '报告状态未知', deliver: '交付或交还',
  verifyStop: '补充停止核对', return: '退回或改派', accept: '登记验收', close: '关闭任务',
}
const stages: Record<Phase, string> = {
  offered: '待领取', claimed: '等待确认领取人', delivered: '待验收', accepted: '已登记验收',
  returned: '待重新领取', closed: '已关闭',
}
export function label(item: Summary) {
  const { status: s } = item
  let title = stages[s.state]
  if (s.state === 'claimed' && s.confirmed) title = s.uncertain ? '状态未知，保留占用' : '已确认领取，执行情况待回传'
  if (s.state === 'delivered' && s.complete && item.expired) title = '仅可核对记录'
  if (s.state === 'delivered' && !s.complete) title = '已交还，未完成'
  if (s.state === 'delivered' && s.uncertain) title = '停止待核对，保留占用'
  if ((s.state === 'returned' || (s.state === 'claimed' && !s.confirmed)) && s.uncertain) title = '旧版退回，暂停领取'
  return item.expired && !['closed','accepted'].includes(s.state) ? '已到期 · ' + title : title
}

const valid = (ok: unknown) => { if (!ok) throw Error('invalid handoff') }
const exact = (s: string, n = 64) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s)
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
const plain = (s: string) => typeof s === 'string' && !!s.trim() && conversationText(s) === s
const login = (s: string) => plain(s) && /^[a-z0-9-]{1,39}$/.test(s)
const call = <T>(projectId: number, request: Request) =>
  invoke<T>('workflow_request', { projectId, request: { op: 'relay', request } })

function summary(i: Summary, repo: string) {
  const s = i.status
  valid(exact(i.uid, 32) && plain(i.title) && i.issue.startsWith('https://github.com/' + repo + '/issues/') &&
    /^[1-9]\d*$/.test(i.issue.split('/').at(-1) ?? '') && positive(i.revision) && i.revision <= 17 &&
    login(i.actor) && login(s.receiver) && Object.hasOwn(stages, s.state) &&
    positive(i.updatedAt) && positive(s.until) && positive(s.attempt) && s.attempt <= 3 &&
    [i.issuer, i.expired, s.confirmed, s.uncertain, s.complete].every(b => typeof b === 'boolean'))
}

function checkStop(check: StopCheck) {
  valid(check && exact(check.claim, 32) && plain(check.comment) &&
    (check.effects === 'none' || check.effects === 'recorded') &&
    (check.downstream === 'none' || check.downstream === 'exited') &&
    ((check.instance === 'exited' && ['hostExit','externalExit'].includes(check.source)) ||
      (check.instance === 'neverStarted' && check.source === 'noLaunch' && check.downstream === 'none' && check.effects === 'none')))
}

function event(e: Event, issue: string) {
  const a = e.action
  valid(login(e.actor) && positive(e.at) && exact(e.previous) && Object.hasOwn(operations, a.kind))
  switch (a.kind) {
    case 'claim': return valid(exact(a.nonce, 32))
    case 'confirm': case 'accept': return valid(plain(a.comment))
    case 'uncertain': return valid(plain(a.detail))
    case 'verifyStop':
      checkStop(a.check)
      return valid(plain(a.effects) && plain(a.stopped))
    case 'deliver':
      if (a.check !== undefined) checkStop(a.check)
      return valid([a.summary, a.effects, a.stopped].every(plain) && typeof a.complete === 'boolean' &&
        Array.isArray(a.evidence) && a.evidence.every(plain) && relayEvidence(issue, a.evidence))
    case 'return': return valid(login(a.receiver) && plain(a.next))
    case 'close': return valid(plain(a.reason))
  }
}

function overview(view: Overview, repo: string) {
  const { info, card } = view
  const t = card.topic
  summary(info, repo)
  valid(exact(view.digest) && card.uid === info.uid && t.title === info.title && t.issue === info.issue &&
    exact(t.inputSha, 40) && login(t.issuer) && login(t.receiver) && t.issuer !== t.receiver &&
    [t.goal,t.criteria,t.next,t.limits].every(plain) && positive(t.ttlMinutes) && t.ttlMinutes >= 5 && t.ttlMinutes <= 10080 &&
    positive(card.created) && info.status.until === card.created + t.ttlMinutes * 60_000 &&
    Array.isArray(card.events) && card.events.length + 1 === info.revision)
  card.events.forEach(e => event(e, t.issue))
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k =>
    Object.hasOwn(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

function envelope(value: string, digest: string, card: Card) {
  valid(plain(value) && new TextEncoder().encode(value).length <= 65536)
  const verified = card.events.some(({ action }) => action.kind === 'verifyStop' ||
    (action.kind === 'deliver' && action.check !== undefined))
  valid(same(JSON.parse(value), { protocol: verified ? 'libravion.task.v2' : 'libravion.task.v1', digest, card }))
}

export async function list(projectId: number) {
  const result = await call<List>(projectId, { op: 'list' })
  valid(Array.isArray(result.items) && typeof result.paused === 'boolean')
  const repo = result.repository
  valid(result.unavailable === undefined || result.unavailable === 0 || positive(result.unavailable))
  if (repo === null) valid(result.binding === null && result.items.length === 0 && !result.unavailable)
  else {
    valid(plain(repo) && /^[a-z0-9-]+\/[a-z0-9._-]+$/.test(repo) && exact(result.binding ?? ''))
    result.items.forEach(i => summary(i, repo))
    valid(new Set(result.items.map(i => i.uid)).size === result.items.length)
  }
  return result
}

export async function inspect(projectId: number, repo: string, packet: string) {
  const result = await call<Preview>(projectId, { op: 'inspect', packet })
  overview(result, repo)
  valid(exact(result.review) && positive(result.inspected) && typeof result.new === 'boolean')
  envelope(packet, result.digest, result.card)
  return result
}

type Write = Exclude<Request, { op: 'list' | 'inspect' | 'export' }>
export async function apply(projectId: number, repo: string, request: Write) {
  const result = await call<RecordView>(projectId, request)
  overview(result, repo)
  valid(exact(result.version) && positive(result.first) && result.first <= result.info.revision &&
    Array.isArray(result.allowed) && result.allowed.every(a => Object.hasOwn(operations, a)))
  if (result.info.status.state === 'delivered' && result.info.status.uncertain) {
    valid(result.allowed.every(kind => kind === 'verifyStop' && !result.info.issuer))
  }
  const status = result.info.status
  if (result.allowed.includes('accept')) {
    valid(!result.info.expired && result.info.issuer && status.state === 'delivered' && status.complete && !status.uncertain)
  }
  if (status.uncertain && !status.confirmed && ['returned','claimed'].includes(status.state)) valid(!result.allowed.length)
  envelope(result.packet, result.digest, result.card)
  if ('uid' in request) valid(request.uid === result.card.uid)
  if (request.op === 'import') envelope(request.packet, result.digest, result.card)
  return result
}

export async function history(projectId: number, view: RecordView, revision: number) {
  const result = await call<Copy>(projectId, { op: 'export', uid: view.card.uid, version: view.version, revision })
  valid(positive(revision) && revision >= view.first && revision <= view.info.revision &&
    revision === result.revision && exact(result.digest) &&
    result.digest === (view.card.events[revision - 1]?.previous ?? view.digest))
  envelope(result.packet, result.digest, { ...view.card, events: view.card.events.slice(0, revision - 1) })
  return result
}
