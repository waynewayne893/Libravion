// The items of the command center.
//
// The command center is a reading of the collaboration, not a control room:
// it sorts the instances by what needs a human first and it never approves,
// dispatches or stops anything.

import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { roleNames } from '../workflow/contract.ts'
import type { PlanetStatus, Space } from './model.ts'

export type CommandCenterItem = {
  planetId: string
  spaceId: string
  spaceName: string
  name: string
  agentLabel: string
  roleLabel: string | null
  status: PlanetStatus
  sessionId: string | null
  nodeId: string | null
  // A state the human has to look at: a confirmation, a failure, or a state
  // the host never reported.
  needsHuman: boolean
}

export type CommandCenterGroups = {
  attention: CommandCenterItem[]
  active: CommandCenterItem[]
  waiting: CommandCenterItem[]
  settled: CommandCenterItem[]
  idle: CommandCenterItem[]
}

// The order the states are read in: what needs the human first, then what
// runs, then what waits, then what is done, then what is not connected.
const statusRank: Record<PlanetStatus, number> = {
  awaiting: 0,
  failed: 1,
  unknown: 2,
  running: 3,
  waiting: 4,
  stopped: 5,
  done: 6,
  unlinked: 7,
}

export function buildCommandCenterItems(
  space: Space,
  statuses: Record<string, PlanetStatus>,
): CommandCenterItem[] {
  return space.planets.map((planet) => {
    // An instance the host did not report stays unknown. It is never shown
    // as idle, because that would be a claim the host did not make.
    const status = statuses[planet.id] ?? 'unknown'
    return {
      planetId: planet.id,
      spaceId: space.id,
      spaceName: space.name,
      name: planet.name,
      agentLabel: AGENT_DISPLAY_NAMES[planet.agent],
      roleLabel: planet.role ? roleNames[planet.role] : null,
      status,
      sessionId: planet.sessionId,
      nodeId: planet.nodeId ?? null,
      needsHuman: status === 'awaiting' || status === 'failed' || status === 'unknown',
    }
  })
}

export function groupCommandCenterItems(items: CommandCenterItem[]): CommandCenterGroups {
  const groups: CommandCenterGroups = {
    attention: [],
    active: [],
    waiting: [],
    settled: [],
    idle: [],
  }
  for (const item of items) {
    if (item.needsHuman) groups.attention.push(item)
    else if (item.status === 'running') groups.active.push(item)
    else if (item.status === 'waiting') groups.waiting.push(item)
    else if (item.status === 'done') groups.settled.push(item)
    else groups.idle.push(item)
  }
  const byRank = (a: CommandCenterItem, b: CommandCenterItem) =>
    statusRank[a.status] - statusRank[b.status] || a.name.localeCompare(b.name)
  groups.attention.sort(byRank)
  groups.active.sort(byRank)
  groups.waiting.sort(byRank)
  groups.settled.sort(byRank)
  groups.idle.sort(byRank)
  return groups
}

export type CommandCenterGroupLabels = {
  attention: string
  active: string
  waiting: string
  settled: string
  idle: string
}

export const commandCenterGroupLabels: CommandCenterGroupLabels = {
  attention: '需要你处理',
  active: '运行中',
  waiting: '等待中',
  settled: '已完成',
  idle: '未连接',
}
