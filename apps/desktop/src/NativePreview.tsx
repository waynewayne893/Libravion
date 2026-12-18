import { Channel, invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import {
  PREVIEW_NOTICE,
  PREVIEW_STREAM_LABELS,
  PROVIDER_START_CONTROLS,
  providerStartAccessibleName,
  previewModelLabel,
  previewQuotaBucketLabel,
  previewQuotaLabel,
  previewSendGuard,
  previewSessionStateLabel,
  previewTurnStatus,
  type PreviewAgent,
  type PreviewQuota,
  type PreviewSnapshot,
  type PreviewStreamEvent,
} from './nativePreviewModel'

export type CodexSummary = {
  phase: string
  connected: boolean
  model: string | null
  effort: string | null
  sessions: number
  turns: number
}

type Operation =
  | { op: 'status' }
  | { op: 'autoStart' }
  | { op: 'connect' | 'disconnect' | 'new' | 'list' | 'quota'; agent: PreviewAgent }
  | { op: 'resume' | 'reconcile'; agent: PreviewAgent; id: string }
  | { op: 'select'; agent: PreviewAgent; id: string; key: string; value: string }
  | { op: 'send'; agent: PreviewAgent; id: string; request: string; text: string }
  | { op: 'cancel'; agent: PreviewAgent; id: string; request: string }

type StreamState = {
  agent: PreviewAgent
  id: string
  request: string
  text: string
  phase: string
  usage: { used: number; size: number } | undefined
}

function ipc(request: Operation, receive: (frame: PreviewStreamEvent) => void = () => {}) {
  const events = new Channel<PreviewStreamEvent>()
  events.onmessage = receive
  return invoke<PreviewSnapshot>('native_preview_request', { request, events })
}

function alertKeyFor(action: Operation): string {
  if (action.op === 'status' || action.op === 'autoStart') return 'global'
  if ('id' in action) return `${action.agent}:${action.id}`
  return action.agent
}

const AGENTS: PreviewAgent[] = ['dsh', 'antigravity']

export function NativePreview({ codex, onOpenCodex }: { codex: CodexSummary; onOpenCodex: () => void }) {
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null)
  const [tab, setTab] = useState<'codex' | PreviewAgent>('codex')
  const [selected, setSelected] = useState<Partial<Record<PreviewAgent, string | null>>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [alert, setAlert] = useState<{ key: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [stream, setStream] = useState<StreamState | null | undefined>(null)
  const [cancelling, setCancelling] = useState(false)
  const generation = useRef(0)
  const snapshotSeq = useRef(0)
  const busyRef = useRef(false)
  const loadingRef = useRef(true)
  busyRef.current = busy
  loadingRef.current = loading

  function commitSnapshot(next: PreviewSnapshot) {
    snapshotSeq.current += 1
    setSnapshot(next)
  }

  // Opening the workbench initializes every configured, safe-to-start agent
  // once (backend AutoStart is idempotent). It never creates or sends a turn.
  useEffect(() => {
    const token = ++generation.current
    let cancelled = false
    const boot = async () => {
      try {
        const initial = await ipc({ op: 'status' })
        if (cancelled || token !== generation.current) return
        commitSnapshot(initial)
        const started = await ipc({ op: 'autoStart' })
        if (cancelled || token !== generation.current) return
        commitSnapshot(started)
      } catch (e) {
        if (!cancelled && token === generation.current) setAlert({ key: 'global', text: String(e) })
      } finally {
        if (!cancelled && token === generation.current) setLoading(false)
      }
    }
    void boot()
    return () => { cancelled = true; generation.current++ }
  }, [])

  // Polling only observes and lets the host detect a confirmed dead ACP job
  // (and perform its one allowed reconnect). It runs only while idle and
  // discards a response if any newer snapshot or operation exists.
  useEffect(() => {
    if (loading) return
    const timer = window.setInterval(() => {
      if (busyRef.current || loadingRef.current) return
      const token = generation.current
      const seq = snapshotSeq.current
      void ipc({ op: 'status' }).then(next => {
        if (token === generation.current && seq === snapshotSeq.current && !busyRef.current) commitSnapshot(next)
      }).catch(() => {})
    }, 2500)
    return () => window.clearInterval(timer)
  }, [loading])

  useEffect(() => {
    if (!snapshot) return
    setSelected(previous => {
      const next = { ...previous }
      let changed = false
      for (const agent of AGENTS) {
        if (next[agent] === undefined) {
          next[agent] = snapshot.sessions.find(session => session.agent === agent)?.id ?? null
          changed = true
        }
      }
      return changed ? next : previous
    })
  }, [snapshot])

  async function load() {
    const token = ++generation.current
    setLoading(true)
    try {
      const next = await ipc({ op: 'status' })
      if (token !== generation.current) return
      commitSnapshot(next)
      setAlert(null)
    } catch (e) {
      if (token === generation.current) setAlert({ key: 'global', text: String(e) })
    } finally {
      if (token === generation.current) setLoading(false)
    }
  }

  async function run(action: Operation) {
    if (busy) return
    const token = ++generation.current
    setBusy(true)
    setAlert(null)
    setCancelling(false)
    let finished = false
    try {
      let receive: (frame: PreviewStreamEvent) => void = () => {}
      if (action.op === 'send') {
        const before = snapshot?.agents[action.agent]
        setStream({ agent: action.agent, id: action.id, request: action.request, text: '', phase: '请求已登记', usage: undefined })
        let sequence = 0
        let message: string | null = null
        receive = event => {
          if (finished || token !== generation.current) return
          if (event.agent !== action.agent || event.session !== action.id || event.request !== action.request) return
          if (!before || !before.runtime || !before.transport) return
          if (event.runtime !== before.runtime || event.transport !== before.transport) return
          if (event.sequence !== sequence + 1) return
          if (message && event.message && message !== event.message) return
          message ??= event.message
          sequence++
          setStream(current => current && current.agent === action.agent && current.id === action.id && current.request === action.request
            ? {
                ...current,
                text: current.text + (event.kind === 'delta' && typeof event.payload === 'string' ? event.payload : ''),
                phase: PREVIEW_STREAM_LABELS[event.kind] ?? '处理中',
                usage: event.kind === 'usage' ? (event.payload as { used: number; size: number }) : current.usage,
              }
            : current)
        }
      }
      const next = await ipc(action, receive)
      finished = true
      if (token !== generation.current) return
      commitSnapshot(next)
      if (action.op === 'new') {
        const added = next.sessions.find(session => session.agent === action.agent && !snapshot?.sessions.some(old => old.id === session.id))
        if (added) setSelected(previous => ({ ...previous, [action.agent]: added.id }))
      }
      if (action.op === 'send') {
        setDrafts(previous => previous[action.id] === action.text ? { ...previous, [action.id]: '' } : previous)
      }
    } catch (e) {
      if (token !== generation.current) return
      setAlert({ key: alertKeyFor(action), text: String(e) })
      if (action.op !== 'status') {
        try {
          const status = await ipc({ op: 'status' })
          if (token === generation.current) commitSnapshot(status)
        } catch { /* status refresh failure keeps the previous snapshot */ }
      }
    } finally {
      finished = true
      if (token === generation.current) {
        setBusy(false)
        setStream(undefined)
        setCancelling(false)
      }
    }
  }

  async function cancel(agent: PreviewAgent, id: string) {
    if (!stream || stream.agent !== agent || stream.id !== id || cancelling) return
    const token = generation.current
    setCancelling(true)
    setAlert(null)
    try {
      await ipc({ op: 'cancel', agent, id, request: stream.request })
    } catch (e) {
      if (token === generation.current) {
        setCancelling(false)
        setAlert({ key: `${agent}:${id}`, text: `取消失败 · ${String(e)}` })
      }
    }
  }

  const activeAgent = tab === 'codex' ? null : tab
  const state = activeAgent ? snapshot?.agents[activeAgent] : undefined
  const sessions = activeAgent ? (snapshot?.sessions.filter(session => session.agent === activeAgent) ?? []) : []
  const selectedId = activeAgent ? selected[activeAgent] ?? null : null
  const active = activeAgent ? sessions.find(session => session.id === selectedId) ?? null : null
  const visibleAlert = alert && (alert.key === 'global' || alert.key === activeAgent || (active && alert.key === `${activeAgent}:${active.id}`))
    ? alert.text
    : ''
  const canOperate = !!state && state.connected && !state.blocked && !state.connecting && !busy
  const draft = active ? drafts[active.id] ?? '' : ''
  const ready = !!active && active.open && !active.locked && !!active.config && canOperate
  const sendBlock = snapshot && activeAgent && active ? previewSendGuard(snapshot, activeAgent, active, draft) : '请先加载 Native Preview 状态'
  const install = (state?.install ?? {}) as {
    available?: boolean
    detail?: string
    path?: string | null
    probe?: { state?: string; packageVersion?: string | null; detail?: string }
    quotaAllowed?: boolean
    isolation?: { safe?: boolean; proven?: boolean; quotaAllowed?: boolean; blockedReason?: string | null; geminiDir?: string; appDataDir?: string; globalHooksPresent?: boolean; note?: string }
  }
  const safetyBlockedReason = state?.safeToStart === false
    ? (install.isolation?.blockedReason ?? `${state.label} 未满足启动安全条件；不影响 Codex 或其他 Agent。`)
    : ''

  return (
    <section className="dsh-native-panel native-preview" aria-label="Native Preview 三 Agent 通用工作台">
      <div className="between">
        <div>
          <h1>Native Preview · 三 Agent 通用工作台</h1>
          <small>持久连接：自动初始化已配置且满足启动安全条件的 Agent · 保持连接至退出软件 · 不继承生产准入 · 不自动发送/重发</small>
        </div>
        <div className="tags">
          <span className="badge warning">PERSISTENT PREVIEW</span>
          <span className="badge neutral">auto dispatch: OFF</span>
          <span className="badge neutral">auto send: OFF</span>
          <button className="outline" disabled={busy || loading} onClick={() => void load()}>刷新状态</button>
        </div>
      </div>
      <p className="preview-notice" role="note">{PREVIEW_NOTICE}</p>
      {snapshot?.noProviderMode && (
        <p className="preview-notice" role="note">无 Provider GUI 测试模式：已禁用 Codex / DSH / AGY 自动初始化</p>
      )}
      <div className="tags" aria-label="Provider 启动次数">
        {PROVIDER_START_CONTROLS.map(control => {
          const name = providerStartAccessibleName(control.label, snapshot?.providerStarts?.[control.key])
          return <span key={control.id} id={control.id} role="status" aria-label={name}>{name}</span>
        })}
      </div>
      {snapshot?.storeError && <div role="alert">本地 Preview 记录不可用，已保留原文件：{snapshot.storeError}</div>}
      {visibleAlert && <div role="alert">{visibleAlert}</div>}

      <div className="switch preview-agent-tabs" role="tablist" aria-label="Native Preview Agent 标签">
        <button type="button" role="tab" aria-selected={tab === 'codex'} onClick={() => setTab('codex')}>Codex · 现有 Native</button>
        {AGENTS.map(agent => (
          <button key={agent} type="button" role="tab" aria-selected={tab === agent} onClick={() => setTab(agent)}>
            {snapshot?.agents[agent]?.label ?? (agent === 'dsh' ? 'DeepSeek Harness' : 'Antigravity')} · ACP Preview
          </button>
        ))}
      </div>

      {tab === 'codex' && (
        <section className="preview-codex" aria-label="Codex 现有原生连接">
          <h2>Codex Native · 现有连接（未改造）</h2>
          <div className="tags">
            <span className={`badge ${codex.connected ? 'teal' : 'neutral'}`}>{codex.phase}</span>
            <span>模型：<code>{codex.model ?? '未选择'}</code></span>
            <span>思考强度：{codex.effort || '默认 / 未选择'}</span>
            <span>工作区会话 {codex.sessions} · 本地记录 {codex.turns}</span>
          </div>
          <p>
            Codex 继续使用既有 Native Runtime：独立会话、动态模型与思考强度、流式事件、取消与重启恢复均在 Workspace 的原生界面中。
            本 Preview 不新建第二条 Codex 连接，也不改变既有生产准入门禁。
          </p>
          <button className="primary" onClick={onOpenCodex}>前往 Codex 原生会话</button>
          <p className="preview-muted">额度：沿用发送前既有 account/rateLimits/read 的 ordinaryUsageAllowed 门禁；本 Preview 未新增 Codex 额度读取。</p>
        </section>
      )}

      {activeAgent && state && snapshot && (
        <>
          <div className="between">
            <div>
              <h2>{state.label} · ACP Native Preview</h2>
              <small>
                {state.connected ? (state.blocked ? '已连接但已锁定' : '已连接') : '未连接'}
                {state.runtime ? ` · runtime ${state.runtime}` : ''}
                {state.transport ? ` · transport ${state.transport}` : ''}
                {state.hello ? ` · ${state.hello.agentName} ${state.hello.agentVersion}` : ''}
                {` · 本宿启动次数 ${state.startAttempts ?? 0}`}
              </small>
            </div>
            <div className="tags">
              <button className="primary" id={`preview-connect-${activeAgent}`} aria-label={`连接 ${state.label}`}
                disabled={busy || snapshot.noProviderMode === true || state.connected || state.connecting || !state.safeToStart || !!snapshot.storeError}
                onClick={() => void run({ op: 'connect', agent: activeAgent })}>
                {state.connecting ? '正在连接…' : state.lastError ? `重新连接 ${state.label}` : `连接 ${state.label}`}
              </button>
              <button className="outline" disabled={busy || !state.connected}
                onClick={() => void run({ op: 'disconnect', agent: activeAgent })}>断开 {state.label}</button>
              <button className="outline" disabled={!canOperate}
                onClick={() => void run({ op: 'new', agent: activeAgent })}>新建会话</button>
              <button className="outline" disabled={!canOperate}
                onClick={() => void run({ op: 'list', agent: activeAgent })}>核对会话列表</button>
            </div>
          </div>
          <p>
            安装：{install.available ? '已找到固定启动入口' : '不可用'}。
            {install.detail ? ` ${install.detail}` : ''}
            {install.probe?.packageVersion ? ` · DSH 探测版本 ${install.probe.packageVersion}（${install.probe.state}）` : ''}
            {install.isolation?.safe ? ` · AGY 隔离 home：${install.isolation.geminiDir ?? ''}（官方 --gemini-dir；不修改用户全局 hooks/plugins）` : ''}
            {install.isolation?.proven === true && install.isolation?.safe ? ' · AGY 官方目录隔离已用于本次启动' : ''}
            {activeAgent === 'antigravity' && install.quotaAllowed !== true && install.isolation?.quotaAllowed !== true ? ' · 额度读取保持禁用' : ''}
          </p>
          {state.connecting && <p role="status">正在连接 {state.label}（ACP 初始化）…</p>}
          {state.lastError && <p role="alert">{state.lastError}</p>}
          {safetyBlockedReason && <p role="alert">安全启动条件未满足：{safetyBlockedReason}</p>}
          {state.reason && <p role="status">{state.reason}</p>}
          {state.blocked && <p role="alert">连接已锁定：请断开并重新连接；恢复会话或核对 UNKNOWN 轮次都需要显式人工操作，不会自动重发。</p>}
          {state.autoReconnectUsed && state.connected && <small>本次连接已自动有限重连一次；再次断线需人工恢复（不会自动重发消息）。</small>}

          <div className="tags" role="tablist" aria-label={`${state.label} Preview 会话`}>
            {sessions.map(session => (
              <button key={session.id} type="button" role="tab" aria-selected={session.id === selectedId} className="outline"
                onClick={() => { setSelected(previous => ({ ...previous, [activeAgent]: session.id })); setAlert(null) }}>
                {session.title} · {previewSessionStateLabel(session)}
              </button>
            ))}
            {!sessions.length && <small>尚无会话。连接后点击「新建会话」。</small>}
          </div>
          {selectedId !== null && !active && (
            <div role="alert">活动会话（{selectedId}）已不在快照中；草稿与操作没有被转移到其他会话，请重新选择。</div>
          )}

          {active && (
            <>
              <small>
                Agent: {state.label} · 会话 <code>{active.id}</code> · native session <code>{active.nativeSessionId ?? '未建立'}</code>
                · cwd <code>{active.cwd}</code> · 原生清单{active.present ? '包含' : '不包含或未连接'}
              </small>
              <div className="tags">
                <button className="outline" disabled={!canOperate || active.open || active.locked || !active.present}
                  onClick={() => void run({ op: 'resume', agent: activeAgent, id: active.id })}>恢复原会话</button>
                <button className="outline" disabled={!canOperate || !active.locked}
                  onClick={() => void run({ op: 'reconcile', agent: activeAgent, id: active.id })}>只读核对并解除本地锁</button>
                {state.blocked && <small>断开并重新连接后可恢复/核对</small>}
              </div>

              {active.config && (
                <div className="tags" aria-label={`${state.label} 动态模型与思考强度`}>
                  <label>
                    模型
                    <select aria-label={`${state.label} 动态模型`} disabled={!ready || !active.config.modelConfigId}
                      value={active.config.currentModel ?? ''}
                      onChange={e => void run({ op: 'select', agent: activeAgent, id: active.id, key: active.config?.modelConfigId ?? 'model', value: e.target.value })}>
                      {active.config.currentModel === null && <option value="">请选择</option>}
                      {active.config.models.map(model => (
                        <option key={model.value} value={model.value} title={model.value}>{previewModelLabel(model)}</option>
                      ))}
                    </select>
                  </label>
                  {active.config.effortConfigId && (
                    <label>
                      思考强度
                      <select aria-label={`${state.label} 动态思考强度`} disabled={!ready}
                        value={active.config.currentEffort ?? ''}
                        onChange={e => void run({ op: 'select', agent: activeAgent, id: active.id, key: active.config?.effortConfigId ?? 'effort', value: e.target.value })}>
                        {active.config.currentEffort === null && <option value="">请选择</option>}
                        {active.config.efforts.map(effort => (
                          <option key={effort.value} value={effort.value}>{effort.name || effort.value}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}

              <div className="dsh-native-messages" aria-live="polite">
                {active.history.map(turn => {
                  const usage = turn.outcome?.usageUpdates[turn.outcome.usageUpdates.length - 1]
                  return (
                    <article key={turn.request}>
                      <small>你 · <code>{turn.request}</code></small>
                      <div>{turn.prompt}</div>
                      <small>{previewTurnStatus(turn)}</small>
                      {turn.outcome && <div>{turn.outcome.text}</div>}
                      {usage && <small>ACP usage_update: used {usage.used} / size {usage.size}（非账单）</small>}
                      {turn.outcome?.permissionRequested && <small>原生权限请求已被拒绝（cancelled），未自动批准。</small>}
                      {turn.reconciled && <small>仅解除本地 UNKNOWN 锁；不代表原轮次成功或停止。</small>}
                    </article>
                  )
                })}
                {stream && stream.agent === activeAgent && stream.id === active.id && (
                  <article aria-live="polite">
                    <small>{stream.phase}{stream.usage ? ` · 上下文 ${stream.usage.used} / ${stream.usage.size}` : ''}</small>
                    <div>{stream.text}</div>
                  </article>
                )}
                {!active.history.length && !(stream && stream.agent === activeAgent && stream.id === active.id) && <p>这个会话尚无 Preview 消息。</p>}
              </div>

              <div className="compose panel">
                <textarea aria-label={`${state.label} Preview 消息`} disabled={!ready} value={draft}
                  placeholder={ready ? '向当前会话发送纯文本（不自动批准工具、不自动重试）…' : '请先连接并打开或恢复会话'}
                  onChange={e => setDrafts(previous => ({ ...previous, [active.id]: e.target.value }))} />
                <div className="actions">
                  <button className="primary" disabled={busy || !!sendBlock || !state.next}
                    onClick={() => { if (state.next) void run({ op: 'send', agent: activeAgent, id: active.id, request: state.next, text: draft }) }}>发送消息</button>
                  <button className="outline" disabled={!stream || stream.agent !== activeAgent || stream.id !== active.id || cancelling}
                    onClick={() => void cancel(activeAgent, active.id)}>取消本轮</button>
                  <small>{sendBlock ?? '发送将使用现有账户；取消登记不等于确认停止，工具事件会让轮次进入 UNKNOWN。'}</small>
                </div>
              </div>
            </>
          )}

          <section className="preview-quota" aria-label={`${state.label} 最小只读额度`}>
            <div className="between">
              <strong>最小额度显示 · {previewQuotaLabel(state.quota as PreviewQuota)}</strong>
              <button className="outline" id={`preview-quota-${activeAgent}`} aria-label={`读取 ${state.label} 只读额度`}
                disabled={busy || snapshot.noProviderMode === true || (activeAgent === 'antigravity' && install.quotaAllowed !== true && install.isolation?.quotaAllowed !== true)} onClick={() => void run({ op: 'quota', agent: activeAgent })}>读取只读额度</button>
            </div>
            {snapshot.noProviderMode === true && (
              <small>无 Provider GUI 测试模式：已禁用只读额度查询；后端在创建工作目录或启动 AGY usage CLI 前拒绝。</small>
            )}
            {snapshot.noProviderMode !== true && activeAgent === 'antigravity' && install.quotaAllowed !== true && install.isolation?.quotaAllowed !== true && (
              <small>AGY usage 没有官方隔离参数，会打开用户目录里的插件配置；已禁用额度查询，不会启动 agy usage。</small>
            )}
            {state.quota.detail && <small>{state.quota.detail}</small>}
            {state.quota.buckets.length > 0 && (
              <div className="preview-quota-buckets">
                {state.quota.buckets.map(bucket => (
                  <div key={`${bucket.group}:${bucket.bucketId}:${bucket.window ?? ''}`}>
                    <span>{previewQuotaBucketLabel(bucket)}</span>
                    <span>剩余 {bucket.remainingPercent}% · 已用 {bucket.usedPercent}%</span>
                    {bucket.resetTime && <small>reset {bucket.resetTime}</small>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {activeAgent && !state && !loading && (
        <p>无法读取 {activeAgent} 的 Preview 状态；请刷新状态。</p>
      )}
    </section>
  )
}
