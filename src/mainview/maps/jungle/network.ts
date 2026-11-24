import { PlanGrid, chaikin, eraseLoops, planPath, relaxCurvature, resample, smoothPath, type Pt } from "./planner"
import { Heightmap, type TerrainGen } from "./terrain"
import type { Hydrology } from "./hydrology"
import type { RoadConfig } from "./config"
import { clamp, lerp, smoothstep } from "./noise"
import { LAKE } from "./terrain"

const TRIM_D = 20
export const FLAG_BRIDGE = 1
export const FLAG_TUNNEL = 2

export interface RoadEdge {
  id: string
  name: string
  paved: boolean
  half: number
  n: number
  x: Float32Array
  z: Float32Array
  y: Float32Array
  bank: Float32Array
  flag: Uint8Array
  tx: Float32Array
  tz: Float32Array
  s: Float32Array
  lengthM: number
}

export type EndSpec =
  | { at: [number, number] }
  | { join: [number, number] }

export interface EdgeSpec {
  id: string
  name: string
  paved: boolean
  half: number
  via: EndSpec[]
  maxGrade?: number
  tunnel?: boolean
  smooth?: number
}

export interface RingSpec {
  id: string
  name: string
  half: number
  offsetM: number
  waypoints: number
}

export interface RoadHit {
  edge: number
  i: number
  t: number
  dist: number
  lateral: number
  x: number
  z: number
  y: number
  tx: number
  tz: number
}

export class RoadNetwork {
  readonly edges: RoadEdge[] = []
  private readonly cell = 24
  private buckets = new Map<number, number[]>()

  private key(cx: number, cz: number) {
    return (cx + 600) * 2000 + (cz + 600)
  }

  add(e: RoadEdge) {
    const idx = this.edges.length
    this.edges.push(e)
    for (let i = 0; i < e.n; i++) {
      const k = this.key(Math.floor(e.x[i] / this.cell), Math.floor(e.z[i] / this.cell))
      let b = this.buckets.get(k)
      if (!b) this.buckets.set(k, (b = []))
      b.push(idx, i)
    }
  }

  project(x: number, z: number, maxDist = 60): RoadHit | null {
    const cx = Math.floor(x / this.cell)
    const cz = Math.floor(z / this.cell)
    const r = Math.ceil(maxDist / this.cell)
    let best: RoadHit | null = null
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        const b = this.buckets.get(this.key(cx + dx, cz + dz))
        if (!b) continue
        for (let q = 0; q < b.length; q += 2) {
          const e = this.edges[b[q]]
          const i = b[q + 1]
          for (const [a, c] of [
            [i - 1, i],
            [i, i + 1],
          ]) {
            if (a < 0 || c >= e.n) continue
            const ax = e.x[a]
            const az = e.z[a]
            const sx = e.x[c] - ax
            const sz = e.z[c] - az
            const len2 = sx * sx + sz * sz
            const t = clamp(((x - ax) * sx + (z - az) * sz) / len2, 0, 1)
            const px = ax + sx * t
            const pz = az + sz * t
            const d = Math.hypot(x - px, z - pz)
            if (d > maxDist || (best && d >= best.dist)) continue
            const inv = 1 / Math.sqrt(len2)
            const tx = sx * inv
            const tz = sz * inv
            best = {
              edge: b[q],
              i: a,
              t,
              dist: d,
              lateral: (x - px) * -tz + (z - pz) * tx,
              x: px,
              z: pz,
              y: lerp(e.y[a], e.y[c], t),
              tx,
              tz,
            }
          }
        }
      }
    return best
  }
}

const avg = (a: Float32Array, r: number, passes: number) => {
  const n = a.length
  let src = a
  for (let p = 0; p < passes; p++) {
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let s = 0
      let c = 0
      for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) {
        s += src[k]
        c++
      }
      out[i] = s / c
    }
    src = out
  }
  return src
}

