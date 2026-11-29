import { roundHairpins } from "../src/mainview/maps/jungle/roadGeometry"
import {
  buildJunctions,
  detectJunctions,
  type MeshSink,
  type RoadView,
} from "../src/mainview/maps/junction"
import { createJungleConfig } from "../src/mainview/maps/jungle/config"
import { generateIsland } from "../src/mainview/maps/jungle/generate"
import { buildRoadParts } from "../src/mainview/maps/jungle/roadGeometry"

let fails = 0
function check(ok: boolean, label: string, detail = "") {
  if (!ok) fails++
  console.log(
    `${ok ? "PASS" : "FAIL"} | ${label}${detail ? " — " + detail : ""}`,
  )
}

class Sink implements MeshSink {
  pos: number[] = []
  uv: number[] = []
  idx: number[] = []
  vert(
    x: number,
    y: number,
    z: number,
    _c: [number, number, number],
    u = 0,
    v = 0,
  ) {
    this.pos.push(x, y, z)
    this.uv.push(u, v)
    return this.pos.length / 3 - 1
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c)
  }
  get n() {
    return this.pos.length / 3
  }
}

function makeRoad(
  id: string,
  pts: [number, number][],
  half: number,
  paved = true,
  lanes = 2,
): RoadView {
  const dense: [number, number][] = []
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, az] = pts[k]
    const [bx, bz] = pts[k + 1]
    const d = Math.hypot(bx - ax, bz - az)
    const steps = Math.max(1, Math.round(d / 3))
    for (let q = 0; q < steps; q++) {
      const t = q / steps
      dense.push([ax + (bx - ax) * t, az + (bz - az) * t])
    }
  }
  dense.push(pts[pts.length - 1])
  const n = dense.length
  const x = new Float32Array(n),
    z = new Float32Array(n),
    y = new Float32Array(n)
  const bank = new Float32Array(n),
    tx = new Float32Array(n),
    tz = new Float32Array(n),
    s = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    x[i] = dense[i][0]
    z[i] = dense[i][1]
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1),
      b = Math.min(n - 1, i + 1)
    const dx = x[b] - x[a],
      dz = z[b] - z[a]
    const l = Math.hypot(dx, dz) || 1
    tx[i] = dx / l
    tz[i] = dz / l
    if (i) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1])
  }
  return { id, paved, half, n, x, z, y, bank, tx, tz, s, lanes }
}

function validateGeometry(label: string, surface: Sink) {
  let bad = 0,
    badUv = 0,
    badIdx = 0,
    degenerate = 0,
    backFacing = 0
  for (const v of surface.pos) if (!Number.isFinite(v)) bad++
  for (const v of surface.uv) if (!Number.isFinite(v)) badUv++
  for (const i of surface.idx) if (i < 0 || i >= surface.n) badIdx++
  for (let t = 0; t < surface.idx.length; t += 3) {
    const a = surface.idx[t] * 3,
      b = surface.idx[t + 1] * 3,
      c = surface.idx[t + 2] * 3
    const ax = surface.pos[a],
      az = surface.pos[a + 2]
    const bx = surface.pos[b],
      bz = surface.pos[b + 2]
    const cx = surface.pos[c],
      cz = surface.pos[c + 2]
    const area2 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
    if (Math.abs(area2) < 1e-6) degenerate++
    if (area2 > 0) backFacing++ // +XZ area == -Y normal == culled from above
  }
  check(
    bad === 0 &&
      badUv === 0 &&
      badIdx === 0 &&
      degenerate === 0 &&
      backFacing === 0,
    `${label}: surface finite / indexed / non-degenerate / faces up`,
    `bad=${bad} uv=${badUv} idx=${badIdx} degenerate=${degenerate} backFacing=${backFacing}`,
  )
}

/** Check that every surviving arm's mouth corner is present on the surface. */
function validateSeams(
  label: string,
  mouths: { x: number; z: number }[],
  surface: Sink,
  expectCorners: number,
) {
  let matched = 0
  for (const m of mouths) {
    let found = false
    for (let p = 0; p < surface.pos.length; p += 3)
      if (Math.hypot(surface.pos[p] - m.x, surface.pos[p + 2] - m.z) < 0.05) {
        found = true
        break
      }
    if (found) matched++
  }
  check(
    matched === expectCorners,
    `${label}: ribbon ends flush with junction surface`,
    `${matched}/${expectCorners} mouth corners`,
  )
}

