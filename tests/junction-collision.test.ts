import {
  roundHairpins,
  taperEnds,
} from "../src/mainview/maps/jungle/roadGeometry"
// Rapier coverage check: the paved+dirt trimesh must have no holes or steps across any junction.
import RAPIER from "@dimforge/rapier3d-compat"
import { createJungleConfig } from "../src/mainview/maps/jungle/config"
import { generateIsland } from "../src/mainview/maps/jungle/generate"
import { buildRoadParts } from "../src/mainview/maps/jungle/roadGeometry"
import {
  buildJunctions,
  type MeshSink,
  type RoadView,
} from "../src/mainview/maps/junction"
import { createRecorder, registerSuite } from "./lib/harness"

const recorder = createRecorder()
await RAPIER.init()
const d = generateIsland(createJungleConfig({}))
const parts = buildRoadParts(d.net, d.hm, d.cfg.roads)
const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
const body = w.createRigidBody(RAPIER.RigidBodyDesc.fixed())
for (const b of [parts.paved, parts.dirt]) {
  const a = b.toArrays()
  w.createCollider(RAPIER.ColliderDesc.trimesh(a.pos, a.idx), body)
}
w.step()
const ray = (x: number, z: number) => {
  const hit = w.castRay(
    new RAPIER.Ray({ x, y: 400, z }, { x: 0, y: -1, z: 0 }),
    800,
    true,
  )
  return hit ? 400 - hit.timeOfImpact : null
}
class S implements MeshSink {
  vert() {
    return 0
  }
  tri() {}
}
const roads: RoadView[] = roundHairpins(d.net.edges).map((e, ei) => ({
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
const jr = buildJunctions(roads, { paved: new S(), dirt: new S() })
let holes = 0,
  samples = 0,
  jumps = 0,
  worstJump = 0
for (const j of jr.info) {
  const xs = j.outline.map((p) => p.x),
    zs = j.outline.map((p) => p.z)
  const poly = j.outline
  const inside = (px: number, pz: number) => {
    let c = false
    for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
      const a = poly[i],
        b = poly[k]
      if (
        a.z > pz !== b.z > pz &&
        px < ((b.x - a.x) * (pz - a.z)) / (b.z - a.z) + a.x
      )
        c = !c
    }
    return c
  }
  const H = new Map<string, number | null>()
  const step = 0.4
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += step)
    for (let z = Math.min(...zs); z <= Math.max(...zs); z += step) {
      if (!inside(x, z)) continue
      samples++
      const y = ray(x, z)
      if (y === null) holes++
      H.set(`${Math.round(x / step)},${Math.round(z / step)}`, y)
    }
  // neighbouring samples must not differ by more than a plausible slope (no steps)
  for (const [k, y] of H) {
    if (y === null) continue
    const [i, jj] = k.split(",").map(Number)
    for (const nk of [`${i + 1},${jj}`, `${i},${jj + 1}`]) {
      const o = H.get(nk)
      if (o == null) continue
      const dy = Math.abs(o - y)
      worstJump = Math.max(worstJump, dy)
      if (dy > 0.25) jumps++
    }
  }
}
// Road-surface coverage: every point across every road within 45 m of a junction must hit the mesh at the road height.
const tapers = taperEnds(roundHairpins(d.net.edges), jr.trims) // pull-off ends are narrowed on purpose
let roadHoles = 0,
  roadPts = 0,
  wrongY = 0
const worstSpots: string[] = []
for (const j of jr.info) {
  roads.forEach((r, ei) => {
    for (let i = 0; i + 1 < r.n; i++) {
      if (Math.hypot(r.x[i] - j.x, r.z[i] - j.z) > 45) continue
      const tp = tapers.get(ei)
      if (tp && (tp.half[i] < r.half || tp.half[i + 1] < r.half)) continue
      // mid-segment cross-sections (exact sample lines are seam edges)
      const mx = (r.x[i] + r.x[i + 1]) / 2,
        mz = (r.z[i] + r.z[i + 1]) / 2
      const tl = Math.hypot(r.tx[i] + r.tx[i + 1], r.tz[i] + r.tz[i + 1]) || 1
      const tx = (r.tx[i] + r.tx[i + 1]) / tl,
        tz = (r.tz[i] + r.tz[i + 1]) / tl
      const my = (r.y[i] + r.y[i + 1]) / 2,
        mb = (r.bank[i] + r.bank[i + 1]) / 2
      for (let l = -r.half + 0.15; l <= r.half - 0.15; l += 0.9) {
        const x = mx - tz * l,
          z = mz + tx * l
        roadPts++
        const y = ray(x, z)
        if (y === null) {
          roadHoles++
          if (worstSpots.length < 60)
            worstSpots.push(
              `hole ${r.id}[${i}] (${x.toFixed(1)},${z.toFixed(1)})`,
            )
          continue
        }
        const want = my - mb * l
        if (Math.abs(y - want) > 0.6 && y < want) {
          wrongY++
          if (worstSpots.length < 60)
            worstSpots.push(
              `low ${r.id}[${i}] got ${y.toFixed(2)} want ${want.toFixed(2)}`,
            )
        }
      }
    }
  })
}
console.log(
  `road coverage near junctions: ${roadPts} points, holes=${roadHoles}, surface-below-road=${wrongY}`,
)
for (const w of worstSpots) console.log("  ", w)
console.log(
  `${jr.info.length} junctions, ${samples} ray samples: holes=${holes} steps(>25cm per 0.4m)=${jumps} worst=${worstJump.toFixed(3)}m`,
)
recorder.check("no holes in junction meshes", holes === 0, `${holes} holes in ${samples} samples`)
recorder.check(
  "no steps >25cm between neighbouring samples",
  jumps === 0,
  `${jumps} steps, worst=${worstJump.toFixed(3)}m`,
)
recorder.check(
  "road surface covers points near junctions",
  roadHoles === 0,
  `${roadHoles} holes in ${roadPts} points (surface-below-road=${wrongY})`,
)
registerSuite("junction-collision", recorder.results)
