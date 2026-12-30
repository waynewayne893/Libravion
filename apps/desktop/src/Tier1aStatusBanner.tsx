// Tier 1A status banner.
//
// Work package `WP-S01-UI-01`. The banner shows the real host state: the
// admission status (always `DisabledPendingAuthB4` in the current build), the
// honest Stop verdict of the last lease, whether a verified reboot is
// required, and whether the disclosure has been accepted.
//
// It is a pure display component: no IPC, no Provider, no shared contract
// change. `WP-S01-INT-01` decides where it is mounted.
//
// Existing assets reused as-is: the `software-update-banner` class with its
// `is-warning` / `is-error` tone variants, the `badge` class and the global
// design tokens. No stylesheet is added or modified.

import type { CSSProperties } from 'react'
import { Info, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react'
import {
  buildTier1aStatusView,
  type Tier1aHostSnapshot,
  type Tier1aStatusTone,
} from './tier1aDisclosureModel'

export type Tier1aStatusBannerProps = {
  /** Host snapshot; a missing snapshot renders an explicit "unknown" state. */
  snapshot: Tier1aHostSnapshot | null | undefined
}

const styles: Record<string, CSSProperties> = {
  // A long value (a digest, a path) has to be able to break, or it grows
  // out of the card it is shown in.
  root: { display: 'grid', gap: 8, minWidth: 0 },
  head: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 },
  headline: { marginRight: 0, minWidth: 0, overflowWrap: 'anywhere' },
  detail: { margin: 0, fontSize: 12, lineHeight: 1.65, color: 'var(--sub)', overflowWrap: 'anywhere' },
  lines: { display: 'grid', gap: 5, margin: 0, minWidth: 0 },
  line: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12, minWidth: 0 },
  label: { color: 'var(--muted)', minInlineSize: 72, flex: 'none' },
  value: { color: 'var(--ink)', margin: 0, minWidth: 0, overflowWrap: 'anywhere' },
  guidance: { margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4, minWidth: 0 },
  guidanceItem: { fontSize: 12, lineHeight: 1.6, color: 'var(--sub)', overflowWrap: 'anywhere' },
  success: {
    borderColor: 'var(--lr-status-verified-border)',
    background: 'var(--lr-status-verified-bg)',
  },
}

function toneClass(tone: Tier1aStatusTone): string {
  if (tone === 'warning') return 'is-warning'
  if (tone === 'danger') return 'is-error'
  return ''
}

function toneStyle(tone: Tier1aStatusTone): CSSProperties | undefined {
  return tone === 'success' ? styles.success : undefined
}

function toneIcon(tone: Tier1aStatusTone) {
  if (tone === 'danger') return <TriangleAlert size={14} aria-hidden="true" />
  if (tone === 'warning') return <ShieldAlert size={14} aria-hidden="true" />
  if (tone === 'success') return <ShieldCheck size={14} aria-hidden="true" />
  return <Info size={14} aria-hidden="true" />
}

/**
 * Renders the Tier 1A status banner.
 *
 * Every line is derived from the host snapshot. Unknown values are reported as
 * unknown; the banner never asserts containment, a running Provider or a
 * confirmed clean process tree.
 */
export function Tier1aStatusBanner({ snapshot }: Tier1aStatusBannerProps) {
  const view = buildTier1aStatusView(snapshot)

  return (
    <div
      className={`software-update-banner ${toneClass(view.tone)}`.trim()}
      style={toneStyle(view.tone)}
      role="status"
      data-tier1a-tone={view.tone}
    >
      <div style={styles.root}>
        <div style={styles.head}>
          {toneIcon(view.tone)}
          <strong style={styles.headline}>{view.headline}</strong>
        </div>
        <p style={styles.detail}>{view.detail}</p>
        <dl style={styles.lines}>
          {view.lines.map(line => (
            <div key={line.label} style={styles.line} data-tier1a-line={line.label}>
              <dt style={styles.label}>{line.label}</dt>
              <dd style={styles.value}>{line.value}</dd>
            </div>
          ))}
        </dl>
        {view.guidance.length > 0 ? (
          <ul style={styles.guidance}>
            {view.guidance.map(item => (
              <li key={item} style={styles.guidanceItem}>
                {item}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}