function inPoly(px: number, pz: number, poly: { x: number; z: number }[]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j]
    if (
      a.z > pz !== b.z > pz &&
      px < ((b.x - a.x) * (pz - a.z)) / (b.z - a.z) + a.x
    )
      c = !c
  }
  return c
}
function distSeg(
  px: number,
  pz: number,
  a: { x: number; z: number },
  b: { x: number; z: number },
) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const l2 = dx * dx + dz * dz
  const t =
    l2 < 1e-12
      ? 0
      : Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / l2))
  return Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t))
}
/** Every edge is shared by at most 2 triangles; open edges lie on the outline. */
function validateWatertight(
  label: string,
  sf: Sink,
  outline: { x: number; z: number }[],
) {
  const key = (i: number) =>
    `${Math.round(sf.pos[i * 3] * 1000)},${Math.round(sf.pos[i * 3 + 2] * 1000)}`
  const edges = new Map<string, { n: number; a: number; b: number }>()
  for (let t = 0; t < sf.idx.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = sf.idx[t + k],
        b = sf.idx[t + ((k + 1) % 3)]
      const ka = key(a),
        kb = key(b)
      const kk = ka < kb ? ka + "|" + kb : kb + "|" + ka
      const e = edges.get(kk)
      if (e) e.n++
      else edges.set(kk, { n: 1, a, b })
    }
  let over = 0,
    openOff = 0
  for (const e of edges.values()) {
    if (e.n > 2) over++
    if (e.n === 1) {
      const mx = (sf.pos[e.a * 3] + sf.pos[e.b * 3]) / 2,
        mz = (sf.pos[e.a * 3 + 2] + sf.pos[e.b * 3 + 2]) / 2
      let best = Infinity
      for (let i = 0; i < outline.length; i++)
        best = Math.min(
          best,
          distSeg(mx, mz, outline[i], outline[(i + 1) % outline.length]),
        )
      if (best > 0.02) openOff++
    }
  }
  check(
    over === 0 && openOff === 0,
    `${label}: watertight (no interior holes / non-manifold edges)`,
    `overshared=${over} openOffOutline=${openOff}`,
  )
}
function validateUV(label: string, sf: Sink) {
  let bad = 0
  for (let i = 0; i < sf.uv.length; i += 2) {
    const u = sf.uv[i]
    if (!(u >= 0.04 && u <= 0.27)) bad++
  }
  check(
    bad === 0,
    `${label}: UVs stay in plain-asphalt / white-line texture columns`,
    `bad=${bad}`,
  )
}

interface Case {
  name: string
  roads: RoadView[]
  arms: number
}
const cases: Case[] = [
  {
    name: "T",
    arms: 3,
    roads: [
      makeRoad(
        "parent",
        [
          [-60, 0],
          [60, 0],
        ],
        5,
      ),
      makeRoad(
        "stem",
        [
          [0, 60],
          [0, 0],
        ],
        4,
      ),
    ],
  },
  {
    name: "Y",
    arms: 3,
    roads: [
      makeRoad(
        "y1",
        [
          [60, 0],
          [0, 0],
        ],
        4,
      ),
      makeRoad(
        "y2",
        [
          [-30, 52],
          [0, 0],
        ],
        4,
      ),
      makeRoad(
        "y3",
        [
          [-30, -52],
          [0, 0],
        ],
        4,
      ),
    ],
  },
  {
    name: "four-way",
    arms: 4,
    roads: [
      makeRoad(
        "ew",
        [
          [-60, 0],
          [60, 0],
        ],
        5,
      ),
      makeRoad(
        "ns",
        [
          [0, -60],
          [0, 60],
        ],
        5,
      ),
    ],
  },
  {
    name: "angled",
    arms: 4,
    roads: [
      makeRoad(
        "a1",
        [
          [-60, 0],
          [60, 0],
        ],
        4,
      ),
      makeRoad(
        "a2",
        [
          [-30, -50],
          [30, 50],
        ],
        4,
      ),
    ],
  },
  {
    name: "unequal-width",
    arms: 3,
    roads: [
      makeRoad(
        "wide",
        [
          [-60, 0],
          [60, 0],
        ],
        9,
      ),
      makeRoad(
        "narrow",
        [
          [0, 60],
          [0, 0],
        ],
        3,
      ),
    ],
  },
  {
    name: "elevation",
    arms: 4,
    roads: [
      makeRoad(
        "lo",
        [
          [-60, 0],
          [60, 0],
        ],
        5,
      ),
      (() => {
        const r = makeRoad(
          "hi",
          [
            [0, -60],
            [0, 60],
          ],
          5,
        )
        for (let i = 0; i < r.n; i++) r.y[i] = 1.2 + i * 0.01
        return r
      })(),
    ],
  },
  {
    name: "multiway",
    arms: 6,
    roads: [
      makeRoad(
        "m1",
        [
          [-60, 0],
          [60, 0],
        ],
        4,
      ),
      makeRoad(
        "m2",
        [
          [-30, -52],
          [30, 52],
        ],
        4,
      ),
      makeRoad(
        "m3",
        [
          [30, -52],
          [-30, 52],
        ],
        4,
      ),
    ],
  },
]

