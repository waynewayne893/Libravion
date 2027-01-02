// A constellation as a small picture.
//
// The template keeps the relative place of every instance, so the drawing
// is made from those places: the instances take the colour of their agent
// and the relations are drawn with the line of their kind. The picture is
// a view of a shape, never a run.

import type { PlanetStatus, RouteKind } from './model.ts'
import { linkDash, normalizeLayout, podAccent } from './spatial.ts'

export type ConstellationMiniMapProps = {
  planets: readonly { key: string; agent: string; x: number; y: number }[]
  routes: readonly { sourceKey: string; targetKey: string; kind: RouteKind }[]
  width?: number
  height?: number
  // The state of every instance, as the host reported it. A space the
  // host did not report carries no light at all.
  statuses?: Readonly<Record<string, PlanetStatus>> | null | undefined
}

export function ConstellationMiniMap({
  planets,
  routes,
  width = 132,
  height = 76,
  statuses,
}: ConstellationMiniMapProps) {
  const layout = normalizeLayout(
    planets.map((planet) => ({ key: planet.key, x: planet.x, y: planet.y })),
  )
  const places = new Map(layout.points.map((point) => [point.key, point]))
  const spanX = layout.width || 1
  const spanY = layout.height || 1
  const pad = 13
  const innerW = width - pad * 2
  const innerH = height - pad * 2
  const scale = Math.min(innerW / spanX, innerH / spanY)
  const offsetX = pad + (innerW - spanX * scale) / 2
  const offsetY = pad + (innerH - spanY * scale) / 2
  const at = (key: string) => {
    const place = places.get(key)
    if (!place) return null
    return { x: offsetX + place.x * scale, y: offsetY + place.y * scale }
  }
  return (
    <svg
      className="uni-minimap"
      viewBox={'0 0 ' + width + ' ' + height}
      width={width}
      height={height}
      role="img"
      aria-label="星座缩略图"
    >
      {routes.map((route, index) => {
        const from = at(route.sourceKey)
        const to = at(route.targetKey)
        if (!from || !to) return null
        return (
          <line
            key={route.sourceKey + '-' + route.targetKey + '-' + index}
            className={'uni-minimap-link is-' + route.kind}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            strokeDasharray={linkDash(route.kind)}
          />
        )
      })}
      {planets.map((planet) => {
        const place = at(planet.key)
        if (!place) return null
        const status = statuses ? statuses[planet.key] : undefined
        return (
          <g key={planet.key}>
            {status && (
              <circle
                className={'uni-minimap-light is-' + status}
                cx={place.x}
                cy={place.y}
                r={7.2}
                fill="none"
              />
            )}
            <circle
              className="uni-minimap-node"
              cx={place.x}
              cy={place.y}
              r={4.5}
              fill={podAccent(planet.agent)}
            />
          </g>
        )
      })}
      {planets.length === 0 && (
        <text className="uni-minimap-empty" x={width / 2} y={height / 2}>
          空
        </text>
      )}
    </svg>
  )
}

export default ConstellationMiniMap
