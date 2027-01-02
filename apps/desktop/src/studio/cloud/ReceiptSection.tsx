import { useState } from 'react'
import { evidenceLabel, isValidRepo, providerLabel, receiptStatusLabel } from './api'
import type { CloudProvider, CloudReceipt, ReconcileResolution } from './types'

type Props = {
  receipts: CloudReceipt[]
  defaultRepo: string
  busy: boolean
  onFilter: (filter: { repository: string; environment: string; nativeTaskId: string; onlyBlocked: boolean }) => void
  onRefreshStatus: (receipt: CloudReceipt) => void
  onViewLog: (receipt: CloudReceipt) => void
  onReconcile: (receiptId: string, resolution: ReconcileResolution, nativeTaskId: string, note: string) => void
  onReferenceReceipt: (receipt: CloudReceipt) => void
  onRecordManual: (input: {
    provider: CloudProvider
    repository: string
    environment: string
    nativeTaskId: string
    branch: string
    note: string
  }) => void
}

export function ReceiptSection({
  receipts,
  defaultRepo,
  busy,
  onFilter,
  onRefreshStatus,
  onViewLog,
  onReconcile,
  onReferenceReceipt,
  onRecordManual,
}: Props) {
  const [filterRepo, setFilterRepo] = useState('')
  const [filterEnv, setFilterEnv] = useState('')
  const [filterTaskId, setFilterTaskId] = useState('')
  const [onlyBlocked, setOnlyBlocked] = useState(false)

  const [manualOpen, setManualOpen] = useState(false)
  const [manualProvider, setManualProvider] = useState<CloudProvider>('codex-cloud')
  const [manualRepo, setManualRepo] = useState(defaultRepo)
  const [manualEnv, setManualEnv] = useState('default')
  const [manualTaskId, setManualTaskId] = useState('')
  const [manualBranch, setManualBranch] = useState('main')
  const [manualNote, setManualNote] = useState('')

  const [reconcileId, setReconcileId] = useState<string | null>(null)
  const [reconcileResolution, setReconcileResolution] = useState<ReconcileResolution>('accepted')
  const [reconcileTaskId, setReconcileTaskId] = useState('')
  const [reconcileNote, setReconcileNote] = useState('')

  const blockedCount = receipts.filter(
    (r) => r.resubmitBlocked || r.status === 'submission_outcome_unknown' || r.status === 'submitting',
  ).length

  return (
    <section className="studio-cloud-section" aria-label="任务回执与重启恢复">
      <div className="studio-cloud-header">
        <h3>任务回执台账</h3>
        <span className="studio-cloud-badge">{receipts.length} 条</span>
      </div>
      <p className="studio-cloud-hint">
        按仓库、环境与原生任务 ID 持久化回执。退出恢复或提交结果未知时会自动锁定重发，需先核对远端状态。
      </p>

      {blockedCount > 0 && (
        <div className="studio-cloud-alert warn" role="alert">
          当前有 {blockedCount} 条回执处于防重发锁定状态（提交结果未知或退出恢复）。在核对远端结果并解锁前，禁止重新提交。
        </div>
      )}

      <details className="studio-cloud-advanced">
        <summary>高级配置 · 回执筛选与原生登记</summary>
        <div className="studio-row">
          <input
            aria-label="筛选仓库"
            placeholder="仓库 owner/repo"
            value={filterRepo}
            onChange={(e) => setFilterRepo(e.target.value)}
          />
          <input
            aria-label="筛选环境"
            placeholder="环境 ID"
            value={filterEnv}
            onChange={(e) => setFilterEnv(e.target.value)}
          />
          <input
            aria-label="筛选原生任务 ID"
            placeholder="原生任务 ID"
            value={filterTaskId}
            onChange={(e) => setFilterTaskId(e.target.value)}
          />
        </div>
        <div className="studio-row">
          <label className="studio-cloud-check">
            <input
              type="checkbox"
              checked={onlyBlocked}
              onChange={(e) => setOnlyBlocked(e.target.checked)}
            />
            仅显示防重发锁定项
          </label>
          <button
            tabIndex={0}
            type="button"
            disabled={busy}
            onClick={() =>
              onFilter({
                repository: filterRepo,
                environment: filterEnv,
                nativeTaskId: filterTaskId,
                onlyBlocked,
              })
            }
          >
            查询回执
          </button>
          <button tabIndex={0} type="button" onClick={() => setManualOpen((v) => !v)}>
            {manualOpen ? '收起登记' : '登记原生回执'}
          </button>
        </div>

        {manualOpen && (
          <div className="studio-cloud-card">
          <h4>登记原生 CLI 回执</h4>
          <div className="studio-row">
            <select
              aria-label="回执平台"
              value={manualProvider}
              onChange={(e) => setManualProvider(e.target.value as CloudProvider)}
            >
              <option value="codex-cloud">Codex Cloud</option>
              <option value="antigravity-remote">Antigravity Remote</option>
              <option value="github-codespaces">Codespaces</option>
              <option value="github-actions">GitHub Actions</option>
            </select>
            <input
              aria-label="登记仓库"
              placeholder="owner/repo"
              value={manualRepo || defaultRepo}
              onChange={(e) => setManualRepo(e.target.value)}
            />
          </div>
          <div className="studio-row">
            <input
              aria-label="登记环境"
              placeholder="环境 ID"
              value={manualEnv}
              onChange={(e) => setManualEnv(e.target.value)}
            />
            <input
              aria-label="登记原生任务 ID"
              placeholder="原生任务 ID"
              value={manualTaskId}
              onChange={(e) => setManualTaskId(e.target.value)}
            />
            <input
              aria-label="登记分支"
              placeholder="分支"
              value={manualBranch}
              onChange={(e) => setManualBranch(e.target.value)}
            />
          </div>
          <div className="studio-row">
            <input
              aria-label="回执备注"
              placeholder="备注（可选）"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
            />
            <button
              tabIndex={0}
              type="button"
              disabled={busy || !isValidRepo(manualRepo || defaultRepo) || !manualTaskId.trim()}
              onClick={() => {
                onRecordManual({
                  provider: manualProvider,
                  repository: (manualRepo || defaultRepo).trim(),
                  environment: manualEnv.trim() || 'default',
                  nativeTaskId: manualTaskId.trim(),
                  branch: manualBranch.trim() || 'main',
                  note: manualNote.trim(),
                })
                setManualTaskId('')
                setManualNote('')
                setManualOpen(false)
              }}
            >
              保存回执
            </button>
          </div>
          </div>
        )}
      </details>

      {receipts.length === 0 ? (
        <p className="studio-cloud-empty">暂无匹配的任务回执。</p>
      ) : (
        <ul className="studio-cloud-list">
          {receipts.map((item) => {
            const locked =
              item.resubmitBlocked ||
              item.status === 'submission_outcome_unknown' ||
              item.status === 'submitting'
            return (
              <li key={item.receiptId} className={'studio-cloud-item' + (locked ? ' locked' : '')}>
                <div className="studio-cloud-item-head">
                  <strong>{providerLabel(item.provider)}</strong>
                  <span className="studio-cloud-badge" data-status={item.status}>
                    {receiptStatusLabel(item.status)}
                  </span>
                  {item.recoveredAfterExit && (
                    <span className="studio-cloud-badge warn">退出恢复</span>
                  )}
                </div>
                <p className="studio-cloud-detail">{item.statusDetail}</p>
                <details className="studio-cloud-receipt-meta">
                  <summary>底层回执明细</summary>
                  <div className="studio-cloud-meta">
                    <span className="studio-cloud-source" data-source={item.evidenceSource}>
                      {evidenceLabel(item.evidenceSource)}
                    </span>
                    <span>{item.repository}</span>
                    <span>环境 {item.environment}</span>
                    <span>分支 {item.branch}</span>
                    <span>目标 {item.workflowOrTarget}</span>
                    {item.nativeTaskId && <span>任务 #{item.nativeTaskId}</span>}
                  </div>
                </details>
                <div className="studio-row">
                  {item.provider === 'github-actions' && item.nativeTaskId && (
                    <>
                      <button
                        tabIndex={0}
                        type="button"
                        disabled={busy}
                        onClick={() => onRefreshStatus(item)}
                      >
                        查询远端状态
                      </button>
                      <button
                        tabIndex={0}
                        type="button"
                        disabled={busy}
                        onClick={() => onViewLog(item)}
                      >
                        查看日志
                      </button>
                    </>
                  )}
                  <button
                    tabIndex={0}
                    type="button"
                    disabled={busy}
                    onClick={() => onReferenceReceipt(item)}
                  >
                    引用回执
                  </button>
                  {locked && (
                    <button
                      tabIndex={0}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setReconcileId(reconcileId === item.receiptId ? null : item.receiptId)
                        setReconcileTaskId(item.nativeTaskId ?? '')
                        setReconcileNote('')
                      }}
                    >
                      核对解锁
                    </button>
                  )}
                </div>
                {reconcileId === item.receiptId && (
                  <div className="studio-cloud-card">
                    <div className="studio-row">
                      <select
                        aria-label="核对结论"
                        value={reconcileResolution}
                        onChange={(e) =>
                          setReconcileResolution(e.target.value as ReconcileResolution)
                        }
                      >
                        <option value="accepted">远端已受理</option>
                        <option value="running">远端运行中</option>
                        <option value="succeeded">远端已完成</option>
                        <option value="failed">远端已失败</option>
                        <option value="permission_denied">权限不足</option>
                        <option value="confirmed_not_submitted">确认远端未收到</option>
                      </select>
                      <input
                        aria-label="核对原生任务 ID"
                        placeholder="原生任务 ID（可选）"
                        value={reconcileTaskId}
                        onChange={(e) => setReconcileTaskId(e.target.value)}
                      />
                    </div>
                    <div className="studio-row">
                      <input
                        aria-label="核对说明"
                        placeholder="核对依据或备注"
                        value={reconcileNote}
                        onChange={(e) => setReconcileNote(e.target.value)}
                      />
                      <button
                        tabIndex={0}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          onReconcile(item.receiptId, reconcileResolution, reconcileTaskId, reconcileNote)
                          setReconcileId(null)
                        }}
                      >
                        确认核对
                      </button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
