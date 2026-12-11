// Bakes a 5 km x 5 km OpenStreetMap area into a compact JSON the game loads.
//
//   bun scripts/bake-osm.ts            -> src/mainview/maps/osm/data/duxford.json
//
// Why offline: Overpass is rate-limited and OSM changes daily. Baking once
// gives a fixed, identical world for every player (multiplayer-safe).
//
// Output coordinates are metres in a local frame: x = east, z = SOUTH
// (three.js convention, so north is -z), origin = CENTER.
//
// Data (c) OpenStreetMap contributors, ODbL.

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

const NAME = "chandigarh"
const CENTER = { lat: 30.7333, lon: 76.7794 } // Chandigarh, India
const HALF_M = 2500
const OUT = `src/mainview/maps/osm/data/${NAME}.json`

const M_PER_DEG_LAT = 110574
const M_PER_DEG_LON = 111320 * Math.cos((CENTER.lat * Math.PI) / 180)

type Pt = [number, number]

const project = (lat: number, lon: number): Pt => [
  (lon - CENTER.lon) * M_PER_DEG_LON,
  -(lat - CENTER.lat) * M_PER_DEG_LAT,
]

const dLat = HALF_M / M_PER_DEG_LAT
const dLon = HALF_M / M_PER_DEG_LON
// Fetch a little more than the box so ways crossing the edge are complete.
const PAD = 1.1
const bbox = [
  CENTER.lat - dLat * PAD,
  CENTER.lon - dLon * PAD,
  CENTER.lat + dLat * PAD,
  CENTER.lon + dLon * PAD,
]
  .map((v) => v.toFixed(6))
  .join(",")

const QUERY = `[out:json][timeout:120];
(
  way["highway"](${bbox});
  way["natural"~"^(wood|water|scrub|tree_row)$"](${bbox});
  way["landuse"~"^(forest|meadow|farmland|grass|residential|industrial|commercial|retail)$"](${bbox});
  way["waterway"~"^(river|stream|canal)$"](${bbox});
  way["aeroway"~"^(runway|taxiway|apron|aerodrome)$"](${bbox});
  way["barrier"="hedge"](${bbox});
  node["natural"="tree"](${bbox});
  rel["natural"~"^(wood|water)$"](${bbox});
  rel["landuse"~"^(forest|meadow|farmland|grass|residential|industrial)$"](${bbox});
);
out geom;`

const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
]

async function fetchOverpass(): Promise<any> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = MIRRORS[attempt % MIRRORS.length]
    try {
      console.log(`fetching ${url} (attempt ${attempt + 1})`)
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "User-Agent": "osm-map-baker/0.1",
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: "data=" + encodeURIComponent(QUERY),
      })
      const text = await res.text()
      if (res.ok && text.startsWith("{")) return JSON.parse(text)
      console.log(`  -> ${res.status}, retrying`)
    } catch (e) {
      console.log(`  -> ${(e as Error).message}, retrying`)
    }
    await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)))
  }
  throw new Error("Overpass unavailable")
}

// ---------- geometry helpers ----------

/**
 * Liang-Barsky: clip segment a->b to the square [-H,H]^2.
 * Returns the clipped segment or null if fully outside.
 */
function clipSegment(a: Pt, b: Pt): [Pt, Pt] | null {
  let t0 = 0
  let t1 = 1
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const p = [-dx, dx, -dz, dz]
  const q = [a[0] + HALF_M, HALF_M - a[0], a[1] + HALF_M, HALF_M - a[1]]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null
    } else {
      const r = q[i] / p[i]
      if (p[i] < 0) {
        if (r > t1) return null
        if (r > t0) t0 = r
      } else {
        if (r < t0) return null
        if (r < t1) t1 = r
      }
    }
  }
  return [
    [a[0] + t0 * dx, a[1] + t0 * dz],
    [a[0] + t1 * dx, a[1] + t1 * dz],
  ]
}

/** Clip a polyline to the box; a way that leaves and re-enters becomes 2 pieces. */
function clipPolyline(pts: Pt[]): Pt[][] {
  const out: Pt[][] = []
  let cur: Pt[] = []
  for (let i = 0; i + 1 < pts.length; i++) {
    const seg = clipSegment(pts[i], pts[i + 1])
    if (!seg) {
      if (cur.length > 1) out.push(cur)
      cur = []
      continue
    }
    const [s, e] = seg
    const last = cur[cur.length - 1]
    if (!last || Math.hypot(last[0] - s[0], last[1] - s[1]) > 0.01) {
      if (cur.length > 1) out.push(cur)
      cur = [s]
    }
    cur.push(e)
  }
  if (cur.length > 1) out.push(cur)
  return out
}

const inBox = (p: Pt) => Math.abs(p[0]) <= HALF_M && Math.abs(p[1]) <= HALF_M

function bboxOverlaps(pts: Pt[]): boolean {
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    z0 = Math.min(z0, z)
    z1 = Math.max(z1, z)
  }
  return x1 >= -HALF_M && x0 <= HALF_M && z1 >= -HALF_M && z0 <= HALF_M
}

const r1 = (n: number) => Math.round(n * 10) / 10
const roundPts = (pts: Pt[]): Pt[] => pts.map(([x, z]) => [r1(x), r1(z)])

