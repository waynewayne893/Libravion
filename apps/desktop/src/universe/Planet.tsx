// One instance on the canvas.
//
// The instance is an ephemeris marker. Its core is a star that carries the
// identity of the agent, a ring around the star carries the state of the
// run, a ring of ticks carries the role, and a frameless plate to the right
// carries the words. The plate is quiet by default, it peeks when the
// reader touches it, and it is pinned open when the reader asks for it.

import { useRef, useState, type ReactNode } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { AgentLogo } from '../AgentLogo'
import { AGENT_DISPLAY_NAMES } from '../agentCapability'
import { roleNames } from '../workflow/contract.ts'
import { productAgentIds } from '../productAgents.ts'
import type { Planet, PlanetStatus } from './model.ts'
import { podStatusLabel, roleMark, roleMajorTicks, ringState, type PodStatus } from './podView.ts'
import { starKind, starNumber, type StarKind } from './spatial.ts'
import { usePodActions } from './podActions.tsx'
import { XRAY_SUGGESTION_NOTE, type XrayView } from './EnergyCard.tsx'

export type UniversePlanetData = {
  planet: Planet
  status: PlanetStatus
  model: string | undefined
  phase: string | undefined
  // Whether the host reported an execution for this run.
  executionObserved: boolean
  // The state of the workflow node behind this instance.
  nodeState: string | undefined
  agentLabel: string
  roleLabel: string | null
  // The one line that says what this instance is doing.
  summary: string
  // Whether a session is bound to this instance, as the host reports it.
  bound: boolean
  // The mark of a leading role, and whether the card leads.
  mark: string | null
  lead: boolean
  // The run view observes the space: the instances stay where they are and
  // no new relation can be drawn.
  editable: boolean
  // The instance is not part of the selection and steps back.
  dimmed: boolean
  // The space is a reading right now: the card offers no write.
  locked: boolean
  // The read-only perspective of the compute, while the x-ray is on.
  xray: XrayView | null
  // The star of this agent, and the number of the instance in the
  // catalogue of that agent.
  star: StarKind
  catalog: string
}

export type UniverseFlowNode = Node<UniversePlanetData, 'universePlanet'>

export function planetNodeData(
  planet: Planet,
  status: PlanetStatus,
  editable = true,
  dimmed = false,
  summary = '',
  bound = false,
  model?: string,
  phase?: string,
  executionObserved = true,
  nodeState?: string,
  locked = false,
  xray: XrayView | null = null,
  ordinal = 1,
): UniversePlanetData {
  const mark = roleMark(planet.role)
  return {
    planet,
    model,
    phase,
    executionObserved,
    nodeState,
    status,
    agentLabel: AGENT_DISPLAY_NAMES[planet.agent],
    roleLabel: planet.role ? roleNames[planet.role] : null,
    summary,
    bound,
    mark: mark ? mark.mark : null,
    lead: Boolean(mark && mark.lead),
    editable,
    dimmed,
    locked,
    xray,
    star: starKind(planet.agent),
    catalog: starNumber(planet.agent, ordinal),
  }
}

/* The stars of the five providers -------------------------------------- */

