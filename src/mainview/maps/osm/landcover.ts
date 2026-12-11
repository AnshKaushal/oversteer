import { LC, ROAD_WIDTH, type AreaKind, type OsmData, type Pt } from "./types"

export class Landcover {
  readonly cell: number
  readonly n: number
  readonly cells: Uint8Array

  constructor(
    readonly halfM: number,
    cellM = 2,
  ) {
    this.cell = cellM
    this.n = Math.ceil((halfM * 2) / cellM)
    this.cells = new Uint8Array(this.n * this.n)
  }

  at(x: number, z: number): number {
    const ix = Math.floor((x + this.halfM) / this.cell)
    const iz = Math.floor((z + this.halfM) / this.cell)
    if (ix < 0 || iz < 0 || ix >= this.n || iz >= this.n) return LC.GRASS
    return this.cells[iz * this.n + ix]
  }

  fillPolygon(rings: Pt[][], code: number) {
    const { n, cell, halfM, cells } = this
    let zMin = Infinity
    let zMax = -Infinity
    for (const r of rings)
      for (const p of r) {
        zMin = Math.min(zMin, p[1])
        zMax = Math.max(zMax, p[1])
      }
    const row0 = Math.max(0, Math.floor((zMin + halfM) / cell))
    const row1 = Math.min(n - 1, Math.floor((zMax + halfM) / cell))
    const xs: number[] = []
    for (let iz = row0; iz <= row1; iz++) {
      const zc = -halfM + (iz + 0.5) * cell
      xs.length = 0
      for (const r of rings) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const a = r[j]
          const b = r[i]
          if (a[1] <= zc === b[1] <= zc) continue
          xs.push(a[0] + ((zc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
        }
      }
      xs.sort((p, q) => p - q)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] + halfM) / cell - 0.5))
        const i1 = Math.min(n - 1, Math.floor((xs[k + 1] + halfM) / cell - 0.5))
        for (let ix = i0; ix <= i1; ix++) cells[iz * n + ix] = code
      }
    }
  }

  strokePolyline(pts: Pt[], halfWidth: number, code: number) {
    const { n, cell, halfM, cells } = this
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s]
      const [bx, bz] = pts[s + 1]
      const dx = bx - ax
      const dz = bz - az
      const len2 = dx * dx + dz * dz || 1
      const i0 = Math.max(
        0,
        Math.floor((Math.min(ax, bx) - halfWidth + halfM) / cell),
      )
      const i1 = Math.min(
        n - 1,
        Math.floor((Math.max(ax, bx) + halfWidth + halfM) / cell),
      )
      const j0 = Math.max(
        0,
        Math.floor((Math.min(az, bz) - halfWidth + halfM) / cell),
      )
      const j1 = Math.min(
        n - 1,
        Math.floor((Math.max(az, bz) + halfWidth + halfM) / cell),
      )
      const hw2 = halfWidth * halfWidth
      for (let iz = j0; iz <= j1; iz++) {
        const pz = -halfM + (iz + 0.5) * cell
        for (let ix = i0; ix <= i1; ix++) {
          const px = -halfM + (ix + 0.5) * cell
          const t = Math.max(
            0,
            Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2),
          )
          const ex = ax + t * dx - px
          const ez = az + t * dz - pz
          if (ex * ex + ez * ez <= hw2) cells[iz * n + ix] = code
        }
      }
    }
  }
}

const AREA_CODE: Record<AreaKind, number | null> = {
  grass: LC.GRASS,
  farm: LC.FARM,
  scrub: LC.SCRUB,
  urban: LC.URBAN,
  industrial: LC.INDUSTRIAL,
  wood: LC.WOOD,
  water: LC.WATER,
  airfield: null,
}

const AREA_ORDER: AreaKind[] = [
  "grass",
  "farm",
  "scrub",
  "urban",
  "industrial",
  "wood",
  "water",
]

export function buildLandcover(data: OsmData, cellM = 2): Landcover {
  const lc = new Landcover(data.halfM, cellM)
  for (const kind of AREA_ORDER) {
    const code = AREA_CODE[kind]!
    for (const a of data.areas) if (a.k === kind) lc.fillPolygon(a.rings, code)
  }
  for (const w of data.water) lc.strokePolyline(w.pts, w.w / 2, LC.WATER)
  for (const a of data.aprons) lc.fillPolygon(a.rings, LC.AIRSIDE)
  for (const r of data.roads)
    if (r.c === "track")
      lc.strokePolyline(r.pts, ROAD_WIDTH.track / 2, LC.TRACK)
  for (const r of data.roads)
    if (r.c !== "track")
      lc.strokePolyline(r.pts, (ROAD_WIDTH[r.c] ?? 5) / 2, LC.ROAD)
  for (const a of data.airside) lc.strokePolyline(a.pts, a.w / 2, LC.AIRSIDE)
  return lc
}
