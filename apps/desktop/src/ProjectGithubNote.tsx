import { useLayoutEffect, useRef, useState } from 'react'
import { AGENT_DISPLAY_NAMES } from './agentCapability'
import { productAgentIds } from './productAgents'
import { contextRequest, discardApproval, type ContextPreview, type GithubNote } from './projectContextModel'
import type { EvidenceTarget } from './ProjectGithubEvidence'

type Binding = Pick<GithubNote, 'repository' | 'updatedAtMs'> & { projectId: number }
type Draft = Pick<GithubNote, 'kind' | 'agentId' | 'text'> & Record<'issue' | 'pull' | 'comment' | 'run' | 'commit', string>
type Review = { note: GithubNote; confirmation: ContextPreview }

const empty: Draft = { issue: '', kind: 'task', agentId: 'human', text: '', pull: '', comment: '', run: '', commit: '' }
const ids = { issue: 'Issue 编号', pull: 'PR 编号（可选）', run: 'CI 运行编号（可选）', comment: 'Issue 评论编号（可选）' }
const kinds = { task: '项目待办', result: 'Agent 成果', review: '审阅意见', decision: '人工决策' }

function numberOf(input: string) {
  const s = input.trim()
  return !s ? null : /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : NaN
}

function prepare({ repository, updatedAtMs }: Binding, draft: Draft): GithubNote | string {
  const { kind, agentId, text } = draft
  const issue = numberOf(draft.issue)
  const pull = numberOf(draft.pull)
  const run = numberOf(draft.run)
  const comment = numberOf(draft.comment)
  const commit = draft.commit.trim().toLowerCase() || null
  if ([issue, pull, run, comment].some(Number.isNaN)) return '请输入有效的正整数编号，无需 # 或网址。'
  if (!issue) return '请填写当前仓库的 Issue 编号。'
  if (issue === pull) return '同一仓库的 Issue 和 PR 应使用不同编号。'
  if (commit && (!/^[a-f0-9]{40}$/.test(commit) || /^0+$/.test(commit))) return '请使用完整的 40 位提交 SHA。'
  if (!text.trim()) return '请说明任务、成果或决策。'
  if (new TextEncoder().encode(text).length > 3000) return '说明超过 3000 字节，请精简后再试。'
  return { repository, updatedAtMs, kind, agentId, issue, text, pull, run, comment, commit }
}

