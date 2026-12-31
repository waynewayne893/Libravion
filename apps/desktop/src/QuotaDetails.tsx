import { Clock3, Info } from 'lucide-react'
import {
  countdown, formatClock, formatPercent, formatStamp, windowLabel,
  type QuotaBucket, type QuotaWindow, type TokenUsage,
} from './agentAccountModel'
import type { QuotaView } from './quotaModel'

function LocalTime({ seconds }: { seconds: number }) {
  const ms = seconds * 1000
  const date = new Date(ms)
  return <time dateTime={date.toISOString()} title={date.toLocaleString('zh-CN')}>
    {date.getFullYear()}-{formatStamp(ms).slice(0, 5)} {formatClock(ms)}
  </time>
}

function WindowMeter({ data, label, nowMs, historical }: {
  data: QuotaWindow; label: string; nowMs: number; historical: boolean
}) {
  const percent = formatPercent(data.remainingPercent)
  const reset = data.resetsAt
  const duration = data.windowMinutes ? windowLabel(data.windowMinutes) : label
  return (
    <div className="quota-window" data-empty={data.remainingPercent === 0} data-history={historical}>
      <div><strong>{duration}</strong><span>{historical ? '上次剩余' : '剩余'} <b>{percent}</b></span></div>
      <meter aria-label={duration + '剩余额度'} min={0} max={100} value={data.remainingPercent}
        aria-valuetext={percent}>{percent}</meter>
      <small>
        {!reset ? '重置时间未返回' : reset * 1000 <= nowMs ? '已到重置时间，请刷新核对' :
          <><time dateTime={new Date(reset * 1000).toISOString()} title={new Date(reset * 1000).toLocaleString('zh-CN')}>
            {formatStamp(reset * 1000)}
          </time> 重置 · {countdown(reset * 1000, nowMs)}</>}
      </small>
    </div>
  )
}

function Bucket({ bucket, nowMs, historical }: { bucket: QuotaBucket; nowMs: number; historical: boolean }) {
  const name = bucket.limitName || bucket.limitId || '订阅额度'
  const credits = bucket.credits
  const balance = credits?.unlimited === true ? '不限量' : credits?.hasCredits === false ? '无'
    : credits?.hasCredits === true ? credits.balance ?? '有可用 Credits，余额未返回' : null
  const hasWindow = !!(bucket.primary || bucket.secondary)
  if (!hasWindow && !balance && !bucket.limitReached && !bucket.spendControlReached) return null
  return (
    <section className="quota-bucket" aria-label={name + ' 用量窗口'}>
      <h4>{name}{bucket.normalModelSlug && <span>关联模型 · {bucket.normalModelSlug}</span>}</h4>
      {hasWindow && <div className="quota-windows">
        {bucket.primary && <WindowMeter data={bucket.primary} label="主窗口" nowMs={nowMs} historical={historical} />}
        {bucket.secondary && <WindowMeter data={bucket.secondary} label="次窗口" nowMs={nowMs} historical={historical} />}
      </div>}
      {bucket.limitReached && <p className="quota-warning">已达限制 · {bucket.limitReached}</p>}
      {bucket.spendControlReached && <p className="quota-warning">已达消费上限</p>}
      {balance && <p className="quota-credits">额外 Credits <strong>{balance}</strong></p>}
    </section>
  )
}

function Usage({ usage }: { usage: TokenUsage }) {
  const available = usage.status === 'ok' && !usage.failure
  const values = [
    ['累计', usage.lifetimeTokens, 'Tokens'], ['单日峰值', usage.peakDailyTokens, 'Tokens'],
    ['最长单轮', usage.longestRunningTurnSec, '秒'], ['连续使用', usage.currentStreakDays, '天'],
    ['最长连续使用', usage.longestStreakDays, '天'],
  ] as const
  const reported = available ? values.filter(([, value]) => value !== null) : []
  const reason = usage.failure?.kind === 'readRestricted' ? '当前连接未开放用量查询'
    : usage.failure?.code === -32601 ? '当前连接不支持用量查询' :
      usage.status === 'error' ? '用量读取失败' : '未返回用量数据'
  return (
    <>
      <dt>使用量</dt>
      <dd>{reported.length ? reported.map(([label, value, unit]) => (
        <span className="quota-stat" key={label}>{label} {value?.toLocaleString('zh-CN')} {unit}</span>
      )) : reason}</dd>
    </>
  )
}

