import { ShieldAlert, ShieldCheck, Square, Terminal, FolderGit2, Ban } from 'lucide-react'
import {
  buildProfileCatalog,
  capabilityTierLabel,
  profileLabel,
  validateWorkspaceBinding,
  type ExecutionProfileId,
  type GateNotice,
  type HarnessCapabilityState,
  type WorkspaceBindingDraft,
} from './harness'
import {
  formatClock,
  shortId,
  turnStatusLabel,
  type ApprovalRecord,
  type EngineeringActivityRecord,
  type ProcessStatus,
  type StopLifecycleState,
  type TurnActivityStatus,
} from './runtime'

export function SecurityGatesBanner({
  notices,
  onSelectChatOnly,
}: {
  notices: readonly GateNotice[]
  onSelectChatOnly?: () => void
}) {
  if (notices.length === 0) return null
  return (
    <section className="gate-banner" aria-label="安全与能力门禁提示">
      {notices.map(notice => (
        <div
          key={notice.id}
          role="alert"
          className={`gate-item ${notice.severity === 'block' ? 'gate-block' : 'gate-warn'}`}
        >
          <div className="between">
            <div className="tags">
              {notice.severity === 'block' ? <Ban /> : <ShieldAlert />}
              <strong>{notice.title}</strong>
              <span className="badge warning">
                {notice.category === 'permission'
                  ? '权限门禁'
                  : notice.category === 'capability'
                    ? '能力未准入'
                    : '安全门禁'}
              </span>
            </div>
            {notice.id === 'profile-unadmitted' && onSelectChatOnly && (
              <button tabIndex={0} type="button" className="outline" onClick={onSelectChatOnly}>
                切回 Chat Only
              </button>
            )}
          </div>
          <small>{notice.detail}</small>
        </div>
      ))}
    </section>
  )
}

export function ExecutionProfilePanel({
  capState,
  selectedProfile,
  onSelectProfile,
  onClose,
}: {
  capState: HarnessCapabilityState
  selectedProfile: ExecutionProfileId
  onSelectProfile: (profile: ExecutionProfileId) => void
  onClose: () => void
}) {
  const catalog = buildProfileCatalog(capState)

  return (
    <section className="profile-panel" aria-label="Execution Profile 与真实能力状态">
      <div className="between profile-panel-head">
        <div className="tags">
          <ShieldCheck />
          <strong>Execution Profile · 真实能力矩阵</strong>
          <span className={`badge ${capState.status === 'ready' ? 'teal' : 'warning'}`}>
            {capState.status === 'ready'
              ? 'harness_capabilities v1'
              : capState.status === 'loading'
                ? '正在查询能力'
                : '能力校验受阻'}
          </span>
        </div>
        <button tabIndex={0} type="button" className="outline" onClick={onClose}>
          收起配置
        </button>
      </div>

      {capState.status === 'blocked' && (
        <div role="alert" className="activity-alert">
          {capState.reason}
        </div>
      )}

      {selectedProfile !== 'chatOnly' && (
        <div role="alert" className="activity-alert between">
          <span>
            已选中「{profileLabel(selectedProfile)}」，该模式在真实环境未准入（available=false）。真实环境继续仅允许 Chat Only。
          </span>
          <button tabIndex={0} type="button" className="outline" onClick={() => onSelectProfile('chatOnly')}>
            切回 Chat Only
          </button>
        </div>
      )}

      <div className="profile-grid">
        {catalog.map(entry => {
          const selected = selectedProfile === entry.profile
          const tierClass =
            entry.tier === 'live'
              ? 'teal'
              : entry.tier === 'synthetic'
                ? 'blue'
                : 'warning'
          return (
            <button tabIndex={0}
              key={entry.profile}
              type="button"
              className={`profile-card ${selected ? 'selected' : ''}`}
              aria-pressed={selected}
              onClick={() => onSelectProfile(entry.profile)}
            >
              <div className="between">
                <strong>{entry.label}</strong>
                <span className={`badge ${tierClass}`}>
                  {entry.tierLabel || capabilityTierLabel(entry.tier)}
                </span>
              </div>
              <small>{entry.summary}</small>
              <small className="profile-boundary">{entry.boundaryNote}</small>
            </button>
          )
        })}
      </div>

      {capState.status === 'ready' && (
        <div className="capability-matrix" aria-label="后端实时能力状态">
          <span className={`badge ${capState.capabilities.nativeApproval ? 'teal' : 'neutral'}`}>
            nativeApproval: {String(capState.capabilities.nativeApproval)}
          </span>
          <span className={`badge ${capState.capabilities.fileAccess ? 'teal' : 'neutral'}`}>
            fileAccess: {String(capState.capabilities.fileAccess)}
          </span>
          <span className={`badge ${capState.capabilities.tools ? 'teal' : 'neutral'}`}>
            tools: {String(capState.capabilities.tools)}
          </span>
          <span className={`badge ${capState.capabilities.engineeringDispatch ? 'teal' : 'neutral'}`}>
            engineeringDispatch: {String(capState.capabilities.engineeringDispatch)}
          </span>
          <span className={`badge ${capState.capabilities.cancelActiveTurn ? 'teal' : 'warning'}`}>
            cancelActiveTurn: {String(capState.capabilities.cancelActiveTurn)}
          </span>
          <span className={`badge ${capState.capabilities.strictMediumVerified ? 'teal' : 'warning'}`}>
            strictMediumVerified: {String(capState.capabilities.strictMediumVerified)}
          </span>
        </div>
      )}
    </section>
  )
}

