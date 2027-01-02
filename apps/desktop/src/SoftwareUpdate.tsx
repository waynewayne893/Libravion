import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'

export type UpdateChannel = 'stable' | 'preview' | 'personal'

export type UpdateInfo = {
  version: string
  channel: UpdateChannel
  commit: string
  notes: string
  publishedAt: string | null
  schemaVersion: number
  persistenceVersion: number
  sha256: string
}

export type LastOutcome = {
  kind: string
  fromVersion: string | null
  toVersion: string | null
  at: number
  detail: string | null
}

export type UpdaterStatus = {
  currentBuild?: string
  schemaVersion: number
  currentVersion: string
  currentCommit: string
  channel: UpdateChannel
  signingConfigured: boolean
  rollback: { available: boolean; targetVersion: string | null }
  lastOutcome: LastOutcome | null
  currentVersionRecorded?: boolean | null
  pendingRestart?: boolean
  mcpInspection?: 'active' | 'unsettled'
  retryPreviewStatus?: boolean
  updating: boolean
  warning: string | null
  activeTasks: string[]
}

export type CheckResult = {
  status: 'available' | 'up_to_date' | 'blocked' | 'error'
  channel: UpdateChannel
  currentVersion: string
  currentCommit: string
  checkedAt: number
  latestVersion: string | null
  update: UpdateInfo | null
  message: string | null
}

export type UpdateEvent = {
  phase: 'downloading' | 'verifying' | 'installing' | 'restarting' | 'failed'
  downloaded?: number
  total?: number | null
  version?: string
  message?: string
}

export type InstallOutcome = {
  status: 'blocked_by_active_tasks' | 'started' | 'installed'
  activeTasks?: string[]
  message?: string
}

export type ExpectedPackage = Pick<UpdateInfo, 'commit' | 'sha256'>

export type SoftwareUpdateApi = {
  status: () => Promise<UpdaterStatus>
  setChannel: (channel: UpdateChannel) => Promise<UpdaterStatus>
  check: (channel: UpdateChannel) => Promise<CheckResult>
  install: (
    channel: UpdateChannel,
    version: string,
    onEvent: (event: UpdateEvent) => void,
    expected: ExpectedPackage,
  ) => Promise<InstallOutcome>
  rollback: (
    version: string,
    onEvent: (event: UpdateEvent) => void,
  ) => Promise<InstallOutcome>
}

type Busy = null | 'checking' | 'installing' | 'rollingback'

function formatMegabytes(bytes: number | undefined) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 MB'
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}

function formatDate(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN')
}

function currentOffer(status: UpdaterStatus, check: CheckResult) {
  const update = check.update
  return status.signingConfigured && !status.updating && !status.pendingRestart &&
    check.status === 'available' && status.channel === check.channel &&
    status.currentVersion === check.currentVersion && status.currentCommit === check.currentCommit &&
    !!update && update.channel === check.channel && update.version === check.latestVersion &&
    /^[0-9a-f]{40}$/.test(update.commit) && /^[0-9a-f]{64}$/.test(update.sha256)
}

function expectedPackage({ commit, sha256 }: UpdateInfo): ExpectedPackage {
  return { commit, sha256 }
}

function outcomeLabel(status: UpdaterStatus | null) {
  if (status?.pendingRestart) return '上次更新尚未结算。请退出并重新启动 Libravion，核对结果后再试。'
  if (status?.currentVersionRecorded === false) return '当前版本与上次记录不同。检查更新不会改写原有记录。'
  const outcome = status?.lastOutcome
  if (!outcome) return ''
  const from = outcome.fromVersion ? `v${outcome.fromVersion}` : '上一版本'
  const to = outcome.toVersion ? `v${outcome.toVersion}` : '新版本'
  switch (outcome.kind) {
    case 'updated':
      return `已从 ${from} 更新到 ${to}。会话、项目与设置继续使用同一数据目录。`
    case 'rolled_back':
      return `已从 ${from} 回滚到 ${to}。回滚前快照仍保留在更新数据目录中。`
    case 'install_not_applied':
      return `上次安装未生效，启动时仍运行 ${from}。`
    case 'rollback_not_applied':
      return `上次回滚未生效，启动时仍运行 ${from}。`
    case 'startup_recovered':
      return outcome.detail ||
        `新版本 ${to} 初始化数据库失败：失败库已另存，当前已恢复更新前快照并继续运行。`
    default:
      return '上次更新状态无法确认。请核对当前版本与最近一次发布记录；数据快照仍原样保留。'
  }
}

