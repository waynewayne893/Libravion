// Alpha.2 settings, security admission and developer diagnostics
// (LIBRAVION-UX-001 4.2 #6 and #9).
//
// Four tabs. The engineering surface that Alpha.1 spread across four top-bar
// modes is preserved here, but only inside the developer diagnostics tab.

import type { ReactNode } from 'react'
import { Copy, Cpu, Lock, ShieldCheck, Sliders, Terminal } from 'lucide-react'
import { AgentBadge } from './AgentPicker'
import { isAgentSelectable, type AgentCapabilityManifest } from './agentCapability'
import { isLiveChatAdmitted, type HarnessCapabilityState } from './harness'
import type { PreviewSnapshot } from './nativePreviewModel'

export type SettingsTab = 'general' | 'agents' | 'security' | 'diagnostics'

export const SETTINGS_TABS: { id: SettingsTab; label: string; icon: typeof Cpu }[] = [
  { id: 'general', label: '通用', icon: Sliders },
  { id: 'agents', label: 'Agent 与账户', icon: Cpu },
  { id: 'security', label: '安全与权限', icon: ShieldCheck },
  { id: 'diagnostics', label: '诊断（开发者）', icon: Terminal },
]

export type SettingsViewProps = {
  tab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
  light: boolean
  onToggleTheme: () => void
  manifests: readonly AgentCapabilityManifest[]
  capabilityState: HarnessCapabilityState
  previewSnapshot: PreviewSnapshot | null
  agentAccountPanel: ReactNode
  diagnosticsPanel: ReactNode
  onCopyDiagnosticBundle: () => void
  diagnosticCopyState: string
}

