import { DshLive } from './DshLive'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import {
  dshAdmissionView,
  dshEvidenceLine,
  dshFixtureNotice,
  dshModelLabel,
  dshUsageText,
  type DshNativeSnapshot,
  type DshNativeStatus,
} from './dshNativeModel'

type SessionUi = { draft: string; error: string; busy: number }
const EMPTY_UI: SessionUi = { draft: '', error: '', busy: 0 }

export function DshNativePanel() {
  const [status, setStatus] = useState<DshNativeStatus | null>(null)
  const [snapshot, setSnapshot] = useState<DshNativeSnapshot | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [uiBySession, setUiBySession] = useState<Record<string, SessionUi>>({})
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(false)
  const [seedBusy, setSeedBusy] = useState(false)
  const requestSeq = useRef(0)
  const loadSeq = useRef(0)
  const sessionGen = useRef<Record<string, number>>({})

  function uiFor(sessionId: string): SessionUi {
    return uiBySession[sessionId] ?? EMPTY_UI
  }

  function updateUi(sessionId: string, update: (previous: SessionUi) => SessionUi) {
    setUiBySession(previous => {
      const current = previous[sessionId] ?? EMPTY_UI
      return { ...previous, [sessionId]: update(current) }
    })
  }

  function applySnapshot(next: DshNativeSnapshot) {
    setSnapshot(next)
    // Auto-select only when there has never been a selection. A vanished
    // activeId is kept as-is so it cannot silently fall back to the first tab.
    setActiveId(previous => previous ?? next.sessions[0]?.id ?? null)
  }

  async function load() {
    const token = ++requestSeq.current
    const loadToken = ++loadSeq.current
    setLoading(true)
    setLoadError('')
    try {
      const [nextStatus, nextSnapshot] = await Promise.all([
        invoke<DshNativeStatus>('dsh_native_status'),
        invoke<DshNativeSnapshot>('dsh_native_snapshot'),
      ])
      if (token !== requestSeq.current) return
      setStatus(nextStatus)
      applySnapshot(nextSnapshot)
    } catch (e) {
      if (token === requestSeq.current) setLoadError(String(e))
    } finally {
      if (loadToken === loadSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function actForSession(sessionId: string, action: () => Promise<DshNativeSnapshot>): Promise<boolean> {
    const token = ++requestSeq.current
    const generation = (sessionGen.current[sessionId] ?? 0) + 1
    sessionGen.current[sessionId] = generation
    updateUi(sessionId, previous => ({ ...previous, busy: previous.busy + 1, error: '' }))
    try {
      const next = await action()
      if (token === requestSeq.current) {
        applySnapshot(next)
      } else {
        // An action succeeded but a newer read won the token race. Refresh once
        // so the successful mutation is visible without overwriting newer data.
        void load()
      }
      return true
    } catch (e) {
      if (sessionGen.current[sessionId] === generation) {
        updateUi(sessionId, previous => ({ ...previous, error: String(e) }))
      }
      return false
    } finally {
      updateUi(sessionId, previous => ({ ...previous, busy: Math.max(0, previous.busy - 1) }))
    }
  }

  async function seedFixture() {
    if (seedBusy) return
    const token = ++requestSeq.current
    setSeedBusy(true)
    setLoadError('')
    try {
      const next = await invoke<DshNativeSnapshot>('dsh_native_fixture_seed')
      if (token === requestSeq.current) applySnapshot(next)
    } catch (e) {
      if (token === requestSeq.current) setLoadError(String(e))
    } finally {
      setSeedBusy(false)
    }
  }

  async function setConfig(sessionId: string, configId: string, value: string) {
    await actForSession(sessionId, () => invoke<DshNativeSnapshot>('dsh_native_fixture_set_config', { sessionId, configId, value }))
  }

  async function sendFixture() {
    const session = active
    if (!session) return
    const prompt = uiFor(session.id).draft
    if (!prompt.trim()) return
    const ok = await actForSession(session.id, () => invoke<DshNativeSnapshot>('dsh_native_fixture_send', { sessionId: session.id, prompt }))
    if (ok) {
      // Clear only the draft that was actually sent. On failure it is retained.
      updateUi(session.id, previous => previous.draft === prompt ? { ...previous, draft: '' } : previous)
    }
  }

  const active = snapshot?.sessions.find(session => session.id === activeId) ?? null
  const activeUi = active ? uiFor(active.id) : EMPTY_UI
  const activeBusy = activeUi.busy > 0
  const anyBusy = Object.values(uiBySession).some(ui => ui.busy > 0)
  const catalog = snapshot?.fixtureCatalog ?? status?.fixtureCatalog ?? null
  const admission = status ? dshAdmissionView(status) : null
  const fixtureAvailable = snapshot?.fixtureAvailable !== false
  const unavailableReason = snapshot?.unavailableReason ?? null

  return (
    <section className="dsh-native-panel" aria-label="DSH Native ACP Chat-only">
      <div className="between">
        <div>
          <h1>DSH Native · DeepSeek Harness ACP</h1>
          <small>Chat-only · 单 Tab 单 Agent · 独立于 Codex Native / M4 工程 Start</small>
        </div>
        <div className="tags">
          <span className="badge neutral">Agent: DSH Native (ACP)</span>
          {admission && <span className={`badge ${admission.tone}`}>{admission.label}</span>}
          <button className="outline" disabled={loading || seedBusy || anyBusy} onClick={() => void load()}>重新读取</button>
        </div>
      </div>

      <div role="alert" className="activity-alert">
        <strong>生产 live ACP 默认未准入</strong> · 连接前须核验宿主与账户配置。
        {status && <span> {dshEvidenceLine(status)}</span>}
      </div>
      {admission && <p>{admission.detail}</p>}
      {!status && !loadError && <p>正在读取 DSH 安装探测与本地 fixture…</p>}
      {loadError && <div role="alert">DSH Native 状态错误：{loadError}</div>}
      <DshLive />
      <details>
        <summary>离线实现 · 合成 fixture 诊断</summary>
      {snapshot && !fixtureAvailable && (
        <div role="alert">
          DSH Native 本地 fixture 不可用：{unavailableReason ?? '状态格式不受支持'}。原始文件保持不变；主窗口与 Codex 工作区不受影响。
        </div>
      )}

      {snapshot && fixtureAvailable && !snapshot.sessions.length && (
        <div className="compact">
          <p>尚无 DSH Native 会话。离线 fixture 仅用于界面行为验证，不启动真实 DSH。</p>
          <button className="primary" disabled={seedBusy} onClick={() => void seedFixture()}>加载离线合成 fixture</button>
        </div>
      )}

      {snapshot && fixtureAvailable && snapshot.sessions.length > 0 && (
        <>
          <div className="switch resources-switch" role="tablist" aria-label="DSH Native Agent 会话">
            {snapshot.sessions.map(session => (
              <button
                key={session.id}
                type="button"
                role="tab"
                aria-selected={session.id === active?.id}
                onClick={() => setActiveId(session.id)}
              >
                {session.title} · {session.fixture ? 'fixture' : '未准入'}
              </button>
            ))}
          </div>
          {activeId !== null && !active && (
            <div role="alert">
              活动会话（{activeId}）已不在快照中；其草稿与操作没有被转移到其他会话，请重新选择。
            </div>
          )}
          {active && (
            <>
              <p>{dshFixtureNotice(active)}</p>
              <small>
                Agent: DSH Native (ACP) · runtime <code>{active.runtimeId}</code> · native session{' '}
                <code>{active.nativeSessionId ?? '未建立'}</code> · 持久化 JSON
              </small>
              {activeUi.error && <div role="alert">DSH Native 会话错误：{activeUi.error}</div>}
              <div className="dsh-native-messages">
                {active.messages.map(message => (
                  <article key={message.id}>
                    <small>{message.role === 'user' ? '你' : message.role === 'assistant' ? 'DSH Native (fixture)' : 'fixture 说明'}</small>
                    <div>{message.text}</div>
                    {dshUsageText(message) && <small>{dshUsageText(message)}</small>}
                    {message.note && <small>{message.note}</small>}
                  </article>
                ))}
                {!active.messages.length && <p>这个 fixture tab 尚无消息。</p>}
              </div>
              {catalog && (
                <div className="tags" aria-label="DSH Native 动态模型与思考强度">
                  <label>
                    模型
                    <select
                      aria-label="DSH 动态模型"
                      disabled={!active.fixture || activeBusy || !catalog.modelConfigId}
                      value={active.selectedModel ?? ''}
                      onChange={e => void setConfig(active.id, catalog.modelConfigId ?? 'model', e.target.value)}
                    >
                      {active.selectedModel === null && <option value="">请选择</option>}
                      {catalog.models.map(option => (
                        <option key={option.value} value={option.value}>{dshModelLabel(option)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    思考强度
                    <select
                      aria-label="DSH 动态思考强度"
                      disabled={!active.fixture || activeBusy || !catalog.effortConfigId}
                      value={active.selectedEffort ?? ''}
                      onChange={e => void setConfig(active.id, catalog.effortConfigId ?? 'reasoning_effort', e.target.value)}
                    >
                      {active.selectedEffort === null && <option value="">请选择</option>}
                      {catalog.efforts.map(option => <option key={option.value} value={option.value}>{option.name}</option>)}
                    </select>
                  </label>
                </div>
              )}
              <div className="compose panel">
                <textarea
                  aria-label="DSH Native fixture 消息"
                  value={activeUi.draft}
                  maxLength={10000}
                  disabled={!active.fixture || activeBusy}
                  placeholder="向离线合成 fixture 输入文本（不会连接 DSH 或 Provider）…"
                  onChange={e => updateUi(active.id, previous => ({ ...previous, draft: e.target.value }))}
                />
                <div className="actions">
                  <button className="primary" disabled={!active.fixture || activeBusy || !activeUi.draft.trim()} onClick={() => void sendFixture()}>
                    发送合成 fixture
                  </button>
                  <small>live 发送、真实 resume 与 cancel 未在本轮授权/准入；不伪造 STOP_CONFIRMED。</small>
                </div>
              </div>
            </>
          )}
        </>
      )}
      </details>
    </section>
  )
}
