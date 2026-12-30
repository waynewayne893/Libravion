// First-run Tier 1A non-containment disclosure modal.
//
// Work package `WP-S01-UI-01`. The modal presents the approved Tier 1A
// disclosure (mandatory safeguards SG-01..SG-10, residual risks RR-A1..RR-A6,
// deferred debt TD-01..TD-06) and collects an explicit acceptance that the
// host records against the disclosure version (SG-08).
//
// The component is deliberately self-contained: it performs no IPC, starts no
// Provider and mutates no shared contract, so `WP-S01-INT-01` can wire it into
// the application shell without changing any existing file.
//
// Existing assets reused as-is: the `alpha2-overlay` / `alpha2-palette` /
// `alpha2-palette-head` / `alpha2-palette-list` classes, the `badge` class
// and the global design tokens. No stylesheet is added or modified.

import { useState } from 'react'
import type { CSSProperties } from 'react'
import { ShieldAlert } from 'lucide-react'
import {
  buildTier1aDisclosureAcceptance,
  needsTier1aDisclosure,
  tier1aAdmissionStatus,
  TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4,
  TIER1A_DEFERRED_DEBT,
  TIER1A_DISCLOSURE_VERSION,
  TIER1A_MANDATORY_SAFEGUARDS,
  TIER1A_NON_CONTAINMENT_STATEMENT,
  TIER1A_RESIDUAL_RISKS,
  type Tier1aDisclosureAcceptance,
  type Tier1aDisclosureItem,
  type Tier1aHostSnapshot,
} from './tier1aDisclosureModel'

const TITLE_ID = 'tier1a-disclosure-title'
const DESCRIPTION_ID = 'tier1a-disclosure-description'
const ACK_ID = 'tier1a-disclosure-ack'

export type Tier1aDisclosureModalProps = {
  /** Host snapshot; a missing snapshot blocks the acceptance. */
  snapshot: Tier1aHostSnapshot | null | undefined
  /** Called with the acceptance payload the host records against SG-08. */
  onAccept: (acceptance: Tier1aDisclosureAcceptance) => void
  /** Optional dismiss action; the disclosure cannot be accepted from here. */
  onDismiss?: () => void
  /** Identity recorded with the acceptance. Defaults to the local user. */
  acceptedBy?: string
  /** Disables the confirm button while the host writes the acceptance. */
  busy?: boolean
  /** Timestamp source for the acceptance payload. */
  now?: () => string
}

