import type { OsmData, Pt } from "./types"

export interface RoadHit {
  x: number
  z: number
  tx: number
  tz: number
  dist: number
}

const GRID_M = 100

export class RoadNet {
  private readonly ax: number[] = []
  private readonly az: number[] = []
  private readonly bx: number[] = []
  private readonly bz: number[] = []
  private readonly grid = new Map<number, number[]>()
  private readonly half: number

  constructor(data: OsmData) {
    this.half = data.halfM
    for (const r of data.roads) this.addLine(r.pts)
    for (const a of data.airside) this.addLine(a.pts)
  }

  private key(cx: number, cz: number) {
    return cx * 4096 + cz
  }

  private addLine(pts: Pt[]) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const id = this.ax.length
      this.ax.push(pts[i][0])
      this.az.push(pts[i][1])
      this.bx.push(pts[i + 1][0])
      this.bz.push(pts[i + 1][1])
      const x0 = Math.floor(
        (Math.min(pts[i][0], pts[i + 1][0]) + this.half) / GRID_M,
      )
      const x1 = Math.floor(
        (Math.max(pts[i][0], pts[i + 1][0]) + this.half) / GRID_M,
      )
      const z0 = Math.floor(
        (Math.min(pts[i][1], pts[i + 1][1]) + this.half) / GRID_M,
      )
      const z1 = Math.floor(
        (Math.max(pts[i][1], pts[i + 1][1]) + this.half) / GRID_M,
      )
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const k = this.key(cx, cz)
          let l = this.grid.get(k)
          if (!l) this.grid.set(k, (l = []))
          l.push(id)
        }
    }
  }

  nearest(x: number, z: number, maxDist = 2000): RoadHit | null {
    const cx = Math.floor((x + this.half) / GRID_M)
    const cz = Math.floor((z + this.half) / GRID_M)
    const maxRing = Math.ceil(maxDist / GRID_M)
    let best: RoadHit | null = null
    for (let ring = 0; ring <= maxRing; ring++) {
      if (best && best.dist <= (ring - 1) * GRID_M) break
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue
          const l = this.grid.get(this.key(cx + dx, cz + dz))
          if (!l) continue
          for (const id of l) {
            const sx = this.bx[id] - this.ax[id]
            const sz = this.bz[id] - this.az[id]
            const len2 = sx * sx + sz * sz || 1
            const t = Math.max(
              0,
              Math.min(
                1,
                ((x - this.ax[id]) * sx + (z - this.az[id]) * sz) / len2,
              ),
            )
            const px = this.ax[id] + t * sx
            const pz = this.az[id] + t * sz
            const d = Math.hypot(x - px, z - pz)
            if (!best || d < best.dist) {
              const len = Math.sqrt(len2)
              best = { x: px, z: pz, tx: sx / len, tz: sz / len, dist: d }
            }
          }
        }
      }
    }
    return best && best.dist <= maxDist ? best : null
  }
}
