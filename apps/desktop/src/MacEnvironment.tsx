import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ACCOUNT_AGENT_FACTS, type AccountAgentId } from './agentAccountModel'

type Installation = {
  id: AccountAgentId
  app: boolean
  version: string | null
  cli: boolean
  cliVersion?: string | null
  candidateCount?: number
  embedded: boolean
}
type LocalTools = {
  agents: Installation[]
  git: boolean
  gh: boolean
  node: boolean
  nvmVersion: string | null
  npm: boolean
  python: boolean
  rust: boolean
  localSkills: number | null
  sharedSkills: number | null
  mcpConfig: boolean
  systemProxy: boolean | null
}
type Inspection = {
  offline: boolean
  personal: boolean
  package?: 'missing' | 'verified' | 'rejected'
  installerBound?: boolean
  selected?: boolean
  antigravity?: 'unbound' | 'bound' | 'changed' | 'unavailable'
  standalone?: boolean
  agyCandidate?: boolean
  agyVerifiedVersion?: string | null
  permitted?: boolean
  enabled?: boolean
  approved?: boolean
  tools?: LocalTools | null
}

function numericVersion(value: unknown) {
  return typeof value === 'string' && value.length <= 40 && /^\d+(?:\.\d+){1,3}$/.test(value)
}

function validReport(value: Inspection) {
  if (value?.offline === true) return true
  const tools = value?.tools
  const ids = new Set(ACCOUNT_AGENT_FACTS.map(item => item.id))
  return value?.offline === false && typeof value.personal === 'boolean' &&
    (value.antigravity === undefined || ['unbound', 'bound', 'changed', 'unavailable'].includes(value.antigravity)) &&
    (value.agyVerifiedVersion == null || numericVersion(value.agyVerifiedVersion)) &&
    [value.installerBound, value.selected, value.standalone, value.agyCandidate].every(flag => flag === undefined || typeof flag === 'boolean') &&
    typeof value.permitted === 'boolean' && typeof value.enabled === 'boolean' && typeof value.approved === 'boolean' &&
    ['missing', 'verified', 'rejected'].includes(value.package ?? '') &&
    !!tools && Array.isArray(tools.agents) && tools.agents.length === ids.size &&
    tools.agents.every(item => item && ids.delete(item.id) &&
      [item.app, item.cli, item.embedded].every(b => typeof b === 'boolean') &&
      (item.version === null || (item.app && numericVersion(item.version))) &&
      (item.candidateCount === undefined || (Number.isSafeInteger(item.candidateCount) &&
        item.candidateCount >= 0 && (item.candidateCount > 0) === item.cli)) &&
      (item.cliVersion == null || (item.cli && numericVersion(item.cliVersion))) &&
      (!item.embedded || item.id === 'codex')) &&
    (value.antigravity !== 'bound' || (value.personal && tools.agents.some(item => item.id === 'antigravity' && item.cli))) &&
    [tools.gh, tools.git, tools.node, tools.npm, tools.python, tools.rust, tools.mcpConfig]
      .every(b => typeof b === 'boolean') &&
    (tools.systemProxy === null || typeof tools.systemProxy === 'boolean') &&
    [tools.localSkills, tools.sharedSkills].every(n => n === null || (Number.isSafeInteger(n) && n >= 0)) &&
    (tools.nvmVersion === null || numericVersion(tools.nvmVersion))
}

export function useMacEnvironment(mac: boolean, offline: boolean) {
  const [report, setReport] = useState<Inspection | null>()
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => {
    setReport(undefined)
    setRevision(n => n + 1)
  }, [])
  useEffect(() => {
    if (!mac || offline) return
    window.addEventListener('libravion:mac-preference', refresh)
    return () => window.removeEventListener('libravion:mac-preference', refresh)
  }, [mac, offline, refresh])
  useEffect(() => {
    setReport(undefined)
    if (!mac || offline) return
    let current = true
    const timer = setTimeout(() => {
      current = false
      setReport(null)
    }, 20_000)
    invoke<Inspection>('desktop_environment').then(value => {
      if (current) setReport(validReport(value) ? value : null)
    }).catch(() => { if (current) setReport(null) }).finally(() => clearTimeout(timer))
    return () => { current = false; clearTimeout(timer) }
  }, [mac, offline, revision])
  return { report: mac && !offline ? report : undefined, refresh }
}

export function installationLabel(report: Inspection | null | undefined, id: AccountAgentId) {
  if (!report || report.offline) return '未核对'
  if (id === 'codex' && report.package === 'verified') return report.selected ? '已绑定独立版 0.179.0' : '独立版 0.179.0'
  if (id === 'codex' && report.package === 'rejected') return '校验未通过'
  if (id === 'codex' && report.package === 'missing' && report.standalone) return '发现独立版目录，待核验'
  if (id === 'antigravity' && report.personal) {
    if (report.antigravity === 'bound' && report.tools?.agents.some(a => a.id === id && a.cli)) return '已绑定 CLI'
    if (report.antigravity === 'changed') return '需重新核验'
  }
  const item = report.tools?.agents.find(a => a.id === id)
  if (!item) return '未知'
  if (item.candidateCount && item.candidateCount > 1) return '发现多个命令行程序，请核对要使用的版本'
  if (item.embedded && !item.cli) return '仅发现内嵌工具'
  if (item.cli && item.cliVersion) return `发现 CLI ${item.cliVersion}`
  if (item.app && item.cli) return '应用与 CLI'
  if (item.app) return item.version ? `应用 ${item.version}` : '已发现应用'
  return item.cli ? '已发现 CLI' : '常用位置未发现'
}

