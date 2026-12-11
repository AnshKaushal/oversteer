// bun test tests/osm.test.ts
import data from "../src/mainview/maps/osm/data/duxford.json"
import { buildLandcover } from "../src/mainview/maps/osm/landcover"
import { RoadNet } from "../src/mainview/maps/osm/roadNet"
import {
  scatterBuildings,
  scatterTrees,
} from "../src/mainview/maps/osm/scatter"
import {
  buildRoadBatches,
  gableRoofGeometry,
} from "../src/mainview/maps/osm/osmMesh"
import { LC, type OsmData } from "../src/mainview/maps/osm/types"
import { createRecorder, registerSuite } from "./lib/harness"

const d = data as unknown as OsmData
const { check, results } = createRecorder()

let t = performance.now()
const lc = buildLandcover(d)
console.log(
  `landcover ${lc.n}x${lc.n}: ${(performance.now() - t).toFixed(0)} ms`,
)

const hist: Record<number, number> = {}
for (const c of lc.cells) hist[c] = (hist[c] ?? 0) + 1
const names = Object.fromEntries(Object.entries(LC).map(([k, v]) => [v, k]))
console.log(
  Object.entries(hist)
    .map(
      ([c, n]) => `${names[+c]} ${((n / lc.cells.length) * 100).toFixed(1)}%`,
    )
    .join("  "),
)

// Main runway midpoint must be airside; a point 60 m off it must not be.
const rw = d.airside
  .filter((a) => a.k === "runway")
  .sort((a, b) => b.pts.length - a.pts.length)[0]
const [a, b] = [rw.pts[0], rw.pts[rw.pts.length - 1]]
const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
check("runway midpoint is AIRSIDE", lc.at(mid[0], mid[1]) === LC.AIRSIDE)
check(
  "60 m off the runway is not airside",
  lc.at(mid[0] + 60, mid[1] + 60) !== LC.AIRSIDE,
)

const m11 = d.roads.find((r) => r.c === "motorway")!
const mp = m11.pts[Math.floor(m11.pts.length / 2)]
check(
  "motorway vertex is ROAD",
  lc.at(mp[0], mp[1]) === LC.ROAD,
  JSON.stringify(mp),
)

t = performance.now()
const net = new RoadNet(d)
const hit = net.nearest(mid[0] + 40, mid[1] + 40)
console.log(
  `roadnet built ${(performance.now() - t).toFixed(0)} ms; nearest ->`,
  hit,
)
check("nearest road found", !!hit && hit.dist < 100)
t = performance.now()
for (let i = 0; i < 2000; i++)
  net.nearest(Math.random() * 4000 - 2000, Math.random() * 4000 - 2000)
console.log(`2000 nearest queries: ${(performance.now() - t).toFixed(0)} ms`)

t = performance.now()
const trees = scatterTrees(d, lc, 1)
console.log(`trees ${trees.length} in ${(performance.now() - t).toFixed(0)} ms`)
check(
  "trees never on pavement",
  trees.every(
    (s) =>
      ![LC.ROAD, LC.AIRSIDE, LC.TRACK, LC.WATER].includes(
        lc.at(s.x, s.z) as any,
      ),
  ),
)
check(
  "trees inside box",
  trees.every((s) => Math.abs(s.x) < 2500 && Math.abs(s.z) < 2500),
)
check("tree count sane", trees.length > 2000 && trees.length < 80000)

t = performance.now()
const b2 = scatterBuildings(d, lc, 1)
const by = (k: string) => b2.filter((x) => x.kind === k).length
console.log(
  `buildings ${b2.length} (house ${by("house")}, industrial ${by("industrial")}, hangar ${by("hangar")}) in ${(performance.now() - t).toFixed(0)} ms`,
)
check("some buildings", b2.length > 20)
check(
  "buildings off pavement",
  b2.every((s) => ![LC.ROAD, LC.AIRSIDE].includes(lc.at(s.x, s.z) as any)),
)

// ---- road/runway/apron meshes: faces up, inside the box ----
const batches = buildRoadBatches(d)
for (const [name, g] of Object.entries(batches)) {
  if (!g) {
    console.log(`skip ${name} (empty)`)
    continue
  }
  const pos = g.getAttribute("position")
  const idx = g.getIndex()!
  let down = 0,
    outside = 0
  for (let i = 0; i < idx.count; i += 3) {
    const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)]
    const ux = pos.getX(b) - pos.getX(a),
      uz = pos.getZ(b) - pos.getZ(a)
    const vx = pos.getX(c) - pos.getX(a),
      vz = pos.getZ(c) - pos.getZ(a)
    // y-component of u x v = uz*vx - ux*vz ; must be >= 0 for an upward face
    if (uz * vx - ux * vz < -1e-6) down++
  }
  for (let i = 0; i < pos.count; i++)
    if (Math.abs(pos.getX(i)) > 2520 || Math.abs(pos.getZ(i)) > 2520) outside++
  // A hairpin can fold one miter quad; tolerate <=0.1% (culled, invisible).
  check(
    `${name}: ${idx.count / 3} tris, faces up`,
    down <= Math.ceil(idx.count / 3 / 1000),
    `down=${down}`,
  )
  check(
    `${name}: vertices within box (+20 m miter slack)`,
    outside === 0,
    `outside=${outside}`,
  )
}
const roof = gableRoofGeometry()
check("gable roof has 6 triangles", roof.getAttribute("position").count === 18)

registerSuite("osm", results)
