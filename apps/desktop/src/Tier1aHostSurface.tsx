// Non-live Tier 1A host status & disclosure surface (`ACCEPTANCE-FIX-001`).
//
// F-03: Submits real disclosure content SHA-256 to the separate offline UI
// acknowledgement store (`不替代正式 AUTH-B4 授权`).
// F-04: Uses unified request epoch + project identity guards so delayed or
// out-of-order refresh/accept/recover responses from an older project never
// overwrite the current project's state.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Tier1aDisclosureModal } from './Tier1aDisclosureModal'
import { Tier1aStatusBanner } from './Tier1aStatusBanner'
import type { Tier1aDisclosureAcceptance, Tier1aHostSnapshot } from './tier1aDisclosureModel'
import {
  computeTier1aDisclosureContentSha256,
  defaultTier1aHostPort,
  type Tier1aHostPort,
} from './tier1aHostClient'

export type Tier1aHostSurfaceProps = {
  projectId: number | null
  port?: Tier1aHostPort
  initialSnapshot?: Tier1aHostSnapshot | null
  defaultModalOpen?: boolean
}

function snapshotMatchesProject(
  snapshot: Tier1aHostSnapshot,
  targetProjectId: number | null,
): boolean {
  if (targetProjectId === null) {
    return snapshot.boundProjectId === null
  }
  return snapshot.boundProjectId === null || snapshot.boundProjectId === targetProjectId
}

