/**
 * Generic, map-independent procedural road-junction system.
 *
 * Roads arrive as sampled centrelines (see `RoadView`). The module:
 *   1. detects every at-grade meeting of two roads (cross / T / Y / multi-way,
 *      at endpoints or mid-segment) from corridor overlap,
 *   2. clips each road ribbon back to a shared "mouth" cross-section,
 *   3. emits the analytic UNION of the arm corridors straight into the road
 *      mesh itself — there is no second junction material or separate patch.
 *      Junction vertices carry road-local UVs, so the road's own texture and
 *      lane markings run continuously through the merged intersection.
 *
 * It knows nothing about a particular map, heightmap or physics engine. The
 * caller supplies `heightAt(x,z)` and `uvAt(x,z)` samplers and the road buffers.
 * Everything is deterministic and free of random input.
 */

export interface RoadView {
  id: string
  paved: boolean
  half: number
  n: number
  x: Float32Array
  z: Float32Array
  y: Float32Array
  bank: Float32Array
  tx: Float32Array
  tz: Float32Array
  s: Float32Array
  /** Lane count (default 2). */
  lanes?: number
  /** Vertical offset the road ribbon is drawn with (z-fight separation). */
  yOff?: number
}

export interface MeshSink {
  vert(x: number, y: number, z: number, c: [number, number, number], u?: number, v?: number): number
  tri(a: number, b: number, c: number): void
}

export interface JunctionInfo {
  x: number
  z: number
  arms: number
  radius: number
  roads: string[]
  /** Exact mouth-corner positions of the surviving arms (seam checkpoints). */
  mouths: { x: number; z: number }[]
  /** Which road buffer received this merged junction (paved wins over dirt). */
  paved: boolean
  /** Closed outer outline (mouth corners + kerb returns), CCW in XZ. */
  outline: { x: number; z: number }[]
  /** Surface height of this junction at a point (blend used for its vertices). */
  heightAt: (x: number, z: number) => number
}

export interface JunctionResult {
  /** Per-road, inclusive sample-index spans to omit from the road ribbon. */
  trims: [number, number][][]
  /** Per-sample apron scale: 0 at a mouth (flush with the junction), ramps to 1. */
  apron: Float32Array[]
  /** Per-segment flag: ribbon segment lies over a junction surface and must draw plain asphalt. */
  plainSeg: Uint8Array[]
  /** Height of the junction surface at (x,z) if that point is inside any junction outline, else null. */
  surfaceAt: (x: number, z: number) => number | null
  /** Number of junction surfaces built. */
  count: number
  /** Per-built-junction diagnostics (also used by the test suite). */
  info: JunctionInfo[]
}

const JOIN_Y = 3.5 // grade-separated roads (>3.5 m apart) never form a junction
const CORRIDOR_PAD = 2.0
const CLUSTER_DIST = 26
const CELL = 16
const MIN_SIN = 0.2 // ~11.5 deg: near-parallel overlaps are lay-bys, not junctions
const WHITE: [number, number, number] = [1, 1, 1]
const APRON_RAMP = 4

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

interface Candidate {
  x: number
  z: number
  e: number
  o: number
}

interface Cluster {
  x: number
  z: number
  roads: Set<number>
  arms: { px: number; pz: number; ux: number; uz: number }[]
}

/** Closest point on a road centreline to (x,z), with its lateral and height. */
function projectOnEdge(o: RoadView, x: number, z: number) {
  let d = Infinity
  let lateral = 0
  let y = o.y[0] ?? 0
  for (let i = 0; i + 1 < o.n; i++) {
    const ax = o.x[i]
    const az = o.z[i]
    const sx = o.x[i + 1] - ax
    const sz = o.z[i + 1] - az
    const l2 = sx * sx + sz * sz
    if (l2 < 1e-9) continue
    const t = clamp(((x - ax) * sx + (z - az) * sz) / l2, 0, 1)
    const px = ax + sx * t
    const pz = az + sz * t
    const dd = Math.hypot(x - px, z - pz)
    if (dd < d) {
      d = dd
      const inv = 1 / Math.sqrt(l2)
      lateral = (x - px) * -sz * inv + (z - pz) * sx * inv
      y = lerp(o.y[i], o.y[i + 1], t)
    }
  }
  return { d, lateral, y }
}

