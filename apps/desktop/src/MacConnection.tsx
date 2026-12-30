import { useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { MacInspection } from './MacEnvironment'

export function canRequestChat(report: MacInspection['report'], installedAdapter: boolean) {
  return !!report && report.offline === false && report.personal === true && report.permitted === true &&
    typeof report.enabled === 'boolean' && typeof report.approved === 'boolean' &&
    report.package === 'verified' && installedAdapter === false && !(report.enabled && !report.approved)
}

// AppKit owns the cancel-first dialog. Only the current host may consume a
// positive answer, once. A connection never submits a draft or starts OAuth.
export function useMacActivation(
  local: MacInspection,
  installedAdapter: boolean,
  blocker: string,
  connect: () => Promise<boolean>,
) {
  const ready = !blocker
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const inFlight = useRef(false)
  const current = useRef<typeof connect | null>(null)
  const available = canRequestChat(local.report, installedAdapter)
  const revision = useRef(0)
  useLayoutEffect(() => {
    current.current = available && ready ? connect : null
    return () => { current.current = null }
  })
  useLayoutEffect(() => {
    revision.current++
    return () => { revision.current++ }
  }, [ready, available, local.report])
  async function enable() {
    if (inFlight.current || current.current !== connect) return
    const request = revision.current
    inFlight.current = true
    setPending(true)
    setUnconfirmed(false)
    setNotice('')
    try {
      const result = await invoke<unknown>('request_mac_chat')
      if (result === false) {
        setNotice('已取消，本次没有发起连接。')
        return
      }
      if (result !== true || request !== revision.current || !current.current) {
        setUnconfirmed(true)
        setNotice('尚未确认当前连接条件。请重新检查。')
        return
      }
      if (!await current.current()) setNotice('尚未确认连接，请核对 Codex 状态。')
    } catch (error) {
      setUnconfirmed(!['busy', 'package', 'restricted', 'profile'].includes(String(error)))
      setNotice(error === 'busy' ? '仍有任务或连接正在处理，请稍后再试。'
        : error === 'package' ? '独立包未通过复核，请检查安装。'
        : error === 'restricted' ? '本次启动不允许启用连接，请核对本机限制。'
        : error === 'profile' ? '工作区权限或标识异常，无法安全保存偏好。'
        : '未能确认连接结果。请重新检查，不会自动重试。')
    } finally {
      inFlight.current = false
      setPending(false)
      local.refresh()
    }
  }
  return { available, pending, unconfirmed, disabled: !ready || pending, blocker, notice, enable }
}

export type MacActivation = ReturnType<typeof useMacActivation>

export function MacConnectionPrompt({ local, activation, reason }: {
  local: MacInspection
  activation: MacActivation
  reason: string | null
}) {
  const { report } = local
  if (report?.offline || (report && !report.personal)) return null
  const message = activation.pending ? '请在系统对话框中确认。确认后会尝试连接 Codex。'
    : report === undefined ? '正在检查这台 Mac 上的 Codex…'
    : report === null ? '未能核对本机环境，请在设置中重新检查。'
    : !report.permitted ? '本次运行限制了 Codex 连接，仍可浏览本地项目与历史。'
    : report.package === 'missing' && report.standalone ? '发现本机 Codex 目录。请在「Agent 与账户」中核验并复用已有 CLI。'
    : report.package === 'missing' ? '请选择已有的 Codex 0.179.0 独立版，或查看安装指引。'
    : report.package === 'rejected' ? 'Codex 独立包校验失败，已阻止连接。'
    : activation.available ? activation.blocker || '已核验 Codex 0.179.0。连接后可单独登录。'
    : reason
  if (!message) return null
  return (
    <div className="mac-connection-prompt">
      <p role="status">{message}</p>
      <button tabIndex={0} type="button" className={activation.available && !activation.disabled ? 'primary' : 'control-link'}
        disabled={activation.pending}
        onClick={() => {
          window.dispatchEvent(new Event('libravion:open-agent-settings'))
          if (activation.available && !activation.disabled) void activation.enable()
        }}>
        {activation.available && !activation.disabled ? '连接 Codex' : '查看连接选项'}
      </button>
    </div>
  )
}