const styles: Record<string, CSSProperties> = {
  card: { inlineSize: 'min(100%, 760px)' },
  body: { display: 'grid', gap: 14, padding: '12px 14px' },
  statement: {
    margin: 0,
    padding: '10px 12px',
    border: '1px solid var(--lr-status-warning-border)',
    borderRadius: 'var(--radius-sm)',
    background: 'var(--lr-status-warning-bg)',
    color: 'var(--ink)',
    fontSize: 12.5,
    lineHeight: 1.7,
  },
  section: { display: 'grid', gap: 8 },
  sectionTitle: {
    margin: 0,
    fontSize: 12,
    letterSpacing: '0.04em',
    color: 'var(--muted)',
  },
  item: {
    display: 'grid',
    gap: 4,
    padding: '9px 11px',
    border: '1px solid var(--line)',
    borderRadius: 'var(--radius-sm)',
    background: 'var(--inset)',
  },
  itemHead: { display: 'flex', alignItems: 'center', gap: 8 },
  itemId: { fontSize: 11.5, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' },
  itemTitle: { fontSize: 12.5, color: 'var(--ink)' },
  itemDetail: { margin: 0, fontSize: 12, lineHeight: 1.65, color: 'var(--sub)' },
  footer: {
    display: 'grid',
    gap: 10,
    padding: '10px 14px',
    borderTop: '1px solid var(--line)',
  },
  ackLabel: { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: 'var(--sub)' },
  actions: { display: 'flex', gap: 8, justifyContent: 'flex-end' },
  note: { margin: 0, fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.6 },
}

function DisclosureSection({ title, items }: { title: string; items: readonly Tier1aDisclosureItem[] }) {
  return (
    <section style={styles.section}>
      <h3 style={styles.sectionTitle}>{title}</h3>
      {items.map(item => (
        <div key={item.id} style={styles.item} data-tier1a-item={item.id}>
          <div style={styles.itemHead}>
            <span className="badge" style={styles.itemId}>
              {item.id}
            </span>
            <strong style={styles.itemTitle}>{item.title}</strong>
          </div>
          <p style={styles.itemDetail}>{item.detail}</p>
        </div>
      ))}
    </section>
  )
}

/**
 * Renders the first-run Tier 1A disclosure.
 *
 * The modal states plainly that Tier 1A provides no containment and no OS or
 * VM level isolation, and it never claims that a residual process is gone.
 */
export function Tier1aDisclosureModal({
  snapshot,
  onAccept,
  onDismiss,
  acceptedBy = 'local-user',
  busy = false,
  now = () => new Date().toISOString(),
}: Tier1aDisclosureModalProps) {
  const [acknowledged, setAcknowledged] = useState(false)
  const admission = tier1aAdmissionStatus(snapshot)
  const pending = needsTier1aDisclosure(snapshot)
  const accepted = !pending
  const canAccept = acknowledged && pending && !busy && snapshot !== null && snapshot !== undefined

  function handleAccept() {
    if (!canAccept) return
    onAccept(buildTier1aDisclosureAcceptance(snapshot, acceptedBy, now()))
  }

  return (
    <div
      className="alpha2-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={TITLE_ID}
      aria-describedby={DESCRIPTION_ID}
      onClick={event => {
        if (event.target === event.currentTarget) onDismiss?.()
      }}
    >
      <div className="alpha2-palette" style={styles.card}>
        <div className="alpha2-palette-head">
          <ShieldAlert size={16} aria-hidden="true" />
          <strong id={TITLE_ID}>Tier 1A 非遏制披露</strong>
          <span className="badge" data-tier1a-version={snapshot?.disclosureVersion ?? 'unknown'}>
            {snapshot?.disclosureVersion ?? TIER1A_DISCLOSURE_VERSION}
          </span>
        </div>

        <div className="alpha2-palette-list" style={styles.body}>
          <p id={DESCRIPTION_ID} style={styles.statement} data-tier1a-statement="non-containment">
            {TIER1A_NON_CONTAINMENT_STATEMENT}
          </p>

          <p style={styles.note}>
            实时准入：
            {admission === TIER1A_ADMISSION_DISABLED_PENDING_AUTH_B4
              ? '未开放（disabled_pending_auth_b4 / DisabledPendingAuthB4）——须等待 AUTH-B4-T1A 通过并获得单独批准。'
              : admission === 'unknown'
                ? '无法确认（宿主返回了本版本不认识的准入状态）。'
                : '宿主报告 ready_for_step3。'}
          </p>

          {accepted ? (
            <p style={styles.note} data-tier1a-accepted="true">
              当前披露版本已被接受。只有在披露版本或 pin 摘要变化时才会重新提示。
            </p>
          ) : null}

          <DisclosureSection title="强制前提（不可豁免）" items={TIER1A_MANDATORY_SAFEGUARDS} />
          <DisclosureSection title="残余风险（须显式接受）" items={TIER1A_RESIDUAL_RISKS} />
          <DisclosureSection title="延后技术债（本次范围之外）" items={TIER1A_DEFERRED_DEBT} />
        </div>

        <div style={styles.footer}>
          <label htmlFor={ACK_ID} style={styles.ackLabel}>
            <input
              id={ACK_ID}
              type="checkbox"
              checked={acknowledged}
              disabled={!pending || busy}
              onChange={event => setAcknowledged(event.target.checked)}
            />
            <span>我已阅读并接受上述披露内容</span>
          </label>
          <div style={styles.actions}>
            {onDismiss ? (
              <button tabIndex={0} type="button" onClick={onDismiss}>
                稍后处理
              </button>
            ) : null}
            <button tabIndex={0} type="button" disabled={!canAccept} onClick={handleAccept}>
              {busy ? '正在记录…' : '接受披露'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