for (const c of cases) {
  const clusters = detectJunctions(c.roads)
  check(
    clusters.length === 1,
    `${c.name}: detected one junction`,
    `${clusters.length} found`,
  )
  const surface = new Sink()
  const r = buildJunctions(c.roads, { paved: surface, dirt: surface })
  check(
    r.count === 1,
    `${c.name}: built one merged surface`,
    `count=${r.count}`,
  )
  check(
    r.info[0]?.arms === c.arms,
    `${c.name}: correct arm count`,
    `${r.info[0]?.arms} vs ${c.arms}`,
  )
  check(
    r.trims.some((t) => t.length > 0),
    `${c.name}: ribbons trimmed`,
  )
  validateGeometry(c.name, surface)
  validateSeams(c.name, r.info[0].mouths, surface, c.arms * 2)
  validateWatertight(c.name, surface, r.info[0].outline)
  validateUV(c.name, surface)
  if (c.name === "elevation") {
    let lo = Infinity,
      hi = -Infinity
    for (let p = 1; p < surface.pos.length; p += 3) {
      lo = Math.min(lo, surface.pos[p])
      hi = Math.max(hi, surface.pos[p])
    }
    check(
      lo >= -0.01 && hi <= 1.2 + 60 * 0.01 + 0.05,
      "elevation: heights stay within the arm range (no spikes)",
      `${lo.toFixed(2)}..${hi.toFixed(2)}`,
    )
  } else if (c.name !== "degenerate") {
    let mx = 0
    for (let p = 1; p < surface.pos.length; p += 3)
      mx = Math.max(mx, Math.abs(surface.pos[p]))
    check(
      mx < 1e-6,
      `${c.name}: flat roads give a flat junction`,
      `max |y| ${mx.toExponential(1)}`,
    )
  }
  // determinism
  const s2 = new Sink()
  buildJunctions(c.roads, { paved: s2, dirt: s2 })
  let same =
    s2.pos.length === surface.pos.length && s2.idx.length === surface.idx.length
  for (let i = 0; same && i < surface.pos.length; i++)
    if (s2.pos[i] !== surface.pos[i]) same = false
  check(same, `${c.name}: deterministic output`)
}

// Degenerate cases must not invent junctions.
const parallel = [
  makeRoad(
    "p1",
    [
      [-60, 0],
      [60, 0],
    ],
    4,
  ),
  makeRoad(
    "p2",
    [
      [-60, 3],
      [60, 3],
    ],
    4,
  ),
]
check(
  detectJunctions(parallel).length === 0,
  "degenerate: parallel lay-by ignored",
)
const gradeSep = [
  makeRoad(
    "g1",
    [
      [-60, 0],
      [60, 0],
    ],
    4,
  ),
  (() => {
    const r = makeRoad(
      "g2",
      [
        [0, -60],
        [0, 60],
      ],
      4,
    )
    for (let i = 0; i < r.n; i++) r.y[i] = 30
    return r
  })(),
]
check(
  detectJunctions(gradeSep).length === 0,
  "degenerate: grade-separated crossing ignored",
)

// Jungle integration: real generated network, seams and trim sanity.
const d = generateIsland(createJungleConfig({}))
const roads: RoadView[] = roundHairpins(d.net.edges).map((e) => ({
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
  yOff: 0,
}))
const heightAt = (x: number, z: number) => {
  const g = d.hm.sample(x, z)
  const h = d.net.project(x, z, 14)
  if (h && h.dist < d.net.edges[h.edge].half + 4 && Math.abs(h.y - g) < 2.5)
    return Math.max(g, h.y)
  return g
}
const jSurface = new Sink()
const jr = buildJunctions(roads, { paved: jSurface, dirt: jSurface })
check(
  jr.count >= 8,
  "jungle: junctions merged into road mesh",
  `${jr.count} junctions`,
)
validateGeometry("jungle", jSurface)
let minArms = Infinity
for (const info of jr.info) minArms = Math.min(minArms, info.arms)
check(minArms >= 2, "jungle: every junction has 2+ arms", `min ${minArms}`)
let overlap = 0
for (const t of jr.trims)
  for (let i = 1; i < t.length; i++) if (t[i][0] <= t[i - 1][1]) overlap++