/** Find overlapping, non-parallel road pairs and cluster them into junctions. */
export function detectJunctions(roads: RoadView[]): Cluster[] {
  const buckets = new Map<number, { e: number; i: number }[]>()
  const key = (cx: number, cz: number) => (cx + 4096) * 8192 + cz + 4096
  roads.forEach((e, ei) => {
    for (let i = 0; i < e.n; i++) {
      const k = key(Math.floor(e.x[i] / CELL), Math.floor(e.z[i] / CELL))
      let b = buckets.get(k)
      if (!b) buckets.set(k, (b = []))
      b.push({ e: ei, i })
    }
  })

  const candidates: Candidate[] = []
  roads.forEach((e, ei) => {
    for (let i = 0; i < e.n; i++) {
      const cx = Math.floor(e.x[i] / CELL)
      const cz = Math.floor(e.z[i] / CELL)
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const b = buckets.get(key(cx + dx, cz + dz))
          if (!b) continue
          for (const q of b) {
            const oi = q.e
            if (oi === ei) continue
            const j = q.i
            const o = roads[oi]
            const ddx = e.x[i] - o.x[j]
            const ddz = e.z[i] - o.z[j]
            const reach = e.half + o.half + 4
            if (Math.abs(ddx) > reach || Math.abs(ddz) > reach) continue
            if (Math.abs(e.y[i] - o.y[j]) > JOIN_Y) continue
            // Cross/T/Y meet at an angle. Parallel overlaps are slip roads or
            // pull-outs and must not produce a junction polygon.
            const sinA = Math.abs(e.tx[i] * o.tz[j] - e.tz[i] * o.tx[j])
            // Near-parallel overlaps are lay-bys... unless a road END runs into the other
            // (a tangential merge), which still needs a proper merge surface.
            const nearEnd = i <= 3 || i >= e.n - 4 || j <= 3 || j >= o.n - 4
            if (sinA < (nearEnd ? 0.05 : MIN_SIN)) continue
            const li = ddx * -o.tz[j] + ddz * o.tx[j]
            const lj = -ddx * -e.tz[i] - ddz * e.tx[i]
            if (Math.abs(li) > o.half + CORRIDOR_PAD || Math.abs(lj) > e.half + CORRIDOR_PAD) continue
            candidates.push({ x: (e.x[i] + o.x[j]) * 0.5, z: (e.z[i] + o.z[j]) * 0.5, e: ei, o: oi })
          }
        }
    }
  })

  const clusters: Cluster[] = []
  for (const c of candidates) {
    let best = -1
    let bd = CLUSTER_DIST * CLUSTER_DIST
    for (let k = 0; k < clusters.length; k++) {
      const g = clusters[k]
      const d = (g.x - c.x) ** 2 + (g.z - c.z) ** 2
      if (d < bd) { bd = d; best = k }
    }
    if (best < 0) {
      clusters.push({ x: c.x, z: c.z, roads: new Set([c.e, c.o]), arms: [] })
    } else {
      const g = clusters[best]
      const n = g.roads.has(c.e) || g.roads.has(c.o) ? 1 : 0
      if (n) {
        // keep centre near the road intersection, not the candidate centroid
        g.x = lerp(g.x, c.x, 0.25)
        g.z = lerp(g.z, c.z, 0.25)
      }
      g.roads.add(c.e)
      g.roads.add(c.o)
    }
  }
  // Two clusters claimed by the same road a short distance apart are one
  // intersection area (e.g. a through road with two side roads close together).
  // Left separate they would build overlapping polygons and conflicting ribbon
  // trims, so merge them and let a single multi-arm surface cover the area.
  for (let pass = 0; pass < 4; pass++) {
    let merged = false
    for (let i = 0; i < clusters.length && !merged; i++)
      for (let j = i + 1; j < clusters.length; j++) {
        const A = clusters[i]
        const B = clusters[j]
        if ((A.x - B.x) ** 2 + (A.z - B.z) ** 2 > 30 * 30) continue
        let share = false
        for (const r of A.roads) if (B.roads.has(r)) { share = true; break }
        if (!share) continue
        for (const r of B.roads) A.roads.add(r)
        A.x = (A.x + B.x) * 0.5
        A.z = (A.z + B.z) * 0.5
        clusters.splice(j, 1)
        merged = true
        break
      }
    if (!merged) break
  }
  return clusters
}

/** Least-squares intersection of the arm centre-lines. */
function refineCenter(g: Cluster) {
  let axx = 0
  let axz = 0
  let azz = 0
  let bx = 0
  let bz = 0
  for (const arm of g.arms) {
    axx += 1 - arm.ux * arm.ux
    axz += -arm.ux * arm.uz
    azz += 1 - arm.uz * arm.uz
    const dp = arm.px * arm.ux + arm.pz * arm.uz
    bx += arm.px - arm.ux * dp
    bz += arm.pz - arm.uz * dp
  }
  const det = axx * azz - axz * axz
  if (Math.abs(det) < 1e-3) return { x: g.x, z: g.z }
  return {
    x: (bx * azz - bz * axz) / det,
    z: (bz * axx - bx * axz) / det,
  }
}

// ---------------------------------------------------------------------------
// Surface construction
// ---------------------------------------------------------------------------

const MOUTH_PAD = 5.5 // clearance between a mouth cross-section and other roads
const FILLET_MAX = 6 // kerb-return tangent length cap (m)
const THROAT = 2.6 // marked throat depth at every mouth (m): stop line, then zebra crossing
const ZEBRA_T = 2.6
const ROWS = (t: number) => (t >= ZEBRA_T ? [0, 0.35, 0.55, 2.15, t] : [0, STOP_D1, STOP_D2, t])
const STOP_ROW = (t: number) => (t >= ZEBRA_T ? 0 : 1)
const STOP_D1 = 0.7
const STOP_D2 = 1.15
// The shared road texture (see jungle/textures.ts) has plain asphalt for
// u in ~[0.07, 0.26] and a solid white column at u ~ 0.053.
/**
 * Plain-asphalt UV for junction surfaces. The road texture's lane-free columns span
 * u in [0.08, 0.25]; a mirrored (triangle-wave) sweep across that range at the same
 * texel density as the road ribbon (≈29 px/m across, 21 px/m along) keeps the junction
 * the same speckled asphalt as the road, with no stretched or blurred patches.
 */