// The core of an instance is a star of its own, never a logo in a ball.
// The paths are the ones of the locked design: the geodesic pulsar of
// Codex, the levitation halo of Antigravity, the gravity well of
// DeepSeek, the binary resonance of MiniMax, the solar flare of Grok, and
// the uncatalogued star that waits for the providers of the next stage.
function starGlyph(kind: StarKind): ReactNode {
  switch (kind) {
    case 'codex':
      return (
        <>
          <line x1="0" y1="-12" x2="0" y2="12" stroke="currentColor" strokeWidth="0.7" opacity="0.38" />
          <line x1="-12" y1="0" x2="12" y2="0" stroke="currentColor" strokeWidth="0.7" opacity="0.38" />
          <polygon points="0,-10 10,0 0,10 -10,0" fill="none" stroke="currentColor" strokeWidth="1.45" />
          <polygon points="0,-6 6,0 0,6 -6,0" fill="currentColor" opacity="0.18" />
          <polygon points="0,-3.4 3.4,0 0,3.4 -3.4,0" fill="currentColor" />
        </>
      )
    case 'antigravity':
      return (
        <>
          <path d="M -8.5 7.5 Q 0 11.5 8.5 7.5" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" opacity="0.7" />
          <polygon points="0,-10.5 8.2,4.5 -8.2,4.5" fill="currentColor" opacity="0.14" />
          <polygon points="0,-10.5 8.2,4.5 -8.2,4.5" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" />
          <line x1="0" y1="-5.2" x2="0" y2="2.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </>
      )
    case 'deepseek':
      return (
        <>
          <circle cx="0" cy="0" r="10.2" fill="none" stroke="currentColor" strokeWidth="1.15" opacity="0.52" />
          <circle cx="0.6" cy="0.4" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.35" opacity="0.82" />
          <circle cx="1" cy="0.7" r="3.4" fill="currentColor" opacity="0.22" />
          <circle cx="1" cy="0.7" r="1.9" fill="currentColor" />
        </>
      )
    case 'minimax':
      return (
        <>
          <ellipse cx="0" cy="0" rx="10.8" ry="5" transform="rotate(-28)" fill="none" stroke="currentColor" strokeWidth="1.15" opacity="0.68" />
          <circle cx="-3.8" cy="1.7" r="3.7" fill="currentColor" />
          <circle cx="-3.8" cy="1.7" r="5.6" fill="none" stroke="currentColor" strokeWidth="0.7" opacity="0.4" />
          <circle cx="6.2" cy="-3.2" r="2" fill="currentColor" />
        </>
      )
    case 'grok':
      return (
        <>
          <line x1="0" y1="-11.5" x2="0" y2="11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="-8.8" y1="-5.1" x2="8.8" y2="5.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.85" />
          <line x1="7.2" y1="-4.2" x2="-7.2" y2="4.2" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" opacity="0.72" />
          <circle cx="0" cy="0" r="3.1" fill="currentColor" opacity="0.25" />
          <circle cx="0" cy="0" r="1.9" fill="currentColor" />
        </>
      )
    default:
      return (
        <>
          <circle cx="0" cy="0" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2.5 3" opacity="0.65" />
          <line x1="0" y1="-5.5" x2="0" y2="5.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
          <line x1="-5.5" y1="0" x2="5.5" y2="0" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
          <circle cx="0" cy="0" r="1.8" fill="currentColor" />
        </>
      )
  }
}

// The main ticks of the role, drawn from r=25.5 to r=31.5 around the core.
function roleTicks(role: string | null | undefined): ReactNode {
  const degrees = roleMajorTicks(role)
  if (!degrees.length) return null
  return (
    <g className="uni-star-role-ticks">
      {degrees.map((degree) => {
        const rad = ((degree - 90) * Math.PI) / 180
        return (
          <line
            key={degree}
            x1={(25.5 * Math.cos(rad)).toFixed(2)}
            y1={(25.5 * Math.sin(rad)).toFixed(2)}
            x2={(31.5 * Math.cos(rad)).toFixed(2)}
            y2={(31.5 * Math.sin(rad)).toFixed(2)}
          />
        )
      })}
    </g>
  )
}

