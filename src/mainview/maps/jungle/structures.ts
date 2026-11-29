import { mulberry32 } from "../../systems/rng"
import { MeshBuf, type BoxSpec } from "./meshbuf"
import type { RoadNetwork, PlacedPullout } from "./network"
import type { Heightmap } from "./terrain"
import type { PlacedSite } from "./generate"

export interface CylSpec {
  x: number
  y: number
  z: number
  r: number
  hh: number
}

export interface StructureSet {
  mesh: MeshBuf
  boxes: BoxSpec[]
  cyls: CylSpec[]
  footprints: { x: number; z: number; r: number }[]
}

type RGB = [number, number, number]
const PALETTE: RGB[] = [
  [0.93, 0.9, 0.82],
  [0.86, 0.72, 0.5],
  [0.62, 0.78, 0.82],
  [0.88, 0.62, 0.55],
  [0.76, 0.84, 0.66],
  [0.95, 0.95, 0.93],
]
const ROOFS: RGB[] = [
  [0.62, 0.22, 0.17],
  [0.28, 0.36, 0.44],
  [0.45, 0.3, 0.2],
  [0.24, 0.3, 0.26],
]
const WOOD: RGB = [0.42, 0.3, 0.2]
const STEEL: RGB = [0.5, 0.54, 0.58]
const RUST: RGB = [0.52, 0.32, 0.22]