export function SoftwareUpdatePanel({ api, mode = 'diagnostics', macHost = false, imagePreview = false }: {
  imagePreview?: boolean
  api: SoftwareUpdateApi
  mode?: 'simple' | 'diagnostics'
  macHost?: boolean
}) {
  const [status, setStatus] = useState<UpdaterStatus | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState<UpdateEvent | null>(null)
  const [confirmRollback, setConfirmRollback] = useState(false)
  const [blockedTasks, setBlockedTasks] = useState<string[]>([])

  async function refreshStatus() {
    const next = await api.status()
    setStatus(next)
    setBlockedTasks(next.activeTasks ?? [])
    return next
  }

  useEffect(() => {
    let live = true
    void api.status().then(
      next => {
        if (!live) return
        setStatus(next)
        setBlockedTasks(next.activeTasks ?? [])
      },
      error => {
        if (live) setMessage(String(error))
      },
    )
    return () => { live = false }
  }, [api])

  const activeTasks = status?.activeTasks ?? []
  const action = useRef(false)
  const updating = busy !== null || Boolean(status?.updating || status?.pendingRestart)
  const outcome = outcomeLabel(status)
  const signedReady = status?.signingConfigured === true

  // A contended status read is inconclusive. Re-read only that observation.
  // Never check for a new offer, install or resume an interrupted operation.
  useEffect(() => {
    if (!status?.retryPreviewStatus || updating || imagePreview) return
    let live = true
    const timer = window.setTimeout(async () => {
      if (!live || action.current) return
      try {
        const next = await api.status()
        if (!live || action.current) return
        setStatus(next)
        setBlockedTasks(next.activeTasks ?? [])
      } catch {
        if (live && !action.current) setMessage('暂时无法核对更新状态，请稍后重新检查。')
      }
    }, 650)
    return () => { live = false; window.clearTimeout(timer) }
  }, [api, status, updating, imagePreview])

  async function changeChannel(channel: UpdateChannel) {
    if (!status || updating || channel === status.channel || action.current) return
    action.current = true
    setMessage('')
    setCheck(null)
    setProgress(null)
    setConfirmRollback(false)
    setBusy('checking')
    try {
      setStatus(await api.setChannel(channel))
    } catch (error) {
      setMessage(String(error))
    } finally {
      action.current = false
      setBusy(null)
    }
  }

  async function checkNow() {
    if (!status || updating || !signedReady || action.current) return
    action.current = true
    setMessage('')
    setProgress(null)
    setCheck(null)
    setConfirmRollback(false)
    setBusy('checking')
    try {
      const result = await api.check(status.channel)
      const latest = await refreshStatus()
      if (latest.channel !== result.channel || latest.currentVersion !== result.currentVersion ||
          latest.currentCommit !== result.currentCommit || (result.status === 'available' && !currentOffer(latest, result))) {
        setMessage('更新信息已变化，请重新检查。')
        return
      }
      setCheck(result)
    } catch (error) {
      setMessage(String(error))
    } finally {
      action.current = false
      setBusy(null)
    }
  }

  async function runInstall() {
    const update = check?.update
    if (!status || !update || !check || updating || action.current || activeTasks.length || !currentOffer(status, check)) return
    action.current = true
    setMessage('')
    setProgress({ phase: 'downloading', downloaded: 0 })
    setBusy('installing')
    try {
      const outcome = await api.install(status.channel, update.version, event => setProgress(event), expectedPackage(update))
      if (outcome.status === 'blocked_by_active_tasks') {
        setProgress(null)
        setBlockedTasks(outcome.activeTasks ?? [])
        setMessage(outcome.message || '更新已暂停，请核对当前状态后重试。')
      }
      await refreshStatus()
    } catch (error) {
      setCheck(null)
      setProgress(null)
      setMessage(String(error))
      await refreshStatus().catch(() => undefined)
    } finally {
      action.current = false
      setBusy(null)
    }
  }

  async function runRollback() {
    const target = status?.rollback.targetVersion
    if (!status || !target || updating || action.current || !confirmRollback || !signedReady ||
        activeTasks.length || status.currentVersionRecorded === false || !status.rollback.available) return
    action.current = true
    setCheck(null)
    setMessage('')
    setProgress({ phase: 'downloading', downloaded: 0 })
    setBusy('rollingback')
    try {
      const outcome = await api.rollback(target, event => setProgress(event))
      if (outcome.status === 'blocked_by_active_tasks') {
        setProgress(null)
        setBlockedTasks(outcome.activeTasks ?? [])
        setMessage(outcome.message || '检测到后台任务，回滚已暂停。')
      }
      await refreshStatus()
    } catch (error) {
      setCheck(null)
      setProgress(null)
      setMessage(String(error))
      await refreshStatus().catch(() => undefined)
    } finally {
      action.current = false
      setBusy(null)
      setConfirmRollback(false)
    }
  }

  const progressPercent = useMemo(() => {
    if (!progress || progress.phase !== 'downloading' || !progress.total) return null
    return Math.max(0, Math.min(100, Math.floor(((progress.downloaded ?? 0) / progress.total) * 100)))
  }, [progress])

  const progressText = useMemo(() => {
    if (!progress) return ''
    switch (progress.phase) {
      case 'downloading':
        return progressPercent === null
          ? `正在下载更新包（已下载 ${formatMegabytes(progress.downloaded)}）…`
          : `正在下载更新包 ${progressPercent}%（${formatMegabytes(progress.downloaded)} / ${formatMegabytes(progress.total ?? undefined)}）…`
      case 'verifying':
        return status?.channel === 'personal' ? '正在复核本机更新包签名和摘要…' : '下载完成，正在验证更新签名与 SHA-256 完整性…'
      case 'installing':
        return '签名与完整性校验通过，正在启动安装程序并重启 Libravion…'
      case 'restarting':
        return '安装完成，正在重启 Libravion…'
      default:
        return progress.message || ''
    }
  }, [progress, progressPercent, status?.channel])

  const personal = status?.channel === 'personal'
  const installBlocked = updating || activeTasks.length > 0 || !signedReady

  const build = status?.currentBuild
  const versionLabel = <>v{status?.currentVersion ?? '…'}{build && /^[1-9][0-9]{0,9}$/.test(build) ? ' · Build ' + build : ''}</>
  if (imagePreview) return (
    <div className="software-update software-update-simple" aria-label="Libravion 软件更新">
      <div className="alpha2-card software-update-card"><div className="alpha2-card-row">
        <div><strong>当前版本</strong><small>离线预览不检查或安装更新。</small></div>
        <span className="control-chip is-static">{versionLabel}</span>
      </div></div>
    </div>
  )

  if (mode === 'simple') {
    const available = check?.status === 'available' && check.update ? check.update : null
    const simpleProgress = progressText.replace('签名与 SHA-256 完整性', '更新包完整性').replace(/SHA-256/g, '更新包')
    return (
      <div className="software-update software-update-simple" aria-label="Libravion 软件更新" data-mode="simple">
        <div className="alpha2-card software-update-card">
          <div className="alpha2-card-row">
            <div>
              <strong>当前版本</strong>
              {macHost && <small>Apple 芯片 · {personal ? 'Personal 本机投递' : status?.channel === 'stable' ? '稳定通道' : status?.channel === 'preview' ? '预览通道' : '正在检查本机信息'}</small>}
            </div>
            <span className="control-chip is-static">{versionLabel}</span>
          </div>
        </div>
        <div className="software-update-actions">
          <button tabIndex={0}
            type="button"
            className="control-chip"
            disabled={!status || updating || !signedReady}
            onClick={() => void checkNow()}
          >
            <RefreshCw size={13} />
            {busy === 'checking' ? '正在检查…' : '检查更新'}
          </button>
        </div>
        {personal && <small>将签名包投递至本机后，点击「检查更新」。</small>}
        {!signedReady && status && (
          <div className="software-update-banner is-warning" role="status">{macHost
            ? '此本机版本未配置受信任的更新来源，检查和安装已停用。更新时请先核对新安装映像的来源与校验值。'
            : '当前版本未启用应用内更新，请使用正式发布版本。'}</div>
        )}
        {(macHost || status?.pendingRestart) && outcome && <p role="status">{outcome}</p>}
        {activeTasks.length > 0 && (
          <div className="software-update-banner is-warning" role="status">
            {status?.mcpInspection === 'unsettled'
              ? '上次本地 MCP 检查的进程状态未确认。请在“本地资源”核对上次退出，再回来检查更新。'
              : status?.mcpInspection === 'active' ? '本地 MCP 检查尚未结束，请稍后再检查更新。'
              : <>暂不能安装更新（{activeTasks.length} 项原因）{activeTasks.map(reason =>
                  <div key={reason}>{reason}</div>)}</>}
          </div>
        )}
        {message && <div className="software-update-banner is-error" role="alert">{message}</div>}
        {check && check.status !== 'available' && (
          <div
            className={'software-update-banner' + (check.status === 'error' || check.status === 'blocked' ? ' is-error' : '')}
            role={check.status === 'error' || check.status === 'blocked' ? 'alert' : 'status'}
          >
            {check.message || (check.status === 'up_to_date' ? '当前已是最新版本。' : '未发现可用更新。')}
          </div>
        )}
        {available && (
          <section className="software-update-release" aria-label="可用更新">
            <div className="software-update-release-head">
              <div><span className="software-update-eyebrow">发现新版本</span><h3>v{available.version}</h3></div>
              {available.publishedAt && (
                <span className="control-chip is-static">{formatDate(available.publishedAt)}</span>
              )}
            </div>
            <div className="software-update-notes" aria-label="更新日志">
              {available.notes || '该版本没有附加更新日志。'}
            </div>
            <div className="software-update-install-row">
              <button tabIndex={0}
                type="button"
                className="control-chip primary"
                disabled={installBlocked}
                onClick={() => void runInstall()}
              >
                <ShieldCheck size={13} />
                {busy === 'installing' ? '正在更新…' : `更新到 v${available.version}`}
              </button>
            </div>
          </section>
        )}
        {simpleProgress && (
          <div className="software-update-progress" role="status" aria-live="polite">
            <span>{simpleProgress}</span>
            {progress?.phase === 'downloading' && progressPercent !== null && (
              <div className="software-update-progress-track" aria-hidden="true">
                <span style={{ width: `${progressPercent}%` }} />
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="software-update" aria-label="Libravion 软件更新">
      {outcome && (
        <div className="software-update-banner" role="status">
          {outcome}
        </div>
      )}
      {status?.warning && (
        <div className="software-update-banner is-warning" role="status">{status.warning}</div>
      )}
      {!signedReady && status && (
        <div className="software-update-banner is-warning" role="alert">
          此构建未配置更新签名公钥，已停用下载与安装。请使用带正式公钥的已签名发布版本。
        </div>
      )}
      <div className="alpha2-card software-update-card">
        <div className="alpha2-card-row">
          <div>
            <strong>当前版本</strong>
            <small>更新不会更换软件入口；版本由应用包与发布标签共同标识。</small>
          </div>
          <span className="control-chip is-static">{versionLabel}</span>
        </div>
        <div className="alpha2-card-row">
          <div>
            <strong>Commit SHA</strong>
            <small className="software-update-sha" title={status?.currentCommit ?? ''}>
              {status?.currentCommit === 'unrecorded'
                ? '未记录（开发构建）'
                : status?.currentCommit ?? '读取中…'}
            </small>
          </div>
          <span className="control-chip is-static">
            {personal ? 'Personal 通道' : status?.channel === 'preview' ? 'Preview 通道' : 'Stable 通道'}
          </span>
        </div>

        <div className="software-update-row">
          <div>
            <strong>更新通道</strong>
            {personal ? <small>本机签名包目录 · ~/Library/Application Support/com.libravion.desktop.personal/updater/personal</small> :
              <small>Stable 只接收 X.Y.Z；Preview 接收 X.Y.Z-preview.N。切换通道不会自动降级。</small>}
          </div>
          {!personal && <div className="software-update-channels" role="group" aria-label="更新通道">
            {(['stable', 'preview'] as const).map(channel => (
              <button tabIndex={0}
                key={channel}
                type="button"
                className={'control-chip' + (status?.channel === channel ? ' is-active' : '')}
                aria-pressed={status?.channel === channel}
                disabled={updating || !status}
                onClick={() => void changeChannel(channel)}
              >
                {channel === 'stable' ? 'Stable 稳定版' : 'Preview 预览版'}
              </button>
            ))}
          </div>}
        </div>
      </div>

      {activeTasks.length > 0 && (
        <div className="software-update-banner is-warning" role="alert">
          <strong>暂不能安装更新（{activeTasks.length} 项原因）</strong>
          {activeTasks.map(reason => <div key={reason}>{reason}</div>)}
        </div>
      )}

      <div className="software-update-actions">
        {macHost ? <button tabIndex={0} type="button" className="control-chip" disabled={updating}
          onClick={() => window.dispatchEvent(new Event('libravion:open-updates'))}>
          前往软件更新
        </button> : <button tabIndex={0}
          type="button"
          className="control-chip"
          disabled={!status || updating || !signedReady}
          onClick={() => void checkNow()}
        >
          <RefreshCw size={13} />
          {busy === 'checking' ? '正在检查…' : '检查更新'}
        </button>}
        {personal && <span className="software-update-hint">投递后点「检查更新」，核对版本和提交后确认安装。</span>}
        {signedReady && !personal && <span className="software-update-hint">应用启动时检查更新。确认后才会下载并安装。</span>}
      </div>

      {message && <div className="software-update-banner is-error" role="alert">{message}</div>}

      {check && check.status !== 'available' && (
        <div
          className={'software-update-banner' + (check.status === 'error' || check.status === 'blocked' ? ' is-error' : '')}
          role={check.status === 'error' || check.status === 'blocked' ? 'alert' : 'status'}
        >
          {check.message || (check.status === 'up_to_date' ? '当前已是最新版本。' : '未发现可用更新。')}
        </div>
      )}

      {check?.status === 'available' && check.update && (
        <section className="software-update-release" aria-label="可用更新">
          <div className="software-update-release-head">
            <div>
              <span className="software-update-eyebrow">可用更新 · {personal ? 'Personal' : check.channel === 'preview' ? 'Preview' : 'Stable'}</span>
              <h3>v{check.update.version}</h3>
            </div>
            {check.update.publishedAt && (
              <span className="control-chip is-static">{formatDate(check.update.publishedAt)}</span>
            )}
          </div>
          <div className="software-update-meta">
            <span title={check.update.commit}>Commit {check.update.commit}</span>
            <span title={check.update.sha256}>SHA-256 {check.update.sha256.slice(0, 16)}…</span>
          </div>
          <div className="software-update-notes" aria-label="更新日志">
            {check.update.notes || '该版本没有附加更新日志。'}
          </div>
          <div className="software-update-install-row">
            <button tabIndex={0}
              type="button"
              className="control-chip primary"
              disabled={installBlocked}
              title={activeTasks.length ? '请先核对上方的更新阻塞原因' : undefined}
              onClick={() => void runInstall()}
            >
              <ShieldCheck size={13} />
              {busy === 'installing' ? '正在更新…' : `一键更新到 v${check.update.version}`}
            </button>
            <span className="software-update-hint">
              更新前自动创建数据快照；签名、版本绑定或 SHA-256 任一校验失败都会拒绝安装。
            </span>
          </div>
        </section>
      )}

      {progressText && (
        <div className="software-update-progress" role="status" aria-live="polite">
          <span>{progressText}</span>
          {progress?.phase === 'downloading' && progressPercent !== null && (
            <div className="software-update-progress-track" aria-hidden="true">
              <span style={{ width: `${progressPercent}%` }} />
            </div>
          )}
        </div>
      )}

      {status?.rollback.available && status.rollback.targetVersion && status.currentVersionRecorded !== false && !status.pendingRestart && (
        <section className="software-update-rollback" aria-label="回滚上一版本">
          <div>
            <strong>回滚到 v{status.rollback.targetVersion}</strong>
            <small>
              只允许回到记录中的上一可用版本，且目标版本必须能打开当前数据库。当前数据会先留存快照，不会被删除。
            </small>
          </div>
          {!confirmRollback ? (
            <button tabIndex={0}
              type="button"
              className="control-chip"
              disabled={updating || activeTasks.length > 0 || !signedReady}
              onClick={() => setConfirmRollback(true)}
            >
              <RotateCcw size={13} />
              回滚到 v{status.rollback.targetVersion}
            </button>
          ) : (
            <div className="software-update-confirm" role="group" aria-label="确认回滚">
              <span>确认回滚到 v{status.rollback.targetVersion}？</span>
              <button tabIndex={0}
                type="button"
                className="control-chip primary"
                disabled={updating}
                onClick={() => void runRollback()}
              >
                确认回滚
              </button>
              <button tabIndex={0}
                type="button"
                className="control-chip"
                disabled={updating}
                onClick={() => setConfirmRollback(false)}
              >
                取消
              </button>
            </div>
          )}
        </section>
      )}

      {blockedTasks.length > 0 && activeTasks.length === 0 && (
        <div className="software-update-banner is-warning" role="alert">
          上次更新暂停的原因
          {blockedTasks.map(reason => <div key={reason}>{reason}</div>)}
        </div>
      )}
    </div>
  )
}

// Startup checks only read release metadata. Installation stays behind a click
// and the same native authorization, snapshot and verification path as Settings.
export function UpdateAvailabilityNotice({ api }: { api: SoftwareUpdateApi }) {
  const [offer, setOffer] = useState<CheckResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const installing = useRef(false)

  useEffect(() => {
    let live = true
    void (async () => {
      const status = await api.status()
      if (!live || !status.signingConfigured || status.updating || status.pendingRestart) return
      const result = await api.check(status.channel)
      if (!live || result.status !== 'available' || !result.update) return
      const now = await api.status()
      if (live && currentOffer(now, result)) {
        setOffer(result)
      }
    })().catch(() => { /* Manual check still exposes network errors in Settings. */ })
    return () => { live = false }
  }, [api])

  async function install() {
    if (!offer?.update || installing.current) return
    installing.current = true
    setBusy(true)
    setMessage('')
    let accepted = false
    try {
      const status = await api.status()
      if (!currentOffer(status, offer)) {
        setMessage('更新状态已变化，请到设置重新检查。')
        return
      }
      if (status.activeTasks.length > 0) {
        setMessage('暂不能安装更新。' + status.activeTasks.join(' '))
        return
      }
      const outcome = await api.install(offer.channel, offer.update.version, event => {
        if (event.phase === 'failed') setMessage(event.message || '更新失败。')
      }, expectedPackage(offer.update))
      if (outcome.status === 'blocked_by_active_tasks') {
        setMessage(outcome.message || '安装前状态已变化，请稍后重试。')
        return
      }
      accepted = true
      setMessage('更新已交给安装程序，等待 Libravion 重启。')
    } catch (error) {
      setMessage(String(error))
    } finally {
      if (!accepted) {
        installing.current = false
        setBusy(false)
      }
    }
  }

  if (!offer?.update) return null
  return (
    <aside className="software-update-banner software-update-startup" aria-label="可用软件更新">
      <div role="status">
        <strong>Libravion v{offer.update.version} 可更新</strong>
        {message && <span>{message}</span>}
      </div>
      <div className="software-update-startup-actions">
        <button tabIndex={0} type="button" className="control-chip primary" disabled={busy}
          onClick={() => void install()}>{busy ? '正在更新…' : '更新并重启'}</button>
        <button tabIndex={0} type="button" className="control-chip" disabled={busy}
          onClick={() => setOffer(null)}>稍后</button>
      </div>
    </aside>
  )
}
