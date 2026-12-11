import { paintHighwayMinimapWorld } from "../src/mainview/maps/highway/minimapPaint"
import { roadCenterX } from "../src/mainview/maps/highway/road"
import { createRecorder, registerSuite } from "./lib/harness"

const { check, results } = createRecorder()

// Fake 2d context recording the painted geometry. paintWorld draws in
// metre space centred on (cx, cz), so the road centre at the focus
// must pass through (0, 0) — at ANY distance, including far past the
// old baked bitmap's ±5000m edge (which went blank SEA there).
function record(cx: number, cz: number, halfM: number) {
  const pts: [number, number][] = []
  const fills: [number, number, number, number][] = []
  const g: any = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    fillRect: (x: number, y: number, w: number, h: number) =>
      fills.push([x, y, w, h]),
    beginPath: () => {},
    moveTo: (x: number, y: number) => pts.push([x, y]),
    lineTo: (x: number, y: number) => pts.push([x, y]),
    stroke: () => {},
  }
  paintHighwayMinimapWorld(g, cx, cz, halfM)
  return { pts, fills, g }
}

for (const s of [0, 4999, 20000, 123456, 10000000]) {
  const cx = roadCenterX(s)
  const cz = -s
  const { pts } = record(cx, cz, 400)
  let nearest = Infinity
  for (const [x, z] of pts) nearest = Math.min(nearest, Math.hypot(x, z))
  check(
    `road centre passes through focus at s=${s}`,
    nearest < 5 && pts.length > 100,
    `nearest point to origin = ${nearest.toFixed(2)}m, ${pts.length} points`,
  )
}

// Coverage overshoots the window so segments entering a rotated disc
// are drawn: points must reach ~1.5x the half extent in z.
{
  const { pts, fills } = record(roadCenterX(20000), -20000, 400)
  const zs = pts.map((p) => p[1])
  check(
    "paint covers rotated-disc margin and fills the land square",
    Math.max(...zs) >= 560 &&
      Math.min(...zs) <= -560 &&
      fills.length === 1 &&
      fills[0][0] === -400 &&
      fills[0][2] === 800,
    `z range [${Math.min(...zs).toFixed(0)}, ${Math.max(...zs).toFixed(0)}], fills=${JSON.stringify(fills)}`,
  )
}

// Zoomed-out (expanded map) windows stay bounded in point count via
// the adaptive step, while still passing through the focus.
{
  const s = 777777
  const { pts } = record(roadCenterX(s), -s, 5000)
  let nearest = Infinity
  for (const [x, z] of pts) nearest = Math.min(nearest, Math.hypot(x, z))
  check(
    "expanded-map window (5000m) stays bounded and centred",
    nearest < 20 && pts.length <= 1300,
    `nearest = ${nearest.toFixed(1)}m, ${pts.length} points`,
  )
}

registerSuite("minimap-paint", results)
