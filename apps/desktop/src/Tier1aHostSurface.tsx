// Non-live Tier 1A host status & disclosure surface (`WP-S01-INT-01`).
//
// Wires `Tier1aStatusBanner` and `Tier1aDisclosureModal` to the real Rust host
// snapshot and disclosure/recovery IPC commands while keeping live admission closed.

import { useCallback, useEffect, useState } from 'react'
import { Tier1aDisclosureModal } from './Tier1aDisclosureModal'
import { Tier1aStatusBanner } from './Tier1aStatusBanner'
import type { Tier1aDisclosureAcceptance, Tier1aHostSnapshot } from './tier1aDisclosureModel'
import { defaultTier1aHostPort, type Tier1aHostPort } from './tier1aHostClient'

export type Tier1aHostSurfaceProps = {
  projectId: number | null
  port?: Tier1aHostPort
  initialSnapshot?: Tier1aHostSnapshot | null
  defaultModalOpen?: boolean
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

  const refresh = useCallback(async () => {
    setError('')
    try {
      const next = await port.status(projectId)
      setSnapshot(next)
    } catch (err) {
      setSnapshot(null)
      setError(err instanceof Error && err.message ? err.message : '无法读取 Tier 1A 宿主状态。')
    }
  }, [port, projectId])

  useEffect(() => {
    if (initialSnapshot !== null) return
    let active = true
    void port
      .status(projectId)
      .then(next => {
        if (active) setSnapshot(next)
      })
      .catch(err => {
        if (active) {
          setSnapshot(null)
          setError(err instanceof Error && err.message ? err.message : '无法读取 Tier 1A 宿主状态。')
        }
      })
    return () => {
      active = false
    }
  }, [port, projectId, initialSnapshot])

  const handleAccept = useCallback(
    async (acceptance: Tier1aDisclosureAcceptance) => {
      setBusy(true)
      setError('')
      setMessage('')
      try {
        const next = await port.recordDisclosure(acceptance, projectId)
        setSnapshot(next)
        setModalOpen(false)
        setMessage('已记录本次非隔离披露接受状态（实时工程准入仍保持关闭）。')
      } catch (err) {
        setError(err instanceof Error && err.message ? err.message : '未能记录披露接受状态。')
      } finally {
        setBusy(false)
      }
    },
    [port, projectId],
  )

  const handleRecoverReboot = useCallback(async () => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await port.recoverReboot(projectId)
      setSnapshot(result.snapshot)
      setMessage(`已核验系统重启并恢复 ${result.recoveredCount} 条隔离记录。`)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '系统重启核验未通过。')
    } finally {
      setBusy(false)
    }
  }, [port, projectId])

  return (
    <section className="alpha2-card" aria-label="Tier 1A 非隔离状态与披露">
      <div className="alpha2-card-row">
        <div>
          <strong>macOS 工程准入 · Tier 1A 非隔离披露</strong>
          <small>
            {snapshot?.boundVolumeUuid && snapshot.boundInode != null
              ? `已校验目录身份：卷 ${snapshot.boundVolumeUuid} · inode ${snapshot.boundInode}`
              : '未检测到当前项目的已校验 Darwin 目录身份。'}
          </small>
        </div>
        <div className="alpha2-activity-actions">
          <button
            type="button"
            className="control-chip"
            disabled={busy}
            onClick={() => void refresh()}
          >
            刷新状态
          </button>
          {snapshot && !snapshot.disclosureAccepted ? (
            <button
              type="button"
              className="control-chip"
              disabled={busy}
              onClick={() => setModalOpen(true)}
            >
              查看并接受 Tier 1A 非隔离披露
            </button>
          ) : null}
          {snapshot?.rebootRecoveryRequired ? (
            <button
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
