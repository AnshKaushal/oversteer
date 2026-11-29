import * as THREE from "three"
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js"
import {
  makeRockGeometries,
  makeTreeFarGeometry,
  makeTreeGeometries,
  propMaterial,
} from "../../systems/lowPolyProps"
import { mulberry32 } from "../../systems/rng"
import type { VegetationConfig } from "./config"
import type { IslandData } from "./generate"
import { SURF_GRASS, SURF_JUNGLE, SURF_ROCK, SURF_SAND } from "./generate"
import type { StructureSet } from "./structures"

type RGB = [number, number, number]

function paint(g: THREE.BufferGeometry, c: RGB): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g
  out.deleteAttribute("uv")
  const n = out.attributes.position.count
  const col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    col[i * 3] = c[0]
    col[i * 3 + 1] = c[1]
    col[i * 3 + 2] = c[2]
  }
  out.setAttribute("color", new THREE.BufferAttribute(col, 3))
  return out
}

export function makePalmGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const segs = 5
  let x = 0
  let y = 0
  for (let i = 0; i < segs; i++) {
    const g = new THREE.CylinderGeometry(
      0.2 - i * 0.02,
      0.24 - i * 0.02,
      1.7,
      5,
    )
    g.translate(0, 0.85, 0)
    g.rotateZ(-0.09)
    g.translate(x, y, 0)
    parts.push(paint(g, [0.42, 0.32, 0.2]))
    x -= Math.sin(0.09) * 1.7 * 1
    y += Math.cos(0.09) * 1.7
  }
  const top = new THREE.Vector3(x, y, 0)
  for (let f = 0; f < 8; f++) {
    const blade = new THREE.ConeGeometry(0.42, 4.4, 4)
    blade.scale(1, 1, 0.14)
    blade.translate(0, 2.2, 0)
    blade.rotateZ(Math.PI / 2 - 0.45)
    blade.rotateY((f / 8) * Math.PI * 2)
    blade.translate(top.x, top.y, top.z)
    parts.push(paint(blade, f % 2 ? [0.2, 0.46, 0.17] : [0.26, 0.54, 0.2]))
  }
  const g = mergeGeometries(parts)!
  g.computeVertexNormals()
  return g
}

interface Proto {
  geo: THREE.BufferGeometry
  far: THREE.BufferGeometry
  tint: boolean
}

interface Cell {
  meshes: {
    mesh: THREE.InstancedMesh
    total: number
    far: THREE.BufferGeometry
    hi: THREE.BufferGeometry
  }[]
  cx: number
  cz: number
  radius: number
}

const ROCK_TINT = new THREE.Color(1, 1, 1)

export class Vegetation {
  readonly group = new THREE.Group()
  private readonly cells = new Map<number, Cell>()
  private readonly protos: Proto[]
  private readonly mat = propMaterial()
  private veg = 1
  private shadows = true
  private build = 900
  private readonly span: number
  private readonly per: number
  private readonly blockers: { x: number; z: number; r: number }[]

  constructor(
    private readonly data: IslandData,
    private readonly cfg: VegetationConfig,
    structs: StructureSet,
    private readonly maxBuildPerFrame = 3,
  ) {
    const trees = makeTreeGeometries()
    const rocks = makeRockGeometries()
    const far = makeTreeFarGeometry()
    this.protos = [
      { geo: trees[2], far, tint: true },
      { geo: trees[3], far, tint: true },
      { geo: trees[0], far, tint: true },
      { geo: makePalmGeometry(), far, tint: true },
      { geo: rocks[1], far: rocks[1], tint: false },
    ]
    this.span = cfg.cellM
    this.per = Math.ceil((data.hm.half * 2) / cfg.cellM)
    this.blockers = [
      ...data.sites.map((s) => ({ x: s.x, z: s.z, r: s.r * 0.92 })),
      ...structs.footprints,
    ]
  }

  private key(i: number, j: number) {
    return j * 4096 + i
  }