export function SettingsView({
  tab,
  onTabChange,
  light,
  onToggleTheme,
  manifests,
  capabilityState,
  previewSnapshot,
  agentAccountPanel,
  diagnosticsPanel,
  onCopyDiagnosticBundle,
  diagnosticCopyState,
}: SettingsViewProps) {
  const chatAdmitted = isLiveChatAdmitted(capabilityState)
  const agy = manifests.find(manifest => manifest.agentId === 'antigravity')
  const agyIsolationProven =
    (previewSnapshot?.agents?.antigravity?.install as { isolation?: { proven?: boolean } } | undefined)
      ?.isolation?.proven === true

  return (
    <div className="alpha2-settings">
      <nav className="alpha2-settings-nav" aria-label="设置分区">
        {SETTINGS_TABS.map(item => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              className={tab === item.id ? 'is-active' : ''}
              aria-current={tab === item.id}
              onClick={() => onTabChange(item.id)}
            >
              <Icon size={14} />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="alpha2-settings-body">
        {tab === 'general' && (
          <section className="alpha2-settings-section">
            <h2>通用设置</h2>
            <div className="alpha2-card">
              <div className="alpha2-card-row">
                <div>
                  <strong>外观主题</strong>
                  <small>遵循 02 · Cobalt Anchor 蓝紫视觉体系</small>
                </div>
                <button type="button" className="control-chip" onClick={onToggleTheme}>
                  当前：{light ? '浅色' : '深色'}（点击切换）
                </button>
              </div>
              <div className="alpha2-card-row">
                <div>
                  <strong>本地运行生命周期</strong>
                  <small>关闭桌面端后，本地 Agent 进程会随之终止，不会在后台常驻。</small>
                </div>
                <span className="control-chip is-static">本机模式</span>
              </div>
            </div>
          </section>
        )}

        {tab === 'agents' && (
          <section className="alpha2-settings-section">
            <div className="alpha2-settings-head">
              <div>
                <h2>Agent 与账户</h2>
                <p>统一管理跨厂商 Agent 连接、可用能力与只读额度；生态池支持持续扩展。</p>
              </div>
              <button type="button" className="control-chip is-disabled" disabled>
                + 注册新 Agent（即将支持）
              </button>
            </div>
            <div className="alpha2-agent-cards">
              {manifests.map(manifest => {
                const blocked = !isAgentSelectable(manifest)
                return (
                  <article
                    key={manifest.agentId}
                    className={'alpha2-card alpha2-agent-card' + (blocked ? ' is-blocked' : '')}
                  >
                    <div className="alpha2-card-row">
                      <div className="alpha2-agent-card-head">
                        <AgentBadge manifest={manifest} size="lg" />
                        <div>
                          <strong>
                            {manifest.displayName}
                            {blocked && <Lock size={12} />}
                          </strong>
                          <small>
                            {manifest.agentId === 'codex'
                              ? '本地 Codex Native · 已就绪'
                              : manifest.agentId === 'deepseek-harness'
                                ? 'DeepSeek Harness · 本地'
                                : '本地入口已发现 · 未启动'}
                          </small>
                        </div>
                      </div>
                      <span
                        className={
                          'control-chip ' +
                          (blocked
                            ? 'is-blocked'
                            : manifest.availability === 'ready'
                              ? 'is-ready'
                              : 'is-idle')
                        }
                      >
                        {blocked
                          ? '暂不可用'
                          : manifest.availability === 'ready'
                            ? '已连接'
                            : '未连接'}
                      </span>
                    </div>
                    {manifest.blockReasonUserCopy ? (
                      <p className="alpha2-block-reason">{manifest.blockReasonUserCopy}</p>
                    ) : (
                      <div className="alpha2-agent-facts">
                        <div>
                          <small>支持能力</small>
                          <span>纯文本对话</span>
                        </div>
                        <div>
                          <small>可用模型</small>
                          <span>
                            {manifest.models.length
                              ? manifest.models.map(model => model.label).join(' / ')
                              : '未知'}
                          </span>
                        </div>
                        <div>
                          <small>额度</small>
                          <span>未知</span>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
            {agentAccountPanel}
          </section>
        )}

        {tab === 'security' && (
          <section className="alpha2-settings-section">
            <h2>安全与权限准入</h2>
            <p>
              Libravion 严格执行安全隔离门禁与风险分级验收。未正式准入的能力绝不在界面中伪装为可用开关。
            </p>
            <div className="alpha2-admission-list">
              {
                [
                  {
                    title: '纯文本原生对话（Codex / DeepSeek Harness）',
                    state: chatAdmitted ? '已准入' : '未准入',
                    ok: chatAdmitted,
                    detail: '支持本地持久连接与纯文本对话，不修改本地代码仓库。',
                  },
                  {
                    title: '工程文件写入与命令执行',
                    state: '尚未正式准入',
                    ok: false,
                    detail: '需完成严格权限隔离与独立安全复核后方可开启。',
                  },
                  {
                    title: '自动派工（Auto-Dispatch）',
                    state: '尚未正式准入',
                    ok: false,
                    detail: '所有任务调度与审批均由 Human 显式决定，无自动派工入口。',
                  },
                  {
                    title: '云端任务接力（Cloud Relay）',
                    state: '尚未正式准入',
                    ok: false,
                    detail: '当前所有已连接 Agent 均如实运行于本地环境。',
                  },
                  {
                    title: 'Antigravity 原生接入',
                    state: '安全门禁阻断',
                    ok: false,
                    detail:
                      agy?.blockReasonUserCopy ??
                      'Antigravity 的独立目录隔离尚未通过安全验证，禁止通过界面绕过门禁。',
                  },
                ].map(row => (
                  <div key={row.title} className="alpha2-admission-row">
                    <div>
                      <strong>{row.title}</strong>
                      <small>{row.detail}</small>
                    </div>
                    <span className={'control-chip ' + (row.ok ? 'is-ready' : 'is-blocked')}>
                      {row.state}
                    </span>
                  </div>
                ))
              }
            </div>
            <p className="alpha2-settings-note">
              Antigravity 的独立目录隔离验证状态：{agyIsolationProven ? '已证明' : '尚未证明'}；
              它不会影响 Codex 与 DeepSeek Harness 的正常使用。
            </p>
          </section>
        )}

        {tab === 'diagnostics' && (
          <section className="alpha2-settings-section">
            <div className="alpha2-settings-head">
              <div>
                <h2>开发者诊断</h2>
                <p>默认用户界面不暴露以下字段；此处完整保留底层观测与 DB-02 取证证据链。</p>
              </div>
              <button type="button" className="primary control-chip" onClick={onCopyDiagnosticBundle}>
                <Copy size={13} />
                复制诊断包
              </button>
            </div>
            {diagnosticCopyState && <p className="alpha2-settings-note">{diagnosticCopyState}</p>}
            {diagnosticsPanel}
          </section>
        )}
      </div>
    </div>
  )
}