import type { PreviewAgentState } from './nativePreviewModel'

export const QUOTA_LIVE_MS = 60_000

type Reading = { group: string; name: string; remaining: number | null; reset: number | null }

// A read is evidence for exactly one opted-in runtime. Neither server copy
// nor catalog labels establish a balance or a right to spend it.
export function antigravityWindows(state: PreviewAgentState | undefined): Reading[] | null {
  const sample = state?.quota
  if (!state || !state.connected || state.connecting || state.blocked || state.authState === 'needsLogin' ||
      typeof state.runtime !== 'string' || !state.runtime.trim() || sample?.runtimeId !== state.runtime ||
      sample.status !== 'ok' || !Array.isArray(sample.buckets) ||
      !sample.buckets.length || sample.buckets.length > 64) return null
  const seen = new Set<string>()
  const readings: Reading[] = []
  for (const bucket of sample.buckets) {
    if (!bucket || (bucket.group !== 'Gemini Models' && bucket.group !== 'Claude and GPT models') ||
        typeof bucket.bucketId !== 'string' || !/^[a-zA-Z0-9_-]{0,64}$/.test(bucket.bucketId)) return null
    const window = bucket.window === 'weekly' ? 'weekly' : bucket.window === '5h' ? '5h' : null
    const name = window ?? (['每周', '5 小时', '会话', '额度'].includes(bucket.bucketName) ? bucket.bucketName : '额度')
    const key = bucket.group + ':' + (bucket.bucketId || name)
    if (seen.has(key)) return null
    seen.add(key)
    const { remainingPercent: remaining, usedPercent: used, disabled } = bucket
    if (disabled === true) {
      if (remaining !== null || used !== null) return null
    } else if (disabled !== false || typeof remaining !== 'number' || !Number.isFinite(remaining) ||
        remaining < 0 || remaining > 100 || typeof used !== 'number' || !Number.isFinite(used) ||
        used < 0 || used > 100 || Math.abs(100 - remaining - used) > 1e-7) return null
    const reset = bucket.resetTime == null ? null : Date.parse(bucket.resetTime)
    if (reset !== null && (typeof bucket.resetTime !== 'string' || !Number.isFinite(reset))) return null
    readings.push({ group: bucket.group, name, remaining, reset })
  }
  return readings
}
// A matching, fresh refusal can stop a click before a new native session or
// workflow attempt is allocated. An empty reason never grants permission.
// The Mac host still performs its own current usage check on every send.
export function antigravityRestriction(state: PreviewAgentState | undefined, model: string | undefined | null, now: number): string {
  const group = model?.startsWith('gemini-') ? 'Gemini Models'
    : model?.startsWith('claude-') || model?.startsWith('gpt-') ? 'Claude and GPT models' : ''
  const isolation = state?.install?.isolation as { quotaAllowed?: boolean } | undefined
  if (!group || state?.safeToStart !== true || isolation?.quotaAllowed !== true ||
      !Number.isSafeInteger(state.quota?.sampledAt)) return ''
  const windows = antigravityWindows(state)?.filter(w => w.group === group)
  const sample = (state.quota?.sampledAt ?? 0) * 1000
  if (!windows?.length || !Number.isSafeInteger(sample) || sample <= 0 || !Number.isFinite(now) || sample > now ||
      now - sample >= QUOTA_LIVE_MS || windows.some(w => w.reset !== null && w.reset <= now)) return ''
  const reason = windows.some(w => w.remaining === null) ? '已禁用'
    : windows.some(w => w.remaining === 0) ? '额度已耗尽' : ''
  return reason ? group + ' ' + reason + '。请刷新额度或手动更换模型，不会动用额外 AI Credits。' : ''
}