export function buildStructures(
  sites: PlacedSite[],
  pullouts: PlacedPullout[],
  net: RoadNetwork,
  hm: Heightmap,
  seed: number,
): StructureSet {
  const out: StructureSet = {
    mesh: new MeshBuf(),
    boxes: [],
    cyls: [],
    footprints: [],
  }
  const m = out.mesh

  const gmin = (x: number, z: number, r: number, fallback: number) => {
    let lo = Infinity
    for (const [dx, dz] of [
      [0, 0],
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
      [r * 0.7, r * 0.7],
      [-r * 0.7, r * 0.7],
      [r * 0.7, -r * 0.7],
      [-r * 0.7, -r * 0.7],
    ])
      lo = Math.min(lo, hm.sample(x + dx, z + dz))
    return Number.isFinite(lo) ? lo - 0.25 : fallback
  }
  const addBox = (
    x: number,
    baseY: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    yaw: number,
    c: RGB,
    collide = true,
  ) => {
    const b = gmin(x, z, Math.hypot(sx, sz) / 2, baseY)
    sy += 0.3
    m.box(x, b + sy / 2, z, sx, sy, sz, yaw, c)
    if (collide)
      out.boxes.push({
        x,
        y: b + sy / 2,
        z,
        hx: sx / 2,
        hy: sy / 2,
        hz: sz / 2,
        yaw,
      })
  }
  const addHouse = (
    x: number,
    baseY: number,
    z: number,
    w: number,
    d: number,
    h: number,
    yaw: number,
    wall: RGB,
    roof: RGB,
    roofH: number,
  ) => {
    baseY = gmin(x, z, Math.hypot(w, d) / 2, baseY)
    h += 0.3
    m.gable(x, baseY, z, w, h, d, roofH, yaw, wall, roof)
    out.boxes.push({
      x,
      y: baseY + (h + roofH * 0.3) / 2,
      z,
      hx: w / 2,
      hy: (h + roofH * 0.3) / 2,
      hz: d / 2,
      yaw,
    })
  }
  const addCyl = (
    x: number,
    baseY: number,
    z: number,
    r: number,
    h: number,
    c: RGB,
    taper = 1,
  ) => {
    baseY = gmin(x, z, r, baseY)
    h += 0.3
    m.cylinder(x, baseY, z, r, r * taper, h, 14, c)
    out.cyls.push({ x, y: baseY + h / 2, z, r: (r + r * taper) / 2, hh: h / 2 })
  }

  const taken: { x: number; z: number; r: number }[] = []
  const free = (x: number, z: number, r: number, roadMargin: number) => {
    if (hm.sample(x, z) < 3.2) return false
    for (const t of taken)
      if (Math.hypot(t.x - x, t.z - z) < t.r + r) return false
    const hit = net.project(x, z, 40)
    if (hit) {
      const e = net.edges[hit.edge]
      if (hit.dist < e.half + r + roadMargin) return false
    }
    return true
  }
  const faceRoad = (x: number, z: number, fallback: number) => {
    const hit = net.project(x, z, 70)
    return hit ? Math.atan2(-hit.tz, hit.tx) : fallback
  }
  const flatY = (x: number, z: number, r: number) => {
    let lo = Infinity
    for (const [dx, dz] of [
      [0, 0],
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
    ])
      lo = Math.min(lo, hm.sample(x + dx, z + dz))
    return lo - 0.1
  }
  const scatter = (
    site: PlacedSite,
    count: number,
    rng: () => number,
    size: () => { w: number; d: number },
    place: (x: number, z: number, w: number, d: number, yaw: number) => void,
    margin = 7,
    reach = 0.88,
  ) => {
    let placed = 0
    for (let k = 0; k < count * 40 && placed < count; k++) {
      const a = rng() * Math.PI * 2
      const rr = Math.sqrt(rng()) * site.r * reach
      const x = site.x + Math.cos(a) * rr
      const z = site.z + Math.sin(a) * rr
      const { w, d } = size()
      const rad = Math.hypot(w, d) / 2 + 1.5
      if (!free(x, z, rad, margin)) continue
      taken.push({ x, z, r: rad })
      place(x, z, w, d, faceRoad(x, z, rng() * Math.PI))
      placed++
    }
  }

  for (const site of sites) {
    const rng = mulberry32(
      seed * 977 + site.id.charCodeAt(0) * 131 + site.id.length,
    )
    const y = site.y
    out.footprints.push({ x: site.x, z: site.z, r: site.r * 0.9 })
    const pick = <T>(a: T[]) => a[Math.floor(rng() * a.length) % a.length]
    switch (site.kind) {
      case "town": {
        const count = site.id === "harbor" ? 24 : 15
        scatter(
          site,
          count,
          rng,
          () => ({ w: 6.5 + rng() * 4, d: 6 + rng() * 3.5 }),
          (x, z, w, d, yaw) => {
            const shop = rng() < 0.22
            const h = shop ? 4.2 : 3 + rng() * 2.2
            if (shop) {
              addBox(x, y, z, w + 3, h, d + 2, yaw, pick(PALETTE))
              addBox(
                x,
                y + h,
                z,
                w + 3.4,
                0.4,
                d + 2.4,
                yaw,
                [0.4, 0.4, 0.42],
                false,
              )
            } else
              addHouse(
                x,
                y,
                z,
                w,
                d,
                h,
                yaw,
                pick(PALETTE),
                pick(ROOFS),
                1.8 + rng() * 1.4,
              )
          },
        )
        if (site.id === "harbor") {
          const sx = site.x
          let sz = site.z
          while (sz < site.z + 400 && hm.sample(sx, sz) > 0.6) sz += 4
          const deckY = 1.5
          for (let i = 0; i < 16; i++) {
            const pz = sz - 12 + i * 5
            addBox(
              sx,
              deckY - 0.3,
              pz + 2.5,
              6.4,
              0.3,
              5.2,
              0,
              WOOD,
              i === 0 ? true : true,
            )
          }
          for (let i = 0; i < 17; i++)
            for (const sgn of [-1, 1])
              addBox(
                sx + sgn * 3,
                -2.5,
                sz - 12 + i * 5,
                0.5,
                4.3,
                0.5,
                0,
                [0.3, 0.22, 0.15],
                false,
              )
          out.footprints.push({ x: sx, z: sz + 30, r: 50 })
          const cx = site.x - 30
          const cz = site.z - 40
          taken.push({ x: cx, z: cz, r: 9 })
          addHouse(cx, y, cz, 8, 14, 6.5, 0, [0.95, 0.95, 0.93], ROOFS[0], 3)
          addBox(cx, y + 6.5 + 2.5, cz - 5, 3.2, 8, 3.2, 0, [0.95, 0.95, 0.93])
        }
        break
      }
      case "village": {
        scatter(
          site,
          13,
          rng,
          () => ({ w: 4.6 + rng() * 2, d: 4.6 + rng() * 2 }),
          (x, z, w, d, yaw) =>
            addHouse(
              x,
              y,
              z,
              w,
              d,
              2.6 + rng(),
              yaw,
              WOOD,
              pick(ROOFS),
              1.5 + rng(),
            ),
        )
        break
      }
      case "industrial": {
        scatter(
          site,
          3,
          rng,
          () => ({ w: 30 + rng() * 10, d: 15 + rng() * 5 }),
          (x, z, w, d, yaw) => {
            addBox(x, y, z, w, 9, d, yaw, [0.66, 0.68, 0.7])
            addBox(
              x,
              y + 9,
              z,
              w + 0.6,
              0.5,
              d + 0.6,
              yaw,
              [0.4, 0.42, 0.45],
              false,
            )
          },
          10,
          0.8,
        )
        scatter(
          site,
          4,
          rng,
          () => ({ w: 14, d: 14 }),
          (x, z) => addCyl(x, y, z, 5.5, 16, [0.76, 0.76, 0.74], 0.96),
          9,
          0.85,
        )
        scatter(
          site,
          11,
          rng,
          () => ({ w: 12.2, d: 2.5 }),
          (x, z, _w, _d, yaw) => {
            const cols: RGB[] = [
              [0.7, 0.2, 0.16],
              [0.18, 0.4, 0.62],
              [0.82, 0.62, 0.16],
              [0.2, 0.52, 0.34],
            ]
            const lv = 1 + Math.floor(rng() * 3)
            for (let l = 0; l < lv; l++)
              addBox(
                x,
                y + l * 2.6,
                z,
                12.2,
                2.6,
                2.5,
                yaw,
                pick(cols),
                l === 0 || l === lv - 1,
              )
          },
          6,
          0.9,
        )
        break
      }
      case "resort": {
        scatter(
          site,
          1,
          rng,
          () => ({ w: 40, d: 13 }),
          (x, z, w, d, yaw) => {
            for (let f = 0; f < 3; f++)
              addBox(
                x,
                y + f * 3.6,
                z,
                w,
                3.6,
                d,
                yaw,
                f === 2 ? [0.72, 0.7, 0.62] : [0.78, 0.76, 0.68],
                f === 0,
              )
            addBox(
              x,
              y + 10.8,
              z,
              w + 1,
              0.5,
              d + 1,
              yaw,
              [0.34, 0.34, 0.36],
              false,
            )
          },
          12,
          0.5,
        )
        scatter(
          site,
          7,
          rng,
          () => ({ w: 6, d: 5 }),
          (x, z, w, d, yaw) =>
            addHouse(
              x,
              y,
              z,
              w,
              d,
              2.7,
              yaw,
              [0.82, 0.78, 0.68],
              [0.36, 0.3, 0.26],
              1.5,
            ),
          7,
          0.9,
        )
        break
      }
      case "quarry": {
        scatter(
          site,
          3,
          rng,
          () => ({ w: 9, d: 6 }),
          (x, z, w, d, yaw) => addBox(x, y, z, w, 3.6, d, yaw, RUST),
          8,
          0.85,
        )
        scatter(
          site,
          3,
          rng,
          () => ({ w: 5, d: 3.5 }),
          (x, z, w, d, yaw) =>
            addBox(x, y, z, w, 2.6, d, yaw, [0.9, 0.7, 0.12]),
          6,
          0.85,
        )
        scatter(
          site,
          5,
          rng,
          () => ({ w: 8, d: 8 }),
          (x, z, w, d) =>
            addBox(
              x,
              y,
              z,
              w,
              2 + rng() * 2.5,
              d,
              rng() * 3,
              [0.58, 0.46, 0.38],
            ),
          5,
          0.9,
        )
        break
      }
      case "lodge": {
        scatter(
          site,
          1,
          rng,
          () => ({ w: 18, d: 10 }),
          (x, z, w, d, yaw) =>
            addHouse(x, y, z, w, d, 4, yaw, WOOD, ROOFS[2], 3.4),
          9,
          0.6,
        )
        scatter(
          site,
          4,
          rng,
          () => ({ w: 5, d: 5 }),
          (x, z, w, d, yaw) =>
            addHouse(x, y, z, w, d, 2.6, yaw, WOOD, ROOFS[3], 1.6),
          6,
          0.9,
        )
        break
      }
      case "lighthouse": {
        const cx = site.x
        const cz = site.z
        const base = y
        const bands: RGB[] = [
          [0.96, 0.96, 0.95],
          [0.78, 0.16, 0.14],
          [0.96, 0.96, 0.95],
          [0.78, 0.16, 0.14],
        ]
        const R = [4.4, 3.9, 3.5, 3.1]
        bands.forEach((c, i) =>
          m.cylinder(
            cx,
            base + i * 5.2,
            cz,
            R[i],
            R[i + 1] ?? 2.7,
            5.2,
            16,
            c,
            false,
          ),
        )
        out.cyls.push({ x: cx, y: base + 10.4, z: cz, r: 3.6, hh: 10.4 })
        m.cylinder(cx, base + 20.8, cz, 3.8, 3.8, 0.7, 16, [0.2, 0.2, 0.22])
        m.cylinder(cx, base + 21.5, cz, 2.2, 2.2, 2.4, 12, [1, 0.92, 0.55])
        m.cylinder(cx, base + 23.9, cz, 2.7, 0.2, 2.1, 12, [0.78, 0.16, 0.14])
        addHouse(
          cx + 12,
          base,
          cz + 4,
          9,
          6.5,
          3.2,
          0.3,
          [0.95, 0.95, 0.93],
          ROOFS[0],
          2.2,
        )
        break
      }
      case "summit": {
        const cx = site.x
        const cz = site.z
        addCyl(cx, y, cz, 0.55, 42, STEEL, 0.5)
        for (const [h, w] of [
          [14, 3.2],
          [26, 2.4],
          [36, 1.8],
        ])
          addBox(cx, y + h, cz, w, 0.25, w, 0, STEEL, false)
        addBox(cx + 2.2, y + 30, cz, 1.6, 1.6, 0.4, 0.4, [0.9, 0.9, 0.9], false)
        addBox(cx + 9, y, cz + 3, 5, 3, 4, 0.4, [0.72, 0.72, 0.7])
        out.footprints.push({ x: cx, z: cz, r: 14 })
        break
      }
    }
  }

  for (const p of pullouts) {
    const y = p.y
    out.footprints.push({ x: p.x, z: p.z, r: 14 })
    const ox = p.nx
    const oz = p.nz
    if (p.kind === "gas") {
      const yaw = p.yaw
      const bx = p.x + ox * 1.2
      const bz = p.z + oz * 1.2
      addBox(p.x + ox * 6, y, p.z + oz * 6, 8, 3.6, 6, yaw, [0.9, 0.9, 0.86])
      const cs = Math.cos(yaw)
      const sn = Math.sin(yaw)
      for (const sx of [-1, 1])
        addBox(
          bx + sx * 4.4 * cs,
          y,
          bz - sx * 4.4 * sn,
          0.5,
          5,
          0.5,
          yaw,
          STEEL,
          false,
        )
      addBox(bx, y + 5, bz, 12, 0.5, 5, yaw, [0.78, 0.18, 0.14], false)
      for (const sx of [-1.8, 1.8])
        addBox(
          bx + sx * cs,
          y,
          bz - sx * sn,
          0.7,
          1.4,
          0.5,
          yaw,
          [0.85, 0.85, 0.85],
        )
      taken.push({ x: p.x, z: p.z, r: 14 })
    } else if (p.kind === "viewpoint") {
      for (let i = -3; i <= 3; i++) {
        const cs = Math.cos(p.yaw)
        const sn = Math.sin(p.yaw)
        const px = p.x - ox * 4.8 + i * 3.4 * cs
        const pz = p.z - oz * 4.8 - i * 3.4 * sn
        addBox(px, y, pz, 0.25, 1.0, 0.25, p.yaw, WOOD, false)
        if (i < 3)
          addBox(
            px + 1.7 * cs,
            y + 0.55,
            pz - 1.7 * sn,
            3.4,
            0.2,
            0.2,
            p.yaw,
            WOOD,
            false,
          )
      }
      addBox(
        p.x + ox * 0.5,
        y,
        p.z + oz * 0.5,
        0.15,
        2.2,
        1.8,
        p.yaw + Math.PI / 2,
        [0.2, 0.34, 0.5],
        false,
      )
    } else {
      addBox(
        p.x + ox * 4,
        y,
        p.z + oz * 4,
        0.2,
        2.4,
        1.4,
        p.yaw + Math.PI / 2,
        [0.2, 0.4, 0.3],
        false,
      )
    }
  }

  const rng = mulberry32(seed * 31 + 7)
  const huts: [string, number][] = [
    ["valley", 0.3],
    ["valley", 0.7],
    ["jungle", 0.5],
    ["logging", 0.55],
    ["ring", 0.12],
    ["ring", 0.4],
    ["ring", 0.63],
    ["ring", 0.86],
    ["highland", 0.5],
    ["gorge", 0.3],
  ]
  for (const [id, f] of huts) {
    const e = net.edges.find((q) => q.id === id)
    if (!e) continue
    const i = Math.min(e.n - 2, Math.max(1, Math.floor(e.n * f)))
    const side = rng() < 0.5 ? -1 : 1
    const off = e.half + 12 + rng() * 8
    const x = e.x[i] - e.tz[i] * side * off
    const z = e.z[i] + e.tx[i] * side * off
    if (!free(x, z, 6, 5)) continue
    taken.push({ x, z, r: 6 })
    const base = flatY(x, z, 3.2)
    const yaw = Math.atan2(-e.tz[i], e.tx[i])
    const ruin = rng() < 0.5
    addBox(x, base - 1.6, z, 5.6, 1.6, 4.6, yaw, [0.4, 0.38, 0.36], false)
    if (ruin) {
      addBox(x, base, z - 2.1, 5.6, 2.6, 0.35, yaw, [0.62, 0.6, 0.56])
      addBox(x - 2.7, base, z, 0.35, 2.4, 4.6, yaw, [0.6, 0.58, 0.54])
      addBox(
        x + 1.5,
        base,
        z + 1.2,
        1.4,
        0.8,
        1.4,
        yaw + 0.5,
        [0.5, 0.48, 0.44],
        false,
      )
    } else addHouse(x, base, z, 5.2, 4.2, 2.6, yaw, WOOD, ROOFS[1], 1.5)
  }
  return out
}
