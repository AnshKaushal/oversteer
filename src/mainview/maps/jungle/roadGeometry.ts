import {
  FLAG_BRIDGE,
  FLAG_TUNNEL,
  type RoadEdge,
  type RoadNetwork,
} from "./network"
import type { Heightmap } from "./terrain"
import type { RoadConfig } from "./config"
import { MeshBuf, type BoxSpec } from "./meshbuf"
import { buildJunctions, type RoadView } from "../junction"

export interface RoadParts {
  paved: MeshBuf
  dirt: MeshBuf
  rails: MeshBuf
  deck: MeshBuf
  tunnel: MeshBuf
  tunnelLights: MeshBuf
  boxes: BoxSpec[]
  tunnelSpans: { edge: number; a: number; b: number }[]
  bridgeSpans: { edge: number; a: number; b: number }[]
}

const CONCRETE: [number, number, number] = [0.62, 0.62, 0.6]
const DARK: [number, number, number] = [0.34, 0.34, 0.36]
const WHITE: [number, number, number] = [1, 1, 1]
const RAIL: [number, number, number] = [0.72, 0.74, 0.76]

function runs(
  flag: (i: number) => boolean,
  n: number,
  minLen: number,
): [number, number][] {
  const out: [number, number][] = []
  let i = 0
  while (i < n) {
    if (!flag(i)) {
      i++
      continue
    }
    let j = i
    while (j < n && flag(j)) j++
    if (j - i >= minLen) out.push([i, j - 1])
    i = j
  }
  return out
}

function ribbonRange(
  buf: MeshBuf,
  e: RoadEdge,
  yOff: number,
  a: number,
  b: number,
  apron: Float32Array,
  plainSeg: Uint8Array,
  surfaceAt?: (x: number, z: number) => number | null,
  halfAt?: Float32Array,
) {
  const APRON = 1.8
  const DROP = 0.55
  const PLAIN_U = 0.165
  const row = (i: number, u0: number, u1: number, sink: boolean) => {
    const nx = -e.tz[i]
    const nz = e.tx[i]
    const v = e.s[i] / 24
    const y = e.y[i] + yOff
    const hf = halfAt ? halfAt[i] : e.half
    const bank = e.bank[i] * hf
    const level = (e.flag[i] & (FLAG_BRIDGE | FLAG_TUNNEL)) !== 0
    const scale = apron ? apron[i] : 1
    const ap = level ? 0 : APRON * scale
    const dr = level ? 0 : DROP * scale
    const wl = hf + ap
    const base = buf.vertexCount
    const put = (x: number, yy: number, z: number, u: number) => {
      if (sink && surfaceAt) {
        const sy = surfaceAt(x, z)
        if (sy !== null) yy = Math.min(yy, sy - 0.04)
      }
      buf.vert(x, yy, z, WHITE, u, v)
    }
    put(e.x[i] + nx * wl, y - e.bank[i] * wl - dr, e.z[i] + nz * wl, u0)
    put(e.x[i] + nx * hf, y - bank, e.z[i] + nz * hf, u0)
    put(e.x[i] - nx * hf, y + bank, e.z[i] - nz * hf, u1)
    put(e.x[i] - nx * wl, y + e.bank[i] * wl - dr, e.z[i] - nz * wl, u1)
    return base
  }
  for (let i = a; i < b; i++) {
    const plain = plainSeg ? plainSeg[i] === 1 : false
    const s = row(i, plain ? PLAIN_U : 0, plain ? PLAIN_U : 1, plain)
    const c = row(i + 1, plain ? PLAIN_U : 0, plain ? PLAIN_U : 1, plain)
    buf.tri(s, c, s + 1)
    buf.tri(s + 1, c, c + 1)
    buf.tri(s + 1, c + 1, s + 2)
    buf.tri(s + 2, c + 1, c + 2)
    buf.tri(s + 2, c + 2, s + 3)
    buf.tri(s + 3, c + 2, c + 3)
  }
}

