import { ROAD_WIDTH, type OsmData, type Pt } from "./types"

const LAND: Record<string, string> = {
  grass: "#33443a",
  farm: "#37483b",
  scrub: "#2f4136",
  urban: "#46505a",
  industrial: "#4f565e",
  wood: "#213a2c",
  water: "#2b5b7c",
}
const ORDER = ["grass", "farm", "scrub", "urban", "industrial", "wood", "water"]

function roadStyle(c: string): [string, number] {
  if (c === "motorway" || c === "trunk") return ["#f0b24a", 1.6]
  if (c === "motorway_link" || c === "trunk_link") return ["#e2a444", 1.4]
  if (c === "primary" || c === "secondary") return ["#ececec", 1.5]
  if (c === "tertiary" || c === "unclassified" || c === "residential")
    return ["#c3cad2", 1.4]
  if (c === "track") return ["#8a7b5c", 1]
  return ["#8f979f", 1.2]
}

export function paintMinimap(
  g: CanvasRenderingContext2D,
  px: number,
  data: OsmData,
) {
  const k = px / (data.halfM * 2)
  const X = (x: number) => (x + data.halfM) * k
  const Z = (z: number) => (z + data.halfM) * k
  const trace = (pts: Pt[]) => {
    g.beginPath()
    pts.forEach((p, i) =>
      i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])),
    )
  }

  g.fillStyle = LAND.grass
  g.fillRect(0, 0, px, px)
  g.lineCap = "round"
  g.lineJoin = "round"

  for (const kind of ORDER) {
    g.fillStyle = LAND[kind]
    for (const a of data.areas) {
      if (a.k !== kind) continue
      g.beginPath()
      for (const ring of a.rings) {
        ring.forEach((p, i) =>
          i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])),
        )
        g.closePath()
      }
      g.fill("evenodd")
    }
  }

  g.strokeStyle = LAND.water
  for (const w of data.water) {
    g.lineWidth = Math.max(2, w.w * k)
    trace(w.pts)
    g.stroke()
  }

  g.fillStyle = "#6f767e"
  for (const a of data.aprons) {
    g.beginPath()
    a.rings[0].forEach((p, i) =>
      i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])),
    )
    g.closePath()
    g.fill()
  }

  const roadW = (c: string) => (ROAD_WIDTH[c] ?? 5) * roadStyle(c)[1]
  const CASE = 2.2
  g.strokeStyle = "#101418"
  for (const r of data.roads) {
    g.lineWidth = (roadW(r.c) + CASE * 2) * k
    trace(r.pts)
    g.stroke()
  }
  for (const a of data.airside) {
    g.lineWidth = (a.w * 1.1 + CASE * 2) * k
    trace(a.pts)
    g.stroke()
  }
  for (const r of data.roads) {
    g.strokeStyle = roadStyle(r.c)[0]
    g.lineWidth = roadW(r.c) * k
    trace(r.pts)
    g.stroke()
  }
  for (const a of data.airside) {
    g.strokeStyle = a.k === "runway" ? "#f4f4f4" : "#aab0b7"
    g.lineWidth = a.w * 1.1 * k
    trace(a.pts)
    g.stroke()
  }
}
