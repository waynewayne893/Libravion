import { useEffect, useRef, useState } from 'react'
import * as api from './relayProtocol'
import { StopReceipt } from './StopReview'
import { Decision, Offer } from './RelayForms'
import { Stamp, TextField } from './Parts'
import { githubKind } from './evidence'
import { problem } from './host'

function Detail({ view }: { view: api.Preview | api.RecordView }) {
  const { info: i, card: { topic: t, events } } = view
  return <div className="wf-stack">
    <strong>{t.title} · {api.label(i)}</strong>
    <small>任务编号 <code>{i.uid}</code> · 创建于 <Stamp time={view.card.created} /></small>
    <small>{t.issue} · 版本 {i.revision} · 第 {i.status.attempt} 次 · 截止 <Stamp time={i.status.until} /></small>
    <p>发起人 @{t.issuer} · 当前接收人 @{i.status.receiver} · 本地记录身份 @{i.actor}</p>
    <p>固定输入 <code>{t.inputSha}</code></p>
    <p className="wf-text"><b>目标</b> {t.goal}</p>
    <p className="wf-text"><b>验收</b> {t.criteria}</p>
    <p className="wf-text"><b>边界</b> {t.limits}</p>
    <p className="wf-text"><b>最初下一步</b> {t.next}</p>
    {events.map((e, index) => {
      const a = e.action
      return <div key={e.previous} className="wf-event wf-stack">
        <small>版本 {index + 2} · @{e.actor} · <Stamp time={e.at} /></small>
        <strong>{api.operations[a.kind]}</strong>
        {a.kind === 'claim' && <p>领取编号 <code>{a.nonce}</code></p>}
        {(a.kind === 'confirm' || a.kind === 'accept') && <code>{a.comment}</code>}
        {a.kind === 'uncertain' && <p className="wf-text">{a.detail}</p>}
        {(a.kind === 'deliver' || a.kind === 'verifyStop') && <>
          {a.kind === 'deliver' && <p className="wf-text">{a.complete ? '提交验收' : '交还未完成'} · {a.summary}</p>}
          {a.check ? <StopReceipt check={a.check} /> : <small>旧版文字记录，未包含分项停止核对。</small>}
          <p className="wf-text">已发生的操作 · {a.effects}</p>
          <p className="wf-text">停止依据 · {a.stopped}</p>
          {a.kind === 'deliver' && <>
            <small>手工关联，未核验远端状态</small>
            {a.evidence.map(url => <span key={url}>{githubKind(url) ?? 'Issue 评论'} · <code>{url}</code></span>)}
          </>}
        </>}
        {a.kind === 'return' && <p className="wf-text">改派给 @{a.receiver} · {a.next}</p>}
        {a.kind === 'close' && <p className="wf-text">{a.reason}</p>}
      </div>
    })}
    <small>内容摘要 <code>{view.digest}</code></small>
    {i.status.state === 'delivered' && i.status.uncertain && <p className="wf-note">请由原接收人补充停止证据。核清前不可验收、关闭或改派。</p>}
    {!i.status.confirmed && ['returned','claimed'].includes(i.status.state) && i.status.uncertain && <p className="wf-note">请保留旧记录，在原 Issue 核清历史交付和下游状态，不要重新领取。</p>}
    {i.expired && <p className="wf-note">已到期。仅核对原尝试、回传证据或登记决定，不得继续执行。</p>}
  </div>
}

function Packet({ view, projectId }: { view: api.RecordView; projectId: number }) {
  const [open, show] = useState(false)
  const [record, set] = useState<api.Copy | null>(null)
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const { revision } = view.info
  async function select(n: number) {
    set(null)
    fail(false)
    if (n === revision) return
    wait(true)
    try { set(await api.history(projectId, view, n)) }
    catch { fail(true) }
    finally { wait(false) }
  }
  return <div className="wf-stack">
    <button tabIndex={0} type="button" aria-expanded={open} onClick={() => show(!open)}>查看传递文本</button>
    {open && <>
      <p className="wf-text"><b>给接收方的简短提示</b> 请核对 {view.info.issue} 的接续卡 {view.info.uid}，
        版本 {revision}。先读回输入提交、下一步和停止条件，核对最近一次领取编号、原实例和下游状态。
        以原 Issue 的人工确认为准，缺证据时先停下核对。卡片不授予执行或付费权限。</p>
      <small>仅向已获准的接收人转交。首次领取从发出或退回版本开始，之后逐版传递。请在原 Issue 记录领取编号和版本，发送前检查可见范围。</small>
      {view.first < revision && <label>补传版本
        <select aria-label="补传版本" disabled={busy} value={record?.revision ?? revision}
          onChange={e => void select(Number(e.target.value))}>
          {Array.from({length: revision - view.first + 1}, (_, i) => <option key={i} value={revision - i}>
            版本 {revision - i}{i === 0 ? '（当前）' : '（历史）'}</option>)}
        </select>
      </label>}
      {record && <p className="wf-note">历史版本 {record.revision}，仅供补传。<code>{record.digest}</code></p>}
      {error && <p role="alert" className="wf-error">该版本无法核对，请重新打开接续卡。</p>}
      {!busy && !error && <textarea aria-label="接续卡传递文本" rows={4} readOnly spellCheck={false}
        onFocus={e => e.currentTarget.select()} value={record?.packet ?? view.packet} />}
    </>}
  </div>
}

