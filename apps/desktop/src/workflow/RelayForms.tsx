import { useState } from 'react'
import { checkedStop, StopReview, type DraftCheck } from './StopReview'
import { TextField } from './Parts'
import { normalizeEvidence, relayEvidence } from './evidence'
import { lengthOf, lines } from './model'
import { operations, usedReference, type Change, type Operation, type RecordView, type Topic } from './relayProtocol'

type TextKey = Exclude<keyof Topic, 'ttlMinutes' | 'issue'>
const fields: [TextKey, string, number, number?][] = [
  ['title', '任务名称', 80], ['inputSha', '输入提交号（40 位）', 40],
  ['issuer', '发起人 GitHub 用户名', 39], ['receiver', '指定领取人 GitHub 用户名', 39],
  ['goal', '唯一目标', 512, 2], ['criteria', '验收方法与产物', 512, 2],
  ['limits', '限制、预算与停止条件', 512, 2], ['next', '唯一下一步', 256, 2],
]
const initial = { title:'', inputSha:'', issuer:'', receiver:'', goal:'', criteria:'', limits:'', next:'' }
const normalize = (s: string) => s.trim().toLowerCase()
const login = (s: string) => /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(s) && !s.includes('--')

export function Offer({ repo, disabled, onCreate }: { repo: string; disabled: boolean; onCreate: (topic: Topic) => void }) {
  const [values, setValues] = useState(initial)
  const [number, setNumber] = useState('')
  const [ttl, setTtl] = useState('60')
  const issuer = normalize(values.issuer)
  const receiver = normalize(values.receiver)
  const sha = normalize(values.inputSha)
  const valid = fields.every(([key,,max]) => values[key].trim() && lengthOf(values[key]) <= max) &&
    /^[1-9]\d*$/.test(number) && Number.isSafeInteger(Number(number)) && /^[a-f0-9]{40}$/.test(sha) &&
    !/^0+$/.test(sha) && login(issuer) && login(receiver) && issuer !== receiver &&
    /^\d+$/.test(ttl) && Number(ttl) >= 5 && Number(ttl) <= 10080
  return <section className="wf-stack">
    <p>只填写可对该任务参与人公开的内容。换人时会传递同一张卡的全部记录。不要填写凭据、原始日志或私人路径。</p>
    <div className="wf-fields">
      <TextField label="GitHub Issue 编号" value={number} onChange={setNumber} hint={repo} disabled={disabled} />
      <TextField label="有效分钟数" value={ttl} onChange={setTtl} hint="5 到 10080 分钟，退回不延时" disabled={disabled} />
    </div>
    <div className="wf-fields">{fields.map(([name, label, limit, rows]) =>
      <TextField key={name} label={label} limit={limit} value={values[name]} {...(rows ? { rows } : {})}
        disabled={disabled} onChange={v => setValues({ ...values, [name]: v })} />)}</div>
    <button tabIndex={0} type="button" className="wf-primary" disabled={disabled || !valid} onClick={() => onCreate({
      issue: 'https://github.com/' + repo + '/issues/' + number, ttlMinutes: Number(ttl), issuer, receiver, inputSha: sha,
      title: values.title.trim(), goal: values.goal.trim(), criteria: values.criteria.trim(),
      limits: values.limits.trim(), next: values.next.trim(),
    })}>生成本地接续卡</button>
  </section>
}

const tips: Record<Operation, string> = {
  claim: '核对目标、边界与输入后，把申请交给发起人。在原 Issue 确认唯一领取人前请勿开始。',
  confirm: '请在原 Issue 核对领取人、领取编号、授权和其他设备的状态，确保没有第二个领取人。',
  uncertain: '原进程、下游或副作用仍未核清时，请保持占用。不要在别处重试。',
  verifyStop: '旧版记录没有分项核对。请按原领取编号补证，不确定时请保持占用。',
  deliver: '先核对原实例与下游都已停止。尚不确定时请保留占用。交还不会被记为完成。',
  return: '核对旧尝试已停止、已产生的副作用和剩余预算后再指定领取人。最多三次尝试，截止时间不变。',
  accept: '请先按原判据核对交付证据，再填写本次独立的验收评论地址。',
  close: '关闭后不能继续领取。只登记决定，不会终止外部进程。',
}