// The ring of the state around the core.
function statusRing(state: ReturnType<typeof ringState>): ReactNode {
  switch (state) {
    case 'submitted':
      return (
        <>
          <circle className="uni-star-ring" cx="0" cy="0" r="22" fill="none" stroke="var(--uni-gold)" strokeWidth="2" />
          <g className="uni-star-locks" stroke="var(--uni-gold)" strokeWidth="1.6" fill="none" strokeLinecap="square">
            <path d="M-29,-21 L-29,-29 L-21,-29" />
            <path d="M21,-29 L29,-29 L29,-21" />
            <path d="M29,21 L29,29 L21,29" />
            <path d="M-21,29 L-29,29 L-29,21" />
          </g>
        </>
      )
    case 'running':
      return <circle className="uni-star-ring" cx="0" cy="0" r="22" fill="none" stroke="var(--uni-core-stroke)" strokeWidth="1.25" />
    case 'dispatched':
      return (
        <>
          <circle className="uni-star-ring" cx="0" cy="0" r="22" fill="none" stroke="var(--uni-cobalt)" strokeWidth="1.35" />
          <path
            className="uni-star-chevron"
            d="M-23,-23 L-16.5,-16.5 M-21.5,-16.5 L-16.5,-16.5 L-16.5,-21.5"
            fill="none"
            stroke="var(--uni-cobalt)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )
    case 'unknown':
      return (
        <circle
          className="uni-star-ring"
          cx="0"
          cy="0"
          r="22"
          fill="none"
          stroke="var(--uni-unknown)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
          strokeDashoffset="2"
        />
      )
    case 'failed':
      return (
        <>
          <circle
            className="uni-star-ring"
            cx="0"
            cy="0"
            r="22"
            fill="none"
            stroke="var(--uni-red)"
            strokeWidth="2"
            strokeDasharray="114 25"
            strokeDashoffset="-12"
          />
          <path className="uni-star-cross" d="M19,-3.5 L25,3.5 M25,-3.5 L19,3.5" stroke="var(--uni-red)" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )
    case 'done':
      return (
        <>
          <circle className="uni-star-ring" cx="0" cy="0" r="22" fill="none" stroke="var(--uni-done)" strokeWidth="1.25" opacity="0.8" />
          <path
            className="uni-star-check"
            d="M12.5,16.5 L15.5,19.5 L21,13.5"
            fill="none"
            stroke="var(--uni-done)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )
    default:
      return (
        <circle className="uni-star-ring" cx="0" cy="0" r="22" fill="none" stroke="var(--uni-core-stroke)" strokeWidth="1.1" opacity="0.7" />
      )
  }
}

export function UniversePlanetNode({ data, selected }: NodeProps<UniverseFlowNode>) {
  const { planet, status, agentLabel, roleLabel, summary, bound, phase, executionObserved, nodeState, lead, editable, dimmed, locked, xray, star, catalog } = data
  const actions = usePodActions()
  const [choosing, setChoosing] = useState(false)
  const [pinned, setPinned] = useState(false)
  // Where the pointer went down. A drag is not a click: the reader moved
  // the board, not the plate.
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
  const session = actions ? actions.session(planet.id) : null
  // The handover belongs to the edit view: the run view never changes the
  // shape of a space.
  const review = locked ? undefined : actions?.review(planet.id)
  const takeOver = locked ? undefined : actions?.takeOver?.(planet.id)
  const reject = locked ? undefined : actions?.reject?.(planet.id)
  const canHandoff = Boolean(!locked && !review && editable && actions)
  // The plate opens for the reader who picked the instance, and for the
  // reader who pinned it open.
  const open = Boolean((selected || pinned) && (session || canHandoff || review || takeOver || reject))
  const ring = ringState(status as PodStatus)
  const word = podStatusLabel({ status: status as PodStatus, phase, executionObserved, nodeState })
  return (
    <div
      className={
        'uni-planet is-' + status +
        (selected ? ' is-selected' : '') +
        (dimmed ? ' is-dimmed' : '') +
        (editable ? '' : ' is-observe') +
        (lead ? ' is-lead' : '')
      }
      data-status={status}
      data-agent={planet.agent}
      data-planet={planet.id}
      data-phase={phase ?? undefined}
      data-star={star}
      data-pinned={pinned ? 'true' : 'false'}
    >
      {/* The core: the star of the agent, the ring of the state and the
          ticks of the role around it. */}
      <span className="uni-star-core" title={agentLabel}>
        <span className="uni-star-disc" data-bound={bound ? 'yes' : 'no'} aria-hidden="true" />
        {/* The arc of a run that executes turns on its own layer, so the
            core itself never repaints. */}
        <span className="uni-star-spin" aria-hidden="true">
          <svg viewBox="-32 -32 64 64" width="64" height="64">
            <path d="M 0 -22 A 22 22 0 0 1 22 0" fill="none" stroke="var(--uni-cobalt)" strokeWidth="2.6" strokeLinecap="round" />
          </svg>
        </span>
        <svg className="uni-star-disc-svg" viewBox="-32 -32 64 64" width="64" height="64" aria-hidden="true">
          <circle className="uni-star-ticks" cx="0" cy="0" r="27.5" fill="none" stroke="var(--uni-tick)" strokeWidth="2.6" strokeDasharray="1 6.2" />
          {roleTicks(planet.role)}
          {statusRing(ring)}
          {selected && (
            <circle className="uni-star-selection" cx="0" cy="0" r="31" fill="none" stroke="var(--uni-violet)" strokeWidth="1.35" opacity="0.95" />
          )}
          <g className="uni-star-glyph">{starGlyph(star)}</g>
        </svg>
        {/* The anchor of a relation: it floats on the rim of the core
            while the reader is over it. */}
        <span className="uni-star-port" title="编辑态连线锚点" aria-hidden="true" />
        {/* The four anchors sit on the rim of the core, so a relation
            leaves the star and not the empty space around it. */}
        <Handle type="target" position={Position.Top} id="top-target" className="uni-handle uni-handle-target" />
        <Handle type="source" position={Position.Top} id="top-source" className="uni-handle" />
        <Handle type="target" position={Position.Right} id="right-target" className="uni-handle uni-handle-target" />
        <Handle type="source" position={Position.Right} id="right-source" className="uni-handle" />
        <Handle type="target" position={Position.Bottom} id="bottom-target" className="uni-handle uni-handle-target" />
        <Handle type="source" position={Position.Bottom} id="bottom-source" className="uni-handle" />
        <Handle type="target" position={Position.Left} id="left-target" className="uni-handle uni-handle-target" />
        <Handle type="source" position={Position.Left} id="left-source" className="uni-handle" />
      </span>
      {/* The far view keeps one flag: a result that waits, or a
          failure. */}
      {((status as PodStatus) === 'submitted' || status === 'failed') && (
        <span className="uni-star-flag" data-status={status}>
          {word}
        </span>
      )}
      {/* The number of the instance in the catalogue of its agent, and
          the role it plays. The two sit in their own column under the
          core, so the plate that grows downwards never covers them. */}
      <span className="uni-star-cat">
        <span className="uni-star-cat-id">{catalog}</span>
        {roleLabel && <span className="uni-star-cat-role">{roleLabel}</span>}
      </span>
      {/* The line that carries the words out of the core. */}
      <span className="uni-star-leader" aria-hidden="true" />
      <span className="uni-star-rail" aria-hidden="true" />
      {/* The plate: the name and the state are always there, the rest waits
          for the reader. */}
      <span
        className="uni-star-plate"
        onPointerDown={(event) => {
          pointerStart.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => {
          // The plate belongs to the reader who opens it: the click does
          // not pick the instance, and it does not travel further.
          event.stopPropagation()
          const start = pointerStart.current
          pointerStart.current = null
          if (start && Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) > 4) return
          setPinned((value) => !value)
        }}
      >
        <span className="uni-pod-head">
          <strong className="uni-planet-label">{planet.name}</strong>
          <span className="uni-pod-status" data-status={status} data-phase={phase ?? undefined}>
            <span className="uni-pod-status-text">{word}</span>
          </span>
          <span className="uni-star-caret" aria-hidden="true">▾</span>
        </span>
        <span className="uni-pod-body">
          <span className="uni-pod-summary">{summary}</span>
          <span className="uni-pod-foot">
            {open ? (
              <span className="uni-pod-actions nodrag">
                {session && (
                  <button
                    tabIndex={0}
                    type="button"
                    className="uni-pod-action nodrag"
                    disabled={locked || !session.open}
                    title={locked
                      ? '历史回放是只读的，回到实时后可继续操作'
                      : session.open ? undefined : '当前项目中没有可唯一匹配的会话。'}
                    onClick={(event) => {
                      event.stopPropagation()
                      session.open && session.open()
                    }}
                  >
                    进会话
                  </button>
                )}
                {review && <button tabIndex={0} type="button" className="uni-pod-action nodrag"
                  onClick={e => { e.stopPropagation(); review() }}>交接成果</button>}
                {takeOver && <button tabIndex={0} type="button" className="uni-pod-action nodrag"
                  onClick={e => { e.stopPropagation(); takeOver() }}>人工接管</button>}
                {reject && <button tabIndex={0} type="button" className="uni-pod-action nodrag"
                  onClick={e => { e.stopPropagation(); reject() }}>驳回</button>}
                {canHandoff && (
                  <button
                    tabIndex={0}
                    type="button"
                    className="uni-pod-action nodrag"
                    aria-expanded={choosing}
                    onClick={(event) => {
                      event.stopPropagation()
                      setChoosing((value) => !value)
                    }}
                  >
                    {actions?.live ? '规划下一棒' : '交接下一棒'}
                  </button>
                )}
                {canHandoff && choosing && (
                  <span className="uni-pod-agents nodrag" role="menu" aria-label="选择下一棒">
                    {productAgentIds.map((agent) => (
                      <button
                        key={agent}
                        tabIndex={0}
                        type="button"
                        role="menuitem"
                        className="uni-pod-agent nodrag"
                        onClick={(event) => {
                          // The click belongs to the menu, not to the pod: the
                          // pod must not take the selection back while it
                          // hands over.
                          event.stopPropagation()
                          setChoosing(false)
                          actions && actions.handoff(planet.id, agent)
                        }}
                      >
                        <AgentLogo id={agent} />
                        {AGENT_DISPLAY_NAMES[agent]}
                      </button>
                    ))}
                  </span>
                )}
              </span>
            ) : (
              <>
                <span className="uni-pod-model">{actions?.live ? data.model ?? (planet.model ? '备注 ' + planet.model : '模型未核实') : planet.model || '默认模型'}</span>
                <span className="uni-pod-bound" data-bound={bound ? 'yes' : 'no'} title={bound ? undefined : '未绑定会话'}>
                  <span className="uni-pod-bound-dot" aria-hidden="true" />
                  {actions?.live ? (bound ? '已关联会话' : '未关联会话') : (bound ? '已连会话' : '未连会话')}
                </span>
              </>
            )}
          </span>
        </span>
        {/* The perspective of the compute: it is read only, it says what the
            host reported, and it never changes the run. */}
        {xray && (
          <span className="uni-xray">
            <span className="uni-xray-line">
              <span className="uni-xray-key">模型能力</span>
              {xray.capability}
            </span>
            <span className="uni-xray-line">
              <span className="uni-xray-key">窗口状态</span>
              {xray.window}
            </span>
            <span className="uni-xray-line">
              <span className="uni-xray-key">接棒建议</span>
              {xray.suggestion}
              <span className="uni-xray-note">（{XRAY_SUGGESTION_NOTE}）</span>
            </span>
            <span className="uni-xray-line">
              <span className="uni-xray-key">轮次预算</span>
              {xray.budget}
            </span>
          </span>
        )}
      </span>
    </div>
  )
}