function limitGrade(
  y: Float32Array,
  gd: number,
  pin0: number | null,
  pin1: number | null,
  flat?: Uint8Array,
) {
  const n = y.length
  for (let it = 0; it < 60; it++) {
    let moved = 0
    if (pin0 !== null) y[0] = pin0
    for (let i = 1; i < n; i++) {
      if (flat && flat[i]) continue
      const v = clamp(y[i], y[i - 1] - gd, y[i - 1] + gd)
      moved = Math.max(moved, Math.abs(v - y[i]))
      y[i] = v
    }
    if (pin1 !== null) y[n - 1] = pin1
    for (let i = n - 2; i >= 0; i--) {
      if (flat && flat[i]) continue
      const v = clamp(y[i], y[i + 1] - gd, y[i + 1] + gd)
      moved = Math.max(moved, Math.abs(v - y[i]))
      y[i] = v
    }
    if (moved < 0.002) break
  }
}

export interface BuildEnv {
  hm: Heightmap
  gen: TerrainGen
  hydro: Hydrology
  cfg: RoadConfig
  seed: number
}

export class NetworkBuilder {
  readonly net = new RoadNetwork()
  private readonly grid: PlanGrid
  private readonly baseMult: Float32Array
  private readonly pre: Heightmap

  constructor(private readonly env: BuildEnv) {
    const { hm, hydro } = env
    this.pre = new Heightmap(hm.cfg, hm.data.slice())
    this.grid = new PlanGrid(hm, 24, hm.half)
    const g = this.grid
    const n = g.n
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * n + i
        const x = g.wx(i)
        const z = g.wz(j)
        if (g.h[k] < 2.6) g.blocked[k] = 1
        if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 10) g.blocked[k] = 1
        const rv = hydro.riverNear(x, z)
        if (rv.dist < rv.halfW + 32) g.mult[k] = rv.dist < rv.halfW + 14 ? 40 : 14
      }
    this.baseMult = g.mult.slice()
  }

  // kept for reference: reuse of existing corridors made spurs run along the
  // parent road. Junctions are now trimmed explicitly instead.
  // @ts-ignore unused
  private discount(e: RoadEdge) {
    const g = this.grid
    const n = g.n
    for (let i = 0; i < e.n; i += 2) {
      const ci = g.ix(e.x[i])
      const cj = g.iz(e.z[i])
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const k = (cj + dj) * n + ci + di
          if (k >= 0 && k < n * n) g.mult[k] = Math.min(g.mult[k], 0.38)
        }
    }
  }

  private resolve(s: EndSpec): { p: Pt; pin: number | null } {
    if ("join" in s) {
      // Seeds change the coastline, so a site can end up far from the ring.
      // Search widely and, if there is still no road, start the spur at the
      // site itself instead of aborting world generation.
      const h = this.net.project(s.join[0], s.join[1], 1200)
      if (!h) return { p: { x: s.join[0], z: s.join[1] }, pin: null }
      return { p: { x: h.x, z: h.z }, pin: h.y }
    }
    return { p: { x: s.at[0], z: s.at[1] }, pin: null }
  }

  /** Straight-line fallback when A* cannot find a corridor on a rough seed. */
  private straight(a: Pt, b: Pt): Pt[] {
    const d = Math.hypot(b.x - a.x, b.z - a.z)
    const n = Math.max(2, Math.ceil(d / 24))
    const out: Pt[] = []
    for (let i = 0; i <= n; i++) {
      const t = i / n
      out.push({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) })
    }
    return out
  }

  private finish(
    spec: { id: string; name: string; paved: boolean; half: number; tunnel?: boolean; smooth?: number },
    raw: Pt[],
    pin0: number | null,
    pin1: number | null,
    closed = false,
  ) {
    const { cfg, hydro } = this.env
    const sm0 = relaxCurvature(
      smoothPath(
        resample(chaikin(raw, spec.smooth ?? 3, closed), cfg.sampleM),
        spec.paved ? 5 : 4,
        spec.paved ? 40 : 26,
        closed,
      ),
      spec.paved ? 34 : 22,
      cfg.sampleM,
      closed,
    )
    // relaxation nudges single points; finish with a light low-pass so the
    // centreline is a clean curve (no sample-to-sample wobble)
    const sm = resample(smoothPath(sm0, 4, 30, closed, 5), cfg.sampleM)
    const n = sm.length
    const e: RoadEdge = {
      id: spec.id,
      name: spec.name,
      paved: spec.paved,
      half: spec.half,
      n,
      x: new Float32Array(n),
      z: new Float32Array(n),
      y: new Float32Array(n),
      bank: new Float32Array(n),
      flag: new Uint8Array(n),
      tx: new Float32Array(n),
      tz: new Float32Array(n),
      s: new Float32Array(n),
      lengthM: 0,
    }
    for (let i = 0; i < n; i++) {
      e.x[i] = sm[i].x
      e.z[i] = sm[i].z
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1)
      const b = Math.min(n - 1, i + 1)
      const dx = e.x[b] - e.x[a]
      const dz = e.z[b] - e.z[a]
      const l = Math.hypot(dx, dz) || 1
      e.tx[i] = dx / l
      e.tz[i] = dz / l
      if (i > 0) e.s[i] = e.s[i - 1] + Math.hypot(e.x[i] - e.x[i - 1], e.z[i] - e.z[i - 1])
    }
    e.lengthM = e.s[n - 1]
    const base = new Float32Array(n)
    for (let i = 0; i < n; i++) base[i] = this.pre.sample(e.x[i], e.z[i])
    let y = avg(base, 10, 2)
    for (let i = 0; i < n; i++) {
      const rv = hydro.riverNear(e.x[i], e.z[i])
      if (rv.dist < rv.halfW + 4 && Math.abs(base[i] - rv.level) < 9) e.flag[i] = FLAG_BRIDGE
    }
    const grow = (f: number, by: number) => {
      const src = e.flag.slice()
      for (let i = 0; i < n; i++)
        if (src[i] & f)
          for (let k = Math.max(0, i - by); k <= Math.min(n - 1, i + by); k++) e.flag[k] |= f
    }
    grow(FLAG_BRIDGE, 6)
    if (spec.tunnel) {
      let top = -1
      let at = Math.floor(n / 2)
      for (let i = Math.floor(n * 0.2); i < Math.floor(n * 0.8); i++)
        if (base[i] > top) {
          top = base[i]
          at = i
        }
      const half = Math.round(150 / cfg.sampleM)
      for (let i = Math.max(2, at - half); i < Math.min(n - 2, at + half); i++) e.flag[i] |= FLAG_TUNNEL
    }
    const flat = new Uint8Array(n)
    // wherever this road runs over another one, force the same height so the
    // two ribbons meet flush (a real at-grade intersection, no overlap/float)
    const cross = new Float32Array(n).fill(NaN)
    for (let i = 0; i < n; i++) {
      const h = this.net.project(e.x[i], e.z[i], spec.half + 9)
      if (h && Math.abs(h.y - base[i]) < 4) cross[i] = h.y
    }
    const straighten = () => {
      let i = 0
      while (i < n) {
        if (!e.flag[i]) {
          i++
          continue
        }
        let j = i
        while (j < n && e.flag[j]) j++
        const a = Math.max(0, i - 1)
        const b = Math.min(n - 1, j)
        // a span between two very different heights can't be level; let the
        // grade limiter ramp it instead of forcing a cliff
        if (Math.abs(y[b] - y[a]) / Math.max(1, b - a) > cfg.maxGrade * cfg.sampleM * 0.9) {
          i = j
          continue
        }
        for (let k = i; k < j; k++) {
          const t = (k - a) / Math.max(1, b - a)
          y[k] = lerp(y[a], y[b], t)
          flat[k] = 1
        }
        i = j
      }
      for (let i = 0; i < n; i++)
        if (!Number.isNaN(cross[i])) {
          y[i] = cross[i]
          flat[i] = 1
        }
    }
    const gd = cfg.maxGrade * cfg.sampleM * 0.9
    if (closed) {
      pin0 = pin1 = (y[0] + y[n - 1]) / 2
    }
    // Ramp away from pinned junction heights at a drivable grade first, so
    // later level sections (tunnel/bridge) are reachable from the junction.
    if (pin0 !== null)
      for (let i = 0; i < n; i++) y[i] = clamp(y[i], pin0 - gd * 0.85 * i, pin0 + gd * 0.85 * i)
    if (pin1 !== null)
      for (let i = 0; i < n; i++) {
        const k = n - 1 - i
        y[k] = clamp(y[k], pin1 - gd * 0.85 * i, pin1 + gd * 0.85 * i)
      }
    if (pin0 !== null) y[0] = pin0
    if (pin1 !== null) y[n - 1] = pin1
    straighten()
    limitGrade(y, gd, pin0, pin1, flat)
    y = avg(y, 3, 2)
    if (pin0 !== null) for (let i = 0; i < 4; i++) y[i] = lerp(pin0, y[i], i / 4)
    if (pin1 !== null) for (let i = 0; i < 4; i++) y[n - 1 - i] = lerp(pin1, y[n - 1 - i], i / 4)
    straighten()
    if (pin0 !== null) y[0] = pin0
    if (pin1 !== null) y[n - 1] = pin1
    limitGrade(y, cfg.maxGrade * cfg.sampleM, pin0, pin1, flat)
    for (let i = 0; i < n; i++) e.y[i] = y[i]
    // Where this road overlaps an existing one (junction / crossing) its surface
    // must be exactly that road's surface, or the car meets a kerb-sized step.
    for (let i = 0; i < n; i++) {
      const reach = spec.half + 14
      const h = this.net.project(e.x[i], e.z[i], reach)
      if (!h) continue
      const pe = this.net.edges[h.edge]
      const lat = (e.x[i] - h.x) * -h.tz + (e.z[i] - h.z) * h.tx
      const yp = h.y - pe.bank[h.i] * clamp(lat, -pe.half, pe.half)
      const inner = pe.half + spec.half + 1
      const w = (1 - smoothstep(inner, inner + 26, h.dist)) * (1 - smoothstep(0.8, 2.5, Math.abs(h.y - e.y[i])))
      if (w > 0) e.y[i] = lerp(e.y[i], yp, w)
    }
    limitGrade(e.y, cfg.maxGrade * cfg.sampleM * 0.97, null, null)
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2)
      const b = Math.min(n - 1, i + 2)
      let d = Math.atan2(e.tz[b], e.tx[b]) - Math.atan2(e.tz[a], e.tx[a])
      while (d > Math.PI) d -= Math.PI * 2
      while (d < -Math.PI) d += Math.PI * 2
      const kappa = d / Math.max(1e-3, e.s[b] - e.s[a])
      e.bank[i] = spec.paved ? clamp(kappa * 2.6, -0.065, 0.065) : 0
    }
    const bk = avg(e.bank, 6, 2)
    for (let i = 0; i < n; i++) e.bank[i] = bk[i]
    // Match the parent road's whole surface plane at an at-grade junction.
    // Matching only the centreline is not enough: parents are often on a
    // grade, so a flat cross-section cuts through them and one corner of the
    // junction floats while the other sinks. Tilt the joining cross-section
    // to the parent's grade + bank, fading it out along the approach.
    for (let i = 0; i < n; i++) {
      const h = this.net.project(e.x[i], e.z[i], spec.half + 12)
      if (!h || Math.abs(h.y - e.y[i]) > 3) continue
      const pe = this.net.edges[h.edge]
      const w = 1 - smoothstep(pe.half + 2, pe.half + 14, Math.abs(h.lateral))
      if (w <= 0) continue
      const jm = Math.max(0, h.i - 1)
      const jp = Math.min(pe.n - 1, h.i + 1)
      const grade = (pe.y[jp] - pe.y[jm]) / Math.max(1e-3, pe.s[jp] - pe.s[jm])
      const nx = -e.tz[i]
      const nz = e.tx[i]
      const along = nx * h.tx + nz * h.tz
      const across = nx * -h.tz + nz * h.tx
      const target = pe.bank[h.i] * across - grade * along
      e.bank[i] = lerp(e.bank[i], clamp(target, -0.16, 0.16), w)
    }
    this.net.add(e)
    return e
  }

  ring(spec: RingSpec) {
    const { gen, hm } = this.env
    const g = this.grid
    const n = g.n
    const F0 = spec.offsetM
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const f = gen.coast(g.wx(i), g.wz(j))
        const q = (f - F0) / 160
        g.mult[j * n + i] = this.baseMult[j * n + i] * (1 + 2.2 * q * q)
      }
    const wps: Pt[] = []
    for (let a = 0; a < spec.waypoints; a++) {
      const ang = (a / spec.waypoints) * Math.PI * 2
      let found: Pt | null = null
      for (let r = 3600; r > 100; r -= 12) {
        const x = Math.cos(ang) * r
        const z = Math.sin(ang) * r
        if (gen.coast(x, z) >= F0) {
          found = { x, z }
          break
        }
      }
      if (found) wps.push(found)
    }
    wps.push(wps[0])
    let all: Pt[] = []
    for (let i = 0; i + 1 < wps.length; i++) {
      let p: Pt[] | null = null
      for (const grade of [0.1, 0.12, 0.15, 0.2, 0.3, 0.45]) {
        p = planPath(g, wps[i], wps[i + 1], { maxGrade: grade })
        if (p) break
      }
      if (!p) p = this.straight(wps[i], wps[i + 1])
      all = all.concat(i === 0 ? p : p.slice(1))
    }
    g.mult.set(this.baseMult)
    all = eraseLoops(all.slice(0, -1), 30, 40)
    const e = this.finish(
      { id: spec.id, name: spec.name, paved: true, half: spec.half, smooth: 3 },
      all,
      null,
      null,
      true,
    )
    void hm
    return e
  }

  edge(spec: EdgeSpec) {
    const { cfg } = this.env
    const g = this.grid
    const ends = spec.via.map((v) => this.resolve(v))
    // Keep new roads off existing ones (except at their own junction ends):
    // two roads sharing ground at different heights is what made stacked ribbons.
    const pen: number[] = []
    {
      const n = g.n
      const keep = [ends[0].p, ends[ends.length - 1].p]
      for (const o of this.net.edges)
        for (let i = 0; i < o.n; i += 2) {
          if (keep.some((q) => Math.hypot(q.x - o.x[i], q.z - o.z[i]) < 90)) continue
          const ci = g.ix(o.x[i])
          const cj = g.iz(o.z[i])
          for (let dj = -1; dj <= 1; dj++)
            for (let di = -1; di <= 1; di++) {
              const k = (cj + dj) * n + ci + di
              if (k >= 0 && k < n * n) {
                pen.push(k)
                g.mult[k] *= 60
              }
            }
        }
    }
    let all: Pt[] = []
    for (let i = 0; i + 1 < ends.length; i++) {
      let p: Pt[] | null = null
      const g0 = spec.maxGrade ?? cfg.maxGrade * 0.8
      for (const grade of [g0, g0 * 1.2, g0 * 1.5, g0 * 2, g0 * 3, 0.5]) {
        p = planPath(g, ends[i].p, ends[i + 1].p, { maxGrade: grade })
        if (p) break
      }
      if (!p) p = this.straight(ends[i].p, ends[i + 1].p)
      all = all.concat(i === 0 ? p : p.slice(1))
    }
    g.mult.set(this.baseMult)
    all = eraseLoops(all, 30)
    all[0] = ends[0].p
    all[all.length - 1] = ends[ends.length - 1].p
    let pin0 = ends[0].pin
    let pin1 = ends[ends.length - 1].pin
    // A junction must be a clean branch: drop the stretch where the new road
    // merely runs beside its parent and attach where it actually departs.
    const trim = (path: Pt[], rev: boolean): { path: Pt[]; pin: number | null } => {
      const P = rev ? path.slice().reverse() : path.slice()
      let f = 0
      while (f < P.length - 3 && this.net.project(P[f].x, P[f].z, TRIM_D)) f++
      if (f === 0) return { path, pin: null }
      const hit = this.net.project(P[f - 1].x, P[f - 1].z, TRIM_D)
      if (!hit) return { path, pin: null }
      // Attach at the parent's NEAR EDGE, not its centreline. Ending on the
      // centreline lays half a ribbon (with its centre dashes and white edge
      // lines) across the parent road — the "road on top of a road" artifact.
      // A small overlap keeps the two surfaces joined with no gap.
      const pe = this.net.edges[hit.edge]
      // Use the point where the path has clearly left the parent to pick the
      // approach side. P[f-1] can still sit on the far side of the parent,
      // which would put the attach point there and make the path double back.
      const depart = P[Math.min(f, P.length - 1)]
      const dx = depart.x - hit.x
      const dz = depart.z - hit.z
      const dl = Math.hypot(dx, dz) || 1
      const ux = dx / dl
      const uz = dz / dl
      // On an oblique junction the new road's end cross-section is skewed:
      // its corners reach past the parent's edge unless we attach deeper in.
      const skew = Math.abs(ux * hit.tx + uz * hit.tz) * spec.half
      const setback = Math.max(0, pe.half - 0.8 - skew)
      const x = hit.x + ux * setback
      const z = hit.z + uz * setback
      const lat = (x - hit.x) * -hit.tz + (z - hit.z) * hit.tx
      const pin = hit.y - pe.bank[hit.i] * lat
      const out = [{ x, z }, ...P.slice(f)]
      return { path: rev ? out.reverse() : out, pin }
    }
    if ("join" in spec.via[0]) {
      const t = trim(all, false)
      if (t.pin !== null) {
        all = t.path
        pin0 = t.pin
      }
    }
    if ("join" in spec.via[spec.via.length - 1]) {
      const t = trim(all, true)
      if (t.pin !== null) {
        all = t.path
        pin1 = t.pin
      }
    }
    return this.finish(spec, all, pin0, pin1)
  }
}