export function Tier1aHostSurface({
  projectId,
  port = defaultTier1aHostPort,
  initialSnapshot = null,
  defaultModalOpen = false,
}: Tier1aHostSurfaceProps) {
  const [snapshot, setSnapshot] = useState<Tier1aHostSnapshot | null>(initialSnapshot)
  const [modalOpen, setModalOpen] = useState(defaultModalOpen)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const mountedRef = useRef(true)
  const epochRef = useRef(0)
  const activeProjectRef = useRef<number | null>(projectId)
  const activePortRef = useRef<Tier1aHostPort>(port)
  const lastScopeKeyRef = useRef<{ projectId: number | null; port: Tier1aHostPort }>({
    projectId,
    port,
  })

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      epochRef.current += 1
    }
  }, [])

  const isCurrent = useCallback(
    (epoch: number, targetProjectId: number | null, targetPort: Tier1aHostPort) =>
      mountedRef.current &&
      epochRef.current === epoch &&
      activeProjectRef.current === targetProjectId &&
      activePortRef.current === targetPort,
    [],
  )

  const runRefresh = useCallback(
    async (targetProjectId: number | null, targetPort: Tier1aHostPort) => {
      const epoch = ++epochRef.current
      setError('')
      try {
        const next = await targetPort.status(targetProjectId)
        if (!isCurrent(epoch, targetProjectId, targetPort)) return
        if (!snapshotMatchesProject(next, targetProjectId)) {
          setSnapshot(null)
          setError('返回的宿主快照与当前项目身份不匹配，已拒绝更新。')
          return
        }
        setSnapshot(next)
      } catch (err) {
        if (!isCurrent(epoch, targetProjectId, targetPort)) return
        setSnapshot(null)
        setError(err instanceof Error && err.message ? err.message : '无法读取 Tier 1A 宿主状态。')
      }
    },
    [isCurrent],
  )

  useEffect(() => {
    const scopeChanged =
      lastScopeKeyRef.current.projectId !== projectId || lastScopeKeyRef.current.port !== port
    lastScopeKeyRef.current = { projectId, port }
    activeProjectRef.current = projectId
    activePortRef.current = port
    if (scopeChanged) {
      epochRef.current += 1
      setSnapshot(initialSnapshot)
      setModalOpen(defaultModalOpen)
      setBusy(false)
      setMessage('')
      setError('')
    }
    if (initialSnapshot !== null) return
    void runRefresh(projectId, port)
  }, [projectId, port, initialSnapshot, defaultModalOpen, runRefresh])

  const refresh = useCallback(() => {
    void runRefresh(projectId, port)
  }, [projectId, port, runRefresh])

  const handleAccept = useCallback(
    async (acceptance: Tier1aDisclosureAcceptance) => {
      const targetProjectId = projectId
      const targetPort = port
      const epoch = ++epochRef.current
      setBusy(true)
      setError('')
      setMessage('')
      try {
        const contentSha256 = await computeTier1aDisclosureContentSha256()
        if (!isCurrent(epoch, targetProjectId, targetPort)) return
        const next = await targetPort.recordDisclosure(
          {
            disclosureVersion: acceptance.disclosureVersion,
            acceptedBy: acceptance.acceptedBy,
            acceptedAt: acceptance.acceptedAt,
            contentSha256,
          },
          targetProjectId,
        )
        if (!isCurrent(epoch, targetProjectId, targetPort)) return
        if (!snapshotMatchesProject(next, targetProjectId)) {
          setSnapshot(null)
          setError('披露回执的项目身份与当前项目不匹配，已拒绝更新。')
          return
        }
        setSnapshot(next)
        setModalOpen(false)
        setMessage('已记录本地离线 UI 披露确认（不替代正式 AUTH-B4 授权，实时准入仍关闭）。')
      } catch (err) {
        if (!isCurrent(epoch, targetProjectId, targetPort)) return
        setError(err instanceof Error && err.message ? err.message : '未能记录披露确认状态。')
      } finally {
        if (isCurrent(epoch, targetProjectId, targetPort)) {
          setBusy(false)
        }
      }
    },
    [port, projectId, isCurrent],
  )

  const handleRecoverReboot = useCallback(async () => {
    const targetProjectId = projectId
    const targetPort = port
    const epoch = ++epochRef.current
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await targetPort.recoverReboot(targetProjectId)
      if (!isCurrent(epoch, targetProjectId, targetPort)) return
      if (!snapshotMatchesProject(result.snapshot, targetProjectId)) {
        setSnapshot(null)
        setError('重启恢复回执的项目身份与当前项目不匹配，已拒绝更新。')
        return
      }
      setSnapshot(result.snapshot)
      setMessage(`已核验系统重启并恢复 ${result.recoveredCount} 条隔离记录。`)
    } catch (err) {
      if (!isCurrent(epoch, targetProjectId, targetPort)) return
      setError(err instanceof Error && err.message ? err.message : '系统重启核验未通过。')
    } finally {
      if (isCurrent(epoch, targetProjectId, targetPort)) {
        setBusy(false)
      }
    }
  }, [port, projectId, isCurrent])

  return (
    <section className="alpha2-card" aria-label="Tier 1A 非隔离状态与披露">
      <div className="alpha2-card-row">
        <div>
          <strong>macOS 工程准入 · Tier 1A 非隔离披露（离线确认不替代正式授权）</strong>
          <small>
            {snapshot?.boundVolumeUuid && snapshot.boundInode != null
              ? `已校验目录身份：卷 ${snapshot.boundVolumeUuid} · inode ${snapshot.boundInode}`
              : '未检测到当前项目的已校验 Darwin 目录身份。'}
          </small>
        </div>
        <div className="alpha2-activity-actions">
          <button tabIndex={0}
            type="button"
            className="control-chip"
            disabled={busy}
            onClick={refresh}
          >
            刷新状态
          </button>
          {snapshot && !snapshot.disclosureAccepted ? (
            <button tabIndex={0}
              type="button"
              className="control-chip"
              disabled={busy}
              onClick={() => setModalOpen(true)}
            >
              查看并接受 Tier 1A 非隔离披露
            </button>
          ) : null}
          {snapshot?.rebootRecoveryRequired ? (
            <button tabIndex={0}
              type="button"
              className="control-chip"
              disabled={busy}
              onClick={() => void handleRecoverReboot()}
            >
              核验系统重启并恢复
            </button>
          ) : null}
        </div>
      </div>

      <Tier1aStatusBanner snapshot={snapshot} />
      {message ? <p role="status">{message}</p> : null}
      {error ? <p role="alert">{error}</p> : null}

      {modalOpen && snapshot ? (
        <Tier1aDisclosureModal
          snapshot={snapshot}
          busy={busy}
          onAccept={acceptance => void handleAccept(acceptance)}
          onDismiss={() => setModalOpen(false)}
        />
      ) : null}
    </section>
  )
}