const asphaltUV = (x: number, z: number): [number, number] => {
  const w = (0.8 * x + 0.6 * z) / 1.5
  const tri = Math.abs((((w % 2) + 2) % 2) - 1)
  return [0.085 + 0.17 * tri, (-0.6 * x + 0.8 * z) / 24]
}
const WHITE_U = 0.053
const LINE_IN = 0.0898 // edge-line inner offset, fraction of half-width (matches texture)
const LINE_OUT = 0.1226

interface Arm {
  road: number
  mouth: number
  dir: number
  px: number // mouth centre
  pz: number
  ux: number // unit tangent pointing OUT of the junction
  uz: number
  nx: number // left normal of u (towards increasing angle)
  nz: number
  half: number
  y: number // surface height at mouth centre (incl. ribbon offset)
  slope: number // dy per metre moving outward
  bank: number // bank of the road in the ROAD's own left frame
  paved: boolean
  angle: number
  stop: boolean
  zebra?: boolean
}

interface P2 {
  x: number
  z: number
}

const cross2 = (a: P2, b: P2, c: P2) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)

function armPlane(a: Arm, x: number, z: number) {
  const along = (x - a.px) * a.ux + (z - a.pz) * a.uz
  const latRoad = ((x - a.px) * a.nx + (z - a.pz) * a.nz) * a.dir
  return a.y + a.slope * along - a.bank * latRoad
}

/** Point on an arm: lateral l (-half = clockwise side) and depth into the junction. */
function armPt(a: Arm, l: number, depth: number): P2 {
  return { x: a.px + a.nx * l - a.ux * depth, z: a.pz + a.nz * l - a.uz * depth }
}

/** Smooth kerb return between arm A's CCW kerb and arm B's CW kerb. */
function kerbReturn(A: Arm, B: Arm, a0: P2, b0: P2): P2[] {
  const dx = b0.x - a0.x
  const dz = b0.z - a0.z
  const a = -A.ux, b = -B.ux, c = -A.uz, e = -B.uz
  const det = a * e - b * c
  if (Math.abs(det) > 0.05) {
    const s = (dx * e - b * dz) / det // X = a0 - uA * s
    const sg = (a * dz - c * dx) / det // X = b0 + uB * sg
    if (s > 0.6 && sg < -0.6) {
      const k = Math.min(FILLET_MAX, s * 0.85, -sg * 0.85)
      const X = { x: a0.x - A.ux * s, z: a0.z - A.uz * s }
      const S = { x: X.x + A.ux * k, z: X.z + A.uz * k }
      const E = { x: X.x + B.ux * k, z: X.z + B.uz * k }
      const turn = Math.acos(clamp(-(A.ux * B.ux + A.uz * B.uz), -1, 1))
      const steps = Math.max(4, Math.ceil((Math.PI - turn) / (Math.PI / 14)))
      const out: P2[] = [a0]
      if (Math.hypot(S.x - a0.x, S.z - a0.z) > 0.05) out.push(S)
      for (let i = 1; i < steps; i++) {
        const t = i / steps
        const m = 1 - t
        out.push({ x: m * m * S.x + 2 * m * t * X.x + t * t * E.x, z: m * m * S.z + 2 * m * t * X.z + t * t * E.z })
      }
      if (Math.hypot(E.x - b0.x, E.z - b0.z) > 0.05) out.push(E)
      out.push(b0)
      return out
    }
  }
  return [a0, b0]
}

/** Ear clipping for a CCW polygon (fallback when it is not star-shaped). */
function earClip(pts: P2[]): number[] {
  const idx = pts.map((_, i) => i)
  const out: number[] = []
  let guard = 0
  while (idx.length > 3 && guard++ < 5000) {
    let clipped = false
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length]
      const ib = idx[k]
      const ic = idx[(k + 1) % idx.length]
      const A = pts[ia], B = pts[ib], C = pts[ic]
      if (cross2(A, B, C) <= 1e-9) continue
      let ok = true
      for (const q of idx) {
        if (q === ia || q === ib || q === ic) continue
        const Q = pts[q]
        if (cross2(A, B, Q) >= -1e-9 && cross2(B, C, Q) >= -1e-9 && cross2(C, A, Q) >= -1e-9) { ok = false; break }
      }
      if (!ok) continue
      out.push(ia, ib, ic)
      idx.splice(k, 1)
      clipped = true
      break
    }
    if (!clipped) {
      // degenerate: drop the flattest vertex
      let bk = 0, bv = Infinity
      for (let k = 0; k < idx.length; k++) {
        const v = Math.abs(cross2(pts[idx[(k + idx.length - 1) % idx.length]], pts[idx[k]], pts[idx[(k + 1) % idx.length]]))
        if (v < bv) { bv = v; bk = k }
      }
      idx.splice(bk, 1)
    }
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2])
  return out
}


function pointInLoop(x: number, z: number, poly: P2[]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c
  }
  return c
}

