// Discovery metadata only. This module never starts a process or grants admission.
export const VENDOR_ACP_CANDIDATES = {
  'minimax-code': {
    label: 'MiniMax Code', version: '0.8.8', launcher: 'mcode', args: ['acp'], admitted: false,
  },
  'cursor-agent': {
    label: 'Cursor / Grok Build', version: '2026.12.15',
    launcher: 'dist-package/cursor-agent.cmd', args: ['acp'], admitted: false,
    registry: 'https://github.com/agentclientprotocol/registry/blob/main/cursor/agent.json',
  },
} as const