export type MacInspection = ReturnType<typeof useMacEnvironment>

export async function revealCodexInstaller() {
  try {
    if (await invoke<unknown>('reveal_codex_installer') === true) {
      return '已在 Finder 中选中安装包。请核对来源并自行确认安装，完成后点「重新检查」。'
    }
  } catch (error) {
    if (error === 'busy') return '请等待当前任务结束后再定位安装包。'
  }
  return '无法核验随附的安装包。请先打开本版本的 Libravion 安装映像，再试一次。'
}

// Native AppKit supplies the choice. The renderer never handles a filesystem
// path, receives executable contents, or substitutes its own launch target.
export async function chooseMacCli(id: AccountAgentId, automatic = false) {
  try {
    const result = await invoke<unknown>('choose_local_cli', automatic ? { agent: id, automatic: true } : { agent: id })
    switch (result) {
      case 'notFound': return { checked: true, message: '常用官方安装位置未找到可核验的程序。请重新检查或手动选择。' }
      case 'cancelled': return { checked: false, message: '已取消选择。' }
      case 'wrongName': return { checked: false, message: '文件名与此 Agent 的命令行工具不符，请检查选择。' }
      case 'unsafe': return { checked: false, message: '文件类型、路径或权限不符合要求。请选择原始可执行文件。' }
      case 'arm64':
        if (id !== 'codex') return { checked: false, message: '本机 ARM64 程序。未核验发布者或接口，不会运行。' }
        break
      case 'unverified': return { checked: false, message: id === 'antigravity'
        ? '请选择官方安装位置 ~/.local/bin/agy 中的原始程序。'
        : id === 'codex'
        ? '请选择官方独立版目录内的 bin/codex，或安装随附的 0.179.0 版本。'
        : '已找到候选文件。当前无法核验此版本和来源，未启用连接。' }
      case 'rejected': return id === 'antigravity'
        ? { checked: true, message: '无法核验官方 ARM64 程序的签名、版本或文件权限，未保存选择。' }
        : { checked: id === 'codex', message: '安装校验失败。请使用随附的独立包修复后重新检查。' }
      case 'antigravityBound':
        if (id === 'antigravity') return { checked: true, bound: true, message: '已核验并保存 Antigravity CLI。尚未登录或连接。' }
        break
      case 'verified':
        if (id === 'codex') return { checked: true, bound: true, message: '已保存并核验 Codex 0.179.0。请确认连接设置。' }
    }
  } catch (error) {
    if (error === 'busy') return { checked: false, message: '请等待当前任务结束后再选择文件。' }
    if (error === 'restricted') return { checked: false, message: '本次运行暂停本机检查。' }
  }
  return { checked: false, message: '无法核实所选文件，请重新选择。' }
}

export function MacEnvironment({ report, refresh, activation, busy }: MacInspection & {
  activation?: import('./MacConnection').MacActivation | undefined
  busy?: boolean
}) {
  const tools = report?.offline ? null : report?.tools
  const supported = tools && [
    tools.git && 'Git', tools.gh && 'GitHub CLI', tools.node && (tools.nvmVersion ? `Node.js ${tools.nvmVersion}` : 'Node.js'),
    tools.npm && 'npm', tools.python && 'Python', tools.rust && 'Rust',
  ].filter(Boolean)
  return (
    <div className="mac-environment">
      <div className="agent-account-toolbar">
        <button tabIndex={0} type="button" className="control-chip" onClick={refresh}
          disabled={report === undefined || activation?.pending || busy}>
          {report === undefined ? '正在检查…' : '重新检查'}
        </button>
        <button tabIndex={0} type="button" className="control-link" onClick={() => window.dispatchEvent(new Event('libravion:open-quota'))}>
          额度中心
        </button>
        <button tabIndex={0} type="button" className="control-link" onClick={() => window.dispatchEvent(new Event('libravion:open-resources'))}>
          本地资源库
        </button>
      </div>
      {report === null && <p role="status">本机状态读取失败，请重新检查。</p>}
      {report?.offline && <p role="status">离线模式下不检查本机工具。</p>}
      {tools && (
        <details>
          <summary>这台 Mac 的开发工具与扩展</summary>
          <p>{supported?.length ? supported.join(' · ') : '常用位置暂未发现开发工具。'}</p>
          {tools.agents.filter(item => item.cli || item.app || item.embedded).map(item => (
            <p key={item.id}>{ACCOUNT_AGENT_FACTS.find(entry => entry.id === item.id)?.displayName} · {[
              item.app && (item.version ? `应用 ${item.version}` : '应用版本未知'),
              item.cli && (item.id === 'antigravity' && report?.antigravity === 'bound'
                ? '已绑定 CLI' : item.cliVersion ? `CLI ${item.cliVersion}（Homebrew 目录）` : 'CLI 版本未核验'),
              item.embedded && '内嵌工具',
            ].filter(Boolean).join(' · ')}</p>
          ))}
          <p>本地 Skill {tools.localSkills ?? '未确认'} · 共享 Skill {tools.sharedSkills ?? '未确认'}。
            {tools.mcpConfig ? '检测到 MCP 配置文件，未载入。' : '常用位置未发现可核验的 MCP 配置文件。'}</p>
          <p>系统网页代理{tools.systemProxy === null ? '未确认' : tools.systemProxy ? '已配置' : '未启用'}。
            独立连接不会继承终端代理变量。</p>
        </details>
      )}
    </div>
  )
}
