import * as THREE from "three"
import { mulberry32 } from "../../systems/rng"
import { ROAD_WIDTH, type OsmData, type Pt } from "./types"

class MeshBuf {
  pos: number[] = []
  uv: number[] = []
  idx: number[] = []

  geometry(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2))
    g.setIndex(
      this.pos.length / 3 > 65535
        ? new THREE.Uint32BufferAttribute(this.idx, 1)
        : new THREE.Uint16BufferAttribute(this.idx, 1),
    )
    g.computeVertexNormals()
    return g
  }
}

function addRibbon(
  buf: MeshBuf,
  pts: Pt[],
  width: number,
  y: number,
  repeatM: number,
) {
  const clean: Pt[] = []
  for (const p of pts) {
    const l = clean[clean.length - 1]
    if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.5) clean.push(p)
  }
  if (clean.length < 2) return
  const n = clean.length
  const base = buf.pos.length / 3
  let acc = 0
  const hw = width / 2
  for (let i = 0; i < n; i++) {
    const prev = clean[Math.max(0, i - 1)]
    const next = clean[Math.min(n - 1, i + 1)]
    const cur = clean[i]
    const d0x = cur[0] - prev[0]
    const d0z = cur[1] - prev[1]
    const d1x = next[0] - cur[0]
    const d1z = next[1] - cur[1]
    const l0 = Math.hypot(d0x, d0z)
    const l1 = Math.hypot(d1x, d1z)
    let tx = (l0 ? d0x / l0 : 0) + (l1 ? d1x / l1 : 0)
    let tz = (l0 ? d0z / l0 : 0) + (l1 ? d1z / l1 : 0)
    const tl = Math.hypot(tx, tz) || 1
    tx /= tl
    tz /= tl
    const nx = -tz
    const nz = tx
    const segN = l1
      ? (-d1z / l1) * nx + (d1x / l1) * nz
      : l0
        ? (-d0z / l0) * nx + (d0x / l0) * nz
        : 1
    const stretch = 1 / Math.max(0.55, segN)
    if (i > 0) acc += l0
    const v = acc / repeatM
    buf.pos.push(
      cur[0] - nx * hw * stretch,
      y,
      cur[1] - nz * hw * stretch,
      cur[0] + nx * hw * stretch,
      y,
      cur[1] + nz * hw * stretch,
    )
    buf.uv.push(0, v, 1, v)
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 2
    buf.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
  }
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas")
  c.width = w
  c.height = h
  return c
}

function speckle(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  base: [number, number, number],
  spread: number,
  count: number,
  seed: number,
) {
  const rng = mulberry32(seed)
  for (let i = 0; i < count; i++) {
    const d = (rng() - 0.5) * spread
    g.fillStyle = `rgb(${base[0] + d},${base[1] + d},${base[2] + d})`
    g.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2)
  }
}

function toTexture(c: HTMLCanvasElement, repeat = true) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

function markedRoadTexture() {
  const c = canvas(128, 256)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(58,60,64)"
  g.fillRect(0, 0, 128, 256)
  speckle(g, 128, 256, [58, 60, 64], 24, 1800, 11)
  g.fillStyle = "rgba(235,235,230,0.9)"
  g.fillRect(128 * 0.47, 0, 128 * 0.06, 128)
  g.fillRect(128 * 0.04, 0, 128 * 0.03, 256)
  g.fillRect(128 * 0.93, 0, 128 * 0.03, 256)
  const t = toTexture(c)
  t.wrapS = THREE.ClampToEdgeWrapping
  return t
}

function plainAsphaltTexture() {
  const c = canvas(128, 128)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(64,66,69)"
  g.fillRect(0, 0, 128, 128)
  speckle(g, 128, 128, [64, 66, 69], 26, 1500, 12)
  return toTexture(c)
}

function dirtTexture() {
  const c = canvas(128, 128)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(128,108,78)"
  g.fillRect(0, 0, 128, 128)
  speckle(g, 128, 128, [128, 108, 78], 40, 2200, 13)
  g.fillStyle = "rgba(70,56,38,0.28)"
  g.fillRect(128 * 0.22, 0, 128 * 0.16, 128)
  g.fillRect(128 * 0.62, 0, 128 * 0.16, 128)
  return toTexture(c)
}

function runwayTexture() {
  const c = canvas(128, 512)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(46,48,52)"
  g.fillRect(0, 0, 128, 512)
  speckle(g, 128, 512, [46, 48, 52], 20, 3000, 14)
  g.fillStyle = "rgba(240,240,235,0.95)"
  g.fillRect(128 * 0.485, 0, 128 * 0.03, 256)
  g.fillRect(128 * 0.03, 0, 128 * 0.016, 512)
  g.fillRect(128 * 0.954, 0, 128 * 0.016, 512)
  const t = toTexture(c)
  t.wrapS = THREE.ClampToEdgeWrapping
  return t
}