export function WorkspaceIdentityCard({
  platform = 'windows',
  projectName,
  binding,
  busy,
  onOpenEditor,
  onClear,
}: {
  projectName: string | undefined
  platform?: 'windows' | 'macos'
  binding: WorkspaceBindingDraft | undefined
  busy: string
  onOpenEditor: () => void
  onClear: () => void
}) {
  if (!projectName) {
    return (
      <section className="workspace-binding" aria-label="工程工作区与项目身份">
        <div className="between">
          <div className="tags">
            <FolderGit2 />
            <h2>Engineering Workspace</h2>
          </div>
          <span className="badge neutral">独立会话</span>
        </div>
        <small>独立会话不绑定 GitHub 工程工作区；如需声明仓库、Commit SHA 与只读路径边界，请先创建或选择项目。</small>
      </section>
    )
  }

  const validation = binding ? validateWorkspaceBinding(binding, platform) : null

  return (
    <section className="workspace-binding" aria-label="工程工作区与项目身份">
      <div className="between">
        <div className="tags">
          <FolderGit2 />
          <h2>工程工作区身份</h2>
        </div>
        <button tabIndex={0} type="button" className="outline" disabled={!!busy} onClick={onOpenEditor}>
          {binding ? '编辑声明' : '绑定工作区'}
        </button>
      </div>

      <div className="tags">
        <span className="badge warning">仅前端声明 · 未授予后端文件访问</span>
        <span className="badge neutral">fileAccess=false</span>
        <span className="badge neutral">非仓库来源证明</span>
      </div>

      {!binding ? (
        <small>尚未为项目「{projectName}」登记仓库、输入 SHA 与独立工作树根目录声明。</small>
      ) : (
        <div className="binding-details">
          <div>
            <small>项目 / 任务</small>
            <span>
              {binding.repository || '未填'}
              {binding.taskRef ? ` · ${binding.taskRef}` : ''}
            </span>
          </div>
          <div>
            <small>输入基线 SHA</small>
            <code title={binding.inputSha}>{shortId(binding.inputSha, 12)}</code>
          </div>
          <div>
            <small>Worktree 标识</small>
            <code>{binding.worktreeId || '未填'}</code>
          </div>
          <div>
            <small>工作树根目录 (= cwd)</small>
            <code title={binding.rootPath}>{binding.rootPath || '未填'}</code>
          </div>
          <div>
            <small>Allow / Deny 声明</small>
            <code>
              allow: [{binding.allowPaths.join(', ') || '无'}] · deny: [{binding.denyPaths.join(', ') || '无'}]
            </code>
          </div>
          <div>
            <small>{platform === 'macos' ? '本地路径格式校验' : '本地契约校验（对齐 workspace_guard）'}</small>
            {validation?.valid ? (
              <span className="badge teal">格式校验通过（仅前端声明）</span>
            ) : (
              <span className="badge warning">
                存在 {validation?.issues.length ?? 0} 项约束未满足
              </span>
            )}
          </div>
          {validation && !validation.valid && (
            <ul className="binding-issues">
              {validation.issues.map(issue => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
          <div>
            <button tabIndex={0} type="button" className="outline" disabled={!!busy} onClick={onClear}>
              清除本地绑定声明
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export function StopLifecycleCard({
  stopState,
  process,
  turnStatus,
  canCancel,
  cancelPending,
  onCancelTurn,
}: {
  stopState: StopLifecycleState
  process: ProcessStatus
  turnStatus: TurnActivityStatus
  canCancel: boolean
  cancelPending: boolean
  onCancelTurn: () => void
}) {
  const processExitedText = stopState.processExited
    ? `已退出 (code=${stopState.processExited.code === null ? 'null' : stopState.processExited.code}${stopState.processExited.forced ? ' · 强制' : ''}${stopState.processExited.treeConfirmed ? ' · treeConfirmed' : ''})`
    : process.state === 'unknown'
      ? 'Process Unknown（退出未确认）'
      : '未退出'

  return (
    <section className="harness-card" aria-label="任务取消与停止状态">
      <div className="between">
        <strong>任务取消与停止状态</strong>
        <button tabIndex={0}
          type="button"
          className="outline cancel-turn-btn"
          disabled={!canCancel || cancelPending}
          onClick={onCancelTurn}
        >
          <Square />
          {cancelPending ? '已提交取消' : '取消当前轮次'}
        </button>
      </div>

      {stopState.cancelInvokeAcceptedAt !== null && !stopState.cancelRequested && (
        <small className="stop-note">
          本地 IPC 已受理取消请求（{formatClock(stopState.cancelInvokeAcceptedAt)}），等待运行时事件确认；不得重发。
        </small>
      )}

      <div className="stop-grid">
        <div className={`stop-pill ${stopState.cancelRequested ? 'active-warn' : ''}`}>
          <small>Cancel Requested</small>
          <span>
            {stopState.cancelRequested
              ? `已请求 (#${stopState.cancelRequested.seq})`
              : '未触发'}
          </span>
        </div>

        <div className={`stop-pill ${stopState.providerAcknowledged ? 'active-blue' : ''}`}>
          <small>Provider Acknowledged</small>
          <span>
            {stopState.providerAcknowledged
              ? `已回执 (#${stopState.providerAcknowledged.seq})`
              : '未回执'}
          </span>
        </div>

        <div className={`stop-pill ${stopState.turnTerminated ? 'active-teal' : ''}`}>
          <small>Turn Terminated</small>
          <span>
            {stopState.turnTerminated
              ? `${stopState.turnTerminated.status ?? '已终结'} (#${stopState.turnTerminated.seq})`
              : '未终结'}
          </span>
        </div>

        <div
          className={`stop-pill ${stopState.processExited ? 'active-neutral' : process.state === 'unknown' ? 'active-warn' : ''}`}
        >
          <small>Process Exited</small>
          <span>{processExitedText}</span>
        </div>

        <div className={`stop-pill ${stopState.stopConfirmed ? 'active-teal' : ''}`}>
          <small>Stop Confirmed</small>
          <span>
            {stopState.stopConfirmed
              ? `已证实停止 (#${stopState.stopConfirmed.seq})${stopState.stopConfirmed.preemptedByCompletion ? ' · 抢先完成' : ''}`
              : '未证实'}
          </span>
        </div>

        <div className={`stop-pill ${stopState.stopUnknown?.active ? 'active-warn' : ''}`}>
          <small>Stop Unknown</small>
          <span>
            {stopState.stopUnknown
              ? stopState.stopUnknown.active
                ? `未知阻断 (#${stopState.stopUnknown.seq})`
                : `已更新解决 (#${stopState.stopUnknown.seq})`
              : '无'}
          </span>
        </div>
      </div>

      <div className="between stop-outcome-row">
        <small>本地结果状态（独立于停止状态）</small>
        <span className={`badge ${turnStatus === 'completed' || turnStatus === 'reconciled' ? 'teal' : turnStatus === 'unknown' || turnStatus === 'failed' ? 'warning' : 'neutral'}`}>
          {turnStatusLabel(turnStatus)}
        </span>
      </div>

      {stopState.stopUnknown?.active && (
        <div role="alert" className="activity-alert">
          {stopState.stopUnknown.reason}
        </div>
      )}
    </section>
  )
}

export function ApprovalSection({
  approvals,
  nativeApprovalEnabled,
}: {
  approvals: readonly ApprovalRecord[]
  nativeApprovalEnabled: boolean
}) {
  const ordered = [...approvals].reverse()

  return (
    <section className="harness-card" aria-label="Human Approval 审批卡片">
      <div className="between">
        <strong>Human Approval 审批与授权摘要</strong>
        <span className={`badge ${nativeApprovalEnabled ? 'teal' : 'neutral'}`}>
          nativeApproval={String(nativeApprovalEnabled)}
        </span>
      </div>

      <div className="approval-policy-summary">
        <div>
          <small>授权范围</small>
          <span>真实环境：全部禁用（仅 Chat Only）；合成夹具：offline-fixture 单文件只读</span>
        </div>
        <div>
          <small>目标与有效期</small>
          <span>真实环境：即时拒绝，不授权限；夹具：min(grant.expires, startedAtMs + 30s)</span>
        </div>
      </div>

      {ordered.length === 0 ? (
        <p className="activity-empty">
          尚无原生审批或合成夹具审批记录。真实环境收到审批请求时仅只读展示拒绝结果，不提供同意按钮。
        </p>
      ) : (
        <div className="approval-list">
          {ordered.map(item => (
            <article key={item.key} className="approval-card">
              <div className="between">
                <div className="tags">
                  <span className={`badge ${item.source === 'fixture' ? 'blue' : 'warning'}`}>
                    {item.source === 'fixture' ? '合成测试 · fixture' : '真实环境 · 已禁用'}
                  </span>
                  <strong>{item.action}</strong>
                </div>
                <code>req #{item.requestSeq}</code>
              </div>
              <div className="approval-meta">
                <div>
                  <small>目标与范围</small>
                  <span>
                    {item.source === 'fixture'
                      ? `offline-fixture · ${item.action}`
                      : '已脱敏（真实环境禁止透传路径/命令）'}
                  </span>
                </div>
                <div>
                  <small>有效期</small>
                  <span>
                    {item.expires !== null
                      ? `到期时间戳 ${item.expires}`
                      : '不适用（真实环境自动拒绝）'}
                  </span>
                </div>
                <div>
                  <small>审批结果</small>
                  <span className={`badge ${item.decision === 'allowed' ? 'teal' : 'warning'}`}>
                    {item.decision ?? '待决定'}
                    {item.reason ? ` · reason=${item.reason}` : ''}
                  </span>
                </div>
                {item.evidenceSha256 && (
                  <div>
                    <small>关联证据 SHA-256</small>
                    <code title={item.evidenceSha256}>{shortId(item.evidenceSha256, 16)}</code>
                  </div>
                )}
              </div>
              <small className="approval-caveat">
                仅表示本地决定（available={String(item.available)}），不表示远端 Provider 已收到或执行。
              </small>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

export function EngineeringActivitySection({
  activities,
}: {
  activities: readonly EngineeringActivityRecord[]
}) {
  const ordered = [...activities].reverse()

  return (
    <section className="harness-card" aria-label="工程活动事件">
      <div className="between">
        <div className="tags">
          <Terminal />
          <strong>工程活动 · {ordered.length}</strong>
        </div>
        <span className="badge neutral">禁止文本推断</span>
      </div>

      {ordered.length === 0 ? (
        <p className="activity-empty">
          尚无原生工具活动或合成夹具工程读取事件。真实环境仅允许纯文本对话。
        </p>
      ) : (
        <div className="eng-activity-list">
          {ordered.map(item => {
            const isTool = item.kind === 'tool.started' || item.kind === 'tool.ended'
            const isFixture = item.source === 'fixture'
            return (
              <div key={item.key} className="eng-activity-item">
                <div className="between">
                  <div className="tags">
                    <span className={`badge ${isFixture ? 'blue' : item.authorized ? 'teal' : 'warning'}`}>
                      {isFixture
                        ? '合成夹具 (fixture)'
                        : item.authorized
                          ? '已授权'
                          : '未授权活动 (authorized=false)'}
                    </span>
                    <code>{item.kind}</code>
                  </div>
                  <code>#{item.seq} · {formatClock(item.receivedAt)}</code>
                </div>
                <div className="activity-event-meta">
                  {isTool && item.toolKind && <small>kind={item.toolKind}</small>}
                  {isTool && item.status && <small>status={item.status}</small>}
                  {isTool && item.changeCount !== null && <small>changes={item.changeCount}</small>}
                  {isTool && item.testStatus !== null && <small>testStatus={item.testStatus}</small>}
                  {item.action && <small>action={item.action}</small>}
                  {item.bytes !== null && <small>bytes={item.bytes}</small>}
                  {item.requestSeq !== null && <small>requestSeq=#{item.requestSeq}</small>}
                  {item.sha256 && <small title={item.sha256}>sha256={shortId(item.sha256, 12)}</small>}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
