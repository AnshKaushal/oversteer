import type { Heightmap } from "./terrain"

export interface Pt {
  x: number
  z: number
}

export class PlanGrid {
  readonly n: number
  readonly h: Float32Array
  readonly slope: Float32Array
  readonly blocked: Uint8Array
  readonly mult: Float32Array

  constructor(
    hm: Heightmap,
    readonly cell: number,
    readonly half: number,
  ) {
    this.n = Math.ceil((half * 2) / cell) + 1
    const n = this.n
    this.h = new Float32Array(n * n)
    this.slope = new Float32Array(n * n)
    this.blocked = new Uint8Array(n * n)
    this.mult = new Float32Array(n * n).fill(1)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = this.wx(i)
        const z = this.wz(j)
        const k = j * n + i
        this.h[k] = hm.sample(x, z)
        this.slope[k] = hm.slope(x, z)
      }
  }

  wx(i: number) {
    return i * this.cell - this.half
  }
  wz(j: number) {
    return j * this.cell - this.half
  }
  ix(x: number) {
    return Math.min(this.n - 1, Math.max(0, Math.round((x + this.half) / this.cell)))
  }
  iz(z: number) {
    return Math.min(this.n - 1, Math.max(0, Math.round((z + this.half) / this.cell)))
  }

  nearestOpen(x: number, z: number, maxR = 12): number {
    const ci = this.ix(x)
    const cj = this.iz(z)
    const n = this.n
    if (!this.blocked[cj * n + ci]) return cj * n + ci
    for (let r = 1; r <= maxR; r++) {
      let best = -1
      let bd = Infinity
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue
          const i = ci + di
          const j = cj + dj
          if (i < 0 || j < 0 || i >= n || j >= n) continue
          if (this.blocked[j * n + i]) continue
          const d = di * di + dj * dj
          if (d < bd) {
            bd = d
            best = j * n + i
          }
        }
      if (best >= 0) return best
    }
    return -1
  }
}

const MOVES: [number, number][] = []
for (const [a, b] of [
  [1, 0],
  [1, 1],
  [2, 1],
  [3, 1],
  [3, 2],
])
  for (const [sx, sz] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    MOVES.push([a * sx, b * sz])
    if (a !== b) MOVES.push([b * sx, a * sz])
  }

class Heap {
  private keys: number[] = []
  private vals: number[] = []
  get size() {
    return this.keys.length
  }
  push(k: number, v: number) {
    const keys = this.keys
    const vals = this.vals
    let i = keys.length
    keys.push(k)
    vals.push(v)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (keys[p] <= k) break
      keys[i] = keys[p]
      vals[i] = vals[p]
      i = p
    }
    keys[i] = k
    vals[i] = v
  }
  pop(): number {
    const keys = this.keys
    const vals = this.vals
    const top = vals[0]
    const lk = keys.pop()!
    const lv = vals.pop()!
    const n = keys.length
    if (n > 0) {
      let i = 0
      for (;;) {
        let c = i * 2 + 1
        if (c >= n) break
        if (c + 1 < n && keys[c + 1] < keys[c]) c++
        if (keys[c] >= lk) break
        keys[i] = keys[c]
        vals[i] = vals[c]
        i = c
      }
      keys[i] = lk
      vals[i] = lv
    }
    return top
  }
}

export interface PlanOpts {
  maxGrade: number
  uphillOnly?: boolean
  riverGrade?: boolean
}

export function planPath(
  g: PlanGrid,
  a: Pt,
  b: Pt,
  o: PlanOpts,
): Pt[] | null {
  const n = g.n
  const start = g.nearestOpen(a.x, a.z)
  const goal = g.nearestOpen(b.x, b.z)
  if (start < 0 || goal < 0) return null
  const gi = goal % n
  const gj = (goal / n) | 0
  const gScore = new Float32Array(n * n).fill(Infinity)
  const from = new Int32Array(n * n).fill(-1)
  const closed = new Uint8Array(n * n)
  const heap = new Heap()
  const heur = (i: number, j: number) =>
    Math.hypot(i - gi, j - gj) * g.cell
  gScore[start] = 0
  heap.push(heur(start % n, (start / n) | 0), start)
  const cell = g.cell
  while (heap.size) {
    const cur = heap.pop()
    if (closed[cur]) continue
    closed[cur] = 1
    if (cur === goal) break
    const ci = cur % n
    const cj = (cur / n) | 0
    const hc = g.h[cur]
    for (let m = 0; m < MOVES.length; m++) {
      const ni = ci + MOVES[m][0]
      const nj = cj + MOVES[m][1]
      if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue
      const nk = nj * n + ni
      if (closed[nk] || g.blocked[nk]) continue
      const mi = ci + (MOVES[m][0] >> 1)
      const mj = cj + (MOVES[m][1] >> 1)
      if (g.blocked[mj * n + mi]) continue
      const d = Math.hypot(MOVES[m][0], MOVES[m][1]) * cell
      const dh = g.h[nk] - hc
      const grade = Math.abs(dh) / d
      if (grade > o.maxGrade) continue
      const s = g.slope[nk]
      const cross = Math.sqrt(Math.max(0, s * s - grade * grade))
      const over = Math.max(0, cross - 0.14)
      const cost =
        d *
        (1 + 16 * over * over + 0.9 * (grade / o.maxGrade) ** 2) *
        g.mult[nk]
      const t = gScore[cur] + cost
      if (t < gScore[nk]) {
        gScore[nk] = t
        from[nk] = cur
        heap.push(t + heur(ni, nj) * 1.0, nk)
      }
    }
  }
  if (from[goal] < 0 && goal !== start) return null
  const out: Pt[] = []
  for (let k = goal; k >= 0; k = from[k]) {
    out.push({ x: g.wx(k % n), z: g.wz((k / n) | 0) })
    if (k === start) break
  }
  out.reverse()
  return out
}