export function Decision({ view, kind, disabled, onSave, back }: {
  view: RecordView; kind: Operation; disabled: boolean; onSave: (action: Change) => void; back: () => void
}) {
  const [main, setMain] = useState('')
  const [receiver, setReceiver] = useState(view.info.status.receiver)
  const [effects, setEffects] = useState('')
  const [stopped, setStopped] = useState('')
  const [form, setForm] = useState<DraftCheck>({})
  const [links, setLinks] = useState('')
  const [complete, setComplete] = useState(false)
  const [checked, setChecked] = useState(false)
  const comment = kind === 'confirm' || kind === 'accept'
  const labels = { claim:'', verifyStop:'', confirm:'领取登记评论地址', accept:'验收评论地址', uncertain:'未核清的事项',
    deliver:'交付摘要与未解决问题', return:'下一步与整改要求', close:'关闭原因' }
  const limit = kind === 'deliver' ? 512 : 256
  const evidence = lines(links.split('\n')).map(normalizeEvidence)
  const validEvidence = relayEvidence(view.card.topic.issue, evidence)
  const fresh = evidence.some(url => !usedReference(view, url) &&
    !url.toLowerCase().endsWith('/commit/' + view.card.topic.inputSha.toLowerCase()))
  const duplicate = evidence.some(url => url.includes('#issuecomment-') && usedReference(view, url))
  function value(): Change | null {
    if (kind === 'claim') return { kind, nonce: '' }
    const text = main.trim()
    if (kind !== 'verifyStop' && (!text || lengthOf(main) > limit)) return null
    if (kind === 'accept' || kind === 'confirm') {
      const prefix = view.card.topic.issue + '#issuecomment-'
      const address = normalize(text)
      if (usedReference(view, address) || view.info.expired) return null
      return address.startsWith(prefix) && /^[1-9]\d*$/.test(address.slice(prefix.length)) ? { kind, comment: address } : null
    }
    if (kind === 'uncertain') return { kind, detail: text }
    if (kind === 'return') return login(normalize(receiver)) && normalize(receiver) !== view.card.topic.issuer
      ? { kind, receiver: normalize(receiver), next: text } : null
    if (kind === 'close') return { kind, reason: text }
    const check = checkedStop(view, form, stopped, effects)
    if (!check || ![effects, stopped].every(s => !!s.trim() && lengthOf(s) <= 256)) return null
    if (kind === 'verifyStop') return { kind, check, effects: effects.trim(), stopped: stopped.trim() }
    if (!validEvidence || evidence.includes(check.comment) ||
        (complete && (check.instance === 'neverStarted' || !fresh || duplicate || view.info.expired))) return null
    return { kind, check, summary: text, effects: effects.trim(), stopped: stopped.trim(), evidence, complete }
  }
  const data = value()
  const revise = <T,>(write: (next: T) => void) => (next: T) => { setChecked(false); write(next) }
  return <fieldset className="wf-stack" disabled={disabled}>
    <legend>{operations[kind]}</legend>
    <p>{tips[kind]}</p>
    {kind === 'return' && <TextField label="下一位领取人" value={receiver} onChange={revise(setReceiver)} limit={39} />}
    {kind !== 'claim' && kind !== 'verifyStop' && <TextField label={labels[kind]} value={main} onChange={revise(setMain)} limit={limit}
      {...(comment ? { hint: view.card.topic.issue + '#issuecomment-…' } : { rows: 2 })} />}
    {(kind === 'deliver' || kind === 'verifyStop') && <>
      <StopReview form={form} change={revise(setForm)} />
      <TextField label="已经发生的操作" value={effects} onChange={revise(setEffects)} rows={2} limit={256} />
      <TextField label="原实例和下游停止依据" value={stopped} onChange={revise(setStopped)} rows={2} limit={256} />
      {!data && <small>请核对三项状态和证据类型，提供单独的停止核对评论及明确说明。未启动的任务只能交还。</small>}
    </>}
    {kind === 'deliver' && <>
      <TextField label="同库证据（每行一个）" value={links} onChange={revise(setLinks)} rows={3} hint="1–4 条 PR、提交、Actions 运行、Release 标签、其他 Issue 或原 Issue 的评论地址" />
      {links.trim() && !validEvidence && <small role="status">请填写同一仓库的完整地址，去掉重复项、查询参数和原 Issue 本身。</small>}
      <small>手工关联，未核验远端状态。请在摘要中说明实际结果。</small>
      {complete && (!fresh || duplicate) && <small role="status">请为本次交付提供新证据，领取、停止和验收须分别登记。</small>}
      {view.info.expired && <small>任务已到期，只能交还并核对记录。</small>}
      <label className="wf-line"><input type="checkbox" disabled={view.info.expired} checked={complete} onChange={e => revise(setComplete)(e.target.checked)} />
        已完成，提交验收（不选则交还未完成的任务）</label>
    </>}
    <label className="wf-line"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
      已人工核对原 Issue 和本次记录</label>
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={disabled} onClick={back}>取消记录</button>
      <button tabIndex={0} type="button" className="wf-primary" disabled={disabled || !checked || !data}
        onClick={() => data && checked && onSave(data)}>保存本次记录</button>
    </div>
  </fieldset>
}