/** Split a self-crossing loop (bow-tie) at its first crossing into simple loops. */
function splitCrossing(loop: P2[]): P2[][] {
  const n = loop.length
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n]
    for (let j = i + 2; j < n; j++) {
      if ((j + 1) % n === i) continue
      const c = loop[j], d = loop[(j + 1) % n]
      const d1 = cross2(a, b, c), d2 = cross2(a, b, d), d3 = cross2(c, d, a), d4 = cross2(c, d, b)
      if (d1 * d2 < 0 && d3 * d4 < 0) {
        const t = d3 / (d3 - d4)
        const X = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
        const l1 = [X, ...loop.slice(i + 1, j + 1)]
        const l2 = [X, ...loop.slice(j + 1), ...loop.slice(0, i + 1)]
        return [...splitCrossing(l1), ...splitCrossing(l2)]
      }
    }
  }
  return [loop]
}

interface Vtx { x: number; z: number; arm?: number; u: number; v: number }
type Quad = [Vtx, Vtx, Vtx, Vtx]

interface Assembly {
  quads: Quad[]
  inner: P2[]
  outline: P2[]
}

/**
 * Build all junctions and merge their geometry into the road buffers.
 *
 * Per junction: arm mouths (exact ribbon cross-sections) are joined by smooth
 * kerb returns into one closed outline. The surface is made of (a) a marked
 * throat grid at every mouth (edge lines continue, stop line on stem arms),
 * (b) edge-line bands that follow the kerb returns, and (c) a plain core that
 * is fanned from the centre. Markings are part of the surface (texture
 * columns), so nothing is overlaid and nothing z-fights. Vertex heights come
 * from a blend of the arm surface planes, so the junction is continuous with
 * every road regardless of elevation differences.
 */
