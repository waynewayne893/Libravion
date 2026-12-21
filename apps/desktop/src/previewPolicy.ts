import type { PreviewSession, PreviewSnapshot } from './nativePreviewModel.ts'

// The policy that decides whether a local host turn may start.
//
// Every input is a fact reported by the host. The policy never guesses: a
// turn only runs when the agent is connected, a request identity exists, the
// session is open and not locked, and the model and the thinking strength
// could be applied. A refused turn sends nothing, and the reason is a fixed
// user copy that stays free of engineering identifiers.

/** The fixed user copy for a blocked host operation. */
export const PREVIEW_BLOCK_COPY = {
  requestChanged: '会话状态已更新，消息未发出。请核对后再发送。',
  modelUnsupported: '此会话不支持所选模型，已停止发送。',
  effortUnsupported: '当前模型不支持所选思考强度，已停止发送。',
  noCatalog: '该会话尚未取得模型目录，无法应用所选模型或思考强度，已停止发送。',
  modelFailed: '所选模型未能应用，已停止发送。',
  effortFailed: '所选思考强度未能应用，已停止发送。',
} as const

export type PreviewCatalogFacts = {
  modelConfigId: string | null
  effortConfigId: string | null
  currentModel: string | null
  currentEffort: string | null
}

/**
 * True when the chosen model or the chosen thinking strength is not the one
 * the session currently carries, so the host has to apply it first.
 */
export function previewSelectionRequired(
  catalog: PreviewCatalogFacts | null,
  model: string,
  effort: string,
): boolean {
  if (!catalog) return Boolean(model || effort)
  if (model && (!catalog.modelConfigId || catalog.currentModel !== model)) return true
  if (effort && (!catalog.effortConfigId || catalog.currentEffort !== effort)) return true
  return false
}

export type PreviewTurnFacts = {
  /** The product name of the agent, used in the fixed user copy. */
  agentName: string
  connected: boolean
  hasRequest: boolean
  sessionOpen: boolean
  sessionLocked: boolean
  /** The session reports a model and thinking strength catalog. */
  hasCatalog: boolean
  /** The chosen model or thinking strength still has to be applied. */
  selectionRequired: boolean
}

export type PreviewTurnDecision = { ok: true } | { ok: false; reason: string }

/**
 * Decides whether the turn may start. The order matters: the cheapest and
 * most fundamental facts are checked first, so the reason the user sees is
 * the one that actually blocks the turn.
 */
export function decidePreviewTurn(facts: PreviewTurnFacts): PreviewTurnDecision {
  if (!facts.connected) {
    return { ok: false, reason: facts.agentName + ' 尚未连接本地运行时，请稍候重试。' }
  }
  if (!facts.hasRequest) {
    return { ok: false, reason: '当前没有可用的请求标识，请重新连接 ' + facts.agentName + '。' }
  }
  if (facts.sessionLocked) {
    return { ok: false, reason: '该会话存在尚未确认的轮次，需先只读核对结果（不会重发）。' }
  }
  if (!facts.sessionOpen) {
    return { ok: false, reason: '该会话尚未打开，请先恢复原会话或新建会话。' }
  }
  if (facts.selectionRequired && !facts.hasCatalog) {
    return { ok: false, reason: PREVIEW_BLOCK_COPY.noCatalog }
  }
  return { ok: true }
}

export type PreviewExpectedSelection = { model: string; effort: string | null }
export async function preparePreviewSelection(initial: PreviewSnapshot, target: PreviewSession, model: string, effort: string | null, select: (key: string, value: string) => Promise<PreviewSnapshot | null>): Promise<{ ok: true; snapshot: PreviewSnapshot; selection: PreviewExpectedSelection } | { ok: false; reason: string }> {
  let snapshot = initial
  const current = () => {
    const state = snapshot.agents[target.agent]
    if (!state?.connected || state.blocked || !target.nativeSessionId) return undefined
    return snapshot.sessions.find(item => item.agent === target.agent && item.id === target.id &&
      item.nativeSessionId === target.nativeSessionId && item.open && !item.locked && !item.configRecheckNeeded)?.config
  }
  const fail = (reason: string) => ({ ok: false as const, reason })
  let cfg = current()
  if (!cfg) return fail(PREVIEW_BLOCK_COPY.noCatalog)
  if (model) {
    if (!cfg.modelConfigId || !cfg.models.some(item => item.value === model)) return fail(PREVIEW_BLOCK_COPY.modelUnsupported)
    if (cfg.currentModel !== model) {
      const updated = await select(cfg.modelConfigId, model)
      if (!updated) return fail(PREVIEW_BLOCK_COPY.modelFailed)
      snapshot = updated
      cfg = current()
      if (!cfg || cfg.currentModel !== model) return fail(PREVIEW_BLOCK_COPY.modelFailed)
    }
  }
  // null means model-only change. DSH may explicitly advertise '' as
  // Provider Default. Never synthesize this option on a different provider.
  if (effort !== null && (effort !== '' || (target.agent === 'dsh' && cfg.efforts.some(item => item.value === '')))) {
    if (!cfg.effortConfigId || !cfg.efforts.some(item => item.value === effort)) return fail(PREVIEW_BLOCK_COPY.effortUnsupported)
    if (cfg.currentEffort !== effort) {
      const updated = await select(cfg.effortConfigId, effort)
      if (!updated) return fail(PREVIEW_BLOCK_COPY.effortFailed)
      snapshot = updated
      cfg = current()
      if (!cfg || cfg.currentEffort !== effort) return fail(PREVIEW_BLOCK_COPY.effortFailed)
    }
  }
  if (!cfg.currentModel || (model && cfg.currentModel !== model)) return fail(PREVIEW_BLOCK_COPY.modelFailed)
  return { ok: true, snapshot, selection: { model: cfg.currentModel, effort: cfg.currentEffort } }
}
