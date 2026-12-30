import type { PreviewAgent, PreviewAgentState } from './nativePreviewModel'

// Product identities are for presentation and new requests. Persisted host,
// session, credential and account keys are independent and must stay intact.
export const productAgentIds = ['codex', 'deepseek-harness', 'antigravity', 'minimax-code', 'grok-build'] as const
export type ProductAgent = typeof productAgentIds[number]
export type AcpProduct = Exclude<ProductAgent, 'codex'>
export const productByHost = {
  dsh: 'deepseek-harness', antigravity: 'antigravity', 'minimax-code': 'minimax-code', 'cursor-agent': 'grok-build',
} as const satisfies Record<PreviewAgent, AcpProduct>

export function isLegacyGrok(id: unknown): id is 'cursor' | 'cursor-agent' {
  return id === 'cursor' || id === 'cursor-agent'
}

// A historical label is enough to render a record, never to authorize an action.
export function productForDisplay(id: string): string {
  return isLegacyGrok(id) ? 'grok-build' : id === 'dsh' ? 'deepseek-harness' : id
}

// The native host rechecks the opted-in CLI before each handshake. Discovery,
// a second binary on PATH and an old login are all insufficient.
export function grokRuntimeVerified(state?: PreviewAgentState): boolean {
  return state?.safeToStart === true && state.install?.available === true &&
    state.install.verifiedProduct === 'cursor-agent' &&
    (state.install.cliKind == null || state.install.cliKind === 'cursor-agent')
}