export function QuotaDetails({ view, nowMs, reading }: { view: QuotaView; nowMs: number; reading: boolean }) {
  const { receipt, usage, state } = view
  const historical = state !== 'live' && state !== 'cached'
  const blocked = view.allowed === false || state === 'failed' || state === 'expired'
  const hasWindows = receipt?.quota.buckets.some(bucket => bucket.primary || bucket.secondary)
  return (
    <>
      <div className="quota-summary" data-attention={blocked} role="status" aria-live="polite" aria-atomic="true">
        <div className="quota-heading">
          <strong>{view.title}</strong>
          <span>{reading ? '正在读取' : view.status}</span>
        </div>
        {view.hint && <p>{view.hint}</p>}
        {receipt && view.readBlock && <p>{view.readBlock}</p>}
        {receipt?.readAt && <small className="quota-time">
          <Clock3 size={13} aria-hidden="true" />{historical ? '上次成功读取 · 缓存' : '最近成功读取'}
          <LocalTime seconds={receipt.readAt} />
        </small>}
      </div>

      {receipt && <div className="quota-measures">
        {!hasWindows && <p className="quota-missing">本次未返回额度窗口或剩余百分比。</p>}
        {receipt.quota.buckets.map(bucket => (
          <Bucket key={bucket.limitId + ':' + (bucket.normalModelSlug ?? '')} bucket={bucket}
            nowMs={nowMs} historical={historical} />
        ))}
        {receipt.quota.resetCreditsAvailable !== null && (
          <p className="quota-resets">可用的额度重置次数 <strong>{receipt.quota.resetCreditsAvailable} 次</strong></p>
        )}
      </div>}

      <dl className="quota-facts">
        <dt>账户</dt><dd>{view.account}</dd>
        <dt>计费来源</dt><dd>{view.billing}</dd>
        <dt>{view.allowed === false ? '模型目录' : '可用模型'}</dt>
        <dd>{view.models.length
          ? <div className="quota-models">{view.models.map(model => <span key={model.id}>{model.label}</span>)}</div>
          : '尚未确认'}</dd>
        {usage && <Usage usage={usage} />}
        <dt>API 余额</dt><dd>未查询按量付费账户</dd>
        {view.evidence && (
          <>
            <dt>核验证据</dt>
            <dd>
              {[
                view.evidence.runtime.version
                  ? `运行时 ${view.evidence.runtime.version}（${view.evidence.runtime.evidence}）`
                  : `运行时 ${view.evidence.runtime.evidence}`,
                `账户 ${view.evidence.account.evidence}`,
                `额度 ${view.evidence.quota.evidence}`,
                `重置 ${view.evidence.reset.evidence}`,
                view.evidence.updatedAt.fresh === null
                  ? `更新 ${view.evidence.updatedAt.evidence}`
                  : view.evidence.updatedAt.fresh ? '新鲜' : '已陈旧',
              ].join(' · ')}
            </dd>
          </>
        )}
        <dt>{view.id === 'codex' ? '数据来源' : '官方核对'}</dt><dd>{view.source}</dd>
      </dl>
      {receipt && (
        <p className="quota-note">
          <Info size={14} aria-hidden="true" />
          <span>各窗口独立显示。只读取额度，不会使用额外 Credits、兑换重置次数或切换到付费 API。</span>
        </p>
      )}
    </>
  )
}