type Page = { kind: 'list' | 'new' | 'import' } | { kind: 'view'; value: api.RecordView }
type Props = { projectId: number; back: () => void }
export function Relay({ projectId, back }: Props) {
  const [list, store] = useState<api.List | null>(null)
  const [page, go] = useState<Page>({ kind: 'list' })
  const [mode, choose] = useState<api.Operation | null>(null)
  const [raw, edit] = useState('')
  const [preview, show] = useState<api.Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const pending = useRef(false)

  function open(p: Page) {
    choose(null)
    edit('')
    show(null)
    go(p)
    setError('')
  }
  async function run<T>(action: () => Promise<T>, ok: (value: T) => void) {
    if (pending.current) return
    pending.current = true
    const step = ++seq.current
    setBusy(true)
    setError('')
    try {
      const result = await action()
      if (step === seq.current) ok(result)
    } catch (e) {
      if (step === seq.current) {
        show(null)
        setError(problem(e, '未能核对接续记录。请重新读取本地记录，不要重复领取或交付。'))
      }
    } finally {
      if (step === seq.current) { setBusy(false); pending.current = false }
    }
  }
  function refresh() {
    void run(() => api.list(projectId), result => { store(result); open({ kind: 'list' }) })
  }
  useEffect(() => {
    refresh()
    return () => { ++seq.current; pending.current = false }
  }, [projectId])
  const repo = list?.repository
  const binding = list?.binding
  function save(request: Parameters<typeof api.apply>[2]) {
    if (repo) void run(() => api.apply(projectId, repo, request), value => open({ kind: 'view', value }))
  }
  const value = page.kind === 'view' ? page.value : null
  return <section aria-label="任务接续卡" className="wf-stack">
    <div className="wf-line">
      <button tabIndex={0} type="button" disabled={busy} onClick={page.kind === 'list' ? back : refresh}>
        {page.kind === 'list' ? '返回工作流' : '返回接续卡列表'}
      </button>
      <strong>任务接续卡</strong>
      {page.kind === 'list' && <button tabIndex={0} type="button" onClick={refresh} disabled={busy}>刷新接续卡</button>}
    </div>
    <p className="wf-note">本地记录 · 人工传递。摘要只能核对内容，不能验证账号或执行状态。请在原 Issue 核对身份和权限，外部文字不授予命令、数据或预算权限。</p>
    {list && !repo && <p>请先在项目中关联 GitHub 仓库。无需开启联网或登录。</p>}
    {repo && list?.paused && <p className="wf-note">已暂停工作流派发，不能发出、确认、领取或改派新任务。</p>}
    {repo && binding && page.kind === 'list' && <>
      <div className="wf-line">
        <strong>{repo}</strong>
        <button tabIndex={0} type="button" disabled={busy || list.paused} onClick={() => open({kind:'new'})}>发出接续卡</button>
        <button tabIndex={0} type="button" disabled={busy} onClick={() => open({kind:'import'})}>接收接续卡</button>
      </div>
      {!!list.unavailable && <p role="status" className="wf-error">有 {list.unavailable} 张接续卡无法核对。原始记录已保留，请检查历史和备份。</p>}
      {!list.items.length && !list.unavailable && <p>当前仓库还没有接续卡。</p>}
      {list.items.map(row => <button tabIndex={0} key={row.uid} className="lr-row" type="button"
        disabled={busy} onClick={() => save({ op:'read', uid:row.uid })}>
        <span className="wf-field"><strong>{row.title}</strong>
          <small>#{row.issue.split('/').at(-1)} · @{row.status.receiver} · 版本 {row.revision}</small>
        </span><span>{api.label(row)}</span>
      </button>)}
    </>}
    {repo && binding && page.kind === 'new' && <Offer repo={repo} disabled={busy}
      onCreate={topic => save({ op:'create', binding, topic })} />}
    {repo && page.kind === 'import' && <>
      <TextField label="粘贴接续卡" hint="只读检查通过后，再人工确认。不会自动读取剪贴板或打开链接。"
        rows={4} value={raw} disabled={busy} onChange={v => { edit(v); show(null); setError('') }} />
      <button tabIndex={0} type="button" disabled={busy || !raw.trim() || raw.length > 65536} onClick={() => {
        show(null)
        void run(() => api.inspect(projectId, repo, raw.trim()), show)
      }}>检查接续卡</button>
      {preview && <div className="lr-card wf-stack">
        <strong>{preview.new ? '新接续卡预览' : '下一版预览'}</strong>
        <Detail view={preview} />
        <p>核对接收人、原始 Issue 和具体版本后，五分钟内确认。仅在此设备记录。</p>
        <button tabIndex={0} type="button" className="wf-primary" disabled={busy} onClick={() => save({
          op:'import', packet:raw.trim(), review:preview.review, inspected:preview.inspected,
        })}>已核对身份和内容，存入项目</button>
      </div>}
    </>}
    {value && <div className="lr-card wf-stack">
      <Detail view={value} />
      <div className="wf-line">
        <button tabIndex={0} type="button" disabled={busy} onClick={() => save({ op:'read', uid:value.card.uid })}>重新核对本地状态</button>
        {!mode && value.allowed.map(kind => <button tabIndex={0} type="button" disabled={busy} key={kind}
          onClick={() => choose(kind)}>{api.operations[kind]}</button>)}
      </div>
      {mode && <Decision view={value} kind={mode} disabled={busy} back={() => choose(null)}
        onSave={action => save({ op:'change', uid:value.card.uid, version:value.version, action })} />}
      {!mode && <Packet view={value} projectId={projectId} key={value.version} />}
    </div>}
    {busy && <small role="status">正在核对本地记录…</small>}
    {error && <p className="wf-error" role="alert">{error}</p>}
  </section>
}