function taxiwayTexture() {
  const c = canvas(64, 64)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(70,72,75)"
  g.fillRect(0, 0, 64, 64)
  speckle(g, 64, 64, [70, 72, 75], 22, 500, 15)
  g.fillStyle = "rgba(235,200,40,0.95)"
  g.fillRect(64 * 0.47, 0, 64 * 0.06, 64)
  const t = toTexture(c)
  t.wrapS = THREE.ClampToEdgeWrapping
  return t
}

function apronTexture() {
  const c = canvas(128, 128)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(122,122,118)"
  g.fillRect(0, 0, 128, 128)
  speckle(g, 128, 128, [122, 122, 118], 22, 1500, 16)
  g.strokeStyle = "rgba(60,60,58,0.5)"
  g.lineWidth = 1
  g.strokeRect(0.5, 0.5, 127, 127)
  return toTexture(c)
}

function thresholdTexture() {
  const c = canvas(128, 64)
  const g = c.getContext("2d")!
  g.fillStyle = "rgb(46,48,52)"
  g.fillRect(0, 0, 128, 64)
  g.fillStyle = "rgba(240,240,235,0.95)"
  for (let i = 0; i < 8; i++) {
    const x = 8 + i * 15
    if (i === 4) continue
    g.fillRect(x, 6, 7, 52)
  }
  const t = toTexture(c, false)
  return t
}

export interface RoadBatches {
  marked: THREE.BufferGeometry | null
  plain: THREE.BufferGeometry | null
  dirt: THREE.BufferGeometry | null
  runway: THREE.BufferGeometry | null
  taxiway: THREE.BufferGeometry | null
  apron: THREE.BufferGeometry | null
}

const RANK: Record<string, number> = {
  service: 0,
  track: 0,
  living_street: 1,
  residential: 1,
  unclassified: 2,
  tertiary: 2,
  tertiary_link: 2,
  secondary: 3,
  secondary_link: 3,
  primary: 4,
  primary_link: 4,
  trunk: 5,
  trunk_link: 5,
  motorway: 6,
  motorway_link: 6,
}

export function buildRoadBatches(data: OsmData): RoadBatches {
  const marked = new MeshBuf()
  const plain = new MeshBuf()
  const dirt = new MeshBuf()
  const runway = new MeshBuf()
  const taxiway = new MeshBuf()
  const apron = new MeshBuf()

  for (const r of data.roads) {
    const w = ROAD_WIDTH[r.c] ?? 5
    const y = 0.03 + (RANK[r.c] ?? 0) * 0.004
    if (r.c === "track") addRibbon(dirt, r.pts, w, y, 10)
    else if (
      r.c === "service" ||
      r.c.endsWith("_link") ||
      r.c === "living_street"
    )
      addRibbon(plain, r.pts, w, y, 10)
    else addRibbon(marked, r.pts, w, y, 16)
  }
  for (const a of data.airside) {
    if (a.k === "runway") addRibbon(runway, a.pts, a.w, 0.05, 60)
    else addRibbon(taxiway, a.pts, a.w, 0.04, 12)
  }

  for (const a of data.aprons) {
    const ring = a.rings[0].slice()
    if (ring.length > 1) {
      const f = ring[0]
      const l = ring[ring.length - 1]
      if (f[0] === l[0] && f[1] === l[1]) ring.pop()
    }
    if (ring.length < 3) continue
    const v2 = ring.map((p) => new THREE.Vector2(p[0], p[1]))
    const tris = THREE.ShapeUtils.triangulateShape(v2, [])
    const base = apron.pos.length / 3
    for (const p of ring) {
      apron.pos.push(p[0], 0.025, p[1])
      apron.uv.push(p[0] / 24, p[1] / 24)
    }
    for (const [i, j, k] of tris) {
      const ux = ring[j][0] - ring[i][0]
      const uz = ring[j][1] - ring[i][1]
      const vx = ring[k][0] - ring[i][0]
      const vz = ring[k][1] - ring[i][1]
      if (uz * vx - ux * vz >= 0) apron.idx.push(base + i, base + j, base + k)
      else apron.idx.push(base + i, base + k, base + j)
    }
  }

  return {
    marked: marked.geometry(),
    plain: plain.geometry(),
    dirt: dirt.geometry(),
    runway: runway.geometry(),
    taxiway: taxiway.geometry(),
    apron: apron.geometry(),
  }
}

export interface RoadMaterials {
  marked: THREE.MeshStandardMaterial
  plain: THREE.MeshStandardMaterial
  dirt: THREE.MeshStandardMaterial
  runway: THREE.MeshStandardMaterial
  taxiway: THREE.MeshStandardMaterial
  apron: THREE.MeshStandardMaterial
}

export function makeRoadMaterials(): RoadMaterials {
  const m = (map: THREE.Texture, order: number) =>
    new THREE.MeshStandardMaterial({
      map,
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -order,
      polygonOffsetUnits: -order,
    })
  return {
    dirt: m(dirtTexture(), 1),
    plain: m(plainAsphaltTexture(), 1),
    marked: m(markedRoadTexture(), 1),
    apron: m(apronTexture(), 1),
    taxiway: m(taxiwayTexture(), 2),
    runway: m(runwayTexture(), 3),
  }
}

