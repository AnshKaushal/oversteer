import * as THREE from "three"
import type { Heightmap } from "./terrain"
import type { StreamingConfig } from "./config"
import {
  SURF_DIRT,
  SURF_GRASS,
  SURF_GRAVEL,
  SURF_JUNGLE,
  SURF_ROCK,
  SURF_SAND,
} from "./generate"
import { hash2 } from "../../systems/rng"

const PALETTE: Record<number, [number, number, number]> = {
  [SURF_GRASS]: [0.36, 0.5, 0.2],
  [SURF_JUNGLE]: [0.15, 0.34, 0.12],
  [SURF_SAND]: [0.82, 0.74, 0.52],
  [SURF_ROCK]: [0.42, 0.4, 0.37],
  [SURF_DIRT]: [0.44, 0.31, 0.19],
  [SURF_GRAVEL]: [0.5, 0.46, 0.4],
}

interface Chunk {
  ci: number
  cj: number
  cx: number
  cz: number
  radius: number
  minY: number
  maxY: number
  mesh: THREE.Mesh | null
  lod: number
  skip: boolean
}

export class TerrainChunks {
  readonly group = new THREE.Group()
  private readonly chunks: Chunk[] = []
  private readonly perSide: number
  private readonly span: number
  private readonly detail: THREE.Texture | null
  readonly material: THREE.MeshStandardMaterial
  private view = 1400
  private queue: { chunk: Chunk; lod: number; d: number }[] = []
  builtCount = 0

