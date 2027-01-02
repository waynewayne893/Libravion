import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, CircleUserRound, FolderPlus, Gauge, History, PlugZap, Search, Settings, Sparkles } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import type { AgentCapabilityManifest, AgentId } from './agentCapability'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
import { GoogleAccount } from './GoogleAccount'
import type { GoogleIdentityControls } from './googleIdentity'

type EntryProps = {
  light: boolean
  project: boolean
  local: boolean
  connection: ReactNode
  context: ReactNode
  onCreateProject: () => void
  onSearch: () => void
  onAgents: () => void
  alternatives: readonly AgentCapabilityManifest[]
  onChoose: (id: AgentId) => void
  hasDraft: boolean
}

export function WorkbenchEntry(props: EntryProps) {
  const [browsing, setBrowsing] = useState(false)
  const goQuota = () => window.dispatchEvent(new Event('libravion:open-quota'))
  const available = props.alternatives[0]
  const heading = props.project ? '在这个项目中接续工作'
    : props.local || browsing ? '本地工作台' : '连接 Agent 开始对话'
  return <section className={'workbench-entry' + (props.project ? ' is-project' : '')} aria-label="开始工作">
    <div className="entry-inner">
      <header>
        <img src={props.light ? lightMark : darkMark} alt="" width={34} height={34} />
        <h1>{heading}</h1>
        <p>{props.project
          ? '先整理目标和进度。连接后可选择要交给下一个 Agent 的内容。'
          : '可以直接对话，也可以选择项目来保留共享资料和进度。'}</p>
      </header>
      {props.context}
      {props.hasDraft && <p role="status">当前 Agent 暂不可用，草稿已保留在原会话入口。</p>}
      {!props.local && !browsing && <div className="entry-connect">
        {props.connection}
        <div className="entry-connect-actions">
          {available && <button tabIndex={0} type="button" className="primary" onClick={() => props.onChoose(available.agentId)}>改用 {available.displayName}</button>}
          <button tabIndex={0} type="button" className={props.connection || available ? 'control-link' : 'primary'} onClick={props.onAgents}>
            <PlugZap size={15} />{props.connection ? '管理所有 Agent' : '连接 Agent'}
          </button>
          <button tabIndex={0} type="button" className="control-link" onClick={() => setBrowsing(true)}>暂时跳过</button>
        </div>
      </div>}
      {(props.local || browsing) && <div className="entry-local">
        {/* 没有可用的 Agent 时，新的对话开不了头。这一句说清楚，免得人点了
            「新建会话」却看不到反应，也不知道下一步该做什么。 */}
        <span>{!available
          ? '还没有可以对话的 Agent，连接一个之后才能开始新的对话。'
          : props.local ? '当前处于离线模式，仍可整理项目与会话。' : '随时可以在「Agent 与账户」中连接。'}</span>
        <button tabIndex={0} type="button" className="control-link" onClick={props.onAgents}>Agent 与账户</button>
      </div>}
      {!props.project && <div className="entry-actions">
        <button tabIndex={0} type="button" onClick={props.onCreateProject}>
          <FolderPlus size={18} /><span>创建项目<small>记录目标与下一步</small></span>
        </button>
        <button tabIndex={0} type="button" onClick={props.onSearch}>
          <History size={18} /><span>查找会话<small>从本地历史继续</small></span>
        </button>
        <button tabIndex={0} type="button" onClick={goQuota}>
          <Gauge size={18} /><span>额度中心<small>查看额度与重置时间</small></span>
        </button>
      </div>}
    </div>
  </section>
}

export function WorkspaceNavigation({ compact, active, onOpen, onOpenSettings }: {
  compact: boolean; active: string
  onOpen: (view: 'agents' | 'resources' | 'quota' | 'universe' | 'settings') => void
  onOpenSettings?: (() => void) | undefined
}) {
  return <nav className={'workbench-links' + (compact ? ' compact' : '')} aria-label="工作台">
    {([
      ['agents', 'Agents 与额度', PlugZap],
      ['resources', 'Skills 中心', Sparkles],
      ['settings', '设置', Settings],
    ] as const)
      .map(([view, label, Icon]) => <button tabIndex={0} key={view} type="button" aria-label={label} title={label}
        aria-current={active === view ? 'page' : undefined} onClick={() => {
          if (view === 'settings' && onOpenSettings) onOpenSettings()
          else onOpen(view)
        }}>
        <Icon size={15} aria-hidden="true" />{!compact && <span>{label}</span>}
      </button>)}
  </nav>
}

