// The ghost of a proposal over the canvas.
//
// A proposal is a shape: it says where the instances would stand and how
// they would be connected. The ghost draws that shape over the canvas as a
// dashed outline. It is a picture and nothing else: it never enters the
// space, it never reaches the disk and it cannot be dragged.

import { linkDash, podAccent, type GhostDrawing } from './spatial.ts'

// The stage the ghost is drawn on.
const STAGE_WIDTH = 560
const STAGE_HEIGHT = 280
const PAD = 26
const POD_WIDTH = 118
const POD_HEIGHT = 42

export function GhostPreview({ drawing }: { drawing: GhostDrawing }) {
  const places = new Map(drawing.pods.map((pod) => [pod.key, pod]))
  const innerWidth = STAGE_WIDTH - PAD * 2
  const innerHeight = STAGE_HEIGHT - PAD * 2
  const at = (key: string) => {
    const pod = places.get(key)
    if (!pod) return null
    return { x: PAD + pod.x * innerWidth, y: PAD + pod.y * innerHeight }
  }
  return (
    <div className="uni-ghost-layer">
      <svg
        className="uni-ghost is-ghost"
        viewBox={'0 0 ' + STAGE_WIDTH + ' ' + STAGE_HEIGHT}
        width={STAGE_WIDTH}
        height={STAGE_HEIGHT}
        role="img"
        aria-label="方案虚影预览"
      >
        {drawing.links.map((link, index) => {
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
        {drawing.pods.map((pod) => {
          const place = at(pod.key)
          if (!place) return null
          return (
            <g key={pod.key}>
              <rect
                className="uni-ghost-pod"
                x={place.x - POD_WIDTH / 2}
                y={place.y - POD_HEIGHT / 2}
                width={POD_WIDTH}
                height={POD_HEIGHT}
                rx={12}
                style={{ stroke: podAccent(pod.agent) }}
              />
              <text className="uni-ghost-label" x={place.x} y={place.y + 4}>
                {pod.name}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export default GhostPreview
