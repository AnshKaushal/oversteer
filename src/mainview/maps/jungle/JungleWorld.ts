import * as THREE from "three"
import type * as RAPIER from "@dimforge/rapier3d-compat"
import type { SurfaceId } from "../../data/surfaces"
import type { TimeOfDayMode, TimeOfDayPreset } from "../../constants/timeOfDay"
import { registerSurface } from "../../physics/core/Surfaces"
import type { ClearZone } from "../../systems/Airport"
import { SkyRig } from "../../systems/SkyRig"
import { chunkGeometry, freezeStatic } from "../../systems/chunking"
import type { MapWorld } from "../types"
import {
  SURF_DIRT,
  SURF_GRAVEL,
  SURF_ROCK,
  SURF_SAND,
  type IslandData,
} from "./generate"
import { FLAG_TUNNEL } from "./network"
import { buildRoadParts, type RoadParts } from "./roadGeometry"
import { buildStructures, type StructureSet } from "./structures"
import type { MeshBuf } from "./meshbuf"
import { TerrainChunks } from "./terrainMesh"
import { Vegetation } from "./vegetation"
import { Water } from "./water"
import { asphaltTexture, detailTexture, dirtTexture } from "./textures"

function geometryOf(buf: MeshBuf, normals = true): THREE.BufferGeometry {
  const a = buf.toArrays()
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(a.pos, 3))
  g.setAttribute("color", new THREE.BufferAttribute(a.col, 3))
  g.setAttribute("uv", new THREE.BufferAttribute(a.uv, 2))
  g.setIndex(new THREE.BufferAttribute(a.idx, 1))
  if (normals) g.computeVertexNormals()
  return g
}

const BASE_GROUND = 0x44602f

export class JungleWorld implements MapWorld {
  readonly group = new THREE.Group()
  readonly travelDir = 1
  readonly data: IslandData
  private readonly sky: SkyRig
  private terrain!: TerrainChunks
  private veg!: Vegetation
  private water!: Water
  private parts!: RoadParts
  private structs!: StructureSet
  private tunnelPts: { x: number; z: number; y: number }[] = []
  private last = 0
  private disposables: { dispose(): void }[] = []
  spawn = { x: 0, z: 0 }

  constructor(data: IslandData) {
    this.data = data
    this.sky = new SkyRig(this.group, (p) => {
      if (!this.terrain) return
      const inv = new THREE.Color(
        1 / new THREE.Color(BASE_GROUND).r,
        1 / new THREE.Color(BASE_GROUND).g,
        1 / new THREE.Color(BASE_GROUND).b,
      )
      this.terrain.material.color.copy(
        new THREE.Color(p.groundColor).multiply(inv),
      )
    })
    this.sky.followAltitude = true
    const hm = data.hm
    void hm
  }

  sunDirection() {
    return this.sky.direction
  }

  terrainHeightAt(x: number, z: number): number {
    const pts = this.tunnelPts
    if (pts.length) {
      for (const p of pts) {
        if (
          Math.abs(p.x - x) < 9 &&
          Math.abs(p.z - z) < 9 &&
          Math.hypot(p.x - x, p.z - z) < 7
        )
          return p.y
      }
    }
    const g = this.data.hm.sample(x, z)
    const h = this.data.net.project(x, z, 9)
    if (
      h &&
      h.dist < this.data.net.edges[h.edge].half &&
      Math.abs(h.y - g) < 1.5
    )
      return Math.max(g, h.y - h.lateral * 0)
    return g
  }

  groundHeightAt(x: number, z: number): number {
    return this.terrainHeightAt(x, z)
  }

  puddleAt(): number {
    return 0
  }