export function buildJunctions(
  roads: RoadView[],
  buffers: { paved: MeshSink; dirt: MeshSink },
): JunctionResult {
  const trims: [number, number][][] = roads.map(() => [])
  const apron: Float32Array[] = roads.map((r) => new Float32Array(r.n).fill(1))
  const info: JunctionInfo[] = []
  const clusters = detectJunctions(roads)

  const emit = (arms: Arm[], centre: P2, spans: Map<number, [number, number]>, T: number) => {
  const m = arms.length
  const heightAt = (x: number, z: number) => {
    let sw = 0
    let sy = 0
    for (const a of arms) {
      // distance to the mouth cross-section segment
      const lat = clamp((x - a.px) * a.nx + (z - a.pz) * a.nz, -a.half, a.half)
      const qx = a.px + a.nx * lat
      const qz = a.pz + a.nz * lat
      const w = 1 / ((x - qx) ** 2 + (z - qz) ** 2 + 0.01)
      sw += w
      sy += w * armPlane(a, x, z)
    }
    return sy / sw
  }

  const assemble = (bands: boolean): Assembly | null => {
    const quads: Quad[] = []
    const outline: P2[] = []
    const inner: P2[] = []
    const mk = (x: number, z: number, u: number, v: number, arm?: number): Vtx => ({ x, z, u, v, arm })
    const plainUV = asphaltUV
    const plain = (x: number, z: number, arm?: number) => {
      const [u, v] = plainUV(x, z)
      return mk(x, z, u, v, arm)
    }
    const line = (x: number, z: number, arm?: number) => mk(x, z, WHITE_U, (x * 0.37 + z * 0.93) / 24, arm)

    // ---- throat grids ----
    const armSt: number[][] = []
    arms.forEach((a, ai) => {
      const h = a.half
      const dIn = bands ? LINE_IN * h : 0
      const dOut = bands ? LINE_OUT * h : 0
      // lateral stations and the cell kind between consecutive stations. Stripe
      // boundaries are shared by every row so no T-junction cracks appear.
      const st: number[] = [-h]
      const kind: ("plain" | "line" | "stopcell" | "zebra")[] = []
      let zebraFrom = -1
      if (bands) {
        st.push(-h + dIn, -h + dOut)
        kind.push("plain", "line")
        const span = 2 * (h - dOut)
        const nStripe = Math.max(2, 2 * Math.round(span / 1.1 / 2)) // even: a station falls on 0
        zebraFrom = st.length - 1
        for (let k = 1; k <= nStripe; k++) {
          st.push(-h + dOut + (span * k) / nStripe)
          kind.push(a.stop && k <= nStripe / 2 ? "stopcell" : "plain")
        }
        st.push(h - dIn, h)
        kind.push("line", "plain")
      } else {
        st.push(0, h)
        kind.push("plain", "plain")
      }
      armSt[ai] = st
      const rows = bands ? ROWS(T) : [0, STOP_D1, STOP_D2, T]
      for (let r = 0; r + 1 < rows.length; r++) {
        const zebraRow = bands && a.zebra && T >= ZEBRA_T && r === 2
        for (let k = 0; k + 1 < st.length; k++) {
          const pts = [armPt(a, st[k], rows[r]), armPt(a, st[k + 1], rows[r]), armPt(a, st[k + 1], rows[r + 1]), armPt(a, st[k], rows[r + 1])]
          const stripe = zebraRow && k >= zebraFrom && k < st.length - 3 && (k - zebraFrom) % 2 === 0
          const white = kind[k] === "line" || (kind[k] === "stopcell" && r === STOP_ROW(T)) || stripe
          const vs = pts.map((p, q) => {
            const arm = rows[r] === 0 && (q === 0 || q === 1) ? ai : undefined
            return white ? line(p.x, p.z, arm) : plain(p.x, p.z, arm)
          })
          quads.push(vs as Quad)
        }
      }
      // keep the throat-top rim vertices consistent for the core
    })

    // ---- chains between arms ----
    for (let i = 0; i < m; i++) {
      const A = arms[i]
      const B = arms[(i + 1) % m]
      outline.push(armPt(A, -A.half, 0), armPt(A, A.half, 0))
      const a0 = armPt(A, A.half, T)
      const b0 = armPt(B, -B.half, T)
      const chain = kerbReturn(A, B, a0, b0)
      for (const p of chain) outline.push(p)
      const nC = chain.length
      const cum = [0]
      for (let k = 1; k < nC; k++) cum.push(cum[k - 1] + Math.hypot(chain[k].x - chain[k - 1].x, chain[k].z - chain[k - 1].z))
      const total = Math.max(cum[nC - 1], 1e-6)
      if (!bands) {
        for (const p of chain) inner.push(p)
        continue
      }
      // per-vertex inward (left of travel) normals with mitre
      const nl: P2[] = []
      for (let k = 0; k < nC; k++) {
        const pa = chain[Math.max(0, k - 1)]
        const pb = chain[Math.min(nC - 1, k + 1)]
        let tx = pb.x - pa.x
        let tz = pb.z - pa.z
        const l = Math.hypot(tx, tz) || 1
        tx /= l; tz /= l
        nl.push({ x: -tz, z: tx })
      }
      const off = (k: number, f: number): P2 => {
        const t = cum[k] / total
        const h = lerp(A.half, B.half, t)
        const d = f * h
        // mitre scale from the angle between adjacent edge normals
        let sc = 1
        if (k > 0 && k < nC - 1) {
          const e1x = chain[k].x - chain[k - 1].x, e1z = chain[k].z - chain[k - 1].z
          const e2x = chain[k + 1].x - chain[k].x, e2z = chain[k + 1].z - chain[k].z
          const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1
          const c = (e1x * e2x + e1z * e2z) / (l1 * l2)
          sc = 1 / Math.max(0.5, Math.sqrt((1 + c) / 2))
        }
        return { x: chain[k].x + nl[k].x * d * sc, z: chain[k].z + nl[k].z * d * sc }
      }
      const c1: P2[] = []
      const c2: P2[] = []
      for (let k = 0; k < nC; k++) {
        c1.push(off(k, LINE_IN))
        c2.push(off(k, LINE_OUT))
      }
      // exact, bitwise-shared ends with the throat grid
      c1[0] = armPt(A, A.half - LINE_IN * A.half, T)
      c2[0] = armPt(A, A.half - LINE_OUT * A.half, T)
      c1[nC - 1] = armPt(B, -B.half + LINE_IN * B.half, T)
      c2[nC - 1] = armPt(B, -B.half + LINE_OUT * B.half, T)
      for (let k = 0; k + 1 < nC; k++) {
        const v = (cum[k] + 0) / 24
        const v2 = cum[k + 1] / 24
        quads.push([
          { ...plain(chain[k].x, chain[k].z) }, { ...plain(chain[k + 1].x, chain[k + 1].z) },
          { ...plain(c1[k + 1].x, c1[k + 1].z) }, { ...plain(c1[k].x, c1[k].z) },
        ])
        quads.push([
          { x: c1[k].x, z: c1[k].z, u: WHITE_U, v },
          { x: c1[k + 1].x, z: c1[k + 1].z, u: WHITE_U, v: v2 },
          { x: c2[k + 1].x, z: c2[k + 1].z, u: WHITE_U, v: v2 },
          { x: c2[k].x, z: c2[k].z, u: WHITE_U, v },
        ])
      }
      for (const p of c2) inner.push(p)
      // station 0 of B's throat top lies between this chain and the next
      {
        const sB = armSt[(i + 1) % m]
        for (let q = 3; q < sB.length - 3; q++) inner.push(armPt(B, sB[q], T))
      }
    }
    return { quads, inner, outline }
  }

  const fanOk = (loop: P2[]) => {
    if (loop.length < 3) return false
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length
      const ar = cross2(centre, loop[i], loop[j])
      if (ar < -1e-6) return false
    }
    let area = 0
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length
      area += loop[i].x * loop[j].z - loop[j].x * loop[i].z
    }
    return area > 1
  }

  // A quad whose two triangles disagree on orientation is twisted (it would show a
  // back-facing sliver). Such a layout is rejected and a simpler one is tried.
  const quadsOk = (a: Assembly) =>
    a.quads.every((q) => {
      const t1 = cross2(q[0], q[1], q[2])
      const t2 = cross2(q[0], q[2], q[3])
      return t1 * t2 >= -1e-9 || Math.abs(t1) + Math.abs(t2) < 1e-6
    })
  let asm: Assembly | null = null
  if (T > 0) {
    for (const tt of T >= ZEBRA_T ? [T, 2.0] : [T]) {
      T = tt
      const cand = assemble(true)
      if (cand && fanOk(cand.inner) && quadsOk(cand)) { asm = cand; break }
    }
  }
  if (!asm) { T = Math.min(T, 2.0); asm = T > 0 ? assemble(false) : assemble(false) }
  if (!asm) return

  // ---- commit trims / apron (only now that the junction is real) ----
  const sink: MeshSink = arms.some((a) => a.paved) ? buffers.paved : buffers.dirt
  const mouthsByRoad = new Map<number, number[]>()
  for (const a of arms) {
    let l = mouthsByRoad.get(a.road)
    if (!l) mouthsByRoad.set(a.road, (l = []))
    l.push(a.mouth)
  }
  for (const [ei, span] of spans) {
    if (!mouthsByRoad.has(ei)) continue
    const trim: [number, number] = [span[0] + 1, span[1] - 1]
    // A road END inside the junction: only drop samples whose whole cross-section
    // is covered by the surface; keep the first covered sample drawn so the
    // ribbon reaches it (otherwise the poking-out tail would leave a hole).
    const r = roads[ei]
    if (span[0] === 0) trim[0] = 0
    if (span[1] === r.n - 1) trim[1] = r.n - 1
    const covers = (i: number) =>
      [-1, 0, 1].every((l) =>
        pointInLoop(r.x[i] - r.tz[i] * (r.half - 0.1) * l, r.z[i] + r.tx[i] * (r.half - 0.1) * l, asm.outline),
      )
    // Remove a sample only when it and both neighbours are fully covered, so the
    // ribbon always runs up to the first covered sample and no hole can open.
    let runStart = -1
    for (let i = trim[0]; i <= trim[1] + 1; i++) {
      const rem =
        i <= trim[1] &&
        (i === 0 || covers(i - 1)) && covers(i) && (i === r.n - 1 || covers(i + 1))
      if (rem && runStart < 0) runStart = i
      if (!rem && runStart >= 0) {
        trims[ei].push([runStart, i - 1])
        runStart = -1
      }
    }
    for (const idx of mouthsByRoad.get(ei)!) {
      const dir = idx === span[0] ? 1 : -1
      for (let k = 0; k <= APRON_RAMP; k++) {
        const q = idx - k * dir
        if (q < 0 || q >= apron[ei].length) break
        apron[ei][q] = Math.min(apron[ei][q], k / APRON_RAMP)
      }
    }
  }

  // ---- emit ----
  const yOf = (v: Vtx) => (v.arm !== undefined ? armPlane(arms[v.arm], v.x, v.z) : heightAt(v.x, v.z))
  const addQuad = (q: Quad) => {
    const ids = q.map((v) => sink.vert(v.x, yOf(v), v.z, WHITE, v.u, v.v))
    const ar = cross2(q[0], q[1], q[2]) + cross2(q[0], q[2], q[3])
    if (Math.abs(ar) < 1e-9) return
    // faces up == negative XZ area
    if (ar > 0) { sink.tri(ids[0], ids[2], ids[1]); sink.tri(ids[0], ids[3], ids[2]) }
    else { sink.tri(ids[0], ids[1], ids[2]); sink.tri(ids[0], ids[2], ids[3]) }
  }
  for (const q of asm.quads) addQuad(q)

  const plainVtx = (p: P2): Vtx => {
    const [u, v] = asphaltUV(p.x, p.z)
    return { x: p.x, z: p.z, u, v }
  }
  if (T > 0 && fanOk(asm.inner)) {
    const ringIds = asm.inner.map((p) => {
      const [u, v] = asphaltUV(p.x, p.z)
      return sink.vert(p.x, heightAt(p.x, p.z), p.z, WHITE, u, v)
    })
    // Concentric rings (same vertex count as the outline loop) keep the fan conforming
    // while cutting it into ~1.3 m cells, so the road texture keeps its true density.
    const K = Math.max(1, Math.ceil(Math.max(...asm.inner.map((p) => Math.hypot(p.x - centre.x, p.z - centre.z))) / 1.3))
    const pos = new Map<number, P2>()
    const vtx = (x: number, z: number) => {
      const [u, v] = asphaltUV(x, z)
      const id = sink.vert(x, heightAt(x, z), z, WHITE, u, v)
      pos.set(id, { x, z })
      return id
    }
    asm.inner.forEach((p, qi) => pos.set(ringIds[qi], p))
    // faces up == negative XZ area
    const up = (a: number, b: number, c: number) => {
      if (cross2(pos.get(a)!, pos.get(b)!, pos.get(c)!) > 0) sink.tri(a, c, b)
      else sink.tri(a, b, c)
    }
    const c = vtx(centre.x, centre.z)
    let prev: number[] = []
    for (let k = 1; k <= K; k++) {
      const f = k / K
      const cur = asm.inner.map((p, qi) =>
        k === K ? ringIds[qi] : vtx(centre.x + (p.x - centre.x) * f, centre.z + (p.z - centre.z) * f),
      )
      const m2 = cur.length
      for (let i = 0; i < m2; i++) {
        const j = (i + 1) % m2
        if (k === 1) up(c, cur[j], cur[i])
        else {
          up(prev[i], cur[j], cur[i])
          up(prev[i], prev[j], cur[j])
        }
      }
      prev = cur
    }
  } else {
    // Joint surface (no throat): the two end cross-sections can overlap on one
    // side and leave a gap on the other. Keep only the real gap (CCW) lobes.
    for (const lp of splitCrossing(asm.inner)) {
      let ar = 0
      for (let i = 0; i < lp.length; i++) {
        const j = (i + 1) % lp.length
        ar += lp[i].x * lp[j].z - lp[j].x * lp[i].z
      }
      if (ar <= 1e-6) continue
      const ids = lp.map((q) => {
        const v = plainVtx(q)
        return sink.vert(q.x, heightAt(q.x, q.z), q.z, WHITE, v.u, v.v)
      })
      const tri = earClip(lp)
      for (let t = 0; t < tri.length; t += 3) sink.tri(ids[tri[t]], ids[tri[t + 2]], ids[tri[t + 1]])
    }
  }

  info.push({
    heightAt,
    x: centre.x,
    z: centre.z,
    arms: arms.length,
    radius: Math.max(...arms.map((a) => Math.hypot(a.px - centre.x, a.pz - centre.z) + a.half)),
    roads: arms.map((a) => roads[a.road].id),
    mouths: arms.flatMap((a) => [armPt(a, -a.half, 0), armPt(a, a.half, 0)]),
    paved: arms.some((a) => a.paved),
    outline: asm.outline,
  })
  }

  for (const g of clusters) {
    const roadIds = [...g.roads].sort((a, b) => a - b)
    const coreR = Math.max(...roadIds.map((i) => roads[i].half)) + 2
    const arms: Arm[] = []
    const spans = new Map<number, [number, number]>()

    for (const ei of roadIds) {
      const e = roads[ei]
      let ic = 0
      let icd = Infinity
      for (let i = 0; i < e.n; i++) {
        const d = (e.x[i] - g.x) ** 2 + (e.z[i] - g.z) ** 2
        if (d < icd) { icd = d; ic = i }
      }
      const inside = (i: number) => {
        if (Math.hypot(e.x[i] - g.x, e.z[i] - g.z) <= coreR + 1) return true
        const nx = -e.tz[i]
        const nz = e.tx[i]
        for (const oi of roadIds) {
          if (oi === ei) continue
          const o = roads[oi]
          for (const l of [0, e.half, -e.half]) {
            const p = projectOnEdge(o, e.x[i] + nx * l, e.z[i] + nz * l)
            if (p.d <= o.half + MOUTH_PAD && Math.abs(p.y - e.y[i]) <= JOIN_Y) return true
          }
        }
        return false
      }
      let lo = ic
      while (lo > 0 && ic - lo < 80 && inside(lo - 1)) lo--
      let hi = ic
      while (hi < e.n - 1 && hi - ic < 80 && inside(hi + 1)) hi++
      if (hi - lo < 1) continue
      spans.set(ei, [lo, hi])
      const yo = e.yOff ?? 0
      for (const [idx, dir] of [[lo, -1], [hi, 1]] as const) {
        // A span running to the road's end has no arm there (the road ends in the junction).
        if ((dir < 0 && idx === 0) || (dir > 0 && idx === e.n - 1)) continue
        const j = clamp(idx + dir, 0, e.n - 1)
        const dd = Math.max(0.5, Math.hypot(e.x[j] - e.x[idx], e.z[j] - e.z[idx]))
        arms.push({
          road: ei,
          mouth: idx,
          dir,
          px: e.x[idx],
          pz: e.z[idx],
          ux: e.tx[idx] * dir,
          uz: e.tz[idx] * dir,
          nx: -e.tz[idx] * dir,
          nz: e.tx[idx] * dir,
          half: e.half,
          y: e.y[idx] + yo,
          slope: clamp((e.y[j] - e.y[idx]) / dd, -0.3, 0.3),
          bank: e.bank[idx],
          paved: e.paved,
          angle: 0,
          stop: false,
        })
      }
    }
    // Two arms is just a road joint/bend: the ribbons already butt together.
    if (arms.length < 3 || new Set(arms.map((a) => a.road)).size < 2) continue

    g.arms = arms as never
    const centre = refineCenter(g as never)
    for (const a of arms) a.angle = Math.atan2(a.uz, a.ux)
    arms.sort((p, q) => p.angle - q.angle)
    const perRoad = new Map<number, number>()
    for (const a of arms) perRoad.set(a.road, (perRoad.get(a.road) ?? 0) + 1)
    const hasThrough = [...perRoad.values()].some((c) => c >= 2)
    for (const a of arms) a.stop = hasThrough && perRoad.get(a.road) === 1 && a.paved
    for (const a of arms) a.zebra = a.paved

    emit(arms, centre, spans, THROAT)
  }


  // ---- end-to-end joints -------------------------------------------------
  // Two road ends that meet at an angle / offset leave a wedge gap between
  // their (skewed) end cross-sections. Close it with the same surface builder:
  // the end samples themselves are the mouths and nothing is trimmed.
  const covered = (x: number, z: number) =>
    info.some((j) => {
      let c = false
      const poly = j.outline
      for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
        const a = poly[i], b = poly[k]
        if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c
      }
      return c
    })
  const endArm = (ei: number, idx: number): Arm => {
    const e = roads[ei]
    const dir = idx === 0 ? 1 : -1 // outward = away from the joint = into the road
    const j = clamp(idx + dir, 0, e.n - 1)
    const dd = Math.max(0.5, Math.hypot(e.x[j] - e.x[idx], e.z[j] - e.z[idx]))
    const a: Arm = {
      road: ei, mouth: idx, dir, px: e.x[idx], pz: e.z[idx],
      ux: e.tx[idx] * dir, uz: e.tz[idx] * dir, nx: -e.tz[idx] * dir, nz: e.tx[idx] * dir,
      half: e.half, y: e.y[idx] + (e.yOff ?? 0), slope: clamp((e.y[j] - e.y[idx]) / dd, -0.3, 0.3),
      bank: e.bank[idx], paved: e.paved, angle: 0, stop: false,
    }
    a.angle = Math.atan2(a.uz, a.ux)
    return a
  }
  const ends: { ei: number; idx: number }[] = []
  roads.forEach((r, ei) => {
    ends.push({ ei, idx: 0 }, { ei, idx: r.n - 1 })
  })
  const used = new Set<string>()
  for (let p = 0; p < ends.length; p++)
    for (let q = p + 1; q < ends.length; q++) {
      const A = ends[p], B = ends[q]
      if (A.ei === B.ei) continue
      const ra = roads[A.ei], rb = roads[B.ei]
      const ka = `${A.ei}:${A.idx}`, kb = `${B.ei}:${B.idx}`
      if (used.has(ka) || used.has(kb)) continue
      const d = Math.hypot(ra.x[A.idx] - rb.x[B.idx], ra.z[A.idx] - rb.z[B.idx])
      if (d > (ra.half + rb.half) * 0.75 + 1) continue
      if (Math.abs(ra.y[A.idx] - rb.y[B.idx]) > JOIN_Y) continue
      if (covered(ra.x[A.idx], ra.z[A.idx]) || covered(rb.x[B.idx], rb.z[B.idx])) continue
      const arms = [endArm(A.ei, A.idx), endArm(B.ei, B.idx)]
      // Already seamless (same width, aligned, coincident corners)? Nothing to fill.
      const ca = [armPt(arms[0], -arms[0].half, 0), armPt(arms[0], arms[0].half, 0)]
      const cb = [armPt(arms[1], -arms[1].half, 0), armPt(arms[1], arms[1].half, 0)]
      const worst = Math.max(Math.hypot(ca[0].x - cb[1].x, ca[0].z - cb[1].z), Math.hypot(ca[1].x - cb[0].x, ca[1].z - cb[0].z))
      if (worst < 0.08 && Math.abs(arms[0].y - arms[1].y) < 0.02) continue
      used.add(ka)
      used.add(kb)
      arms.sort((m1, m2) => m1.angle - m2.angle)
      const centre = { x: (arms[0].px + arms[1].px) / 2, z: (arms[0].pz + arms[1].pz) / 2 }
      emit(arms, centre, new Map(), 0)
      // Neither road end has a mouth span, so taper the shoulder aprons here: they would
      // otherwise stop dead as mismatched trapezoids beside the joint.
      for (const e of [A, B]) {
        const dir = e.idx === 0 ? 1 : -1
        for (let k = 0; k <= 2; k++) {
          const q = e.idx + k * dir
          if (q < 0 || q >= apron[e.ei].length) break
          apron[e.ei][q] = Math.min(apron[e.ei][q], k / 2)
        }
      }
    }

  for (const t of trims) t.sort((a, b) => a[0] - b[0])

  // Ribbon segments kept as a "tail" that still lies over a junction surface must not
  // draw their own edge/centre lines on top of it: flag them so the ribbon uses plain
  // asphalt there. A segment is a tail when an edge midpoint sits well inside an outline.
  const plainSeg: Uint8Array[] = roads.map((r) => new Uint8Array(Math.max(0, r.n - 1)))
  const trimmedAt = (ei: number, i: number) => trims[ei].some(([a, b]) => i >= a && i <= b)
  const edgeDepth = (x: number, z: number, o: P2[]) => {
    const inside = pointInLoop(x, z, o)
    let m = Infinity
    for (let i = 0; i < o.length; i++) {
      const a = o[i], b = o[(i + 1) % o.length]
      const dx = b.x - a.x, dz = b.z - a.z
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      m = Math.min(m, Math.hypot(x - a.x - dx * t, z - a.z - dz * t))
    }
    return inside ? m : -m
  }
  roads.forEach((r, ei) => {
    for (let i = 0; i + 1 < r.n; i++) {
      if (trimmedAt(ei, i) && trimmedAt(ei, i + 1)) continue
      const mx = (r.x[i] + r.x[i + 1]) / 2, mz = (r.z[i] + r.z[i + 1]) / 2
      const tx = r.tx[i] + r.tx[i + 1], tz = r.tz[i] + r.tz[i + 1]
      const tl = Math.hypot(tx, tz) || 1
      const nx = -tz / tl, nz = tx / tl
      for (const j of info) {
        if (Math.hypot(mx - j.x, mz - j.z) > 45) continue
        const dl = edgeDepth(mx + nx * r.half, mz + nz * r.half, j.outline)
        const dr = edgeDepth(mx - nx * r.half, mz - nz * r.half, j.outline)
        const dc = edgeDepth(mx, mz, j.outline)
        if (dl > 0.3 || dr > 0.3 || dc > 0.3) { plainSeg[ei][i] = 1; break }
      }
    }
  })
  const surfaceAt = (x: number, z: number): number | null => {
    for (const j of info) {
      if (Math.abs(x - j.x) > 45 || Math.abs(z - j.z) > 45) continue
      if (edgeDepth(x, z, j.outline) > -0.4) return j.heightAt(x, z)
    }
    return null
  }
  return { trims, apron, plainSeg, surfaceAt, count: info.length, info }
}
