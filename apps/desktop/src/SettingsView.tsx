// Alpha.2 settings, security admission and developer diagnostics
// (LIBRAVION-UX-001 4.2 #6 and #9).
//
// Four tabs. The engineering surface that Alpha.1 spread across four top-bar
// modes is preserved here, but only inside the developer diagnostics tab.

import type { ReactNode } from 'react'
import { Copy, Cpu, Lock, RefreshCw, ShieldCheck, Sliders, Terminal, UserRound } from 'lucide-react'
import { AppearanceControl, type Appearance } from './appearance'
import { AgentBadge } from './AgentPicker'
import { isAgentSelectable, presentAgentStatus, type AgentCapabilityManifest } from './agentCapability'
import type { GoogleIdentityControls } from './googleIdentity'
import { isLiveChatAdmitted, type HarnessCapabilityState } from './harness'
import type { PreviewSnapshot } from './nativePreviewModel'
import { IdentityPage } from './WorkbenchEntry'

export type SettingsTab = 'general' | 'agents' | 'identity' | 'updates' | 'security' | 'diagnostics'

export const SETTINGS_TABS: { id: SettingsTab; label: string; icon: typeof Cpu }[] = [
  { id: 'general', label: '通用', icon: Sliders },
  { id: 'agents', label: 'Agents 与额度', icon: Cpu },
  { id: 'identity', label: '账号与身份', icon: UserRound },
  { id: 'updates', label: '软件更新', icon: RefreshCw },
  { id: 'security', label: '安全与权限', icon: ShieldCheck },
  { id: 'diagnostics', label: '高级诊断', icon: Terminal },
]

export type SettingsViewProps = {
  tab: SettingsTab
  macHost?: boolean
  onTabChange: (tab: SettingsTab) => void
  light: boolean
  appearance?: Appearance | undefined
  onAppearance?: ((next: Appearance) => void) | undefined
  onToggleTheme: () => void
  manifests: readonly AgentCapabilityManifest[]
  capabilityState: HarnessCapabilityState
  previewSnapshot: PreviewSnapshot | null
  googleIdentity?: GoogleIdentityControls | undefined
  offline?: boolean
  agentAccountPanel: ReactNode
  diagnosticsPanel: ReactNode
  updatePanel?: ReactNode
  onCopyDiagnosticBundle: () => void
  diagnosticCopyState: string
}

