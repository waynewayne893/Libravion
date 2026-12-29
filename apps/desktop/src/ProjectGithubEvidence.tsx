import { useState } from 'react'
import type { LoadedResult } from './ProjectGithubMcpCard'
import './projectGithubEvidence.css'

type IssueState = 'OPEN' | 'CLOSED'
type Lookup =
  | { resource: 'issues'; id: number; args: { state: IssueState; perPage: 100 } }
  | { resource: 'pullRequests'; id: number; args: { state: 'all'; perPage: 100 } }
  | { resource: 'commits'; id: string; args: { sha: string; perPage: 1 } }
export type EvidenceTarget = Lookup & { url: string; scope: string }

const sha = /^[a-f0-9]{40}$/i
const reference = /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9._-]+)\/(issues|pull|commit)\/([a-f0-9]+)$/i

export function evidenceTarget(repository: string, input: string, state: IssueState): EvidenceTarget | null {
  // Parse the literal, never a normalizing URL parser. No fragment loss,
  // authority substitution, decoding, path normalization or URL fetch.
  const value = input.trim()
  const link = reference.exec(value)
  if (link && link[1]!.toLowerCase() !== repository) return null
  const path = link ? link[2]!.toLowerCase() : 'commit'
  const id = (link ? link[3]! : value).toLowerCase()
  const url = 'https://github.com/' + repository + '/' + path + '/' + id
  if (path === 'commit') {
    if (!sha.test(id) || /^0+$/.test(id)) return null
    return { resource: 'commits', id, args: { sha: id, perPage: 1 }, url, scope: '提交列表 · 从指定 SHA 读取一条' }
  }
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return null
  return path === 'issues'
    ? { resource: 'issues', id: Number(id), args: { state, perPage: 100 }, url,
      scope: (state === 'OPEN' ? '未关闭' : '已关闭') + '的 Issue · 第一页最多 100 条' }
    : { resource: 'pullRequests', id: Number(id), args: { state: 'all', perPage: 100 }, url,
      scope: '全部状态的 PR · 第一页最多 100 条' }
}

export function GithubEvidenceLookup({ repository, disabled, read, clear }: {
  repository: string; disabled: boolean; read: (target: EvidenceTarget) => void; clear: () => void
}) {
  const [input, setInput] = useState('')
  const [state, setState] = useState<IssueState>('OPEN')
  const target = evidenceTarget(repository, input, state)
  return <details className="github-evidence">
    <summary tabIndex={0}>核对同库证据</summary>
    <div className="github-evidence-form">
      <label>Issue、PR、提交网址或 40 位提交 SHA
        <input type="text" spellCheck={false} autoComplete="off" tabIndex={0}
          aria-label="同仓库证据" placeholder={'https://github.com/' + repository + '/issues/1'}
          value={input} disabled={disabled} onChange={event => { clear(); setInput(event.target.value) }} />
      </label>
      {target?.resource === 'issues' && <label>查询范围
        <select aria-label="Issue 状态" value={state} disabled={disabled} tabIndex={0}
          onChange={event => { clear(); setState(event.target.value === 'CLOSED' ? 'CLOSED' : 'OPEN') }}>
          <option value="OPEN">未关闭</option>
          <option value="CLOSED">已关闭</option>
        </select>
      </label>}
      <small className="alpha2-github-hint">
        {target ? target.scope : input.trim()
          ? '请输入当前仓库的完整地址或 SHA。无法核对其他仓库、评论锚点、短 SHA 或带参数的网址。'
          : '只读取列表中的公开字段。不会打开网址、访问评论或读取合并记录。'}
      </small>
      <button type="button" className="control-chip" tabIndex={0} disabled={disabled || !target}
        onClick={() => { if (!disabled && target) read(target) }}>读取并核对</button>
    </div>
  </details>
}

export function GithubReference({ repository, kind, id }: {
  repository: string; kind: 'issues' | 'pull' | 'commit'; id: number | string
}) {
  const url = 'https://github.com/' + repository + '/' + kind + '/' + id
  return <details className="github-evidence">
    <summary tabIndex={0}>{kind === 'commit' ? '完整 SHA 和提交地址' : '引用地址'}</summary>
    {kind === 'commit' && <code>{id}</code>}
    <ReferenceField url={url} />
  </details>
}

function ReferenceField({ url }: { url: string }) {
  return <input aria-label="GitHub 引用地址" type="text" tabIndex={0} readOnly value={url}
    onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} />
}

type EvidenceData = { title: string; meta: string; detail?: string }
export type EvidenceCheck = { target: EvidenceTarget; data: EvidenceData | null }

export function checkEvidence(loaded: LoadedResult, target: EvidenceTarget): EvidenceCheck {
  let data: EvidenceData | null = null
  if (loaded.resource === 'issues' && target.resource === 'issues') {
    const item = loaded.data.issues.find(row => row.number === target.id)
    if (item) {
      if (item.state.toUpperCase() !== target.args.state) throw new Error('inconsistent issue state')
      data = { title: item.title, meta: [item.state, item.author, item.updatedAt, ...item.labels].filter(Boolean).join(' · ') }
    }
  } else if (loaded.resource === 'pullRequests' && target.resource === 'pullRequests') {
    const item = loaded.data.pullRequests.find(row => row.number === target.id)
    if (item) data = { title: item.title,
      meta: [item.state, draftLabel(item.draft), item.author, item.updatedAt].filter(Boolean).join(' · ') }
  } else if (loaded.resource === 'commits' && target.resource === 'commits') {
    const [item] = loaded.data.commits
    if (item) {
      if (item.sha.toLowerCase() !== target.id || loaded.data.commits.length !== 1) throw new Error('wrong commit')
      data = { title: target.id, detail: item.message, meta: [item.authorName, item.authoredAt].filter(Boolean).join(' · ') }
    }
  } else throw new Error('mismatched evidence type')
  return { target, data }
}

export function draftLabel(draft: boolean | null): string {
  return draft === null ? '草稿状态未知' : draft ? '草稿' : '非草稿'
}

export function GithubEvidenceResult({ check: { target, data } }: { check: EvidenceCheck }) {
  return <section className="alpha2-github-issues github-evidence" aria-label="GitHub 核对结果">
    <strong role="status">{data ? '列表中匹配到一条记录' : '本次列表未找到目标，无法判断是否存在'}</strong>
    <small>{target.scope}</small>
    <code>{target.url}</code>
    {data && <>
      <strong>{data.title}</strong>
      {data.meta && <small>{data.meta}</small>}
      {data.detail && <pre>{data.detail}</pre>}
      <label>选中地址后可复制到工作流或交接记录<ReferenceField url={target.url} /></label>
    </>}
    <small className="alpha2-github-hint">GitHub MCP 只读快照。请自行核对正文与评论、PR 合并状态、提交归属和 CI。这里的命中不会批准任务或触发执行。</small>
  </section>
}
