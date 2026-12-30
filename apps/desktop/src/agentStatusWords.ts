// One vocabulary for the state of an Agent.
//
// The capability layer, the account centre, the quick-status dock and the
// quota centre each answer a different question about the same agent: the
// capability layer asks whether a message can be sent, the connection rows ask
// whether the runtime is up, the account centre asks what still has to be
// checked. The word for one fact must not change from one surface to the
// next, so the words live here and nowhere else.
//
// The table keeps the real differences between the providers. An agent whose
// handshake succeeded but whose account is not bound still reads differently
// from one that can actually take a message.

export const AGENT_STATUS_WORDS = {
  /** Connected, admitted and able to take a message right now. */
  chatReady: '可对话',
  /** The runtime is up. Whether it can chat is a separate fact. */
  connected: '已连接',
  /** Connected, but the account, the quota or the model is still unconfirmed. */
  connectedPending: '已连接 · 待核对',
  /** The handshake succeeded; nothing beyond it was proven. */
  handshakeOnly: '仅已握手',
  /** The handshake is in flight. */
  connecting: '正在连接',
  /** A local check is running. */
  checking: '正在核对',
  /** Nothing has been read yet, so nothing can be claimed. */
  pending: '待核对',
  /** The host reports the agent is not connected. */
  disconnected: '未连接',
  /** Authorized to connect, but not connected yet. */
  connectable: '可连接',
  /** A gate — install, safety or admission — keeps the agent closed. */
  unavailable: '暂不可用',
  /** Connected, but the account may not send yet. */
  sendingLimited: '发送受限',
  /** Connected, but the ordinary quota is exhausted. */
  quotaLimited: '额度受限',
  /** The local program has to be installed first. */
  needsInstall: '需要安装',
  /** The local program failed verification. */
  needsRepair: '需要修复',
  /** The vendor account has to be signed in. */
  needsLogin: '需要登录',
  /** Nothing was reported, so nothing can be claimed. */
  unknown: '未知',
} as const

export type AgentStatusWord = (typeof AGENT_STATUS_WORDS)[keyof typeof AGENT_STATUS_WORDS]

/** The words that mean "this agent is open". */
export const AGENT_STATUS_READY_WORDS: readonly string[] = [
  AGENT_STATUS_WORDS.chatReady,
  AGENT_STATUS_WORDS.connected,
  AGENT_STATUS_WORDS.connectable,
]

/** The words that mean "the agent is closed for now". */
export const AGENT_STATUS_BLOCKED_WORDS: readonly string[] = [
  AGENT_STATUS_WORDS.unavailable,
  AGENT_STATUS_WORDS.sendingLimited,
  AGENT_STATUS_WORDS.quotaLimited,
  AGENT_STATUS_WORDS.needsInstall,
  AGENT_STATUS_WORDS.needsRepair,
  AGENT_STATUS_WORDS.needsLogin,
]

export function isReadyStatusWord(word: string): boolean {
  return AGENT_STATUS_READY_WORDS.includes(word)
}