export function carveNetwork(hm: Heightmap, net: RoadNetwork) {
  const c = hm.cfg.cellM
  const stride = hm.stride
  const size = hm.data.length
  const bestD = new Float32Array(size).fill(Infinity)
  const tgtY = new Float32Array(size)
  const coreOf = new Float32Array(size)
  const moundY = new Float32Array(size).fill(-Infinity)
  const moundD = new Float32Array(size).fill(Infinity)
  const ceilY = new Float32Array(size).fill(Infinity)
  for (const e of net.edges) {
    const core = e.half + 3.2
    for (let i = 0; i + 1 < e.n; i++) {
      const tunnel = (e.flag[i] & FLAG_TUNNEL) !== 0 && (e.flag[i + 1] & FLAG_TUNNEL) !== 0
      const bridge = (e.flag[i] & FLAG_BRIDGE) !== 0 && (e.flag[i + 1] & FLAG_BRIDGE) !== 0
      const ax = e.x[i]
      const az = e.z[i]
      const sx = e.x[i + 1] - ax
      const sz = e.z[i + 1] - az
      const len2 = sx * sx + sz * sz
      const reach = tunnel ? 34 : core + 46
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + sx) - reach + hm.half) / c))
      const i1 = Math.min(stride - 1, Math.ceil((Math.max(ax, ax + sx) + reach + hm.half) / c))
      const j0 = Math.max(0, Math.floor((Math.min(az, az + sz) - reach + hm.half) / c))
      const j1 = Math.min(stride - 1, Math.ceil((Math.max(az, az + sz) + reach + hm.half) / c))
      const inv = 1 / Math.sqrt(len2)
      const nx = -sz * inv
      const nz = sx * inv
      for (let j = j0; j <= j1; j++)
        for (let ii = i0; ii <= i1; ii++) {
          const px = hm.worldX(ii)
          const pz = hm.worldZ(j)
          const t = clamp(((px - ax) * sx + (pz - az) * sz) / len2, 0, 1)
          const qx = ax + sx * t
          const qz = az + sz * t
          const d = Math.hypot(px - qx, pz - qz)
          const k = j * stride + ii
          const yc = lerp(e.y[i], e.y[i + 1], t)
          if (tunnel) {
            if (d < 32 && d <= moundD[k]) {
              moundY[k] = yc + 10.5
              moundD[k] = d
            }
            continue
          }
          if (bridge) {
            // keep the valley under a bridge open: terrain must stay well
            // below the deck, with slopes rising away from it
            const inner = [-3, -2, -1, 0, 1, 2, 3, 4].every((o) => {
              const q = i + o
              return q < 0 || q >= e.n || (e.flag[q] & FLAG_BRIDGE) !== 0
            })
            if (inner && d < e.half + 22) {
              const c0 = yc - 4.2 - Math.max(0, d - (e.half + 2)) * 0.65
              if (c0 < ceilY[k]) ceilY[k] = c0
            }
            continue
          }
          if (d < bestD[k]) {
            const lat = (px - qx) * nx + (pz - qz) * nz
            const bank = lerp(e.bank[i], e.bank[i + 1], t)
            bestD[k] = d
            tgtY[k] = yc - bank * clamp(lat, -core, core) - 0.12
            coreOf[k] = core
          }
        }
    }
  }
  for (let k = 0; k < size; k++) {
    const orig = hm.data[k]
    let h = orig
    const d = bestD[k]
    if (isFinite(d)) {
      const core = coreOf[k]
      const diff = orig - tgtY[k]
      const bankW = clamp(Math.abs(diff) * (diff > 0 ? 2.1 : 2.8), 5, 60) // gentler banks: no stair-step terraces
      const w = 1 - smoothstep(core, core + bankW, d)
      h = lerp(orig, tgtY[k], w)
    }
    if (ceilY[k] < 1e8 && !(isFinite(d) && d < coreOf[k] + 3)) h = Math.min(h, ceilY[k])
    if (moundY[k] > -1e8) {
      const w = 1 - smoothstep(14, 32, moundD[k])
      const raised = lerp(h, Math.max(h, moundY[k]), w)
      h = Math.max(h, raised)
    }
    hm.data[k] = h
  }
  // The carve picks the nearest road per cell, so where two roads at different heights
  // (a lay-by above or below its main road, a switchback) compete, the banks show hard
  // terraces. Relax only the bank cells, never the road bed (d < core), so the driving
  // surface stays exact while the hillside flows between the roads.
  {
    const bank = (k: number) => isFinite(bestD[k]) && bestD[k] > coreOf[k] + 5
    for (let pass = 0; pass < 3; pass++) {
      const src = Float32Array.from(hm.data)
      for (let j = 1; j < stride - 1; j++)
        for (let ii = 1; ii < stride - 1; ii++) {
          const k = j * stride + ii
          if (!bank(k) || moundY[k] > -1e8 || ceilY[k] < 1e8) continue
          let sum = 0
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += src[k + dj * stride + di]
          hm.data[k] = lerp(src[k], sum / 9, 0.6)
        }
    }
  }
  // Open the tunnel portals. The mound above a tunnel extends past its ends,
  // burying the last stretch of the approach road. Cut a notch back down to
  // road level at both ends of every tunnel run, tapering into the hillside.
  // Road samples are 3 m apart, so ~9 samples is a 27 m portal taper. Must be
  // strictly greater than the 4 used as smoothstep's lower edge below.
  const portalN = 9
  for (const e of net.edges) {
    let i = 0
    while (i < e.n) {
      if (!(e.flag[i] & FLAG_TUNNEL)) { i++; continue }
      let j = i
      while (j < e.n && (e.flag[j] & FLAG_TUNNEL)) j++
      for (let k = Math.max(0, i - portalN); k <= Math.min(e.n - 1, j + portalN); k++) {
        const portalDist = Math.min(Math.abs(k - i), Math.abs(k - j))
        const wBig = smoothstep(4, portalN, portalDist)
        if (!Number.isFinite(wBig) || wBig >= 1) continue
        const yc = e.y[k] - 0.12
        const core = e.half + 3.2
        const reach = core + 20
        const i0 = Math.max(0, Math.floor((e.x[k] - reach + hm.half) / c))
        const i1 = Math.min(stride - 1, Math.ceil((e.x[k] + reach + hm.half) / c))
        const j0 = Math.max(0, Math.floor((e.z[k] - reach + hm.half) / c))
        const j1 = Math.min(stride - 1, Math.ceil((e.z[k] + reach + hm.half) / c))
        for (let zz = j0; zz <= j1; zz++)
          for (let xx = i0; xx <= i1; xx++) {
            const d = Math.hypot(hm.worldX(xx) - e.x[k], hm.worldZ(zz) - e.z[k])
            const w = (1 - smoothstep(core, reach, d)) * (1 - wBig)
            if (w <= 0) continue
            const idx = zz * stride + xx
            hm.data[idx] = Math.min(hm.data[idx], lerp(hm.data[idx], yc, w))
          }
      }
      i = j
    }
  }
}

