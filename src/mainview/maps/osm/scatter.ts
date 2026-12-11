import { mulberry32 } from "../../systems/rng"
import { isPaved, LC, type OsmData, type Pt, ROAD_WIDTH } from "./types"
import type { Landcover } from "./landcover"

export interface TreeSpot {
  x: number
  z: number
  scale: number
  rot: number
  variant: number
}

export interface BuildingSpot {
  x: number
  z: number
  w: number
  d: number
  h: number
  yaw: number
  kind: "house" | "industrial" | "hangar"
  tint: number
}

function airsideClearance(data: OsmData, x: number, z: number): number {
  let best = Infinity
  for (const a of data.airside) {
    for (let i = 0; i + 1 < a.pts.length; i++) {
      const [ax, az] = a.pts[i]
      const [bx, bz] = a.pts[i + 1]
      const sx = bx - ax
      const sz = bz - az
      const len2 = sx * sx + sz * sz || 1
      const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / len2))
      best = Math.min(
        best,
        Math.hypot(x - (ax + t * sx), z - (az + t * sz)) - a.w / 2,
      )
    }
  }
  return best
}

function openGround(lc: Landcover, x: number, z: number, margin: number) {
  const bad = (c: number) => isPaved(c) || c === LC.WATER
  if (bad(lc.at(x, z))) return false
  return !(
    bad(lc.at(x + margin, z)) ||
    bad(lc.at(x - margin, z)) ||
    bad(lc.at(x, z + margin)) ||
    bad(lc.at(x, z - margin))
  )
}