function ribbon(
  buf: MeshBuf,
  e: RoadEdge,
  yOff: number,
  trims: [number, number][],
  apron: Float32Array,
  plainSeg: Uint8Array,
  surfaceAt?: (x: number, z: number) => number | null,
  halfAt?: Float32Array,
) {
  const trimmed = (i: number) => trims.some(([a, b]) => i >= a && i <= b)
  let a = 0
  while (a < e.n) {
    if (trimmed(a)) {
      a++
      continue
    }
    let b = a
    while (b + 1 < e.n && !trimmed(b + 1)) b++
    if (b > a)
      ribbonRange(
        buf,
        e,
        yOff,
        a,
        b,
        apron,
        e.paved ? plainSeg : (undefined as unknown as Uint8Array),
        surfaceAt,
        halfAt,
      )
    a = b + 1
  }
}

function beam(
  buf: MeshBuf,
  e: RoadEdge,
  i: number,
  lat: number,
  y0: number,
  y1: number,
  thick: number,
  c: [number, number, number],
) {
  const j = i + 1
  const pt = (
    k: number,
    l: number,
    y: number,
    off: number,
  ): [number, number, number] => {
    const nx = -e.tz[k]
    const nz = e.tx[k]
    const ll = l + off
    return [e.x[k] + nx * ll, e.y[k] - e.bank[k] * ll + y, e.z[k] + nz * ll]
  }
  const ids: number[] = []
  for (const k of [i, j])
    for (const [off, y] of [
      [-thick / 2, y0],
      [thick / 2, y0],
      [thick / 2, y1],
      [-thick / 2, y1],
    ] as [number, number][]) {
      const p = pt(k, lat, y, off)
      ids.push(buf.vert(p[0], p[1], p[2], c))
    }
  for (let q = 0; q < 4; q++) {
    const q2 = (q + 1) % 4
    buf.quad(ids[q], ids[4 + q], ids[4 + q2], ids[q2])
  }
  buf.quad(ids[3], ids[2], ids[1], ids[0])
  buf.quad(ids[4], ids[5], ids[6], ids[7])
}

function post(
  buf: MeshBuf,
  e: RoadEdge,
  i: number,
  lat: number,
  h: number,
  c: [number, number, number],
) {
  const nx = -e.tz[i]
  const nz = e.tx[i]
  const x = e.x[i] + nx * lat
  const z = e.z[i] + nz * lat
  const y = e.y[i] - e.bank[i] * lat
  buf.box(
    x,
    y + h / 2 - 0.25,
    z,
    0.2,
    h + 0.5,
    0.2,
    Math.atan2(-e.tz[i], e.tx[i]),
    c,
    0.1,
  )
}

const TAPER_LEN = 16

