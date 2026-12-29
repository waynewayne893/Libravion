import { usedReference } from './relayProtocol'
import type { RecordView, StopCheck } from './relayProtocol'
import { TextField } from './Parts'

const options = {
  instance: { exited: '已退出', neverStarted: '从未启动' },
  downstream: { exited: '已全部退出', none: '没有下游任务' },
  effects: { recorded: '已逐项记录', none: '确认没有发生操作' },
  source: { hostExit: '宿主退出回执', externalExit: '外部服务终态记录', noLaunch: '未启动记录' },
} as const
const labels = { instance: '原实例状态', downstream: '下游状态', effects: '副作用核对', source: '停止证据类型' }
type Key = keyof typeof options
const fields = Object.keys(options) as Key[]
export type DraftCheck = Partial<Omit<StopCheck,'claim'>>

function unresolved(value: string) {
  const text = value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  return !text || /tbd|todo|unknown|unverified|pending|uncertain|unconfirmed|stillrunning|notstopped|notconfirmed|未退出|未停止|未结束|未核对|未核清|未确认|不确定|不明|未知|待核|待定|待确认|待查|仍在运行|尚在运行|无法确认|还在运行/.test(text)
}

export function checkedStop(view: RecordView, form: DraftCheck, stopped: string, effects: string): StopCheck | null {
  const { instance, downstream, source, effects: result } = form
  const comment = (form.comment ?? '').trim().toLowerCase()
  const claim = [...view.card.events].reverse().find(e => e.action.kind === 'claim')?.action
  if (!instance || !downstream || !source || !result || claim?.kind !== 'claim') return null
  if (instance === 'neverStarted'
    ? source !== 'noLaunch' || downstream !== 'none' || result !== 'none'
    : source === 'noLaunch') return null
  const start = view.card.topic.issue + '#issuecomment-'
  if (!comment.startsWith(start) || !/^[1-9]\d*$/.test(comment.slice(start.length)) ||
      unresolved(stopped) || unresolved(effects) || usedReference(view, comment)) return null
  return { instance, downstream, source, effects: result, claim: claim.nonce, comment }
}

export function StopReview({ form, change }: { form: DraftCheck; change: (form: DraftCheck) => void }) {
  return <fieldset className="wf-stack">
    <legend>逐项核对停止证据</legend>
    <small>请先核对本次领取编号。任何一项未知都应保留占用。这里只登记人工核对，不会停止进程或改变运行权限。</small>
    {fields.map(key => <label key={key}>{labels[key]}
      <select aria-label={labels[key]} value={form[key] ?? ''}
        onChange={e => change({ ...form, [key]: e.target.value })}>
        <option value="">尚未核清</option>
        {Object.entries(options[key]).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </label>)}
    <TextField label="本次停止核对评论地址" value={form.comment ?? ''} limit={256}
      hint="原 Issue 下单独登记的评论，请勿复用其他步骤的地址。" onChange={comment => change({ ...form, comment })} />
  </fieldset>
}

export function StopReceipt({ check }: {check: StopCheck}) {
  return <>
    <small>人工核对 · {options.instance[check.instance]} · {options.downstream[check.downstream]} · {options.effects[check.effects]}</small>
    <p className="wf-text">{options.source[check.source]} · <code>{check.comment}</code></p>
  </>
}