  surfaceAt(x: number, z: number): SurfaceId {
    const hm = this.data.hm
    const i = Math.min(
      hm.stride - 1,
      Math.max(0, Math.round((x + hm.half) / hm.cfg.cellM)),
    )
    const j = Math.min(
      hm.stride - 1,
      Math.max(0, Math.round((z + hm.half) / hm.cfg.cellM)),
    )
    const k = j * hm.stride + i
    if (this.data.wet[k]) return "sand"
    switch (this.data.surf[k]) {
      case SURF_SAND:
        return "sand"
      case SURF_DIRT:
        return "dirt"
      case SURF_ROCK:
      case SURF_GRAVEL:
        return "gravel"
      default:
        return "grass"
    }
  }

  setTimeOfDay(mode: TimeOfDayMode) {
    this.sky.setTimeOfDay(mode)
  }
  setSkyPreset(preset: TimeOfDayPreset, _lamps: boolean) {
    this.sky.setSkyPreset(preset)
  }
  setShadowFocus(dirX: number, dirZ: number) {
    this.sky.setShadowFocus(dirX, dirZ)
  }
  setShadowQuality(pct: number) {
    this.sky.setShadowQuality(pct)
  }
  setFog(enabled: boolean, intensity: number) {
    this.sky.setFog(enabled, intensity)
  }
  setDrawDistance(percent: number) {
    this.sky.setDrawDistance(percent)
  }
  setLightning(f: number) {
    this.sky.setLightning(f)
  }
  setStreetLights() {}
  setClearZones(_zones: ClearZone[]) {}
  setPropShadows(on: boolean) {
    this.veg?.setShadows(on)
    if (this.structMesh) for (const m of this.structMesh) m.castShadow = on
  }
  setVegetation(percent: number) {
    this.vegPct = percent
    this.veg?.setVegetation(percent)
  }
  private vegPct = 100
  private structMesh: THREE.Mesh[] = []

  private add(
    buf: MeshBuf,
    mat: THREE.Material,
    opts: { shadow?: boolean; receive?: boolean; cell?: number } = {},
  ): THREE.Mesh[] {
    if (!buf.idx.length) return []
    const geo = geometryOf(buf)
    const holder = new THREE.Group()
    const list: THREE.Mesh[] = []
    for (const g of chunkGeometry(geo, opts.cell ?? 220)) {
      const m = new THREE.Mesh(g, mat)
      m.castShadow = !!opts.shadow
      m.receiveShadow = opts.receive ?? true
      holder.add(m)
      list.push(m)
    }
    this.group.add(holder)
    freezeStatic(holder)
    this.disposables.push(geo)
    return list
  }