export function IdentityPage({ controls, offline }: {
  controls: GoogleIdentityControls | undefined; offline: boolean
}) {
  return <section className="workbench-page identity-page">
    <h2><CircleUserRound size={20}/> Libravion 主账户</h2>
    <div className="alpha2-card">
      <GoogleAccount controls={controls} disabled={offline} />
      {!offline && controls?.macHost && controls.configure && controls.view &&
        ['not_configured', 'ready', 'failed'].includes(controls.view.status) &&
        <GoogleClientSetup key={controls.view.status} controls={controls} />}
    </div>
    <button tabIndex={0} type="button" className="control-link"
      onClick={() => window.dispatchEvent(new Event('libravion:open-agent-settings'))}>
      管理各个 Agent 的授权 <ArrowUpRight size={14}/>
    </button>
  </section>
}

export function EmptyInbox({ onSearch }: { onSearch: () => void }) {
  return <div className="entry-inbox-empty"><strong>当前没有需要你处理的事项</strong>
    <p>需要你确认的任务会出现在这里。</p>
    <button tabIndex={0} type="button" className="control-link" onClick={onSearch}><Search size={15}/>查找历史会话</button>
  </div>
}

function GoogleClientSetup({ controls }: { controls: GoogleIdentityControls }) {
  const [id, setId] = useState('')
  const [editable, setEditable] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setFailed(false)
    invoke<{ editable: boolean }>('google_client_preferences', { request: { op: 'inspect' } }).then(receipt => {
      if (!current) return
      if (typeof receipt?.editable === 'boolean') setEditable(receipt.editable)
      else setFailed(true)
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [attempt])
  if (failed) return <button tabIndex={0} type="button" className="control-link" onClick={() => setAttempt(n => n + 1)}>重新检查主账户配置</button>
  if (editable === null) return <small role="status">正在检查本机配置…</small>
  if (!editable) return null
  if (controls.view?.status !== 'not_configured') return <details className="google-client-setup">
    <summary>本机客户端配置</summary>
    <p>已使用本机保存的 Google 桌面客户端 ID。若要更换，请先移除。</p>
    <button tabIndex={0} type="button" className="control-link" disabled={controls.busy}
      onClick={() => void controls.configure?.({ op: 'remove' })}>移除客户端 ID</button>
  </details>
  const valid = /^[0-9]+-[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(id) && id.length <= 186
  return <form className="google-client-setup" autoComplete="off" onSubmit={event => {
    event.preventDefault()
    if (controls.busy || !valid) return
    void controls.configure?.({ op: 'set', clientId: id })
  }}>
    <button tabIndex={0} type="button" className="control-chip" disabled={controls.busy}
      onClick={() => void controls.configure?.({ op: 'importDesktop' })}>从 Google 桌面应用 JSON 导入公开 ID…</button>
    <label htmlFor="google-public-id">配置 Google 桌面客户端 ID</label>
    <p id="google-id-help">仅填写你信任的桌面应用的公开客户端 ID。不要输入密码、客户端密钥或令牌。</p>
    <input id="google-public-id" autoComplete="off" autoCapitalize="none" spellCheck={false}
      aria-describedby="google-id-help" aria-invalid={!!id && !valid} disabled={controls.busy}
      value={id} maxLength={186} placeholder="… .apps.googleusercontent.com"
      onChange={event => setId(event.currentTarget.value)} />
    {id && !valid && <small role="status">请检查完整的桌面应用客户端 ID 格式。</small>}
    <button tabIndex={0} type="submit" className="primary" disabled={!valid || controls.busy}>核对并保存</button>
    <details>
      <summary>如何获取客户端 ID</summary>
      <p>在 Google Cloud 控制台为你的项目配置 OAuth 同意屏幕，创建类型为「桌面应用」的客户端。复制公开 ID 即可。处于测试阶段时，请先将登录用户加入测试名单。</p>
      <p>保存后可单独发起登录。只有通过 Google 验证后才显示身份，离线使用无需配置。</p>
    </details>
  </form>
}
