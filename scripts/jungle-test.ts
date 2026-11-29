import * as THREE from "three"
import RAPIER from "@dimforge/rapier3d-compat"
import { createMap, listMaps } from "../src/mainview/maps"
import { createJungleConfig } from "../src/mainview/maps/jungle/config"
import { generateIsland } from "../src/mainview/maps/jungle/generate"
import { detectJunctions, type RoadView } from "../src/mainview/maps/junction"

const grad = () => ({ addColorStop() {} })
const ctx2d: any = new Proxy(
  {},
  {
    get: (_t, k) => (/Gradient$/.test(String(k)) ? grad : () => {}),
    set: () => true,
  },
)
;(globalThis as any).document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }),
}

let fails = 0
function check(ok: boolean, label: string, detail = "") {
  if (!ok) fails++
  console.log(
    `${ok ? "PASS" : "FAIL"} | ${label}${detail ? " — " + detail : ""}`,
  )
}

check(
  listMaps().some((m) => m.id === "jungle"),
  "registry: jungle registered",
)

const cfg = createJungleConfig({})
const a = generateIsland(cfg)
const b = generateIsland(cfg)
let same = a.hm.data.length === b.hm.data.length
for (let i = 0; same && i < a.hm.data.length; i += 997)
  if (a.hm.data[i] !== b.hm.data[i]) same = false
let badHeight = 0
for (const v of a.hm.data) if (!Number.isFinite(v)) badHeight++
check(
  badHeight === 0,
  "terrain: no non-finite heights",
  `${badHeight} NaN cells`,
)
check(same, "determinism: same seed -> same heightmap")
const c = generateIsland(createJungleConfig({ seed: cfg.seed + 1 }))
let diff = 0
for (let i = 0; i < a.hm.data.length; i += 997)
  if (a.hm.data[i] !== c.hm.data[i]) diff++
check(diff > 100, "determinism: different seed differs", `${diff} samples`)

let seedFail = 0
for (const s of [3, 14, 28, 30, 36, 48, 55, 777, 1700000000000])
  try {
    generateIsland(createJungleConfig({ seed: s }))
  } catch {
    seedFail++
  }
check(seedFail === 0, "seeds: rough seeds still generate", `${seedFail} failed`)

let maxGrade = 0
let worstAt = ""
let minR = 1e9
let lenKm = 0
for (const e of a.net.edges) {
  if (/^(vp|gas|pk)-/.test(e.id)) continue // short parking pads
  lenKm += e.lengthM / 1000
  for (let i = 1; i < e.n; i++) {
    const d = Math.hypot(e.x[i] - e.x[i - 1], e.z[i] - e.z[i - 1])
    if (d > 1) {
      const g = Math.abs(e.y[i] - e.y[i - 1]) / d
      if (g > maxGrade) {
        maxGrade = g
        worstAt = `${e.id}#${i}/${e.n} d=${d.toFixed(2)} dy=${(e.y[i] - e.y[i - 1]).toFixed(2)} flag=${e.flag[i]}`
      }
    }
  }
  for (let i = 12; i < e.n - 12; i += 3) {
    // junction turn-offs may be tight
    const ax = e.x[i] - e.x[i - 3],
      az = e.z[i] - e.z[i - 3]
    const bx = e.x[i + 3] - e.x[i],
      bz = e.z[i + 3] - e.z[i]
    const cr = ax * bz - az * bx
    const l =
      Math.hypot(ax, az) * Math.hypot(bx, bz) * Math.hypot(ax + bx, az + bz)
    if (Math.abs(cr) > 1e-6) minR = Math.min(minR, l / (2 * Math.abs(cr)))
  }
}
check(
  maxGrade < 0.14,
  "roads: max grade < 14%",
  `${(maxGrade * 100).toFixed(1)}% at ${worstAt}`,
)
check(minR > 10, "roads: min radius > 10 m", `${minR.toFixed(1)} m`)
check(lenKm > 20, "roads: network > 20 km", `${lenKm.toFixed(1)} km`)

let bridgeOk = true
for (const e of a.net.edges)
  for (let i = 0; i < e.n; i++)
    if (e.flag[i] & 1) {
      const gy = a.hm.sample(e.x[i], e.z[i])
      if (e.y[i] < gy - 0.5 && gy < 0) bridgeOk = false
    }
check(bridgeOk, "bridges: deck above water")