export function scatterTrees(
  data: OsmData,
  lc: Landcover,
  seed = 1,
): TreeSpot[] {
  const rng = mulberry32(seed * 7919 + 13)
  const out: TreeSpot[] = []
  const H = data.halfM - 6
  const AIR_CLEAR_M = 38

  const push = (x: number, z: number, scale: number, variant: number) => {
    out.push({ x, z, scale, rot: rng() * Math.PI * 2, variant })
  }

  const jitteredGrid = (
    step: number,
    accept: (code: number) => number,
    pick: (code: number) => number,
  ) => {
    for (let gz = -H; gz < H; gz += step) {
      for (let gx = -H; gx < H; gx += step) {
        const x = gx + rng() * step
        const z = gz + rng() * step
        if (Math.abs(x) > H || Math.abs(z) > H) continue
        const code = lc.at(x, z)
        const p = accept(code)
        if (p <= 0 || rng() > p) continue
        if (!openGround(lc, x, z, 4)) continue
        if (airsideClearance(data, x, z) < AIR_CLEAR_M) continue
        push(x, z, 0.8 + rng() * 0.6, pick(code))
      }
    }
  }

  jitteredGrid(
    7,
    (c) => (c === LC.WOOD ? 0.8 : c === LC.SCRUB ? 0.18 : 0),
    (c) =>
      c === LC.WOOD && rng() < 0.55
        ? Math.floor(rng() * 2)
        : 2 + Math.floor(rng() * 2),
  )
  jitteredGrid(
    26,
    (c) => (c === LC.URBAN ? 0.45 : c === LC.GRASS || c === LC.FARM ? 0.1 : 0),
    () => 2 + Math.floor(rng() * 2),
  )

  for (const h of data.hedges) {
    for (let i = 0; i + 1 < h.pts.length; i++) {
      const [ax, az] = h.pts[i]
      const [bx, bz] = h.pts[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      for (let d = 0; d < len; d += 6) {
        const t = d / len
        const x = ax + (bx - ax) * t + (rng() - 0.5) * 1.5
        const z = az + (bz - az) * t + (rng() - 0.5) * 1.5
        if (Math.abs(x) > H || Math.abs(z) > H) continue
        if (!openGround(lc, x, z, 3)) continue
        if (airsideClearance(data, x, z) < AIR_CLEAR_M) continue
        push(x, z, 0.55 + rng() * 0.3, 2 + Math.floor(rng() * 2))
      }
    }
  }

  for (const [x, z] of data.trees) {
    if (Math.abs(x) > H || Math.abs(z) > H) continue
    if (!openGround(lc, x, z, 2)) continue
    push(x, z, 0.9 + rng() * 0.5, 2 + Math.floor(rng() * 2))
  }
  return out
}

function footprintFree(
  lc: Landcover,
  x: number,
  z: number,
  w: number,
  d: number,
  yaw: number,
  okCodes: number[],
): boolean {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  for (const [u, v] of [
    [0, 0],
    [w / 2, d / 2],
    [-w / 2, d / 2],
    [w / 2, -d / 2],
    [-w / 2, -d / 2],
  ]) {
    const px = x + u * c + v * s
    const pz = z - u * s + v * c
    if (!okCodes.includes(lc.at(px, pz))) return false
  }
  return true
}

export function scatterBuildings(
  data: OsmData,
  lc: Landcover,
  seed = 1,
): BuildingSpot[] {
  const rng = mulberry32(seed * 104729 + 7)
  const out: BuildingSpot[] = []
  const H = data.halfM - 20
  const taken = new Map<number, { x: number; z: number; r: number }[]>()
  const OCC = 20
  const occKey = (x: number, z: number) =>
    Math.floor((x + 3000) / OCC) * 1024 + Math.floor((z + 3000) / OCC)
  const free = (x: number, z: number, r: number) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const l = taken.get(occKey(x + dx * OCC, z + dz * OCC))
        if (l)
          for (const o of l)
            if (Math.hypot(o.x - x, o.z - z) < o.r + r) return false
      }
    return true
  }
  const claim = (x: number, z: number, r: number) => {
    const k = occKey(x, z)
    let l = taken.get(k)
    if (!l) taken.set(k, (l = []))
    l.push({ x, z, r })
  }

  const STREETS = new Set([
    "residential",
    "unclassified",
    "tertiary",
    "living_street",
    "service",
  ])
  for (const road of data.roads) {
    if (!STREETS.has(road.c)) continue
    const half = (ROAD_WIDTH[road.c] ?? 5) / 2
    for (let i = 0; i + 1 < road.pts.length; i++) {
      const [ax, az] = road.pts[i]
      const [bx, bz] = road.pts[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 1) continue
      const tx = (bx - ax) / len
      const tz = (bz - az) / len
      const yaw = Math.atan2(tx, tz)
      for (let d = rng() * 10; d < len; d += 14 + rng() * 12) {
        const mx = ax + tx * d
        const mz = az + tz * d
        for (const side of [-1, 1]) {
          if (rng() < 0.15) continue
          const probeX = mx - tz * side * (half + 10)
          const probeZ = mz + tx * side * (half + 10)
          const zone = lc.at(probeX, probeZ)
          const industrial = zone === LC.INDUSTRIAL
          if (!industrial && zone !== LC.URBAN) continue
          const w = industrial ? 22 + rng() * 22 : 8 + rng() * 5
          const dd = industrial ? 18 + rng() * 14 : 8 + rng() * 4
          const setback = half + 6 + dd / 2 + rng() * 5
          const x = mx - tz * side * setback
          const z = mz + tx * side * setback
          if (Math.abs(x) > H || Math.abs(z) > H) continue
          const r = Math.max(w, dd) / 2 + 1.5
          if (!free(x, z, r)) continue
          if (airsideClearance(data, x, z) < 45) continue
          if (
            !footprintFree(
              lc,
              x,
              z,
              dd,
              w,
              yaw,
              industrial ? [LC.INDUSTRIAL] : [LC.URBAN, LC.GRASS, LC.FARM],
            )
          )
            continue
          claim(x, z, r)
          out.push({
            x,
            z,
            w: dd,
            d: w,
            h: industrial ? 7 + rng() * 5 : 4.5 + rng() * 3,
            yaw,
            kind: industrial ? "industrial" : "house",
            tint: rng(),
          })
        }
      }
    }
  }

  for (const apron of data.aprons) {
    const ring: Pt[] = apron.rings[0]
    let area2 = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      area2 += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
    if (Math.abs(area2) / 2 < 1500) continue
    const sign = area2 > 0 ? 1 : -1
    for (let i = 0; i + 1 < ring.length; i++) {
      const [ax, az] = ring[i]
      const [bx, bz] = ring[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 40 || rng() < 0.4) continue
      const tx = (bx - ax) / len
      const tz = (bz - az) / len
      const nx = tz * sign
      const nz = -tx * sign
      const w = Math.min(len - 6, 38 + rng() * 22)
      const d = 26 + rng() * 10
      const x = (ax + bx) / 2 + nx * (d / 2 + 5)
      const z = (az + bz) / 2 + nz * (d / 2 + 5)
      if (Math.abs(x) > H || Math.abs(z) > H) continue
      const yaw = Math.atan2(tx, tz)
      const r = Math.max(w, d) / 2 + 2
      if (!free(x, z, r)) continue
      if (
        !footprintFree(lc, x, z, d, w, yaw, [
          LC.GRASS,
          LC.FARM,
          LC.URBAN,
          LC.INDUSTRIAL,
          LC.SCRUB,
        ])
      )
        continue
      claim(x, z, r)
      out.push({
        x,
        z,
        w: d,
        d: w,
        h: 10 + rng() * 3,
        yaw,
        kind: "hangar",
        tint: rng(),
      })
    }
  }
  return out
}
