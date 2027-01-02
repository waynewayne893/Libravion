import { useCallback, useEffect, useState } from 'react'
import {
  errorKindLabel,
  evidenceLabel,
  isValidRepo,
  makeIdempotencyKey,
  parseCloudError,
  readLastRepo,
  saveLastRepo,
  tauriCloudTransport,
} from './api'
import { GithubSection } from './GithubSection'
import { ReceiptSection } from './ReceiptSection'
import type {
  ArtifactReference,
  CloudError,
  CloudPanelProps,
  CloudProvider,
  CloudReceipt,
  CodespaceSummary,
  EvidenceSource,
  LogExcerpt,
  NativeLaunchPlan,
  PullRequestDetail,
  ReconcileResolution,
  RecoverSessionResult,
  RepoOverview,
  WorkflowRunDetail,
} from './types'
import './cloud.css'

export function CloudPanel({ project, launch, reference, transport }: CloudPanelProps) {
  const client = transport ?? tauriCloudTransport

  const [executionMode, setExecutionMode] = useState<'local' | 'cloud'>('cloud')
  const [repo, setRepo] = useState(() => readLastRepo())
  const [branch, setBranch] = useState('main')
  const [environment, setEnvironment] = useState('github-actions')
  const [codexEnv, setCodexEnv] = useState('')
  const [remoteProject, setRemoteProject] = useState('')
  const [codespaceName, setCodespaceName] = useState('')
  const [sessionAuthorized, setSessionAuthorized] = useState(false)

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [noticeSource, setNoticeSource] = useState<EvidenceSource>('local_receipt_store')
  const [error, setError] = useState<CloudError | null>(null)

  const [receipts, setReceipts] = useState<CloudReceipt[]>([])
  const [overview, setOverview] = useState<RepoOverview | null>(null)
  const [logExcerpt, setLogExcerpt] = useState<LogExcerpt | null>(null)
  const [codespaces, setCodespaces] = useState<CodespaceSummary[]>([])

  useEffect(() => {
    saveLastRepo(repo)
  }, [repo])

  const applyNotice = useCallback((text: string, source: EvidenceSource) => {
    setNotice(text)
    setNoticeSource(source)
    setError(null)
  }, [])

  const applyError = useCallback((err: unknown) => {
    setError(parseCloudError(err))
  }, [])

  const loadReceipts = useCallback(
    async (filter?: {
      repository: string
      environment: string
      nativeTaskId: string
      onlyBlocked: boolean
    }) => {
      const res = await client<CloudReceipt[]>({
        op: 'listReceipts',
        repository: filter?.repository.trim() || null,
        environment: filter?.environment.trim() || null,
        nativeTaskId: filter?.nativeTaskId.trim() || null,
        onlyBlocked: filter?.onlyBlocked ?? false,
      })
      setReceipts(res.payload)
      return res
    },
    [client],
  )

  // Restart recovery: hydrate receipts and transition interrupted `submitting`
  // rows into `submission_outcome_unknown` with resubmit lock.
  useEffect(() => {
    let active = true
    setBusy(true)
    void client<RecoverSessionResult>({ op: 'recoverSession' })
      .then((res) => {
        if (!active) return
        setReceipts(res.payload.receipts)
        applyNotice(res.notice, res.evidenceSource)
      })
      .catch((err) => {
        if (!active) return
        applyError(err)
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [client, applyNotice, applyError])

  const runAction = async <T,>(fn: () => Promise<T>) => {
    setBusy(true)
    try {
      return await fn()
    } catch (err) {
      applyError(err)
      return undefined
    } finally {
      setBusy(false)
    }
  }

  const handleLoadOverview = () =>
    void runAction(async () => {
      const res = await client<RepoOverview>({
        op: 'queryRepoOverview',
        projectId: project,
        repository: repo.trim(),
        branch: branch.trim() || null,
      })
      setOverview(res.payload)
      applyNotice(res.notice, res.evidenceSource)
    })

  const handleRefreshRun = (runId: string, receiptId?: string, explicitRepo?: string) =>
    void runAction(async () => {
      const res = await client<WorkflowRunDetail>({
        op: 'queryRunStatus',
        receiptId: receiptId ?? null,
        repository:
          explicitRepo?.trim() ||
          receipts.find((r) => r.receiptId === receiptId)?.repository ||
          repo.trim(),
        nativeTaskId: runId,
      })
      await loadReceipts()
      applyNotice(res.notice, res.evidenceSource)
    })

  const handleLoadLog = (targetRepo: string, runId: string, failedOnly: boolean) =>
    void runAction(async () => {
      const res = await client<LogExcerpt>({
        op: 'queryRunLog',
        repository: targetRepo.trim(),
        nativeTaskId: runId,
        failedOnly,
        maxLines: 200,
      })
      setLogExcerpt(res.payload)
      applyNotice(res.notice, res.evidenceSource)
    })

  const handleSubmitWorkflow = (workflow: string, authorized: boolean) =>
    void runAction(async () => {
      const res = await client<CloudReceipt>({
        op: 'submitWorkflow',
        projectId: project,
        repository: repo.trim(),
        environment: environment.trim() || 'github-actions',
        workflow,
        branch: branch.trim() || 'main',
        idempotencyKey: makeIdempotencyKey('wf'),
        authorizationConfirmed: authorized,
      })
      await loadReceipts()
      applyNotice(res.notice, res.evidenceSource)
    })

  const handlePrepareLaunch = (provider: CloudProvider, target: string) =>
    void runAction(async () => {
      const res = await client<NativeLaunchPlan>({
        op: 'prepareNativeLaunch',
        provider,
        projectId: project,
        repository: isValidRepo(repo) ? repo.trim() : 'local/unbound',
        environment: target.trim() || 'default',
        target: target.trim() || null,
        branch: branch.trim() || 'main',
        idempotencyKey: makeIdempotencyKey(provider),
        authorizationConfirmed: sessionAuthorized,
      })
      setSessionAuthorized(false)
      await loadReceipts()
      applyNotice(res.notice, res.evidenceSource)
      launch(res.payload.title, res.payload.launch)
    })

  const handleQueryCodespaces = () =>
    void runAction(async () => {
      const res = await client<CodespaceSummary[]>({
        op: 'queryCodespaces',
        repository: isValidRepo(repo) ? repo.trim() : null,
      })
      setCodespaces(res.payload)
      applyNotice(res.notice, res.evidenceSource)
    })

  const handleReconcile = (
    receiptId: string,
    resolution: ReconcileResolution,
    nativeTaskId: string,
    note: string,
  ) =>
    void runAction(async () => {
      const res = await client<CloudReceipt>({
        op: 'reconcileReceipt',
        receiptId,
        resolution,
        nativeTaskId: nativeTaskId.trim() || null,
        note: note.trim() || null,
      })
      await loadReceipts()
      applyNotice(res.notice, res.evidenceSource)
    })

  const handleRecordManual = (input: {
    provider: CloudProvider
    repository: string
    environment: string
    nativeTaskId: string
    branch: string
    note: string
  }) =>
    void runAction(async () => {
      const res = await client<CloudReceipt>({
        op: 'recordManualReceipt',
        provider: input.provider,
        projectId: project,
        repository: input.repository,
        environment: input.environment,
        nativeTaskId: input.nativeTaskId,
        branch: input.branch,
        note: input.note || null,
      })
      await loadReceipts()
      applyNotice(res.notice, res.evidenceSource)
    })

  const emitReference = (payload: {
    receiptId?: string | null | undefined
    repository: string
    environment: string
    nativeTaskId?: string | null | undefined
    branch?: string | null | undefined
    commitSha?: string | null | undefined
    prNumber?: number | null | undefined
    ciSummary?: string | null | undefined
    logExcerpt?: string | null | undefined
    url?: string | null | undefined
  }) =>
    void runAction(async () => {
      const res = await client<ArtifactReference>({
        op: 'buildReference',
        ...payload,
      })
      reference(res.payload.title, res.payload.text)
      applyNotice(res.notice, res.evidenceSource)
    })

  const handleReferenceRun = (run: WorkflowRunDetail) =>
    emitReference({
      repository: repo.trim(),
      environment: environment.trim() || 'github-actions',
      nativeTaskId: String(run.databaseId),
      branch: run.headBranch,
      commitSha: run.headSha,
      ciSummary: `${run.name} (${run.status}${run.conclusion ? ` / ${run.conclusion}` : ''})`,
      url: run.url,
    })

  const handleReferencePr = (pr: PullRequestDetail) =>
    emitReference({
      repository: repo.trim(),
      environment: 'github-pr',
      prNumber: pr.number,
      branch: pr.headRefName,
      commitSha: pr.headRefOid,
      ciSummary:
        pr.checks.length > 0
          ? pr.checks.map((c) => `${c.name}:${c.conclusion ?? c.status}`).join(', ')
          : `${pr.state}${pr.isDraft ? ' (Draft)' : ''}`,
      url: pr.url,
    })

  return (
    <div className="studio-cloud">
      <div className="studio-cloud-mode" role="group" aria-label="执行环境切换">
        <button
          tabIndex={0}
          type="button"
          className={executionMode === 'local' ? 'is-active' : ''}
          aria-pressed={executionMode === 'local'}
          onClick={() => setExecutionMode('local')}
        >
          本机执行
        </button>
        <button
          tabIndex={0}
          type="button"
          className={executionMode === 'cloud' ? 'is-active' : ''}
          aria-pressed={executionMode === 'cloud'}
          onClick={() => setExecutionMode('cloud')}
        >
          云端执行
        </button>
      </div>

      {executionMode === 'local' ? (
        <section className="studio-cloud-section studio-cloud-local-card" aria-label="本机执行说明">
          <h3>本机执行（默认）</h3>
          <p className="studio-cloud-hint">
            日常对话与任务默认在本机运行，不触发远程环境启动或额外云端计费。如需启动 Codex Cloud、Antigravity Remote、Codespaces 或查询 GitHub Actions，请切换到云端执行。
          </p>
          <div className="studio-row">
            <button tabIndex={0} type="button" onClick={() => setExecutionMode('cloud')}>
              切换到云端执行
            </button>
          </div>
        </section>
      ) : (
      <>
      {(notice || error) && (
        <div
          className={'studio-cloud-alert ' + (error ? 'error' : 'info')}
          role="status"
        >
          {error ? (
            <>
              <strong>{errorKindLabel(error.kind)}</strong>：{error.message}
              {error.resubmitBlocked && '（已锁定重发）'}
            </>
          ) : (
            <>
              <span className="studio-cloud-source" data-source={noticeSource}>
                {evidenceLabel(noticeSource)}
              </span>{' '}
              {notice}
            </>
          )}
        </div>
      )}

      <section className="studio-cloud-section" aria-label="云端会话">
        <div className="studio-cloud-header">
          <h3>云端会话</h3>
          <span className="studio-cloud-badge">
            {codexEnv.trim() || remoteProject.trim() || codespaceName.trim() ? '已填自定义环境' : '默认环境'}
          </span>
        </div>
        <p className="studio-cloud-hint">
          通过官方 CLI 选择工作环境并启动。后台执行与恢复取决于供应商回执；此处不会自动重发。
        </p>
        <label className="studio-cloud-check">
          <input
            type="checkbox"
            checked={sessionAuthorized}
            onChange={(e) => setSessionAuthorized(e.target.checked)}
          />
          我已核对原生账户、费用及写入影响，授权本次启动
        </label>
        <div className="studio-row">
          <button
            tabIndex={0}
            type="button"
            disabled={busy || !sessionAuthorized}
            onClick={() => handlePrepareLaunch('codex-cloud', codexEnv)}
          >
            Codex Cloud
          </button>
          <button
            tabIndex={0}
            type="button"
            disabled={busy || !sessionAuthorized}
            onClick={() => handlePrepareLaunch('antigravity-remote', remoteProject)}
          >
            Antigravity Remote
          </button>
          <button
            tabIndex={0}
            type="button"
            disabled={busy || !sessionAuthorized || !codespaceName.trim()}
            onClick={() => handlePrepareLaunch('github-codespaces', codespaceName)}
          >
            连接 Codespace…
          </button>
          <button tabIndex={0} type="button" disabled={busy} onClick={handleQueryCodespaces}>
            列出 Codespace
          </button>
        </div>
        <details className="studio-cloud-advanced">
          <summary>高级配置（环境 ID、远程项目 ID 与 Codespace 名称）</summary>
          <div className="studio-row">
            <input
              value={codexEnv}
              onChange={(e) => setCodexEnv(e.target.value)}
              placeholder="已保存的 Codex 环境 ID（可选）"
              aria-label="Codex Cloud 环境"
            />
          </div>
          <div className="studio-row">
            <input
              value={remoteProject}
              onChange={(e) => setRemoteProject(e.target.value)}
              placeholder="Antigravity 远程项目 ID（可选）"
              aria-label="Antigravity 项目"
            />
          </div>
          <div className="studio-row">
            <input
              value={codespaceName}
              onChange={(e) => setCodespaceName(e.target.value)}
              placeholder="已有 Codespace 名称"
              aria-label="Codespace 名称"
            />
          </div>
        </details>
        {codespaces.length > 0 && (
          <ul className="studio-cloud-list">
            {codespaces.map((cs) => (
              <li key={cs.name} className="studio-cloud-item">
                <div className="studio-cloud-item-head">
                  <strong>{cs.displayName || cs.name}</strong>
                  <span className="studio-cloud-badge">{cs.state}</span>
                </div>
                <div className="studio-cloud-meta">
                  <span>{cs.name}</span>
                  {cs.repository && <span>{cs.repository}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ReceiptSection
        receipts={receipts}
        defaultRepo={repo}
        busy={busy}
        onFilter={(filter) =>
          void runAction(async () => {
            const res = await loadReceipts(filter)
            applyNotice(res.notice, res.evidenceSource)
          })
        }
        onRefreshStatus={(r) => {
          if (r.nativeTaskId) handleRefreshRun(r.nativeTaskId, r.receiptId, r.repository)
        }}
        onViewLog={(r) => {
          if (r.nativeTaskId) handleLoadLog(r.repository, r.nativeTaskId, false)
        }}
        onReconcile={handleReconcile}
        onReferenceReceipt={(r) =>
          emitReference({
            receiptId: r.receiptId,
            repository: r.repository,
            environment: r.environment,
            nativeTaskId: r.nativeTaskId,
            branch: r.branch,
            commitSha: r.commitSha,
            prNumber: r.prNumber,
            ciSummary: r.statusDetail,
            url: r.webUrl,
          })
        }
        onRecordManual={handleRecordManual}
      />

      <GithubSection
        repo={repo}
        branch={branch}
        environment={environment}
        busy={busy}
        overview={overview}
        logExcerpt={logExcerpt}
        receipts={receipts}
        onRepoChange={setRepo}
        onBranchChange={setBranch}
        onEnvironmentChange={setEnvironment}
        onLoadOverview={handleLoadOverview}
        onLoadLog={(runId, failedOnly) => handleLoadLog(repo, runId, failedOnly)}
        onRefreshRun={(runId) => handleRefreshRun(runId)}
        onSubmitWorkflow={handleSubmitWorkflow}
        onLaunchTerminal={(tool, target) =>
          launch(
            tool === 'pr'
              ? 'PR'
              : tool === 'issues'
                ? 'Issue'
                : tool === 'runs'
                  ? '后台任务与 CI'
                  : '运行日志',
            {
              tool,
              project: null,
              repo: repo.trim(),
              ...(target ? { target } : {}),
            },
          )
        }
        onReferenceRun={handleReferenceRun}
        onReferenceCommit={(sha, message, url) =>
          emitReference({
            repository: repo.trim(),
            environment: 'github-commit',
            branch: branch.trim() || 'main',
            commitSha: sha,
            ciSummary: message,
            url,
          })
        }
        onReferencePr={handleReferencePr}
        onReferenceLog={(log) =>
          emitReference({
            repository: log.repository,
            environment: environment.trim() || 'github-actions',
            nativeTaskId: log.nativeTaskId,
            branch: branch.trim() || 'main',
            logExcerpt: log.text,
          })
        }
      />
      </>
      )}
    </div>
  )
}
