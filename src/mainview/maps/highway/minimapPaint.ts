import { roadCenterX } from "./road"

const STEP = 5

export function paintHighwayMinimap(
  g: CanvasRenderingContext2D,
  px: number,
  halfM: number,
) {
  const k = px / (halfM * 2)
  g.fillStyle = "#0a0a0a"
  g.fillRect(0, 0, px, px)
  g.strokeStyle = "#51a7d5"
  g.lineWidth = 3
  g.beginPath()
  let started = false
  for (let s = -halfM; s <= halfM; s += STEP) {
    const x = roadCenterX(s)
    const z = -s
    const pxX = (x + halfM) * k
    const pxZ = (z + halfM) * k
    if (!started) {
      g.moveTo(pxX, pxZ)
      started = true
    } else {
      g.lineTo(pxX, pxZ)
    }
  }
  g.stroke()
}

// Paints the road in metre space centred on (cx, cz) for paintWorld
// callers: the highway is endless (z = -s unbounded) so no finite
// baked bitmap covers it — past ±5000m the crop left the bitmap and
// the disc went blank SEA. Road points are (roadCenterX(s) - cx,
// -s - cz); s range overshoots by 1.5x so segments entering the
// rotated disc are always included.
const WORLD_LINE_M = 7.3 // matches baked 3px line at 4096px / 10000m

export function paintHighwayMinimapWorld(
  g: CanvasRenderingContext2D,
  cx: number,
  cz: number,
  halfM: number,
) {
  const R = halfM * 1.5
  g.fillStyle = "#0a0a0a"
  g.fillRect(-halfM, -halfM, halfM * 2, halfM * 2)
  g.strokeStyle = "#51a7d5"
  g.lineWidth = WORLD_LINE_M
  const step = Math.max(5, (R * 2) / 1200)
  g.beginPath()
  let started = false
  for (let s = -(cz + R); s <= -(cz - R); s += step) {
    const px = roadCenterX(s) - cx
    const pz = -s - cz
    if (!started) {
      g.moveTo(px, pz)
      started = true
    } else {
      g.lineTo(px, pz)
    }
  }
  g.stroke()
}
