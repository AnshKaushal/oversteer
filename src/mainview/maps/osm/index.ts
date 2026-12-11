import type { GameMap, MapInstance, RoadModel } from "../types"
import chandigarh from "./data/chandigarh.json"
import { buildLandcover, type Landcover } from "./landcover"
import { OsmWorld } from "./OsmWorld"
import { RoadNet } from "./roadNet"
import type { OsmData } from "./types"

const data = chandigarh as unknown as OsmData

let cache: { lc: Landcover; net: RoadNet } | null = null
function shared() {
  if (!cache) cache = { lc: buildLandcover(data), net: new RoadNet(data) }
  return cache
}

type Line = { pts: [number, number][]; len: number }

function polylineLength(pts: [number, number][]): number {
  let len = 0
  for (let i = 1; i < pts.length; i++)
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return len
}

function spawnLine(): Line {
  let best: Line | null = null
  for (const a of data.airside) {
    if (a.k !== "runway") continue
    const len = polylineLength(a.pts)
    if (!best || len > best.len) best = { pts: a.pts, len }
  }
  if (best) return best
  for (const r of data.roads) {
    if (r.pts.length < 2) continue
    const len = polylineLength(r.pts)
    if (!best || len > best.len) best = { pts: r.pts, len }
  }
  return (
    best ?? {
      pts: [
        [-500, 0],
        [500, 0],
      ],
      len: 1000,
    }
  )
}

function createRoad(net: RoadNet): RoadModel {
  const rw = spawnLine()
  const a = rw.pts[0]
  const b = rw.pts[rw.pts.length - 1]
  const tx = (b[0] - a[0]) / rw.len
  const tz = (b[1] - a[1]) / rw.len
  const yaw = Math.atan2(-tx, -tz)
  return {
    spawnPose(s, lateral) {
      const d = Math.min(rw.len - 60, Math.max(40, 120 + s))
      return {
        x: a[0] + tx * d - tz * lateral,
        z: a[1] + tz * d + tx * lateral,
        yaw,
      }
    },
    nearestPose(x, z) {
      const h = net.nearest(x, z, 3000)
      if (!h) return { x: a[0] + tx * 120, z: a[1] + tz * 120, yaw }
      return { x: h.x, z: h.z, yaw: Math.atan2(-h.tx, -h.tz) }
    },
  }
}

export const osmMap: GameMap = {
  id: "chandigarh",
  name: "Chandigarh (OSM)",
  description:
    "A closed 5 x 5 km map built from OpenStreetMap around Chandigarh, India: the grid city sector roads, the Capitol complex, parks, and the surrounding land. Buildings are placeholes.",
  features: {
    airport: false,
    traffic: false,
    races: false,
    multiplayer: true,
    minimap: true,
  },
  create(): MapInstance {
    const { lc, net } = shared()
    return {
      map: osmMap,
      road: createRoad(net),
      linear: null,
      circuit: null,
      world: new OsmWorld(data, lc),
    }
  },
}