  constructor(
    private readonly hm: Heightmap,
    private readonly surf: Uint8Array,
    private readonly cfg: StreamingConfig,
    detail: THREE.Texture | null,
  ) {
    this.detail = detail
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      map: detail,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    })
    const cells = hm.cfg.cells
    this.perSide = Math.ceil(cells / cfg.chunkCells)
    this.span = cfg.chunkCells * hm.cfg.cellM
    for (let cj = 0; cj < this.perSide; cj++)
      for (let ci = 0; ci < this.perSide; ci++) {
        const x0 = -hm.half + ci * this.span
        const z0 = -hm.half + cj * this.span
        let lo = Infinity
        let hi = -Infinity
        const i0 = ci * cfg.chunkCells
        const j0 = cj * cfg.chunkCells
        for (let j = j0; j <= Math.min(cells, j0 + cfg.chunkCells); j += 2)
          for (let i = i0; i <= Math.min(cells, i0 + cfg.chunkCells); i += 2) {
            const h = hm.at(i, j)
            if (h < lo) lo = h
            if (h > hi) hi = h
          }
        this.chunks.push({
          ci,
          cj,
          cx: x0 + this.span / 2,
          cz: z0 + this.span / 2,
          radius: this.span * 0.72 + (hi - lo) * 0.5,
          minY: lo,
          maxY: hi,
          mesh: null,
          lod: -1,
          skip: hi < -7,
        })
      }
  }

  private color(i: number, j: number, h: number, out: Float32Array, o: number) {
    const hm = this.hm
    const stride = hm.stride
    const k =
      Math.min(stride - 1, Math.max(0, j)) * stride +
      Math.min(stride - 1, Math.max(0, i))
    const s = this.surf[k]
    const base = PALETTE[s] ?? PALETTE[SURF_GRASS]
    const n = hash2(i, j, 91) * 0.16 - 0.08
    const x = hm.worldX(i)
    const z = hm.worldZ(j)
    const sl = hm.slope(x, z)
    let r = base[0]
    let g = base[1]
    let b = base[2]
    if (s === SURF_GRASS || s === SURF_JUNGLE) {
      const hi = Math.min(1, Math.max(0, (h - 180) / 220))
      r = r + (0.5 - r) * hi * 0.5
      g = g + (0.52 - g) * hi * 0.35
      b = b + (0.34 - b) * hi * 0.4
    }
    if (s !== SURF_SAND && s !== SURF_DIRT && sl > 0.45) {
      const t = Math.min(1, (sl - 0.45) / 0.45)
      r += (0.43 - r) * t
      g += (0.4 - g) * t
      b += (0.36 - b) * t
    }
    if (h < 6 && s !== SURF_SAND) {
      const t = Math.max(0, 1 - h / 6) * 0.5
      r += (0.78 - r) * t
      g += (0.7 - g) * t
      b += (0.5 - b) * t
    }
    out[o] = Math.max(0, r + n)
    out[o + 1] = Math.max(0, g + n)
    out[o + 2] = Math.max(0, b + n * 0.8)
  }

  private build(ch: Chunk, lod: number): THREE.BufferGeometry {
    const hm = this.hm
    const stride = 1 << lod
    const cells = this.cfg.chunkCells
    const n = cells / stride
    const side = n + 1
    const i0 = ch.ci * cells
    const j0 = ch.cj * cells
    const cell = hm.cfg.cellM
    const skirt = 5 + stride * 4
    const vcount = side * side + side * 4
    const pos = new Float32Array(vcount * 3)
    const nor = new Float32Array(vcount * 3)
    const col = new Float32Array(vcount * 3)
    const uv = new Float32Array(vcount * 2)
    const put = (v: number, gi: number, gj: number, drop: number) => {
      const h = hm.at(gi, gj)
      const x = hm.worldX(gi)
      const z = hm.worldZ(gj)
      pos[v * 3] = x
      pos[v * 3 + 1] = h - drop
      pos[v * 3 + 2] = z
      const e = stride
      const dx = (hm.at(gi + e, gj) - hm.at(gi - e, gj)) / (2 * e * cell)
      const dz = (hm.at(gi, gj + e) - hm.at(gi, gj - e)) / (2 * e * cell)
      const inv = 1 / Math.hypot(dx, 1, dz)
      nor[v * 3] = -dx * inv
      nor[v * 3 + 1] = inv
      nor[v * 3 + 2] = -dz * inv
      this.color(gi, gj, h, col, v * 3)
      uv[v * 2] = x / 11
      uv[v * 2 + 1] = z / 11
    }
    for (let b = 0; b < side; b++)
      for (let a = 0; a < side; a++)
        put(b * side + a, i0 + a * stride, j0 + b * stride, 0)
    let v = side * side
    const edges: number[][] = [[], [], [], []]
    for (let a = 0; a < side; a++) {
      put(v, i0 + a * stride, j0, skirt)
      edges[0].push(v++)
    }
    for (let a = 0; a < side; a++) {
      put(v, i0 + a * stride, j0 + n * stride, skirt)
      edges[1].push(v++)
    }
    for (let b = 0; b < side; b++) {
      put(v, i0, j0 + b * stride, skirt)
      edges[2].push(v++)
    }
    for (let b = 0; b < side; b++) {
      put(v, i0 + n * stride, j0 + b * stride, skirt)
      edges[3].push(v++)
    }
    const idx: number[] = []
    for (let b = 0; b < n; b++)
      for (let a = 0; a < n; a++) {
        const p = b * side + a
        idx.push(p, p + side, p + 1, p + 1, p + side, p + side + 1)
      }
    for (let a = 0; a < n; a++) {
      idx.push(a, a + 1, edges[0][a], a + 1, edges[0][a + 1], edges[0][a])
      const t = n * side + a
      idx.push(t, edges[1][a], t + 1, t + 1, edges[1][a], edges[1][a + 1])
    }
    for (let b = 0; b < n; b++) {
      const l = b * side
      idx.push(l, edges[2][b], l + side, l + side, edges[2][b], edges[2][b + 1])
      const r = b * side + n
      idx.push(r, r + side, edges[3][b], r + side, edges[3][b + 1], edges[3][b])
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3))
    g.setAttribute("color", new THREE.BufferAttribute(col, 3))
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2))
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
    g.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(ch.cx, (ch.minY + ch.maxY) / 2, ch.cz),
      ch.radius + 6,
    )
    return g
  }

  private realize(ch: Chunk, lod: number) {
    const geo = this.build(ch, lod)
    if (ch.mesh) {
      ch.mesh.geometry.dispose()
      ch.mesh.geometry = geo
    } else {
      const m = new THREE.Mesh(geo, this.material)
      m.receiveShadow = true
      m.matrixAutoUpdate = false
      m.frustumCulled = true
      this.group.add(m)
      ch.mesh = m
    }
    ch.lod = lod
    this.builtCount++
  }

  private lodFor(d: number, cur: number): number {
    const t = this.cfg.lodDistM
    let lod = 0
    for (let i = 0; i < t.length; i++) {
      const lim = cur > i ? t[i] * 0.9 : t[i]
      if (d > lim) lod = i + 1
    }
    return lod
  }

  setView(m: number) {
    this.view = Math.min(this.cfg.maxViewM, Math.max(500, m))
  }

  prebuild(x: number, z: number, radius: number) {
    for (const ch of this.chunks) {
      if (ch.skip) continue
      const d = Math.hypot(ch.cx - x, ch.cz - z) - ch.radius
      if (d > radius) continue
      this.realize(ch, this.lodFor(Math.max(0, d), -1))
    }
  }

  update(px: number, pz: number) {
    const q = this.queue
    q.length = 0
    for (const ch of this.chunks) {
      if (ch.skip) continue
      const d = Math.max(0, Math.hypot(ch.cx - px, ch.cz - pz) - ch.radius)
      if (d > this.view) {
        if (ch.mesh) {
          ch.mesh.visible = false
          if (d > this.cfg.keepM) {
            ch.mesh.geometry.dispose()
            this.group.remove(ch.mesh)
            ch.mesh = null
            ch.lod = -1
          }
        }
        continue
      }
      const want = this.lodFor(d, ch.lod)
      if (!ch.mesh || want !== ch.lod) q.push({ chunk: ch, lod: want, d })
      else ch.mesh.visible = true
    }
    if (q.length) {
      q.sort((a, b) => a.d - b.d)
      const n = Math.min(
        q.length,
        this.cfg.buildPerFrame + (q[0].chunk.mesh ? 0 : 3),
      )
      for (let i = 0; i < n; i++) {
        this.realize(q[i].chunk, q[i].lod)
        q[i].chunk.mesh!.visible = true
      }
      for (let i = n; i < q.length; i++)
        if (q[i].chunk.mesh) q[i].chunk.mesh!.visible = true
    }
  }

  stats() {
    let meshes = 0
    for (const c of this.chunks) if (c.mesh && c.mesh.visible) meshes++
    return { chunks: this.chunks.length, visible: meshes }
  }

  dispose() {
    for (const c of this.chunks) c.mesh?.geometry.dispose()
    this.material.dispose()
    this.detail?.dispose()
  }
}