export function roundHairpins(edges: RoadEdge[]): RoadEdge[] {
  const out = edges.slice()
  const ends: { ei: number; end: number }[] = []
  edges.forEach((e, ei) => ends.push({ ei, end: 0 }, { ei, end: e.n - 1 }))
  const used = new Set<number>()
  for (let a = 0; a < ends.length; a++)
    for (let b = a + 1; b < ends.length; b++) {
      const A = ends[a],
        B = ends[b]
      if (A.ei === B.ei || used.has(A.ei) || used.has(B.ei)) continue
      const ea = edges[A.ei],
        eb = edges[B.ei]
      const jx = ea.x[A.end],
        jz = ea.z[A.end]
      if (
        Math.hypot(jx - eb.x[B.end], jz - eb.z[B.end]) > 2.5 ||
        Math.abs(ea.y[A.end] - eb.y[B.end]) > 1
      )
        continue
      if (
        ends.some(
          (o, q) =>
            q !== a &&
            q !== b &&
            Math.hypot(edges[o.ei].x[o.end] - jx, edges[o.ei].z[o.end] - jz) <
              20,
        )
      )
        continue
      const sa = A.end === 0 ? -1 : 1
      const sb = B.end === 0 ? 1 : -1
      const ax = ea.tx[A.end] * sa,
        az = ea.tz[A.end] * sa
      const bx = eb.tx[B.end] * sb,
        bz = eb.tz[B.end] * sb
      const cosT =
        (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1)
      if (cosT > 0.82) continue
      const R = Math.min(16, ea.lengthM * 0.25, eb.lengthM * 0.25)
      const take = (e: RoadEdge, end: number) => {
        const dir = end === 0 ? 1 : -1
        const idx: number[] = []
        for (
          let i = end;
          i >= 0 && i < e.n && Math.abs(e.s[i] - e.s[end]) <= R;
          i += dir
        )
          idx.push(i)
        return idx
      }
      const ia = take(ea, A.end),
        ib = take(eb, B.end)
      if (ia.length < 3 || ib.length < 3) continue
      const pa = ia[ia.length - 1],
        pb = ib[ib.length - 1]
      const P1 = { x: ea.x[pa], z: ea.z[pa] },
        P2 = { x: eb.x[pb], z: eb.z[pb] }
      const bez = (t: number) => ({
        x: (1 - t) * (1 - t) * P1.x + 2 * (1 - t) * t * jx + t * t * P2.x,
        z: (1 - t) * (1 - t) * P1.z + 2 * (1 - t) * t * jz + t * t * P2.z,
      })
      const ca = {
        ...ea,
        x: Float32Array.from(ea.x),
        z: Float32Array.from(ea.z),
        tx: Float32Array.from(ea.tx),
        tz: Float32Array.from(ea.tz),
      }
      const cb = {
        ...eb,
        x: Float32Array.from(eb.x),
        z: Float32Array.from(eb.z),
        tx: Float32Array.from(eb.tx),
        tz: Float32Array.from(eb.tz),
      }
      for (const i of ia) {
        const t = 0.5 * (1 - Math.abs(ea.s[i] - ea.s[A.end]) / R)
        const p = bez(t)
        ca.x[i] = p.x
        ca.z[i] = p.z
      }
      for (const i of ib) {
        const t = 0.5 + 0.5 * (Math.abs(eb.s[i] - eb.s[B.end]) / R)
        const p = bez(t)
        cb.x[i] = p.x
        cb.z[i] = p.z
      }
      const retan = (e: RoadEdge, from: number, to: number) => {
        for (
          let i = Math.max(0, from - 1);
          i <= Math.min(e.n - 1, to + 1);
          i++
        ) {
          const i0 = Math.max(0, i - 1),
            i1 = Math.min(e.n - 1, i + 1)
          const dx = e.x[i1] - e.x[i0],
            dz = e.z[i1] - e.z[i0]
          const l = Math.hypot(dx, dz) || 1
          e.tx[i] = dx / l
          e.tz[i] = dz / l
        }
      }
      retan(ca, Math.min(...ia), Math.max(...ia))
      retan(cb, Math.min(...ib), Math.max(...ib))
      out[A.ei] = ca
      out[B.ei] = cb
      used.add(A.ei)
      used.add(B.ei)
    }
  return out
}
export function taperEnds(edges: RoadEdge[], trims: [number, number][][]) {
  const out = new Map<
    number,
    { x: Float32Array; z: Float32Array; y: Float32Array; half: Float32Array }
  >()
  edges.forEach((e, ei) => {
    if (e.n < 8) return
    for (const end of [0, e.n - 1]) {
      const dir = end === 0 ? 1 : -1
      if (trims[ei].some(([a, b]) => (end === 0 ? a <= 12 : b >= e.n - 13)))
        continue
      const best = { oi: -1, k: 0, d: Infinity }
      edges.forEach((o, oi) => {
        if (oi === ei) return
        for (let k = 0; k < o.n; k++) {
          const d = Math.hypot(o.x[k] - e.x[end], o.z[k] - e.z[end])
          if (d < best.d && Math.abs(o.y[k] - e.y[end]) < 3.5) {
            best.oi = oi
            best.k = k
            best.d = d
          }
        }
      })
      if (best.oi < 0) continue
      const o = edges[best.oi]
      const { k, d } = best
      if (d > o.half + e.half + 9 || d < o.half + 0.5) continue
      const par = Math.abs(e.tx[end] * o.tx[k] + e.tz[end] * o.tz[k])
      if (par < 0.8) continue
      const cur = out.get(ei) ?? {
        x: Float32Array.from(e.x),
        z: Float32Array.from(e.z),
        y: Float32Array.from(e.y),
        half: new Float32Array(e.n).fill(e.half),
      }
      out.set(ei, cur)
      const len = Math.min(TAPER_LEN, e.lengthM * 0.3)
      let arc = 0
      for (let i = end; i >= 0 && i < e.n && arc <= len; i += dir) {
        if (i !== end) arc += Math.abs(e.s[i] - e.s[i - dir])
        const t = Math.min(1, arc / len)
        const w = 1 - t * t * (3 - 2 * t)
        let px = o.x[k],
          pz = o.z[k],
          py = o.y[k],
          bd = Infinity
        for (let q = Math.max(0, k - 40); q + 1 < Math.min(o.n, k + 41); q++) {
          const dx = o.x[q + 1] - o.x[q],
            dz = o.z[q + 1] - o.z[q]
          const tt = Math.max(
            0,
            Math.min(
              1,
              ((e.x[i] - o.x[q]) * dx + (e.z[i] - o.z[q]) * dz) /
                (dx * dx + dz * dz || 1),
            ),
          )
          const qx = o.x[q] + dx * tt,
            qz = o.z[q] + dz * tt
          const dd = Math.hypot(e.x[i] - qx, e.z[i] - qz)
          if (dd < bd) {
            bd = dd
            px = qx
            pz = qz
            py = o.y[q] + (o.y[q + 1] - o.y[q]) * tt
          }
        }
        const nx = (e.x[i] - px) / (bd || 1)
        const nz = (e.z[i] - pz) / (bd || 1)
        const tx = px + nx * o.half
        const tz = pz + nz * o.half
        cur.x[i] = e.x[i] + (tx - e.x[i]) * w
        cur.z[i] = e.z[i] + (tz - e.z[i]) * w
        cur.y[i] = e.y[i] + (py - e.y[i]) * w
        cur.half[i] = Math.min(cur.half[i], Math.max(0.05, e.half * (1 - w)))
      }
    }
  })
  return out
}

