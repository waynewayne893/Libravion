import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { provider } from './providers/driver'
import { productAgentIds, type ProductAgent } from './productAgents'

const guides = {
  codex: ['Codex', 'developers.openai.com', 'codex'],
  antigravity: ['Antigravity', 'antigravity.google', 'antigravity'],
  'deepseek-harness': ['DeepSeek Harness', 'www.deepseek.com', 'dsh'],
  'minimax-code': ['MiniMax Code', 'code.minimax.io', 'minimaxCode'],
  'grok-build': ['Grok Build', 'cursor.com', 'grokBuild'],
} as const

type Result = 'candidate' | 'multiple' | 'missing' | 'desktop' | 'unknown'
type Report = {
  offline?: boolean
  platform?: string
  package?: string
  tools?: { agents?: { id: string; cli: boolean; app: boolean; candidateCount?: number }[] }
}
export function installationState(id: ProductAgent, raw: unknown, mac: boolean): Result {
  if (!raw || typeof raw !== 'object') return 'unknown'
  const report = raw as Report
  if (report.offline !== false) return 'unknown'
  if (!mac) {
    if (report.platform !== 'windows') return 'unknown'
    const row = (raw as Record<string, { available?: boolean; ambiguous?: boolean }>)[guides[id][2]]
    if (row?.ambiguous === true) return 'multiple'
    return row?.available === true ? 'candidate' : row?.available === false ? 'missing' : 'unknown'
  }
  if (!Array.isArray(report.tools?.agents)) return 'unknown'
  const matches = report.tools.agents.filter(row => row?.id === id)
  const entry = matches[0]
  if (!entry || matches.length !== 1) return 'unknown'
  if (id === 'codex' && report.package === 'verified') return 'candidate'
  if (entry.candidateCount !== undefined && (!Number.isSafeInteger(entry.candidateCount) ||
      entry.candidateCount < 0 || (entry.candidateCount > 0) !== entry.cli)) return 'unknown'
  if (entry.candidateCount && entry.candidateCount > 1) return 'multiple'
  if (entry.cli === true) return 'candidate'
  if (entry.cli !== false) return 'unknown'
  return entry.app === true ? 'desktop' : entry.app === false ? 'missing' : 'unknown'
}

function instruction(id: ProductAgent, mac: boolean) {
  switch (id) {
    case 'codex': return mac
      ? '优先使用安装映像中已核验的 Codex 0.179.0 独立包。其他版本不能替代已授权程序。'
      : '安装官方 Codex 后点「重新检测安装」。首次连接时请核对程序位置和指纹。'
    case 'antigravity': return mac
      ? '在官方页面选择 Apple 芯片版 CLI。安装后核验 ~/.local/bin/agy，再单独授权运行。'
      : '按 Windows 指引安装 agy。命令行登录和应用主账户相互独立。'
    case 'deepseek-harness': return '安装官方桌面应用和内置命令行组件。只有账户目录与计费来源均确认后才可使用 V4.1 Flash。'
    case 'minimax-code': return mac
      ? '当前宿主核验 mcode 0.9.2 和指定 Node 24.24.0。无法核验时请保留现有安装，勿切换按量 API。'
      : '安装官方 mcode 命令行工具，使用独立订阅登录。连接后还需核对默认权限和计费。'
    case 'grok-build': return '只核对获准的 Cursor 兼容命令行版本。仅安装编辑器或新版统一工具不代表可以连接。'
  }
}

const messages: Record<Result, string> = {
  candidate: '已发现候选程序。请在下方账户卡核验版本和权限，再连接。',
  multiple: '存在多个候选程序，请按账户卡显示的官方位置核对。未自动替换已有绑定。',
  desktop: '仅发现桌面应用，请核对厂商是否另提供命令行组件。',
  missing: '未在支持的位置找到程序。请检查安装位置和版本后重试。',
  unknown: '当前无法确认安装状态，请稍后重试。',
}

type Props = {
  mac: boolean
  busy: boolean
  onDetected: () => Promise<void>
  onCodexInstallDetected?: ((signal: AbortSignal, candidate: boolean) => Promise<void>) | undefined
}

