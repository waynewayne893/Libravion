import { useState } from 'react'
import { isValidRepo } from './api'
import type {
  CloudReceipt,
  LogExcerpt,
  PullRequestDetail,
  RepoOverview,
  WorkflowRunDetail,
} from './types'

type SubTab = 'ci' | 'branches' | 'prs'

type Props = {
  repo: string
  branch: string
  environment: string
  busy: boolean
  overview: RepoOverview | null
  logExcerpt: LogExcerpt | null
  receipts: CloudReceipt[]
  onRepoChange: (repo: string) => void
  onBranchChange: (branch: string) => void
  onEnvironmentChange: (env: string) => void
  onLoadOverview: () => void
  onLoadLog: (runId: string, failedOnly: boolean) => void
  onRefreshRun: (runId: string) => void
  onSubmitWorkflow: (workflow: string, authorized: boolean) => void
  onLaunchTerminal: (tool: 'pr' | 'issues' | 'runs' | 'log', target?: string) => void
  onReferenceRun: (run: WorkflowRunDetail) => void
  onReferenceCommit: (sha: string, message: string, url: string | null) => void
  onReferencePr: (pr: PullRequestDetail) => void
  onReferenceLog: (log: LogExcerpt) => void
}

export function GithubSection({
  repo,
  branch,
  environment,
  busy,
  overview,
  logExcerpt,
  receipts,
  onRepoChange,
  onBranchChange,
  onEnvironmentChange,
  onLoadOverview,
  onLoadLog,
  onRefreshRun,
  onSubmitWorkflow,
  onLaunchTerminal,
  onReferenceRun,
  onReferenceCommit,
  onReferencePr,
  onReferenceLog,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>('ci')
  const [workflow, setWorkflow] = useState('')
  const [runIdInput, setRunIdInput] = useState('')
  const [authorized, setAuthorized] = useState(false)

  const repoValid = isValidRepo(repo)
  const targetLocked = receipts.some(
    (r) =>
      r.provider === 'github-actions' &&
      r.repository.toLowerCase() === repo.trim().toLowerCase() &&
      r.environment === (environment.trim() || 'github-actions') &&
      (r.workflowOrTarget === workflow.trim() || !workflow.trim()) &&
      (r.resubmitBlocked || r.status === 'submission_outcome_unknown' || r.status === 'submitting'),
  )

  return (
    <section className="studio-cloud-section" aria-label="GitHub 仓库、CI 与成果">
      <h3>GitHub</h3>
      <div className="studio-row">
        <input
          placeholder="owner/repository"
          aria-label="GitHub 仓库"
          value={repo}
          onChange={(e) => onRepoChange(e.target.value)}
        />
        <input
          placeholder="分支"
          aria-label="GitHub 分支"
          value={branch}
          onChange={(e) => onBranchChange(e.target.value)}
        />
        <button tabIndex={0} type="button" disabled={busy || !repoValid} onClick={onLoadOverview}>
          读取仓库概览
        </button>
      </div>
      <div className="studio-row">
        <button
          tabIndex={0}
          type="button"
          disabled={!repoValid}
          onClick={() => onLaunchTerminal('pr')}
        >
          终端 · PR
        </button>
        <button
          tabIndex={0}
          type="button"
          disabled={!repoValid}
          onClick={() => onLaunchTerminal('issues')}
        >
          终端 · Issue
        </button>
        <button
          tabIndex={0}
          type="button"
          disabled={!repoValid}
          onClick={() => onLaunchTerminal('runs')}
        >
          终端 · CI
        </button>
      </div>

      <div className="studio-row" role="tablist" aria-label="GitHub 详情视图">
        <button
          tabIndex={0}
          type="button"
          role="tab"
          aria-selected={subTab === 'ci'}
          aria-pressed={subTab === 'ci'}
          onClick={() => setSubTab('ci')}
        >
          CI 与工作流
        </button>
        <button
          tabIndex={0}
          type="button"
          role="tab"
          aria-selected={subTab === 'branches'}
          aria-pressed={subTab === 'branches'}
          onClick={() => setSubTab('branches')}
        >
          分支与提交
        </button>
        <button
          tabIndex={0}
          type="button"
          role="tab"
          aria-selected={subTab === 'prs'}
          aria-pressed={subTab === 'prs'}
          onClick={() => setSubTab('prs')}
        >
          PR 与检查
        </button>
      </div>

      {overview && overview.partialErrors.length > 0 && (
        <div className="studio-cloud-alert warn" role="status">
          部分只读查询失败：{overview.partialErrors.join('；')}
        </div>
      )}

      {subTab === 'ci' && (
        <div className="studio-cloud-card">
          <h4>提交与查询工作流</h4>
          <div className="studio-row">
            <input
              placeholder="环境名（默认 github-actions）"
              aria-label="工作流环境"
              value={environment}
              onChange={(e) => onEnvironmentChange(e.target.value)}
            />
            <input
              placeholder="工作流文件名（如 check.yml）"
              aria-label="工作流文件"
              value={workflow}
              onChange={(e) => setWorkflow(e.target.value)}
            />
          </div>
          <label className="studio-cloud-check">
            <input
              type="checkbox"
              checked={authorized}
              onChange={(e) => setAuthorized(e.target.checked)}
            />
            我已确认本次实际任务提交、计费与仓库写入专项授权
          </label>
          {targetLocked && (
            <p className="studio-cloud-alert warn">
              当前仓库/环境存在结果未知或待核对的提交回执，已锁定工作流提交，请先在上方回执台账核对解锁。
            </p>
          )}
          <div className="studio-row">
            <button
              tabIndex={0}
              type="button"
              disabled={
                busy ||
                !repoValid ||
                !authorized ||
                targetLocked ||
                !(workflow.endsWith('.yml') || workflow.endsWith('.yaml'))
              }
              onClick={() => {
                onSubmitWorkflow(workflow.trim(), authorized)
                setAuthorized(false)
              }}
            >
              提交工作流…
            </button>
            <input
              placeholder="运行编号（纯数字）"
              aria-label="运行编号"
              value={runIdInput}
              onChange={(e) => setRunIdInput(e.target.value)}
            />
            <button
              tabIndex={0}
              type="button"
              disabled={busy || !repoValid || !/^\d+$/.test(runIdInput.trim())}
              onClick={() => onLoadLog(runIdInput.trim(), false)}
            >
              查看日志
            </button>
          </div>

          {overview && overview.runs.length > 0 && (
            <ul className="studio-cloud-list">
              {overview.runs.map((run) => (
                <li key={run.databaseId} className="studio-cloud-item">
                  <div className="studio-cloud-item-head">
                    <strong>{run.name}</strong>
                    <span className="studio-cloud-badge">
                      {run.status}
                      {run.conclusion ? ` · ${run.conclusion}` : ''}
                    </span>
                  </div>
                  <div className="studio-cloud-meta">
                    <span>#{run.databaseId}</span>
                    <span>分支 {run.headBranch}</span>
                    {run.headSha && <span>{run.headSha.slice(0, 10)}</span>}
                    {run.artifacts.length > 0 && <span>{run.artifacts.length} 个成果</span>}
                  </div>
                  <div className="studio-row">
                    <button
                      tabIndex={0}
                      type="button"
                      disabled={busy}
                      onClick={() => onRefreshRun(String(run.databaseId))}
                    >
                      刷新状态
                    </button>
                    <button
                      tabIndex={0}
                      type="button"
                      disabled={busy}
                      onClick={() => onLoadLog(String(run.databaseId), run.conclusion === 'failure')}
                    >
                      {run.conclusion === 'failure' ? '失败日志' : '读取日志'}
                    </button>
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => onLaunchTerminal('log', String(run.databaseId))}
                    >
                      终端日志
                    </button>
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => onReferenceRun(run)}
                    >
                      引用成果
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {logExcerpt && (
            <div className="studio-cloud-log">
              <div className="studio-cloud-header">
                <strong>
                  运行 #{logExcerpt.nativeTaskId} 日志
                  {logExcerpt.truncated ? '（已截断）' : ''}
                </strong>
                <button tabIndex={0} type="button" onClick={() => onReferenceLog(logExcerpt)}>
                  引用日志
                </button>
              </div>
              <pre>{logExcerpt.text || '（无日志输出）'}</pre>
            </div>
          )}
        </div>
      )}

      {subTab === 'branches' && (
        <div className="studio-cloud-card">
          <h4>分支</h4>
          {overview && overview.branches.length > 0 ? (
            <div className="studio-row">
              {overview.branches.map((b) => (
                <button
                  tabIndex={0}
                  type="button"
                  key={b.name}
                  aria-pressed={branch === b.name}
                  onClick={() => onBranchChange(b.name)}
                >
                  {b.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="studio-cloud-empty">尚未加载分支数据。</p>
          )}
          <h4>提交</h4>
          {overview && overview.commits.length > 0 ? (
            <ul className="studio-cloud-list">
              {overview.commits.map((c) => (
                <li key={c.sha} className="studio-cloud-item">
                  <div className="studio-cloud-item-head">
                    <strong>{c.shortSha}</strong>
                    <span>{c.author}</span>
                  </div>
                  <p className="studio-cloud-detail">{c.message}</p>
                  <div className="studio-row">
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => onReferenceCommit(c.sha, c.message, c.url)}
                    >
                      引用提交
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="studio-cloud-empty">尚未加载提交记录。</p>
          )}
        </div>
      )}

      {subTab === 'prs' && (
        <div className="studio-cloud-card">
          {overview && overview.pullRequests.length > 0 ? (
            <ul className="studio-cloud-list">
              {overview.pullRequests.map((pr) => (
                <li key={pr.number} className="studio-cloud-item">
                  <div className="studio-cloud-item-head">
                    <strong>
                      #{pr.number} {pr.title}
                    </strong>
                    <span className="studio-cloud-badge">
                      {pr.isDraft ? 'Draft' : pr.state}
                    </span>
                  </div>
                  <div className="studio-cloud-meta">
                    <span>
                      {pr.headRefName} → {pr.baseRefName}
                    </span>
                    {pr.checks.length > 0 && <span>{pr.checks.length} 项检查</span>}
                  </div>
                  <div className="studio-row">
                    <button tabIndex={0} type="button" onClick={() => onReferencePr(pr)}>
                      引用 PR
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="studio-cloud-empty">尚未加载 PR 列表。</p>
          )}
        </div>
      )}
    </section>
  )
}