let seam = 0
for (let ai = 0; ai < a.net.edges.length; ai++) {
  const e = a.net.edges[ai]
  for (let i = 0; i < e.n; i += 2) {
    for (const f of [-0.9, 0, 0.9]) {
      const nx = -e.tz[i]
      const nz = e.tx[i]
      const x = e.x[i] + nx * f * e.half
      const z = e.z[i] + nz * f * e.half
      const ya = e.y[i] - e.bank[i] * f * e.half
      for (let bi = 0; bi < a.net.edges.length; bi++) {
        if (bi === ai) continue
        const o = a.net.edges[bi]
        let bj = -1
        let bd = Infinity
        for (let j = 0; j < o.n; j++) {
          const d = Math.hypot(o.x[j] - x, o.z[j] - z)
          if (d < bd) {
            bd = d
            bj = j
          }
        }
        if (bd >= o.half * 0.9) continue
        const lat = (x - o.x[bj]) * -o.tz[bj] + (z - o.z[bj]) * o.tx[bj]
        const yb = o.y[bj] - o.bank[bj] * lat
        if (Math.abs(ya - yb) > 0.16) seam++
      }
    }
  }
}
check(
  seam === 0,
  "roads: junction ribbons meet flush",
  `${seam} overlapping samples`,
)

let buried = 0
let worstBurial = 0
for (const e of a.net.edges) {
  let i = 0
  while (i < e.n) {
    if (!(e.flag[i] & 2)) {
      i++
      continue
    }
    let j = i
    while (j < e.n && e.flag[j] & 2) j++
    for (const p of [i, j - 1])
      for (let k = Math.max(0, p - 4); k <= Math.min(e.n - 1, p + 4); k++) {
        const cover = a.hm.sample(e.x[k], e.z[k]) - e.y[k]
        if (!Number.isFinite(cover)) continue
        if (cover > 1) buried++
        worstBurial = Math.max(worstBurial, cover)
      }
    i = j
  }
}
check(
  buried === 0,
  "tunnels: portals are open",
  `${buried} covered samples, worst ${worstBurial.toFixed(2)} m`,
)

await RAPIER.init()
const inst = createMap("jungle")
check(inst.map.id === "jungle" && inst.linear === null, "map: instance shape")
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
const scene = new THREE.Scene()
await inst.world.init(scene, "./")
inst.world.createPhysicsGround(RAPIER, world)
world.step()

const ray = (x: number, z: number) => {
  const hit = world.castRay(
    new RAPIER.Ray({ x, y: 900, z }, { x: 0, y: -1, z: 0 }),
    1500,
    true,
  )
  return hit ? 900 - hit.timeOfImpact : NaN
}
let worst = 0
for (let k = 0; k < 40; k++) {
  const x = -2400 + ((k * 977) % 4800)
  const z = -2400 + ((k * 1543) % 4800)
  const h = a.hm.sample(x, z)
  if (h < -2) continue
  const r = ray(x, z)
  if (!Number.isNaN(r))
    worst = Math.max(worst, Math.abs(r - inst.world.terrainHeightAt(x, z)))
}
check(
  worst < 6,
  "physics: heightfield matches sampler (incl. road surfaces)",
  `worst ${worst.toFixed(2)} m`,
)

const jviews: RoadView[] = a.net.edges.map((e) => ({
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
}))
const junctions = detectJunctions(jviews)
let jBad = 0
let jWorst = 0
for (const g of junctions)
  for (const [dx, dz] of [
    [0, 0],
    [5, 0],
    [-5, 0],
    [0, 5],
    [0, -5],
    [10, 0],
    [0, 10],
  ]) {
    const x = g.x + dx
    const z = g.z + dz
    const r = ray(x, z)
    if (Number.isNaN(r)) continue
    const d = Math.abs(r - inst.world.terrainHeightAt(x, z))
    if (d > 1.5) {
      jBad++
      jWorst = Math.max(jWorst, d)
    }
  }
check(
  jBad === 0,
  "physics: junction surfaces have continuous collision",
  `${jBad} mismatches, worst ${jWorst.toFixed(2)} m`,
)

const sp = inst.road.spawnPose(0, 0)
const gy = ray(sp.x, sp.z)
check(
  Math.abs(gy - (sp.y ?? 0)) < 0.5,
  "spawn: pose y matches road collider",
  `ray ${gy.toFixed(2)} vs ${(sp.y ?? 0).toFixed(2)}`,
)
const near = inst.road.nearestPose(sp.x + 6, sp.z + 6)
check(
  Math.hypot(near.x - sp.x, near.z - sp.z) < 20,
  "road: nearestPose finds road",
)

const body = world.createRigidBody(
  RAPIER.RigidBodyDesc.dynamic().setTranslation(sp.x, (sp.y ?? 0) + 0.72, sp.z),
)
world.createCollider(
  RAPIER.ColliderDesc.cuboid(0.9, 0.3, 2).setDensity(300),
  body,
)
for (let i = 0; i < 240; i++) world.step()
const t = body.translation()
check(
  Math.abs(t.y - ((sp.y ?? 0) + 0.3)) < 0.35 &&
    Math.hypot(t.x - sp.x, t.z - sp.z) < 6,
  "spawn: chassis rests on road",
  `y=${t.y.toFixed(2)} road=${(sp.y ?? 0).toFixed(2)}`,
)

console.log(fails ? `\n${fails} FAILED` : "\nall passed")
process.exit(fails ? 1 : 0)