  private realize(i: number, j: number): Cell {
    const d = this.data
    const hm = d.hm
    const cfg = this.cfg
    const x0 = -hm.half + i * this.span
    const z0 = -hm.half + j * this.span
    const rng = mulberry32(d.cfg.seed * 7919 + i * 92821 + j * 689287 + 5)
    const lists: THREE.Matrix4[][] = this.protos.map(() => [])
    const tints: THREE.Color[][] = this.protos.map(() => [])
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const sc = new THREE.Vector3()
    const pv = new THREE.Vector3()
    const tries = Math.round(this.span * this.span * cfg.jungleDensity)
    const stride = hm.stride
    const cellM = hm.cfg.cellM
    let lo = Infinity
    let hi = -Infinity
    for (let t = 0; t < tries; t++) {
      const x = x0 + rng() * this.span
      const z = z0 + rng() * this.span
      const pick = rng()
      const k =
        Math.min(stride - 1, Math.round((z + hm.half) / cellM)) * stride +
        Math.min(stride - 1, Math.round((x + hm.half) / cellM))
      const h = hm.data[k]
      if (h < 1.1 || d.wet[k]) continue
      if (d.roadDist[k] < 6.5) continue
      const surf = d.surf[k]
      const slope = hm.slope(x, z)
      let blocked = false
      for (const b of this.blockers)
        if ((b.x - x) ** 2 + (b.z - z) ** 2 < b.r * b.r) {
          blocked = true
          break
        }
      if (blocked) continue
      let proto = -1
      let scale = 1
      if (surf === SURF_SAND) {
        if (h > 4.5 || pick > cfg.beachDensity / cfg.jungleDensity) continue
        proto = 3
        scale = 0.9 + rng() * 0.5
      } else if (surf === SURF_ROCK) {
        if (
          pick > ((cfg.rockDensity * 16) / cfg.jungleDensity) * 0.6 ||
          slope > 1.1
        )
          continue
        proto = 4
        scale = 1.6 + rng() * 4.5
      } else if (surf === SURF_GRASS) {
        if (pick > cfg.grassDensity / cfg.jungleDensity) {
          if (pick > 0.992 && slope < 0.5) {
            proto = 4
            scale = 0.9 + rng() * 2.2
          } else continue
        } else proto = rng() < 0.5 ? 0 : 1
      } else if (surf === SURF_JUNGLE || h < 330) {
        if (slope > 0.85) continue
        proto = h > 240 ? 2 : rng() < 0.18 ? 3 : rng() < 0.5 ? 0 : 1
      } else {
        if (pick > 0.35 || slope > 0.8) continue
        proto = 2
      }
      if (proto < 0) continue
      if (proto !== 4)
        scale *= cfg.scale.min + rng() * (cfg.scale.max - cfg.scale.min)
      e.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12)
      q.setFromEuler(e)
      const sink = proto === 4 ? -scale * 0.18 : -0.15
      m4.compose(
        pv.set(x, h + sink, z),
        q,
        sc.set(scale, scale * (0.9 + rng() * 0.35), scale),
      )
      lists[proto].push(m4.clone())
      tints[proto].push(
        new THREE.Color().setHSL(
          0.26 + (rng() - 0.5) * 0.07,
          0.3 + rng() * 0.25,
          0.7 + rng() * 0.3,
        ),
      )
      if (h < lo) lo = h
      if (h > hi) hi = h
    }
    const cell: Cell = {
      meshes: [],
      cx: x0 + this.span / 2,
      cz: z0 + this.span / 2,
      radius: this.span * 0.75 + 12,
    }
    this.protos.forEach((p, pi) => {
      const mats = lists[pi]
      if (!mats.length) return
      const im = new THREE.InstancedMesh(p.geo, this.mat, mats.length)
      mats.forEach((mm, ii) => {
        im.setMatrixAt(ii, mm)
        im.setColorAt(ii, p.tint ? tints[pi][ii] : ROCK_TINT)
      })
      im.instanceMatrix.needsUpdate = true
      if (im.instanceColor) im.instanceColor.needsUpdate = true
      im.castShadow = this.shadows
      im.receiveShadow = false
      im.name = "jungle-veg"
      im.frustumCulled = true
      im.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(cell.cx, (lo + hi) / 2 + 12, cell.cz),
        this.span * 0.72 + (hi - lo) * 0.5 + 18,
      )
      im.count = Math.ceil(mats.length * this.veg)
      im.matrixAutoUpdate = false
      this.group.add(im)
      cell.meshes.push({ mesh: im, total: mats.length, far: p.far, hi: p.geo })
    })
    return cell
  }

  setVegetation(pct: number) {
    this.veg = Math.min(1, Math.max(0, pct / 100))
    for (const c of this.cells.values())
      for (const m of c.meshes) m.mesh.count = Math.ceil(m.total * this.veg)
  }

  setShadows(on: boolean) {
    this.shadows = on
  }

  setView(m: number) {
    this.build = Math.min(1100, Math.max(260, m))
  }

  prebuild(px: number, pz: number, radius: number) {
    this.sweep(px, pz, radius, Infinity)
  }

  private sweep(px: number, pz: number, radius: number, budget: number) {
    const hm = this.data.hm
    const ci = Math.floor((px + hm.half) / this.span)
    const cj = Math.floor((pz + hm.half) / this.span)
    const r = Math.ceil(radius / this.span) + 1
    const todo: { i: number; j: number; d: number }[] = []
    for (let j = cj - r; j <= cj + r; j++)
      for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= this.per || j >= this.per) continue
        if (this.cells.has(this.key(i, j))) continue
        const d = Math.hypot(
          -hm.half + (i + 0.5) * this.span - px,
          -hm.half + (j + 0.5) * this.span - pz,
        )
        if (d < radius + this.span * 0.5) todo.push({ i, j, d })
      }
    todo.sort((a, b) => a.d - b.d)
    for (let n = 0; n < Math.min(todo.length, budget); n++) {
      this.cells.set(
        this.key(todo[n].i, todo[n].j),
        this.realize(todo[n].i, todo[n].j),
      )
    }
  }

  update(px: number, pz: number) {
    this.sweep(px, pz, this.build, this.maxBuildPerFrame)
    const far = this.build
    const lodNear = 150
    for (const [k, c] of this.cells) {
      const d = Math.hypot(c.cx - px, c.cz - pz) - c.radius
      if (d > far + 500) {
        for (const m of c.meshes) {
          this.group.remove(m.mesh)
          m.mesh.dispose()
        }
        this.cells.delete(k)
        continue
      }
      const vis = d < far
      for (const m of c.meshes) {
        m.mesh.visible = vis && m.mesh.count > 0
        if (!vis) continue
        m.mesh.geometry = d > lodNear * 1.0 ? m.far : m.hi
        m.mesh.castShadow = this.shadows && d < this.cfg.shadowM
      }
    }
  }

  stats() {
    let meshes = 0
    for (const c of this.cells.values())
      for (const m of c.meshes) if (m.mesh.visible) meshes++
    return { cells: this.cells.size, visible: meshes }
  }

  dispose() {
    for (const c of this.cells.values())
      for (const m of c.meshes) m.mesh.dispose()
    this.cells.clear()
    this.mat.dispose()
  }
}
