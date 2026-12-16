import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import {
  dshAdmissionView,
  dshEvidenceLine,
  dshFixtureNotice,
  dshModelLabel,
  dshUsageText,
  type DshNativeSnapshot,
  type DshNativeStatus,
} from './dshNativeModel'

export function DshNativePanel() {
  const [status, setStatus] = useState<DshNativeStatus | null>(null)
  const [snapshot, setSnapshot] = useState<DshNativeSnapshot | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    try {
      setError('')
      const [nextStatus, nextSnapshot] = await Promise.all([
        invoke<DshNativeStatus>('dsh_native_status'),
        invoke<DshNativeSnapshot>('dsh_native_snapshot'),
      ])
      setStatus(nextStatus)
      setSnapshot(nextSnapshot)
      setActiveId(prev => prev ?? nextSnapshot.sessions[0]?.id ?? null)
    } catch (e) {
      setError(String(e))
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const active = snapshot?.sessions.find(s => s.id === activeId) ?? snapshot?.sessions[0] ?? null
  const catalog = snapshot?.fixtureCatalog ?? status?.fixtureCatalog ?? null
  const admission = status ? dshAdmissionView(status) : null

  async function act(action: () => Promise<DshNativeSnapshot>) {
    setBusy(true)
    setError('')
    try {
      setSnapshot(await action())
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  async function seedFixture() {
    await act(() => invoke<DshNativeSnapshot>('dsh_native_fixture_seed'))
  }
  async function setConfig(configId: string, value: string) {
    if (!active) return
    await act(() => invoke<DshNativeSnapshot>('dsh_native_fixture_set_config', { sessionId: active.id, configId, value }))
  }
  async function sendFixture() {
    if (!active || !draft.trim()) return
    await act(() => invoke<DshNativeSnapshot>('dsh_native_fixture_send', { sessionId: active.id, prompt: draft }))
    setDraft('')
  }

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
          <button className="outline" disabled={busy} onClick={() => void load()}>重新读取</button>
        </div>
      </div>

      <div role="alert" className="activity-alert">
        <strong>离线实现：</strong>生产 live ACP 默认未准入/不可发送；本页只加载明确标注的合成 fixture。
        {status && <span> {dshEvidenceLine(status)}</span>}
      </div>
      {admission && <p>{admission.detail}</p>}
      {!status && !error && <p>正在读取 DSH 安装探测与本地 fixture…</p>}
      {error && <div role="alert">DSH Native 状态错误：{error}</div>}

      {snapshot && !snapshot.sessions.length && (
        <div className="compact">
          <p>尚无 DSH Native 会话。离线 fixture 仅用于界面行为验证，不启动真实 DSH。</p>
          <button className="primary" disabled={busy} onClick={() => void seedFixture()}>加载离线合成 fixture</button>
        </div>
      )}

      {snapshot && snapshot.sessions.length > 0 && (
        <>
          <div className="switch resources-switch" role="tablist" aria-label="DSH Native Agent 会话">
            {snapshot.sessions.map(session => (
              <button
                key={session.id}
                type="button"
                role="tab"
                aria-selected={session.id === active?.id}
                onClick={() => { setActiveId(session.id); setDraft(''); setError('') }}
              >
                {session.title} · {session.fixture ? 'fixture' : '未准入'}
              </button>
            ))}
          </div>
          {active && (
            <>
              <p>{dshFixtureNotice(active)}</p>
              <small>
                Agent: DSH Native (ACP) · runtime <code>{active.runtimeId}</code> · native session{' '}
                <code>{active.nativeSessionId ?? '未建立'}</code> · 持久化 JSON
              </small>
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
                      disabled={!active.fixture || busy || !catalog.modelConfigId}
                      value={active.selectedModel ?? ''}
                      onChange={e => void setConfig(catalog.modelConfigId ?? 'model', e.target.value)}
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
                      disabled={!active.fixture || busy || !catalog.effortConfigId}
                      value={active.selectedEffort ?? ''}
                      onChange={e => void setConfig(catalog.effortConfigId ?? 'reasoning_effort', e.target.value)}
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
                  value={draft}
                  maxLength={10000}
                  disabled={!active.fixture || busy}
                  placeholder="向离线合成 fixture 输入文本（不会连接 DSH 或 Provider）…"
                  onChange={e => setDraft(e.target.value)}
                />
                <div className="actions">
                  <button className="primary" disabled={!active.fixture || busy || !draft.trim()} onClick={() => void sendFixture()}>
                    发送合成 fixture
                  </button>
                  <small>live 发送、真实 resume 与 cancel 未在本轮授权/准入；不伪造 STOP_CONFIRMED。</small>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