export function chaikin(pts: Pt[], iters: number, closed = false): Pt[] {
  let p = pts
  for (let it = 0; it < iters; it++) {
    const out: Pt[] = []
    const n = p.length
    if (!closed) out.push(p[0])
    const last = closed ? n : n - 1
    for (let i = 0; i < last; i++) {
      const a = p[i]
      const b = p[(i + 1) % n]
      out.push(
        { x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 },
        { x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 },
      )
    }
    if (!closed) out.push(p[n - 1])
    p = out
  }
  return p
}

export function resample(pts: Pt[], step: number): Pt[] {
  const out: Pt[] = [pts[0]]
  let carry = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const seg = Math.hypot(b.x - a.x, b.z - a.z)
    if (seg < 1e-6) continue
    let at = step - carry
    while (at <= seg) {
      const t = at / seg
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
      at += step
    }
    carry = seg - (at - step)
  }
  const l = pts[pts.length - 1]
  const e = out[out.length - 1]
  if (Math.hypot(l.x - e.x, l.z - e.z) > step * 0.35) out.push(l)
  else out[out.length - 1] = l
  return out
}

function circumR(a: Pt, b: Pt, c: Pt): number {
  const ab = Math.hypot(b.x - a.x, b.z - a.z)
  const bc = Math.hypot(c.x - b.x, c.z - b.z)
  const ca = Math.hypot(a.x - c.x, a.z - c.z)
  const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2
  return area < 1e-6 ? Infinity : (ab * bc * ca) / (4 * area)
}

export function relaxCurvature(
  input: Pt[],
  rmin: number,
  step: number,
  closed: boolean,
): Pt[] {
  let pts = input
  if (pts.length < 5) return pts.map((q) => ({ x: q.x, z: q.z }))
  const k0 = Math.max(2, Math.round((rmin * 0.3) / step))
  for (let round = 0; round < 40; round++) {
    let worst = Infinity
    for (let it = 0; it < 30; it++) {
      const n = pts.length
      if (n < 5) break
      // Keep the circumcircle stencil strictly inside the point list; very
      // short connectors otherwise index past the array and crash.
      const k = Math.min(k0, Math.floor((n - 1) / 2))
      const next: Pt[] = pts.map((q) => ({ x: q.x, z: q.z }))
      worst = Infinity
      const lo = closed ? 0 : k
      const hi = closed ? n : n - k
      for (let i = lo; i < hi; i++) {
        const a = pts[(i - k + n) % n]
        const c = pts[(i + k) % n]
        const r = circumR(a, pts[i], c)
        if (r < worst) worst = r
        if (r < rmin) {
          const f = 0.4 * Math.min(1, (rmin - r) / rmin + 0.25)
          next[i].x = pts[i].x + ((a.x + c.x) / 2 - pts[i].x) * f
          next[i].z = pts[i].z + ((a.z + c.z) / 2 - pts[i].z) * f
        }
      }
      pts = next
      if (worst >= rmin * 0.96) break
    }
    pts = resample(pts, step)
    if (worst >= rmin * 0.96) break
  }
  return pts
}

export function eraseLoops(pts: Pt[], tol: number, guardTail = 0): Pt[] {
  const out: Pt[] = []
  const n = pts.length
  let i = 0
  while (i < n) {
    out.push(pts[i])
    let jb = -1
    const top = guardTail && i < guardTail ? n - 1 - guardTail : n - 1
    for (let j = top; j >= i + 3; j--) {
      if (Math.hypot(pts[j].x - pts[i].x, pts[j].z - pts[i].z) < tol) {
        jb = j
        break
      }
    }
    i = jb > 0 ? jb + 1 : i + 1
  }
  return out
}

/** Low-pass the path (moving average over +-w samples) so grid-corner kinks
 *  become sweeping bends. Ends stay pinned so junctions still meet. */
export function smoothPath(
  input: Pt[],
  w: number,
  iters: number,
  closed: boolean,
  pinEnds = 5,
): Pt[] {
  let pts = input
  const n = pts.length
  for (let it = 0; it < iters; it++) {
    const next: Pt[] = pts.map((q) => ({ x: q.x, z: q.z }))
    const lo = closed ? 0 : pinEnds
    const hi = closed ? n : n - pinEnds
    for (let i = lo; i < hi; i++) {
      let sx = 0
      let sz = 0
      let c = 0
      for (let d = -w; d <= w; d++) {
        let j = i + d
        if (closed) j = (j + n) % n
        else j = Math.max(0, Math.min(n - 1, j))
        sx += pts[j].x
        sz += pts[j].z
        c++
      }
      next[i].x = pts[i].x * 0.4 + (sx / c) * 0.6
      next[i].z = pts[i].z * 0.4 + (sz / c) * 0.6
    }
    pts = next
  }
  return pts
}