export function buildRoadParts(
  net: RoadNetwork,
  hm: Heightmap,
  cfg: RoadConfig,
): RoadParts {
  const parts: RoadParts = {
    paved: new MeshBuf(),
    dirt: new MeshBuf(),
    rails: new MeshBuf(),
    deck: new MeshBuf(),
    tunnel: new MeshBuf(),
    tunnelLights: new MeshBuf(),
    boxes: [],
    tunnelSpans: [],
    bridgeSpans: [],
  }
  const edges = roundHairpins(net.edges)
  const views: RoadView[] = edges.map((e, ei) => ({
    id: e.id,
    paved: e.paved,
    half: e.half,
    n: e.n,
    x: e.x,
    z: e.z,
    y: e.y,
    bank: e.bank,
    tx: e.tx,
    tz: e.tz,
    s: e.s,
    yOff: ei * 0.006,
  }))
  const junctions = buildJunctions(views, {
    paved: parts.paved,
    dirt: parts.dirt,
  })
  const tapers = taperEnds(edges, junctions.trims)
  edges.forEach((e, ei) => {
    const tp = tapers.get(ei)
    ribbon(
      e.paved ? parts.paved : parts.dirt,
      tp ? { ...e, x: tp.x, z: tp.z, y: tp.y } : e,
      ei * 0.006,
      junctions.trims[ei],
      junctions.apron[ei],
      junctions.plainSeg[ei],
      junctions.surfaceAt,
      tp?.half,
    )
    const side = e.half + 0.55
    for (const sgn of [1, -1]) {
      const lat = sgn * side
      const need = (i: number) => {
        if (e.flag[i] & (FLAG_BRIDGE | FLAG_TUNNEL)) return false
        const nx = -e.tz[i]
        const nz = e.tx[i]
        const drop =
          e.y[i] -
          hm.sample(
            e.x[i] + nx * (lat + sgn * 2.6),
            e.z[i] + nz * (lat + sgn * 2.6),
          )
        return drop > cfg.railDropM
      }
      const mask = new Uint8Array(e.n)
      for (let i = 0; i < e.n; i++) mask[i] = need(i) ? 1 : 0
      for (let i = 1; i + 3 < e.n; i++)
        if (!mask[i] && mask[i - 1])
          for (let k = 1; k <= 3; k++)
            if (mask[i + k]) {
              for (let q = 0; q < k; q++) mask[i + q] = 1
              break
            }
      for (const [a, b] of runs((i) => mask[i] === 1, e.n, 5)) {
        for (let i = a; i < b; i++) {
          beam(parts.rails, e, i, lat, 0.5, 0.95, 0.28, RAIL)
          if ((i - a) % 2 === 0) post(parts.rails, e, i, lat, 0.95, DARK)
        }
      }
    }
    for (const [a, b] of runs((i) => (e.flag[i] & FLAG_BRIDGE) !== 0, e.n, 4)) {
      parts.bridgeSpans.push({ edge: ei, a, b })
      const a0 = Math.max(0, a - 1)
      const b0 = Math.min(e.n - 1, b + 1)
      const half = e.half + 0.7
      const girderL = e.half - 0.9
      for (let i = a0; i < b0; i++) {
        const mk = (k: number, l: number, dy: number) => {
          const nx = -e.tz[k]
          const nz = e.tx[k]
          return parts.deck.vert(
            e.x[k] + nx * l,
            e.y[k] - e.bank[k] * l + dy,
            e.z[k] + nz * l,
            CONCRETE,
          )
        }
        const v = [
          mk(i, half, -0.04),
          mk(i, half, -0.5),
          mk(i, -half, -0.5),
          mk(i, -half, -0.04),
          mk(i + 1, half, -0.04),
          mk(i + 1, half, -0.5),
          mk(i + 1, -half, -0.5),
          mk(i + 1, -half, -0.04),
        ]
        parts.deck.quad(v[0], v[4], v[5], v[1])
        parts.deck.quad(v[3], v[2], v[6], v[7])
        parts.deck.quad(v[1], v[5], v[6], v[2])
      }
      const span = Math.max(1, b0 - a0)
      for (const sgn of [1, -1]) {
        for (let i = a0; i < b0; i++) {
          const depth = (k: number) =>
            0.9 + 0.7 * Math.sin((Math.PI * (k - a0)) / span)
          beam(
            parts.deck,
            e,
            i,
            sgn * girderL,
            -0.5 - depth(i) + 0.5,
            -0.5,
            0.7,
            CONCRETE,
          )
        }
      }
      for (let i = a0; i < b0; i++) {
        for (const sgn of [1, -1]) {
          beam(parts.rails, e, i, sgn * (e.half + 0.25), 0, 1.0, 0.4, CONCRETE)
        }
      }
      const onRoad = (x: number, z: number, gy: number) => {
        const h = net.project(x, z, 24)
        if (!h) return false
        const half2 = net.edges[h.edge].half
        return h.dist < half2 + 5 && Math.abs(h.y - gy) < 5
      }
      const step = 8
      for (let i = a0 + step; i < b0 - 2; i += step) {
        const gh = hm.sample(e.x[i], e.z[i])
        const top = e.y[i] - 1.6
        if (top - gh < 3.5) continue
        const yaw = Math.atan2(-e.tz[i], e.tx[i])
        const nx = -e.tz[i]
        const nz = e.tx[i]
        const col = girderL
        let blocked = false
        for (const l of [-col, 0, col])
          for (const al of [-2.5, 0, 2.5]) {
            const px = e.x[i] + nx * l + e.tx[i] * al
            const pz = e.z[i] + nz * l + e.tz[i] * al
            if (onRoad(px, pz, hm.sample(px, pz))) blocked = true
          }
        if (blocked) continue
        for (const sgn of [1, -1]) {
          const cx = e.x[i] + nx * col * sgn
          const cz = e.z[i] + nz * col * sgn
          const cgh = hm.sample(cx, cz)
          const h = top - cgh + 1.5
          const bx: BoxSpec = {
            x: cx,
            y: top - h / 2 + 0.1,
            z: cz,
            hx: 0.8,
            hy: h / 2,
            hz: 0.8,
            yaw,
          }
          parts.boxes.push(bx)
          parts.deck.box(
            bx.x,
            bx.y,
            bx.z,
            bx.hx * 2,
            bx.hy * 2,
            bx.hz * 2,
            yaw,
            CONCRETE,
            0.1,
          )
        }
        const cap: BoxSpec = {
          x: e.x[i],
          y: top + 0.35,
          z: e.z[i],
          hx: 1.2,
          hy: 0.35,
          hz: half,
          yaw,
        }
        parts.deck.box(
          cap.x,
          cap.y,
          cap.z,
          cap.hx * 2,
          cap.hy * 2,
          cap.hz * 2,
          yaw,
          CONCRETE,
          0.08,
        )
      }
      for (const k of [a0, b0]) {
        const gh = hm.sample(e.x[k], e.z[k])
        const top = e.y[k] - 0.5
        const dir = k === a0 ? 1 : -1
        const yaw = Math.atan2(-e.tz[k], e.tx[k])
        const h = Math.max(1.2, top - gh + 1.5)
        const ax = e.x[k] + e.tx[k] * dir * 1.6
        const az = e.z[k] + e.tz[k] * dir * 1.6
        if (onRoad(ax, az, gh) && top - gh < 2) continue
        const bx: BoxSpec = {
          x: ax,
          y: top - h / 2 + 0.1,
          z: az,
          hx: 1.4,
          hy: h / 2,
          hz: e.half + 0.5,
          yaw,
        }
        parts.boxes.push(bx)
        parts.deck.box(
          bx.x,
          bx.y,
          bx.z,
          bx.hx * 2,
          bx.hy * 2,
          bx.hz * 2,
          yaw,
          CONCRETE,
          0.1,
        )
      }
    }
    for (const [a, b] of runs((i) => (e.flag[i] & FLAG_TUNNEL) !== 0, e.n, 6)) {
      parts.tunnelSpans.push({ edge: ei, a, b })
      const W = e.half + 1.5
      const prof: [number, number][] = [
        [W, -0.05],
        [W, 4.1],
        [W * 0.72, 5.7],
        [0, 6.3],
        [-W * 0.72, 5.7],
        [-W, 4.1],
        [-W, -0.05],
      ]
      const ring = (k: number) => {
        const nx = -e.tz[k]
        const nz = e.tx[k]
        return prof.map(([l, h], q) =>
          parts.tunnel.vert(
            e.x[k] + nx * l,
            e.y[k] - e.bank[k] * l + h,
            e.z[k] + nz * l,
            q === 3 ? [0.5, 0.5, 0.52] : [0.42, 0.42, 0.44],
          ),
        )
      }
      let prev = ring(a)
      for (let i = a + 1; i <= b; i++) {
        const cur = ring(i)
        for (let q = 0; q + 1 < prof.length; q++)
          parts.tunnel.quad(prev[q], prev[q + 1], cur[q + 1], cur[q])
        prev = cur
        if ((i - a) % 3 === 0) {
          const yaw = Math.atan2(-e.tz[i], e.tx[i])
          parts.tunnelLights.box(
            e.x[i],
            e.y[i] + 6.0,
            e.z[i],
            1.6,
            0.14,
            0.5,
            yaw,
            [1, 0.93, 0.78],
            0,
          )
        }
      }
      for (const k of [a, b]) {
        const yaw = Math.atan2(-e.tz[k], e.tx[k])
        const out = k === a ? -0.6 : 0.6
        const cx = e.x[k] + e.tx[k] * out
        const cz = e.z[k] + e.tz[k] * out
        const lateral = W + 1.6
        for (const sgn of [1, -1]) {
          const nx = -e.tz[k]
          const nz = e.tx[k]
          const bx: BoxSpec = {
            x: cx + nx * sgn * (W + 0.8),
            y: e.y[k] + 5,
            z: cz + nz * sgn * (W + 0.8),
            hx: 0.6,
            hy: 5.2,
            hz: 1.7,
            yaw,
          }
          void lateral
          parts.boxes.push(bx)
          parts.tunnel.box(
            bx.x,
            bx.y,
            bx.z,
            bx.hx * 2,
            bx.hy * 2,
            bx.hz * 2,
            yaw,
            CONCRETE,
            0.1,
          )
        }
        const top: BoxSpec = {
          x: cx,
          y: e.y[k] + 7.35,
          z: cz,
          hx: 0.6,
          hy: 1.2,
          hz: W + 2.5,
          yaw,
        }
        parts.boxes.push(top)
        parts.tunnel.box(
          top.x,
          top.y,
          top.z,
          top.hx * 2,
          top.hy * 2,
          top.hz * 2,
          yaw,
          CONCRETE,
          0.1,
        )
      }
    }
  })
  return parts
}
