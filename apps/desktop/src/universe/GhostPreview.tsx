// The ghost of a proposal over the canvas.
//
// A proposal is a shape: it says where the instances would stand and how
// they would be connected. The ghost draws that shape over the canvas as a
// dashed outline. It is a picture and nothing else: it never enters the
// space, it never reaches the disk and it cannot be dragged.

import { roleNames, type Role } from '../workflow/contract.ts'
import { ghostStage, linkDash, podAccent, type GhostDrawing } from './spatial.ts'

// The name of an instance is cut so it stays inside its own card.
function shortName(name: string): string {
  return name.length > 9 ? name.slice(0, 8) + '…' : name
}

export function GhostPreview({ drawing }: { drawing: GhostDrawing }) {
  // The stage keeps every card whole: the margin is measured from the
  // centre of a card, so a card at the edge of the drawing is not cut.
  const stage = ghostStage(drawing)
  const places = new Map(stage.pods.map((pod) => [pod.key, pod]))
  const at = (key: string) => places.get(key) ?? null
  return (
    <div className="uni-ghost-layer">
      <svg
        className="uni-ghost is-ghost"
        viewBox={'0 0 ' + stage.width + ' ' + stage.height}
        width={stage.width}
        height={stage.height}
        role="img"
        aria-label="方案虚影预览"
      >
        {stage.links.map((link, index) => {
          const from = at(link.from)
          const to = at(link.to)
          if (!from || !to) return null
          return (
            <line
              key={link.from + '-' + link.to + '-' + index}
              className="uni-ghost-link"
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              strokeDasharray={linkDash(link.kind)}
            />
          )
        })}
        {stage.pods.map((pod) => {
          const left = pod.x - pod.width / 2
          const top = pod.y - pod.height / 2
          const role = pod.role ? roleNames[pod.role as Role] : null
          return (
            <g key={pod.key}>
              <rect
                className="uni-ghost-pod"
                x={left}
                y={top}
                width={pod.width}
                height={pod.height}
                rx={12}
                style={{ stroke: podAccent(pod.agent) }}
              />
              <circle
                className="uni-ghost-dot"
                cx={left + 16}
                cy={pod.y - 6}
                r={4}
                fill={podAccent(pod.agent)}
              />
              <text className="uni-ghost-label" x={left + 26} y={pod.y - 2}>
                {shortName(pod.name)}
              </text>
              <text className="uni-ghost-role" x={left + 26} y={pod.y + 12}>
                {role ?? '未设定角色'}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export default GhostPreview