export function buildThresholds(data: OsmData): THREE.Group[] {
  const tex = thresholdTexture()
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  })
  const out: THREE.Group[] = []
  for (const a of data.airside) {
    if (a.k !== "runway") continue
    const p0 = a.pts[0]
    const p1 = a.pts[a.pts.length - 1]
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    const tx = (p1[0] - p0[0]) / len
    const tz = (p1[1] - p0[1]) / len
    for (const [p, dir] of [
      [p0, 1],
      [p1, -1],
    ] as const) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(a.w - 4, 22), mat)
      m.rotation.x = -Math.PI / 2
      const holder = new THREE.Group()
      holder.add(m)
      holder.rotation.y = Math.atan2(tx, tz)
      holder.position.set(p[0] + tx * dir * 16, 0.06, p[1] + tz * dir * 16)
      out.push(holder)
    }
  }
  return out
}

export function paintGround(data: OsmData, px = 4096): THREE.CanvasTexture {
  const c = canvas(px, px)
  const g = c.getContext("2d")!
  const k = px / (data.halfM * 2)
  const X = (x: number) => (x + data.halfM) * k
  const Z = (z: number) => (z + data.halfM) * k

  g.fillStyle = "rgb(102,138,72)"
  g.fillRect(0, 0, px, px)

  const jitter = (i: number, r: number, gg: number, b: number, amt: number) => {
    const h = mulberry32(i * 2654435761)()
    const d = (h - 0.5) * amt
    return `rgb(${Math.round(r + d)},${Math.round(gg + d * 0.9)},${Math.round(b + d * 0.6)})`
  }
  const COLORS: Record<string, [number, number, number, number]> = {
    grass: [98, 140, 70, 22],
    farm: [138, 150, 78, 46],
    scrub: [88, 120, 62, 14],
    urban: [118, 124, 112, 16],
    industrial: [128, 128, 124, 12],
    wood: [44, 78, 44, 14],
    water: [60, 106, 140, 6],
  }
  const order = [
    "grass",
    "farm",
    "scrub",
    "urban",
    "industrial",
    "wood",
    "water",
  ]
  for (const kind of order) {
    const [r, gg, b, amt] = COLORS[kind]
    data.areas.forEach((a, i) => {
      if (a.k !== kind) return
      g.fillStyle = jitter(i, r, gg, b, amt)
      g.beginPath()
      for (const ring of a.rings) {
        ring.forEach((p, j) =>
          j ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])),
        )
        g.closePath()
      }
      g.fill("evenodd")
    })
  }

  g.lineCap = "round"
  g.lineJoin = "round"
  g.strokeStyle = "rgb(60,106,140)"
  for (const w of data.water) {
    g.lineWidth = Math.max(2, w.w * k)
    g.beginPath()
    w.pts.forEach((p, j) =>
      j ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])),
    )
    g.stroke()
  }
  g.strokeStyle = "rgb(52,86,42)"
  g.lineWidth = Math.max(1.5, 1.8 * k)
  for (const h of data.hedges) {
    g.beginPath()
    h.pts.forEach((p, j) =>
      j ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])),
    )
    g.stroke()
  }

  const beach = 70 * k
  const edges: [number, number, number, number, number, number][] = [
    [0, 0, 0, beach, px, 0],
    [0, px, 0, px - beach, px, 0],
    [0, 0, beach, 0, 0, px],
    [px, 0, px - beach, 0, 0, px],
  ]
  for (const [x0, y0, x1, y1] of edges) {
    const gr = g.createLinearGradient(x0, y0, x1, y1)
    gr.addColorStop(0, "rgba(214,198,150,1)")
    gr.addColorStop(0.35, "rgba(205,190,145,0.75)")
    gr.addColorStop(1, "rgba(205,190,145,0)")
    g.fillStyle = gr
    if (y0 === y1) g.fillRect(x0 === 0 ? 0 : px - beach, 0, beach, px)
    else g.fillRect(0, y0 === 0 ? 0 : px - beach, px, beach)
  }

  const rng = mulberry32(99)
  for (let i = 0; i < 120000; i++) {
    const d = Math.floor((rng() - 0.5) * 26)
    g.fillStyle =
      d > 0 ? `rgba(255,255,255,${d / 255})` : `rgba(0,0,0,${-d / 255})`
    g.fillRect(rng() * px, rng() * px, 1 + rng() * 3, 1 + rng() * 3)
  }

  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  t.generateMipmaps = true
  return t
}

export function gableRoofGeometry(): THREE.BufferGeometry {
  const a = [-0.5, 0, 0.5]
  const b = [0.5, 0, 0.5]
  const c = [0.5, 0, -0.5]
  const d = [-0.5, 0, -0.5]
  const r0 = [0, 1, 0.5]
  const r1 = [0, 1, -0.5]
  const tris = [
    [a, b, r0],
    [c, d, r1],
    [d, a, r0],
    [d, r0, r1],
    [b, c, r1],
    [b, r1, r0],
  ]
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(tris.flat(2), 3))
  g.computeVertexNormals()
  return g
}