  async init(scene: THREE.Scene, _baseUrl: string) {
    const d = this.data
    scene.add(this.group)
    this.sky.attach(scene)
    this.parts = buildRoadParts(d.net, d.hm, d.cfg.roads)
    this.structs = buildStructures(d.sites, d.pullouts, d.net, d.hm, d.cfg.seed)
    for (const sp of this.parts.tunnelSpans) {
      const e = d.net.edges[sp.edge]
      for (let i = sp.a; i <= sp.b; i++)
        if (e.flag[i] & FLAG_TUNNEL)
          this.tunnelPts.push({ x: e.x[i], z: e.z[i], y: e.y[i] + 0.1 })
    }
    const start = d.net.edges.find((e) => e.id === "valley")!
    this.spawn = { x: start.x[20], z: start.z[20] }

    const asphalt = new THREE.MeshStandardMaterial({
      map: asphaltTexture(),
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    const dirt = new THREE.MeshStandardMaterial({
      map: dirtTexture(),
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    const flat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      flatShading: true,
    })
    const metal = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0.5,
      flatShading: true,
    })
    const inner = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      flatShading: true,
      side: THREE.DoubleSide,
    })
    const lamp = new THREE.MeshBasicMaterial({ color: 0xfff0d0 })
    this.disposables.push(asphalt, dirt, flat, metal, inner, lamp)

    this.terrain = new TerrainChunks(
      d.hm,
      d.surf,
      d.cfg.streaming,
      detailTexture(),
    )
    this.group.add(this.terrain.group)
    this.water = new Water(d)
    this.group.add(this.water.group)

    this.add(this.parts.paved, asphalt, { receive: true })
    this.add(this.parts.dirt, dirt, { receive: true })
    this.add(this.parts.rails, metal, { shadow: true })
    this.add(this.parts.deck, flat, { shadow: true })
    this.add(this.parts.tunnel, inner, { shadow: false })
    this.add(this.parts.tunnelLights, lamp, { shadow: false, receive: false })
    this.structMesh = this.add(this.structs.mesh, flat, {
      shadow: true,
      cell: 160,
    })

    this.veg = new Vegetation(d, d.cfg.vegetation, this.structs)
    this.group.add(this.veg.group)
    this.veg.setVegetation(this.vegPct)
    this.terrain.prebuild(this.spawn.x, this.spawn.z, 900)
    this.veg.prebuild(this.spawn.x, this.spawn.z, 520)
  }

  createPhysicsGround(R: typeof RAPIER, world: RAPIER.World) {
    const d = this.data
    const hm = d.hm
    const body = world.createRigidBody(R.RigidBodyDesc.fixed())

    const n = hm.cfg.cells
    const s = hm.stride
    const H = new Float32Array(s * s)
    for (let j = 0; j < s; j++)
      for (let i = 0; i < s; i++) H[i * s + j] = hm.data[j * s + i]
    const size = n * hm.cfg.cellM
    const hf = world.createCollider(
      R.ColliderDesc.heightfield(n, n, H, { x: size, y: 1, z: size })
        .setFriction(1)
        .setRestitution(0),
      body,
    )
    registerSurface(world, hf, (x, z) => this.surfaceAt(x, z))

    const tri = (buf: MeshBuf, surface: SurfaceId, friction: number) => {
      if (!buf.idx.length) return
      const a = buf.toArrays()
      const col = world.createCollider(
        R.ColliderDesc.trimesh(a.pos, a.idx)
          .setFriction(friction)
          .setRestitution(0),
        body,
      )
      registerSurface(world, col, surface)
    }
    tri(this.parts.paved, "asphalt", 1)
    tri(this.parts.dirt, "dirt", 1)
    tri(this.parts.rails, "gravel", 0.4)
    tri(this.parts.tunnel, "gravel", 0.4)

    const sb = world.createRigidBody(R.RigidBodyDesc.fixed())
    const place = (
      desc: RAPIER.ColliderDesc,
      x: number,
      y: number,
      z: number,
      yaw: number,
    ) => {
      const c = world.createCollider(
        desc
          .setTranslation(x, y, z)
          .setRotation({
            x: 0,
            y: Math.sin(yaw / 2),
            z: 0,
            w: Math.cos(yaw / 2),
          })
          .setFriction(0.5)
          .setRestitution(0.05),
        sb,
      )
      registerSurface(world, c, "gravel")
    }
    for (const b of [...this.structs.boxes, ...this.parts.boxes])
      place(R.ColliderDesc.cuboid(b.hx, b.hy, b.hz), b.x, b.y, b.z, b.yaw)
    for (const c of this.structs.cyls)
      place(R.ColliderDesc.cylinder(c.hh, c.r), c.x, c.y, c.z, 0)
    return world.createRigidBody(R.RigidBodyDesc.fixed())
  }

  update(_carS: number, carPos: THREE.Vector3, _grassTarget = 1) {
    const now = performance.now()
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0
    this.last = now
    this.sky.update(carPos)
    const far = this.sky.cullFar
    this.terrain.setView(far * 1.29)
    this.veg.setView(far * 0.85)
    this.terrain.update(carPos.x, carPos.z)
    this.veg.update(carPos.x, carPos.z)
    this.water.update(carPos.x, carPos.z, dt)
  }

  stats() {
    return { terrain: this.terrain.stats(), veg: this.veg.stats() }
  }
}
