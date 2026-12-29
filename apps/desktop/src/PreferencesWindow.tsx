import { invoke } from '@tauri-apps/api/core'
import { rememberSendKey, useSendKey } from './sendKey'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CircleUserRound, Cpu, Gauge, Keyboard, Package, Palette, Settings2, ShieldCheck } from 'lucide-react'
import { AppearanceControl, useAppearance, type Appearance } from './appearance'

const pages = [
  ['general', '通用', Settings2],
  ['accounts', '账户与连接', CircleUserRound],
  ['privacy', '隐私与权限', ShieldCheck],
  ['keyboard', '快捷键', Keyboard],
] as const
type Page = typeof pages[number][0]
const themes = { light: 'themeLight', dark: 'themeDark', system: 'themeSystem' } as const
type Destination = 'sendWithCommand' | 'sendWithEnter' | 'startupStatus' | 'disableStartup' |
  'readTheme' | 'quota' | 'agents' | 'resources' | 'identity' | 'updates' | 'diagnostics' | 'close' | typeof themes[Appearance]

// Never mount the desktop host in this window. All runtime actions stay on
// the original workspace, with its live interlocks and exactly one session.
export function PreferencesWindow() {
  const theme = useAppearance()
  const [page, setPage] = useState<Page>('general')
  const [error, setError] = useState(false)
  const [startup, setStartup] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const statusRequest = useRef(0)
  const sendKey = useSendKey()
  const commandOnly = sendKey === 'modifier'
  async function navigate(destination: Destination) {
    const snapshot = ['readTheme', 'startupStatus', 'disableStartup'].includes(destination)
    const revision = snapshot ? ++statusRequest.current : 0
    if (destination !== 'startupStatus') setError(false)
    try {
      const result = await invoke<unknown>('preferences_action', { destination })
      if (snapshot && revision === statusRequest.current) setStartup(typeof result === 'boolean' ? result : null)
      if (destination === 'sendWithCommand' || destination === 'sendWithEnter')
        rememberSendKey(destination === 'sendWithCommand' ? 'modifier' : 'enter')
    } catch {
      if (!snapshot || revision === statusRequest.current) {
        if (snapshot) setStartup(null)
        setError(true)
      }
    }
  }
  async function save(action: 'sendWithCommand' | 'sendWithEnter' | 'disableStartup') {
    if (saving) return
    setSaving(true)
    try { await navigate(action) } finally { setSaving(false) }
  }
  useEffect(() => {
    void navigate('readTheme')
    const refresh = () => void navigate('startupStatus')
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !event.defaultPrevented) {
        event.preventDefault()
        void navigate('close')
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  function route(destination: Destination, title: string, description: string) {
    return <button tabIndex={0} type="button" className="preferences-link" onClick={() => void navigate(destination)}>
      <span><strong>{title}</strong><small>{description}</small></span><ArrowUpRight size={16} aria-hidden="true" />
    </button>
  }
  return <div className="mac-preferences">
    <nav aria-label="设置分区">{pages.map(([id, title, Icon]) =>
      <button tabIndex={0} key={id} type="button" aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>
        <Icon size={16} aria-hidden="true" />{title}
      </button>)}
    </nav>
    <main key={page} aria-label="设置">
      <h1>{pages.find(([id]) => id === page)?.[1]}</h1>
      {error && <p role="alert">未能与工作台同步。请确认主窗口仍然打开后重试。</p>}
      {page === 'general' && <>
        <h2><Palette size={15}/>外观</h2>
        <AppearanceControl mode={theme.mode} onChange={next => {
          theme.select(next)
          void navigate(themes[next])
        }} />
        <p>跟随系统时，工作台会随 macOS 自动切换浅色与深色。</p>
        <h2><Package size={15}/>工作台</h2>
        <section>
          {route('updates', '检查更新', '核对当前版本和受信更新通道')}
          {route('resources', '本机资源', '查看本机发现的工具、技能和 MCP 配置')}
        </section>
      </>}
      {page === 'accounts' && <>
        {startup !== null && <>
          <h2><Cpu size={15}/>启动时</h2>
          <section><div className="preferences-startup">
            <span><strong>自动连接 Codex · {startup ? '已开启' : '已关闭'}</strong>
              <small>{startup ? '关闭后不影响当前会话。' : '可在连接时确认下次自动连接。'}</small></span>
            {startup && <button tabIndex={0} type="button" disabled={saving} onClick={() => void save('disableStartup')}>关闭自动连接…</button>}
          </div></section>
        </>}
        <h2><Cpu size={15}/>选择连接</h2>
        <section>
          {route('agents', 'Agent 与账户', '管理本机安装、登录与连接')}
          {route('identity', 'Libravion 主账户', '可选的 Google 身份，离线使用无需登录')}
        </section>
        <h2><Gauge size={15}/>用量</h2>
        <section>{route('quota', '额度中心', '核对已连接的账号、额度窗口与重置时间')}</section>
      </>}
      {page === 'privacy' && <>
        <h2><ShieldCheck size={15}/>本机工作区</h2>
        <p>项目、会话与确认过的上下文保存在本机。发送前可以核对项目和选中的内容。</p>
        <p>关联文件夹不会自动授予文件读写或终端权限。只有在确认后，应用才会使用指定的 Agent 连接。</p>
        <p>退出前请先在活动面板检查运行中的任务与结果未知的请求。</p>
        <details><summary>故障排查</summary><section>{route('diagnostics', '开发者诊断', '查看本机能力与故障详情')}</section></details>
      </>}
      {page === 'keyboard' && <>
        <h2><Keyboard size={15}/>发送消息</h2>
        <div className="appearance-options" role="group" aria-label="发送快捷键">
          <button tabIndex={0} type="button" disabled={saving} aria-pressed={!commandOnly} onClick={() => void save('sendWithEnter')}>Enter 或 ⌘Enter</button>
          <button tabIndex={0} type="button" disabled={saving} aria-pressed={commandOnly} onClick={() => void save('sendWithCommand')}>仅 ⌘Enter</button>
        </div>
        <p>{commandOnly ? '按 Enter 换行，适合长消息。' : '按 ⇧Enter 换行。'} 中文选字时不会发送。</p>
        <section className="preferences-shortcuts">
        {([['新建会话', '⌘N'], ['搜索会话', '⌘K'], ['设置', '⌘,'], ['发送', commandOnly ? '⌘Enter' : 'Enter 或 ⌘Enter'], ['换行', commandOnly ? 'Enter 或 ⇧Enter' : '⇧Enter'],
          ['关闭弹层', 'Esc'], ['关闭窗口', '⌘W'], ['退出 Libravion', '⌘Q']] as const).map(([name, keys]) =>
          <div key={name}><span>{name}</span><kbd>{keys}</kbd></div>)}
        </section>
      </>}
    </main>
  </div>
}
