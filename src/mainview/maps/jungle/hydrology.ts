import { PlanGrid, chaikin, planPath, resample, type Pt } from "./planner"
import { type Heightmap, LAKE } from "./terrain"
import { clamp, lerp, smoothstep } from "./noise"

export interface River {
  x: Float32Array
  z: Float32Array
  halfW: Float32Array
  level: Float32Array
  n: number
}

export interface Hydrology {
  river: River
  lake: typeof LAKE
  riverNear(x: number, z: number): { dist: number; halfW: number; level: number; i: number }
}

export function carveLake(hm: Heightmap) {
  const { x: cx, z: cz, r, level, depth } = LAKE
  const reach = r + 40
  const c = hm.cfg.cellM
  const i0 = Math.max(0, Math.floor((cx - reach + hm.half) / c))
  const i1 = Math.min(hm.stride - 1, Math.ceil((cx + reach + hm.half) / c))
  const j0 = Math.max(0, Math.floor((cz - reach + hm.half) / c))
  const j1 = Math.min(hm.stride - 1, Math.ceil((cz + reach + hm.half) / c))
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const x = hm.worldX(i)
      const z = hm.worldZ(j)
      const d = Math.hypot(x - cx, z - cz)
      if (d > reach) continue
      const k = j * hm.stride + i
      const orig = hm.data[k]
      const bowl =
        d < r ? level - depth * (1 - (d / r) * (d / r)) : level + 0.5
      const m = 1 - smoothstep(r, r + 40, d)
      hm.data[k] = lerp(orig, bowl, m)
    }
}

export function buildRiver(hm: Heightmap, from: Pt): River {
  const grid = new PlanGrid(hm, 18, hm.half)
  const n = grid.n
  for (let k = 0; k < n * n; k++) {
    if (grid.h[k] < 0.4) grid.blocked[k] = 0
    grid.mult[k] = 1 + Math.max(0, grid.slope[k] - 0.9) * 2
  }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = grid.wx(i)
      const z = grid.wz(j)
      if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 14) grid.blocked[j * n + i] = 1
    }
  let best: Pt[] | null = null
  const goals: Pt[] = []
  for (let a = 0; a < 40; a++) {
    const ang = (a / 40) * Math.PI * 2
    for (let r = 4000; r > 600; r -= 18) {
      const x = from.x + Math.cos(ang) * r
      const z = from.z + Math.sin(ang) * r
      if (hm.sample(x, z) > 1.2) {
        goals.push({ x: x + Math.cos(ang) * 40, z: z + Math.sin(ang) * 40 })
        break
      }
    }
  }
  goals.sort(
    (p, q) =>
      Math.hypot(p.x - from.x, p.z - from.z) -
      Math.hypot(q.x - from.x, q.z - from.z),
  )
  for (const goal of goals.slice(0, 6)) {
    const p = planPath(grid, from, goal, { maxGrade: 1.4 })
    if (!p) continue
    if (!best || p.length < best.length) best = p
  }
  if (!best) throw new Error("river: no path to sea")
  const sm = resample(chaikin([from, ...best.slice(1)], 3), 6)
  const cut = sm.findIndex((p, i) => i > 4 && hm.sample(p.x, p.z) < 0.6)
  const pts = cut > 0 ? sm.slice(0, cut + 6) : sm
  const m = pts.length
  const river: River = {
    x: new Float32Array(m),
    z: new Float32Array(m),
    halfW: new Float32Array(m),
    level: new Float32Array(m),
    n: m,
  }
  let run = LAKE.level - 0.4
  for (let i = 0; i < m; i++) {
    river.x[i] = pts[i].x
    river.z[i] = pts[i].z
    let lo = Infinity
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        lo = Math.min(lo, hm.sample(pts[i].x + dx * 7, pts[i].z + dz * 7))
    run = Math.min(run, lo - 0.7)
    river.level[i] = Math.max(run, -0.4)
    const t = i / (m - 1)
    river.halfW[i] = 5.5 + 5 * smoothstep(0.25, 1, t)
  }
  for (let i = m - 2; i >= 0; i--)
    river.level[i] = Math.max(river.level[i], river.level[i + 1])
  return river
}

export function carveRiver(
  hm: Heightmap,
  river: River,
): { dist: Float32Array; hw: Float32Array } {
  const c = hm.cfg.cellM
  const stride = hm.stride
  const best = new Float32Array(hm.data.length).fill(Infinity)
  const tgt = new Float32Array(hm.data.length)
  const hwOf = new Float32Array(hm.data.length)
  for (let i = 0; i + 1 < river.n; i++) {
    const ax = river.x[i]
    const az = river.z[i]
    const bx = river.x[i + 1]
    const bz = river.z[i + 1]
    const hw = river.halfW[i]
    const reach = hw + 60
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + hm.half) / c))
    const i1 = Math.min(stride - 1, Math.ceil((Math.max(ax, bx) + reach + hm.half) / c))
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach + hm.half) / c))
    const j1 = Math.min(stride - 1, Math.ceil((Math.max(az, bz) + reach + hm.half) / c))
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz
    for (let j = j0; j <= j1; j++)
      for (let ii = i0; ii <= i1; ii++) {
        const px = hm.worldX(ii)
        const pz = hm.worldZ(j)
        const t = clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1)
        const d = Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
        const k = j * stride + ii
        if (d < best[k]) {
          best[k] = d
          tgt[k] = lerp(river.level[i], river.level[i + 1], t)
          hwOf[k] = hw
        }
      }
  }
  for (let k = 0; k < best.length; k++) {
    const d = best[k]
    if (!isFinite(d)) continue
    const hw = hwOf[k]
    const bed = tgt[k] - 1.9
    const orig = hm.data[k]
    const bank = bed + Math.max(0, d - hw) * 0.78
    // Channel AND banks are built to the water level: on a sideways slope the
    // low bank is filled so the water surface never hangs in mid-air.
    const base = Math.min(orig, bank)
    const floorY = tgt[k] - 0.2 - Math.max(0, d - hw - 2) * 0.5
    hm.data[k] = d <= hw ? bed : Math.max(base, floorY)
  }
  return { dist: best, hw: hwOf }
}

export function makeHydrology(_hm: Heightmap, river: River): Hydrology {
  const cell = 32
  const buckets = new Map<number, number[]>()
  const key = (cx: number, cz: number) => (cx + 400) * 1000 + (cz + 400)
  for (let i = 0; i < river.n; i++) {
    const k = key(Math.floor(river.x[i] / cell), Math.floor(river.z[i] / cell))
    let b = buckets.get(k)
    if (!b) buckets.set(k, (b = []))
    b.push(i)
  }
  return {
    river,
    lake: LAKE,
    riverNear(x, z) {
      const cx = Math.floor(x / cell)
      const cz = Math.floor(z / cell)
      let bd = Infinity
      let bi = -1
      for (let dz = -2; dz <= 2; dz++)
        for (let dx = -2; dx <= 2; dx++) {
          const b = buckets.get(key(cx + dx, cz + dz))
          if (!b) continue
          for (const i of b) {
            const d = Math.hypot(river.x[i] - x, river.z[i] - z)
            if (d < bd) {
              bd = d
              bi = i
            }
          }
        }
      if (bi < 0) return { dist: Infinity, halfW: 0, level: 0, i: -1 }
      return { dist: bd, halfW: river.halfW[bi], level: river.level[bi], i: bi }
    },
  }
}