export function ProjectGithubNote({ binding, disabled, match }: {
  binding: Binding; disabled: boolean; match: EvidenceTarget | null
}) {
  const { projectId } = binding
  const [draft, setDraft] = useState(empty)
  const [review, setReview] = useState<Review | null>(null)
  const [status, setStatus] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const alive = useRef(false)
  useLayoutEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useLayoutEffect(() => {
    if (!review) return
    if (review.note.updatedAtMs !== binding.updatedAtMs) {
      setReview(null)
      setStatus('仓库设置已变化，请重新预览。')
    }
    return () => discardApproval(projectId, review.confirmation.ticket)
  }, [review, projectId, binding.updatedAtMs])

  const note = prepare(binding, draft)
  const locked = pending || disabled || uncertain
  function edit(change: Partial<Draft>) {
    if (locked || busy.current || review) return
    setStatus('')
    setDraft({ ...draft, ...change })
  }

  async function submit() {
    if (locked || busy.current || !alive.current || typeof note === 'string') return
    busy.current = true
    setPending(true)
    setStatus('')
    try {
      if (!review) {
        const confirmation = await contextRequest(projectId, 'githubNote', { note })
        if (!alive.current) {
          if (confirmation?.ticket) discardApproval(projectId, confirmation.ticket)
          return
        }
        if (typeof confirmation?.preview !== 'string' || !confirmation.preview ||
            typeof confirmation.ticket !== 'string' || !confirmation.ticket) throw new Error()
        setReview({ note, confirmation })
      } else {
        const receipt = await contextRequest(projectId, 'confirmGithubNote', review)
        if (!alive.current) return
        if (typeof receipt?.id !== 'string' || !receipt.id || receipt.version !== 1) throw new Error()
        setReview(null)
        setStatus('已保存到项目记录 · ' + binding.repository + ' #' + review.note.issue + '。可在项目交接中选择。')
        setDraft(empty)
      }
    } catch {
      if (!alive.current) return
      setReview(null)
      if (review) {
        setUncertain(true)
        setStatus('保存结果未确认，请先查看项目记录。不会自动重试。')
      } else {
        setStatus('未能预览。请核对绑定和内容，移除凭据或敏感路径后再试。')
      }
    } finally {
      busy.current = false
      if (alive.current) setPending(false)
    }
  }

  return <details className="github-evidence">
    <summary tabIndex={0}>将 Issue 关联到项目记录</summary>
    <div className="github-evidence-form">
      <small>仅保存到本地。关联对象用于标明分工，不会启动 Agent、发送消息、批准执行或写入 GitHub。</small>
      {review ? <>
        <pre aria-label="项目记录预览">{review.confirmation.preview}</pre>
        <small>请核对库名、编号和内容。保存后需要重新预览此前准备的项目交接。</small>
        <div className="alpha2-activity-actions">
          <button tabIndex={0} type="button" className="control-chip" disabled={locked} onClick={() => setReview(null)}>返回编辑</button>
          <button tabIndex={0} type="button" className="control-chip" disabled={locked} onClick={() => void submit()}>确认保存到项目</button>
        </div>
      </> : <>
        {match && <button tabIndex={0} type="button" className="control-chip" disabled={locked} onClick={() => {
          if (match.resource === 'issues') edit({ issue: String(match.id) })
          else if (match.resource === 'pullRequests') edit({ pull: String(match.id) })
          else edit({ commit: match.id })
        }}>填入刚核对的 {match.resource === 'issues' ? 'Issue #' + match.id
            : match.resource === 'pullRequests' ? 'PR #' + match.id : '提交 ' + match.id.slice(0, 12)}</button>}
        <div className="github-note-fields">
          <label>记录类型<select aria-label="记录类型" value={draft.kind} disabled={locked}
            onChange={e => edit({ kind: e.target.value as Draft['kind'] })}>
            {Object.entries(kinds).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </select></label>
          <label>关联对象<select aria-label="关联对象" value={draft.agentId} disabled={locked}
            onChange={e => edit({ agentId: e.target.value as Draft['agentId'] })}>
            <option value="human">Human</option>
            {productAgentIds.map(id => <option key={id} value={id}>{AGENT_DISPLAY_NAMES[id]}</option>)}
          </select></label>
          {(Object.keys(ids) as (keyof typeof ids)[]).map(key => <label key={key}>{ids[key]}
            <input aria-label={ids[key]} value={draft[key]} inputMode="numeric" autoComplete="off" disabled={locked}
              onChange={e => edit({ [key]: e.target.value })} />
          </label>)}
        </div>
        <label>完整提交 SHA（可选）<input aria-label="完整提交 SHA" value={draft.commit} spellCheck={false}
          autoComplete="off" disabled={locked} onChange={e => edit({ commit: e.target.value })} /></label>
        <label>任务、成果或决策<textarea aria-label="项目记录说明" value={draft.text} autoComplete="off" disabled={locked}
          onChange={e => edit({ text: e.target.value })} /></label>
        {typeof note === 'string' && !status && <small>{note}</small>}
        {uncertain
          ? <button tabIndex={0} type="button" className="control-chip" disabled={disabled}
              onClick={() => { setUncertain(false); setStatus(''); setDraft(empty) }}>已核对项目记录，清空草稿</button>
          : <button tabIndex={0} type="button" className="control-chip" disabled={locked || typeof note === 'string'}
              onClick={() => void submit()}>预览项目记录</button>}
      </>}
      {status && <small role="status">{status}</small>}
    </div>
  </details>
}