check(
  overlap === 0,
  "jungle: no overlapping trims on a road",
  `${overlap} overlaps`,
)
let uncovered = 0,
  trimmedTotal = 0
roads.forEach((rd, ei) => {
  for (const [a, b] of jr.trims[ei])
    for (let i = a; i <= b; i++) {
      trimmedTotal++
      if (!jr.info.some((j) => inPoly(rd.x[i], rd.z[i], j.outline))) uncovered++
    }
})
check(
  uncovered === 0,
  "jungle: every trimmed road sample lies inside a junction outline (no holes)",
  `${uncovered}/${trimmedTotal}`,
)
validateUV("jungle", jSurface)
// every surviving arm's mouth corners must sit exactly on the surface
let seams = 0,
  seamTotal = 0
for (const info of jr.info)
  for (const m of info.mouths) {
    seamTotal++
    for (let p = 0; p < jSurface.pos.length; p += 3)
      if (Math.hypot(jSurface.pos[p] - m.x, jSurface.pos[p + 2] - m.z) < 0.05) {
        seams++
        break
      }
  }
check(
  seams === seamTotal,
  "jungle: mouth corners snap to ribbon ends",
  `${seams}/${seamTotal}`,
)
// The reported failure was a junction polygon floating over the road surface.
// Compare against the driveable surface (road deck where present, terrain in
// the wedges) — near bridges the deck legitimately sits above raw terrain.
let outside = 0
let worst = 0
for (let p = 0; p < jSurface.pos.length; p += 3) {
  const x = jSurface.pos[p],
    z = jSurface.pos[p + 2],
    y = jSurface.pos[p + 1]
  const g = d.hm.sample(x, z)
  const h = d.net.project(x, z, 14)
  const pe = h ? d.net.edges[h.edge] : null
  const roadY =
    h && pe
      ? h.y - pe.bank[h.i] * Math.max(-pe.half, Math.min(pe.half, h.lateral))
      : g
  // A junction vertex must lie between the carved terrain and the road
  // surface (which differ on banked/bridge sections), not floating above both.
  const low = Math.min(g, roadY) - 0.85
  const high = Math.max(g, roadY) + 0.85
  if (y < low || y > high) {
    outside++
    worst = Math.max(worst, y > high ? y - high : low - y)
  }
}
check(
  outside === 0,
  "jungle: junction surface hugs terrain / road surface",
  `${outside} floating vertices, worst ${worst.toFixed(2)} m`,
)

// Seed robustness: alternate seeds reshape the coastline and move junctions.
let seedBad = 0
for (const seed of [3, 36, 1700000000000]) {
  const alt = generateIsland(createJungleConfig({ seed }))
  try {
    const p = buildRoadParts(alt.net, alt.hm, alt.cfg.roads)
    for (const v of p.paved.pos) if (!Number.isFinite(v)) seedBad++
  } catch {
    seedBad++
  }
}
check(seedBad === 0, "seeds: junction geometry stays finite", `${seedBad} bad`)

// Full game geometry: wherever a ribbon vertex and a junction vertex share an XZ position the heights must match (no steps / cracks).
{
  const parts = buildRoadParts(d.net, d.hm, d.cfg.roads)
  for (const [name, buf] of [
    ["paved", parts.paved],
    ["dirt", parts.dirt],
  ] as const) {
    const groups = new Map<string, number[]>()
    for (let i = 0; i < buf.pos.length; i += 3) {
      const k = `${Math.round(buf.pos[i] * 50)},${Math.round(buf.pos[i + 2] * 50)}`
      const g = groups.get(k)
      if (g) g.push(buf.pos[i + 1])
      else groups.set(k, [buf.pos[i + 1]])
    }
    let steps = 0,
      worstStep = 0
    for (const g of groups.values()) {
      if (g.length < 2) continue
      const sp = Math.max(...g) - Math.min(...g)
      worstStep = Math.max(worstStep, sp)
      // 0.04 allows the per-road 6 mm z-fight offsets of crossing ribbons
      if (sp > (name === "paved" ? 0.2 : 0.04)) steps++ // ribbon tails under a junction are sunk ≤0.2 m on purpose
    }
    check(
      steps === 0,
      `game mesh (${name}): coincident vertices agree in height`,
      `${steps} steps, worst ${(worstStep * 100).toFixed(1)} cm`,
    )
  }
}
console.log(fails ? `\n${fails} FAILED` : "\nall passed")
process.exit(fails ? 1 : 0)