/** Join open way fragments (relation members) into closed rings. */
function assembleRings(frags: Pt[][]): Pt[][] {
  const rings: Pt[][] = []
  const open = frags.map((f) => f.slice()).filter((f) => f.length > 1)
  const same = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5
  while (open.length) {
    let ring = open.pop()!
    let grew = true
    while (grew && !same(ring[0], ring[ring.length - 1])) {
      grew = false
      for (let i = 0; i < open.length; i++) {
        const f = open[i]
        const end = ring[ring.length - 1]
        if (same(f[0], end)) ring = ring.concat(f.slice(1))
        else if (same(f[f.length - 1], end))
          ring = ring.concat(f.slice(0, -1).reverse())
        else continue
        open.splice(i, 1)
        grew = true
        break
      }
    }
    if (ring.length > 3 && same(ring[0], ring[ring.length - 1]))
      rings.push(ring)
  }
  return rings
}

// ---------- classification ----------

const ROAD_CLASSES = new Set([
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "track",
])

function areaKind(tags: Record<string, string>): string | null {
  if (tags.natural === "water") return "water"
  if (tags.natural === "wood" || tags.landuse === "forest") return "wood"
  if (tags.natural === "scrub") return "scrub"
  if (tags.landuse === "farmland") return "farm"
  if (tags.landuse === "meadow" || tags.landuse === "grass") return "grass"
  if (tags.landuse === "residential") return "urban"
  if (
    tags.landuse === "industrial" ||
    tags.landuse === "commercial" ||
    tags.landuse === "retail"
  )
    return "industrial"
  if (tags.aeroway === "aerodrome") return "airfield"
  return null
}

// ---------- main ----------

const data = await fetchOverpass()
const els: any[] = data.elements
console.log(`${els.length} OSM elements`)

const roads: { c: string; w: number; pts: Pt[] }[] = []
const areas: { k: string; rings: Pt[][] }[] = []
const airside: { k: string; w: number; pts: Pt[] }[] = []
const aprons: { rings: Pt[][] }[] = []
const water: { w: number; pts: Pt[] }[] = []
const hedges: { pts: Pt[] }[] = []
const trees: Pt[] = []

const geomOf = (g: { lat: number; lon: number }[]): Pt[] =>
  g.map((p) => project(p.lat, p.lon))

for (const el of els) {
  const tags: Record<string, string> = el.tags ?? {}

  if (el.type === "node") {
    const p = project(el.lat, el.lon)
    if (inBox(p)) trees.push([r1(p[0]), r1(p[1])])
    continue
  }

  if (el.type === "way" && el.geometry) {
    const pts = geomOf(el.geometry)
    if (!bboxOverlaps(pts)) continue

    if (tags.aeroway === "runway" || tags.aeroway === "taxiway") {
      const w = Number(tags.width) || (tags.aeroway === "runway" ? 30 : 12)
      for (const piece of clipPolyline(pts))
        airside.push({ k: tags.aeroway, w, pts: roundPts(piece) })
      continue
    }
    if (tags.aeroway === "apron") {
      aprons.push({ rings: [roundPts(pts)] })
      continue
    }
    if (tags.highway && ROAD_CLASSES.has(tags.highway)) {
      if (tags.tunnel === "yes") continue // no underground roads in a flat map
      for (const piece of clipPolyline(pts))
        roads.push({ c: tags.highway, w: 0, pts: roundPts(piece) })
      continue
    }
    if (tags.waterway) {
      const w =
        tags.waterway === "river" ? 10 : tags.waterway === "canal" ? 8 : 3
      for (const piece of clipPolyline(pts))
        water.push({ w, pts: roundPts(piece) })
      continue
    }
    if (tags.barrier === "hedge" || tags.natural === "tree_row") {
      for (const piece of clipPolyline(pts))
        hedges.push({ pts: roundPts(piece) })
      continue
    }
    const k = areaKind(tags)
    if (k && pts.length > 3) areas.push({ k, rings: [roundPts(pts)] })
    continue
  }

  if (el.type === "relation" && el.members) {
    const k = areaKind(tags)
    if (!k) continue
    const frags: Pt[][] = []
    for (const m of el.members) {
      if (m.type === "way" && m.geometry) frags.push(geomOf(m.geometry))
    }
    const rings = assembleRings(frags).filter(bboxOverlaps)
    if (rings.length) areas.push({ k, rings: rings.map(roundPts) })
  }
}

// Drop the aerodrome polygon from `areas` after using it (it is the airfield
// boundary: handy for ground colour, not for trees).
const out = {
  name: NAME,
  halfM: HALF_M,
  center: CENTER,
  roads,
  airside,
  aprons,
  areas,
  water,
  hedges,
  trees,
}

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(out))

const count = (k: string) => areas.filter((a) => a.k === k).length
console.log(
  `roads ${roads.length}  runway/taxiway ${airside.length}  aprons ${aprons.length}`,
)
console.log(
  `areas: wood ${count("wood")} farm ${count("farm")} grass ${count("grass")} urban ${count("urban")} industrial ${count("industrial")} water ${count("water")} airfield ${count("airfield")}`,
)
console.log(
  `waterways ${water.length}  hedges ${hedges.length}  trees ${trees.length}`,
)
console.log(`wrote ${OUT}`)