export interface PlacedPullout {
  id: string
  kind: "viewpoint" | "gas" | "parking"
  label: string
  edge: number
  x: number
  y: number
  z: number
  yaw: number
  nx: number
  nz: number
  side: number
}

export function addPullouts(
  net: RoadNetwork,
  specs: readonly { id: string; kind: "viewpoint" | "gas" | "parking"; near: [number, number]; side: 1 | -1; label: string }[],
): PlacedPullout[] {
  const out: PlacedPullout[] = []
  for (const sp of specs) {
    const hit = net.project(sp.near[0], sp.near[1], 400)
    if (!hit) continue
    const e = net.edges[hit.edge]
    const n = 8
    if (e.n < n * 2 + 3) continue
    const i0 = clamp(hit.i, n + 1, e.n - n - 2)
    const padHalf = 5.6
    const off = sp.side * (e.half + padHalf - 0.6)
    const len = n * 2 + 1
    const pe: RoadEdge = {
      id: sp.id,
      name: sp.label,
      paved: true,
      half: padHalf,
      n: len,
      x: new Float32Array(len),
      z: new Float32Array(len),
      y: new Float32Array(len),
      bank: new Float32Array(len),
      flag: new Uint8Array(len),
      tx: new Float32Array(len),
      tz: new Float32Array(len),
      s: new Float32Array(len),
      lengthM: 0,
    }
    for (let q = 0; q < len; q++) {
      const k = i0 - n + q
      const nx = -e.tz[k]
      const nz = e.tx[k]
      pe.x[q] = e.x[k] + nx * off
      pe.z[q] = e.z[k] + nz * off
      pe.y[q] = e.y[k] - e.bank[k] * off
      pe.tx[q] = e.tx[k]
      pe.tz[q] = e.tz[k]
      pe.s[q] = q * 3
    }
    pe.lengthM = (len - 1) * 3
    net.add(pe)
    const mid = i0
    out.push({
      id: sp.id,
      kind: sp.kind,
      label: sp.label,
      edge: net.edges.length - 1,
      x: pe.x[n],
      y: pe.y[n],
      z: pe.z[n],
      yaw: Math.atan2(-e.tz[mid], e.tx[mid]),
      nx: -e.tz[mid] * sp.side,
      nz: e.tx[mid] * sp.side,
      side: sp.side,
    })
  }
  return out
}