export function SettingsView({
  tab,
  macHost = false,
  onTabChange,
  light,
  onToggleTheme,
  appearance,
  onAppearance,
  manifests,
  capabilityState,
  previewSnapshot,
  googleIdentity,
  offline = true,
  agentAccountPanel,
  diagnosticsPanel,
  updatePanel,
  onCopyDiagnosticBundle,
  diagnosticCopyState,
}: SettingsViewProps) {
  const chatAdmitted = isLiveChatAdmitted(capabilityState)
  const connected = manifests.some(m => m.availability === 'ready' && m.capabilities.plainTextChat)
  const usable = chatAdmitted && (!macHost || connected)
  const agyIsolationProven =
    (previewSnapshot?.agents?.antigravity?.install as { isolation?: { proven?: boolean } } | undefined)
      ?.isolation?.proven === true

  return (
    <div className="alpha2-settings">
      <nav className="alpha2-settings-nav" aria-label="设置分区">
        {SETTINGS_TABS.map(item => {
          const Icon = item.icon
          return (
            <button tabIndex={0}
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

      <div className="alpha2-settings-body" role="region" aria-label={SETTINGS_TABS.find(item => item.id === tab)?.label ?? '设置'}>
        {tab === 'general' && (
          <section className="alpha2-settings-section">
            <h2>通用设置</h2>
            <div className="alpha2-card">
              <div className="alpha2-card-row">
                <div>
                  <strong>外观主题</strong>
                  <small>选择 Meridian Atelier 的显示方式。</small>
                </div>
                {appearance && onAppearance ? <AppearanceControl mode={appearance} onChange={onAppearance} /> :
                <button tabIndex={0} type="button" className="control-chip" onClick={onToggleTheme}>
                  当前：{light ? '浅色' : '深色'}（点击切换）
                </button>}
              </div>
              <div className="alpha2-card-row">
                <div>
                  <strong>本机运行</strong>
                  <small>退出时会尝试停止本应用启动的 Agent。请先在活动面板检查未完成的任务。</small>
                </div>
                <span className="control-chip is-static">本机模式</span>
              </div>
            </div>
            {updatePanel && (
              <div className="alpha2-card">
                <div className="alpha2-card-row">
                  <div>
                    <strong>软件更新</strong>
                    <small>查看当前版本及可用的更新渠道。</small>
                  </div>
                  <button tabIndex={0} type="button" className="control-chip" onClick={() => onTabChange('updates')}>
                    查看软件更新
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {tab === 'agents' && (
          <section className="alpha2-settings-section">
            <div className="alpha2-settings-head">
              <div>
                <h2>Agents 与额度</h2>
                <p>在本机管理连接，分别核对每个 Agent 的授权与用量。</p>
              </div>
              <button tabIndex={0} type="button" className="control-chip"
                onClick={() => window.dispatchEvent(new Event('libravion:open-quota'))}>
                查看额度中心
              </button>
            </div>
            {agentAccountPanel ?? <div className="alpha2-agent-cards">
              {manifests.map(manifest => {
                const blocked = !isAgentSelectable(manifest)
                const status = presentAgentStatus(manifest)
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
                        </div>
                      </div>
                      <span className={'control-chip ' + status.tone}>{status.label}</span>
                    </div>
                    {status.reason ? (
                      <p className="alpha2-block-reason">{status.reason}</p>
                    ) : (
                      <div className="alpha2-agent-facts">
                        {manifest.capabilities.plainTextChat && <div>
                          <small>支持能力</small>
                          <span>纯文本对话</span>
                        </div>}
                        <div>
                          <small>可用模型</small>
                          <span>
                            {manifest.models.length
                              ? manifest.models.map(model => model.label).join(' / ')
                              : '未知'}
                          </span>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>}
          </section>
        )}

        {tab === 'identity' && (
          <section className="alpha2-settings-section">
            <IdentityPage controls={googleIdentity} offline={offline} />
          </section>
        )}

        {tab === 'updates' && (
          <section className="alpha2-settings-section">
            <h2>软件更新</h2>
            {updatePanel ? (
              <div className="alpha2-card software-update-settings-card">{updatePanel}</div>
            ) : (
              <p className="alpha2-settings-note">当前构建未接入软件更新检查面板。</p>
            )}
          </section>
        )}

        {tab === 'security' && (
          <section className="alpha2-settings-section">
            <h2>隐私与使用范围</h2>
            <p>当前版本只在本机进行文本对话；文件写入、命令执行、自动派发任务和云端接力尚未开放。</p>
            <div className="alpha2-admission-list">
              {
                [
                  {
                    title: '本地文本对话',
                    state: usable ? (macHost ? '已连接' : '可用') : '暂不可用',
                    ok: usable,
                    detail: '连接你配置的 Agent 进行对话，不修改本地项目文件。',
                  },
                  {
                    title: '文件写入与命令执行',
                    state: '未开放',
                    ok: false,
                    detail: '当前不会代替你修改文件或执行命令。',
                  },
                  {
                    title: '自动派发任务',
                    state: '未开放',
                    ok: false,
                    detail: '所有任务都由你明确发起。',
                  },
                  {
                    title: '云端接力',
                    state: '未开放',
                    ok: false,
                    detail: '已连接的 Agent 在本机运行。',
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
              所有任务与授权都由你明确决定，Libravion 不会自动派发或接管后台任务。
            </p>
          </section>
        )}

        {tab === 'diagnostics' && (
          <section className="alpha2-settings-section">
            <div className="alpha2-settings-head">
              <div>
                <h2>开发者诊断</h2>
                <p>查看运行状态和权限检查结果。分享诊断包前请先核对内容。</p>
              </div>
              <button tabIndex={0} type="button" className="primary control-chip" onClick={onCopyDiagnosticBundle}>
                <Copy size={13} />
                复制诊断包
              </button>
            </div>
            {diagnosticCopyState && <p className="alpha2-settings-note">{diagnosticCopyState}</p>}
            <div className="alpha2-diag-section">
              <h3>能力准入与隔离矩阵</h3>
              <div className="alpha2-admission-list">
                {[
                  { title: macHost ? 'Codex 隔离文本对话' : '纯文本原生对话（Codex / DeepSeek Harness）',
                    state: macHost ? usable ? '已连接' : '未就绪' : chatAdmitted ? '已准入' : '未准入', ok: usable,
                    detail: macHost ? '在「Agent 与账户」单独核对连接、登录和额度。' : '支持本地持久连接与纯文本对话，不修改本地代码仓库。' },
                  { title: '工程文件写入与命令执行', state: '尚未正式准入', ok: false, detail: '需完成严格权限隔离与独立安全复核后方可开启。' },
                  { title: '自动派工（Auto-Dispatch）', state: '尚未正式准入', ok: false, detail: '所有任务调度与审批均由 Human 显式决定，无自动派工入口。' },
                  { title: '云端任务接力（Cloud Relay）', state: '尚未正式准入', ok: false, detail: '当前所有已连接 Agent 均如实运行于本地环境。' },
                ].map(row => (
                  <div key={row.title} className="alpha2-admission-row">
                    <div><strong>{row.title}</strong><small>{row.detail}</small></div>
                    <span className={'control-chip ' + (row.ok ? 'is-ready' : 'is-blocked')}>{row.state}</span>
                  </div>
                ))}
              </div>
              <p className="alpha2-settings-note">
                Antigravity 的独立目录隔离验证状态：{agyIsolationProven ? '已证明' : '尚未证明'}；
                {macHost ? '其他 Agent 的本机启动权限仍未开放。' : '它不会影响 Codex 与 DeepSeek Harness 的正常使用。'}
              </p>
            </div>
            {diagnosticsPanel}
          </section>
        )}
      </div>
    </div>
  )
}
