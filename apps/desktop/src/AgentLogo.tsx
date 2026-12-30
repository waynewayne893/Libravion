import codex from '@lobehub/icons-static-svg/icons/codex-color.svg'
import agy from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import dsh from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import minimax from '@lobehub/icons-static-svg/icons/minimax-color.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
import type { AgentId } from './agentCapability'

const logos = {
  codex,
  antigravity: agy,
  'deepseek-harness': dsh,
  'minimax-code': minimax,
  'grok-build': grok,
}
export function AgentLogo({ id }: { id: AgentId }) {
  return <img className="agent-logo" src={logos[id]} width="18" height="18" alt="" aria-hidden="true" />
}
