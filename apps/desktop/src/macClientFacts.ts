import type { AccountAgentId } from './agentAccountModel'
import type { AccountHost, describeConnection } from './accountConnection'
import { currentPreviewRuntime, type PreviewAgent, type PreviewAgentState } from './nativePreviewModel.ts'
import { grokRuntimeVerified } from './productAgents.ts'
import { AGENT_STATUS_WORDS as STATUS } from './agentStatusWords.ts'

export type ProjectHistory = {
  id: number
  codex?: readonly { projectId: number | null; archived: boolean; needsReview: boolean; lifecycleBlocked: boolean }[]
}

export function previewKeyFor(agent: AccountAgentId): PreviewAgent | null {
  if (agent === 'deepseek-harness') return 'dsh'
  if (agent === 'grok-build') return 'cursor-agent'
  if (agent === 'antigravity' || agent === 'minimax-code') return agent
  return null
}

function pinnedVersion(id: AccountAgentId, state: PreviewAgentState | undefined) {
  if (!state?.safeToStart || !state.install?.available) return ''
  if (id === 'grok-build' && !grokRuntimeVerified(state)) return ''
  const isolation = state.install.isolation as { verifiedCliVersion?: unknown } | undefined
  const version = id === 'antigravity' ? isolation?.verifiedCliVersion : state.install.verifiedCliVersion
  // Never substitute the app bundle version or peer-reported release.
  return typeof version === 'string' && /^\d{1,4}\.\d{1,3}\.\d{1,3}(?:-[a-f0-9]{7})?$/.test(version)
    ? version : ''
}

function localHistory(project: ProjectHistory | undefined, agent: PreviewAgent | null,
  host: AccountHost, live: PreviewAgentState | null, canResume: boolean) {
  if (!project) return '请先打开项目'
  if (!agent) {
    const local = project.codex?.filter(item => item.projectId === project.id && !item.archived)
    if (!local) return '本地记录待核对'
    const pending = local.filter(item => item.needsReview || item.lifecycleBlocked).length
    return !local.length ? '暂无本地会话' : pending ? `${local.length} 条本地会话，${pending} 条待核对`
      : `${local.length} 条本地会话，临时线程结束后需新建`
  }
  const snapshot = host.previewSnapshot
  if (snapshot?.storeError || !Array.isArray(snapshot?.sessions)) return '本地记录待核对'
  const local = snapshot.sessions.filter(s => s.agent === agent && s.projectId === project.id && !s.archived)
  if (!local.length) return '暂无本地会话'
  const settled = local.filter(s => !s.locked && !s.configRecheckNeeded && !s.lifecycleBlocked &&
    Array.isArray(s.history) && s.history.every(turn => turn.state === 'completed' || turn.state === 'notSent'))
  const pending = local.length - settled.length
  const parts = [`${local.length} 条本地会话`]
  if (pending) parts.push(`${pending} 条待核对`)
  if (canResume && live?.hello?.sessionList && (live.hello.sessionResume || live.hello.loadSession)) {
    const listed = settled.filter(s => s.present && !s.open && s.nativeSessionId?.trim() &&
      (agent !== 'minimax-code' || s.model?.trim())).length
    if (listed) parts.push(`${listed} 条可申请恢复`)
  }
  return parts.join('，')
}

// Descriptive facts for the settings page only. The host rechecks every
// operation. A project contributes counts, never names, paths, messages or IDs.
export function macClientFacts(id: AccountAgentId, status: ReturnType<typeof describeConnection>,
  host: AccountHost & { projectHistory?: ProjectHistory | undefined }, codexEnabled: boolean,
  installation: string) {
  if (host.noProviderMode !== false || host.previewSnapshot?.noProviderMode) return []
  const project = host.projectHistory?.id === host.activeProjectId && Number.isSafeInteger(host.activeProjectId) &&
    (host.activeProjectId ?? 0) > 0 ? host.projectHistory : undefined
  const agent = previewKeyFor(id)
  const state = agent ? host.previewSnapshot?.agents?.[agent] : undefined
  const live = agent ? currentPreviewRuntime(host.previewSnapshot, agent) : null
  const permitted = !agent ? codexEnabled : state?.safeToStart === true && state.install?.available === true &&
    (!state.macLifecycle || state.macLifecycle.authorized) &&
    (id !== 'grok-build' || grokRuntimeVerified(state))
  const connected = permitted && (!agent ? host.codexRuntime?.connected === true : Boolean(live))
  const version = permitted ? pinnedVersion(id, state) : ''
  const personal = id === 'codex' || id === 'antigravity'
  const account = connected && (live?.authState === 'needsLogin' || live?.loginAtConnect === false) ? '未登录'
    : connected && personal ? status.authorization : '待核对'
  const isolation = state?.install?.isolation as { quotaAllowed?: boolean } | undefined
  const canSubmit = connected && account === '已授权' && status.run === '可运行' &&
    !state?.sendBlockedReason && (id === 'codex' || (id === 'antigravity' &&
      isolation?.quotaAllowed === true && Boolean(live?.runtime?.trim())))
  const chat = !personal || state?.sendBlockedReason ? '订阅未核实，发送受限'
    : !connected ? '需先连接' : status.run === '忙碌' ? '有任务待核对'
    : !canSubmit ? '请核对账户、模型与额度'
    : id === 'antigravity' ? '发送时核对模型分组额度' : '发送前检查通过'
  const handoff = !project ? '请先打开项目' : canSubmit ? '新会话中预览并确认' : '暂不能接收'
  return [
    ['安装与核验', version ? `已核验 CLI ${version}` : installation],
    ['本机运行', permitted ? '已许可' : '未确认许可'],
    ['厂商账户', connected && live?.loginAtConnect === true && account === '待核对' && id !== 'grok-build'
      ? '连接时已登录 · 订阅待核对' : account],
    ['连接', connected ? personal ? STATUS.connected : STATUS.handshakeOnly
      : state?.connecting ? STATUS.connecting : STATUS.pending],
    ['对话', chat],
    ['当前项目', localHistory(project, agent, host, live, canSubmit && !host.previewBusy)],
    ['人工交接', handoff],
  ] as const
}