export function NativeInstallGuide({ mac, busy, onDetected, onCodexInstallDetected }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [id, setId] = useState<ProductAgent>('codex')
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const active = useRef<AbortController | null>(null)
  const latest = useRef({ onDetected, onCodexInstallDetected })
  useLayoutEffect(() => { latest.current = { onDetected, onCodexInstallDetected } })
  useEffect(() => () => active.current?.abort(), [])
  useLayoutEffect(() => {
    if (busy && active.current) stop('当前有其他操作，已暂停检测。')
  }, [busy])

  function stop(message: string) {
    active.current?.abort()
    active.current = null
    setRunning(false)
    setNotice(message)
  }

  async function start(open: boolean) {
    if (busy || active.current) return
    const request = new AbortController()
    const { signal } = request
    active.current = request
    // Match the account inventory deadline. A timed-out IPC may still
    // complete in the host. Never retry opening a browser automatically.
    const bounded = async <T,>(work: Promise<T>, message: string) => {
      const timer = setTimeout(() => {
        if (active.current === request && !signal.aborted) stop(message)
      }, 20_000)
      const clear = () => clearTimeout(timer)
      signal.addEventListener('abort', clear, { once: true })
      try { return await work } finally {
        clear()
        signal.removeEventListener('abort', clear)
      }
    }
    setRunning(true)
    setNotice(open ? '正在打开官方说明…' : '正在检查本机安装…')
    try {
      if (open && await bounded(provider.openInstallGuide(id),
        '打开说明超时。请先检查系统浏览器，返回后可单独重新检测安装。') !== true) throw new Error()
      if (signal.aborted) return
      // Check immediately when requested, or after the browser returns.
      // Only one inventory at a time. Cancellation invalidates late replies.
      const rounds = open ? 12 : 1
      for (let i = 1; i <= rounds; i++) {
        if (open) {
          setNotice('等待厂商安装，自动检测 ' + i + ' / ' + rounds + '。外部进度请在安装器查看。')
          await waitForReturn(signal)
        }
        if (signal.aborted) return
        const report = await bounded(invoke('desktop_environment'), '安装检测超时。请检查本机程序位置后重试。')
        if (signal.aborted) return
        const result = installationState(id, report, mac)
        const found = result === 'candidate' || result === 'multiple'
        if (!found && result !== 'unknown' && i < rounds) continue
        // Inventory and the Codex launch binding are separate reads. Keep
        // cancellation live until both finish, before refreshing ACP status.
        let notice = messages[result]
        const refresh = latest.current.onCodexInstallDetected
        if (!mac && id === 'codex' && result !== 'unknown' && refresh) {
          try {
            await bounded(refresh(signal, result === 'candidate'), '核对 Codex 程序超时。请重新检测安装。')
          } catch {
            if (result === 'candidate') notice = '未能核对 Codex 程序。请检查安装位置与版本后重新检测。'
          }
          if (signal.aborted) return
        }
        setNotice(notice)
        active.current = null
        setRunning(false)
        if (found) await latest.current.onDetected().catch(() => {})
        return
      }
    } catch (error) {
      if (!signal.aborted) setNotice(error === 'busy' ? '请等待安装、更新、登录或当前任务结束后重试。'
        : error === 'restricted' ? '当前模式已暂停本机接入。'
        : open ? '无法打开官方说明或完成检测。请检查系统浏览器，也可单独重新检测。' : messages.unknown)
    } finally {
      if (active.current === request) {
        active.current = null
        setRunning(false)
      }
    }
  }

  return <div className="mac-package-guide">
    <button tabIndex={0} type="button" className="control-link" aria-expanded={expanded}
      onClick={() => { stop(''); setExpanded(!expanded) }}>安装与修复本机 Agent</button>
    {expanded && <div>
      <select aria-label="安装哪个 Agent" value={id} disabled={running || busy}
        onChange={event => {
          const next = productAgentIds.find(agent => agent === event.target.value)
          if (next) { setId(next); setNotice('') }
        }}>
        {productAgentIds.map(agent => <option key={agent} value={agent}>{guides[agent][0]}</option>)}
      </select>
      <p className="agent-account-meta">{instruction(id, mac)}</p>
      <p className="agent-account-meta">将在系统浏览器打开 {guides[id][1]}。请自行核对下载来源、签名和许可。安装器可能修改系统或 PATH，需由你确认。Libravion 只检查程序位置。</p>
      <div className="agent-account-actions">
        <button tabIndex={0} type="button" className="control-chip" disabled={busy || running} onClick={() => void start(true)}>打开官方安装说明</button>
        <button tabIndex={0} type="button" className="control-link" disabled={busy || running} onClick={() => void start(false)}>重新检测安装</button>
        {running && <button tabIndex={0} type="button" className="control-link"
          onClick={() => stop('已停止检测。外部下载或安装请在厂商窗口取消。')}>停止检测</button>}
      </div>
      {notice && <p role="status" className="agent-account-notice">{notice}</p>}
    </div>}
  </div>
}

function waitForReturn(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer)
      window.removeEventListener('focus', finish)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, 10_000)
    window.addEventListener('focus', finish)
    signal.addEventListener('abort', finish)
  })
}
