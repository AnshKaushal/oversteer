import * as THREE from "three"
import type * as RAPIER from "@dimforge/rapier3d-compat"
import type { SurfaceId } from "../../data/surfaces"
import type { TimeOfDayMode, TimeOfDayPreset } from "../../constants/timeOfDay"
import { registerSurface } from "../../physics/core/Surfaces"
import type { ClearZone } from "../../systems/Airport"
import { chunkGeometry, freezeStatic } from "../../systems/chunking"
import {
  makeTreeFarGeometry,
  makeTreeGeometries,
  propMaterial,
} from "../../systems/lowPolyProps"
import { SkyRig } from "../../systems/SkyRig"
import type { MapWorld, MinimapSource } from "../types"
import type { Landcover } from "./landcover"
import {
  buildRoadBatches,
  buildThresholds,
  gableRoofGeometry,
  makeRoadMaterials,
  paintGround,
} from "./osmMesh"
import {
  scatterBuildings,
  scatterTrees,
  type BuildingSpot,
  type TreeSpot,
} from "./scatter"
import { paintMinimap } from "./minimapPaint"
import { LC, type OsmData } from "./types"

const TREE_CELL_M = 300
const TREE_SHADOW_M = 140
const FAR_LOD_M = 500
const BASE_GROUND = new THREE.Color(0x44602f)
const SEA_COLOR = 0x2b6a8f

interface TreeChunk {
  mesh: THREE.InstancedMesh
  hi: THREE.BufferGeometry
  far: THREE.BufferGeometry
  total: number
  cx: number
  cz: number
  radius: number
}

const WALL_COLORS = [0xe9e2d0, 0xd8d4cc, 0xb9553f, 0xe8d9a8, 0xc9c2b4, 0xa8b0a0]
const ROOF_COLORS = [0x9a4a36, 0x5d5a58, 0x6b4a3a, 0x7a3f32]
const INDUSTRIAL_COLORS = [0x9aa3a8, 0x8a949c, 0xb4b8b4, 0x7f8c93]

export class OsmWorld implements MapWorld {
  readonly group = new THREE.Group()
  readonly travelDir = 1
  readonly minimap: MinimapSource
  private readonly sky: SkyRig
  private ground!: THREE.Mesh
  private outer!: THREE.Mesh
  private chunks: TreeChunk[] = []
  private buildings: BuildingSpot[] = []
  private propShadows = true
  private vegetation = 1

  constructor(
    private readonly data: OsmData,
    private readonly lc: Landcover,
  ) {
    this.minimap = {
      halfM: data.halfM,
      paint: (g, px) => paintMinimap(g, px, data),
    }
    this.sky = new SkyRig(this.group, (p) => {
      if (!this.ground) return
      const tint = new THREE.Color(p.groundColor).multiply(
        new THREE.Color(
          1 / BASE_GROUND.r,
          1 / BASE_GROUND.g,
          1 / BASE_GROUND.b,
        ),
      )
      ;(this.ground.material as THREE.MeshStandardMaterial).color.copy(tint)
      ;(this.outer.material as THREE.MeshStandardMaterial).color
        .setHex(SEA_COLOR)
        .multiply(tint)
    })
  }

  sunDirection() {
    return this.sky.direction
  }
  terrainHeightAt(): number {
    return 0
  }
  puddleAt(): number {
    return 0
  }

  surfaceAt(x: number, z: number): SurfaceId {
    const H = this.data.halfM
    if (x < -H || x > H || z < -H || z > H) return "sand"
    switch (this.lc.at(x, z)) {
      case LC.ROAD:
      case LC.AIRSIDE:
        return "asphalt"
      case LC.TRACK:
        return "dirt"
      case LC.WATER:
        return "sand"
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
    this.propShadows = on
  }
  setVegetation(percent: number) {
    this.vegetation = Math.min(1, Math.max(0, percent / 100))
    for (const c of this.chunks)
      c.mesh.count = Math.ceil(c.total * this.vegetation)
  }

  private addStatic(
    geo: THREE.BufferGeometry | null,
    mat: THREE.Material,
    castShadow = false,
  ) {
    if (!geo) return
    const holder = new THREE.Group()
    for (const g of chunkGeometry(geo)) {
      const m = new THREE.Mesh(g, mat)
      m.receiveShadow = true
      m.castShadow = castShadow
      holder.add(m)
    }
    this.group.add(holder)
    freezeStatic(holder)
  }

  private buildGround() {
    const size = this.data.halfM * 2
    const mat = new THREE.MeshStandardMaterial({
      map: paintGround(this.data),
      roughness: 1,
    })
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat)
    this.ground.rotation.x = -Math.PI / 2
    this.ground.position.y = -0.08
    this.ground.receiveShadow = true
    this.group.add(this.ground)
    freezeStatic(this.ground)

    this.outer = new THREE.Mesh(
      new THREE.PlaneGeometry(60000, 60000),
      new THREE.MeshStandardMaterial({
        color: SEA_COLOR,
        roughness: 0.28,
        metalness: 0.1,
      }),
    )
    this.outer.rotation.x = -Math.PI / 2
    this.outer.position.y = -0.12
    this.group.add(this.outer)
    freezeStatic(this.outer)
  }

  private buildRoads() {
    const b = buildRoadBatches(this.data)
    const m = makeRoadMaterials()
    this.addStatic(b.apron, m.apron)
    this.addStatic(b.dirt, m.dirt)
    this.addStatic(b.plain, m.plain)
    this.addStatic(b.marked, m.marked)
    this.addStatic(b.taxiway, m.taxiway)
    this.addStatic(b.runway, m.runway)
    for (const t of buildThresholds(this.data)) {
      this.group.add(t)
      freezeStatic(t)
    }
  }

  private buildTrees(spots: TreeSpot[]) {
    const mat = propMaterial()
    const geos = makeTreeGeometries()
    const far = makeTreeFarGeometry()
    const H = this.data.halfM
    const buckets = new Map<string, TreeSpot[]>()
    for (const s of spots) {
      const key = `${Math.floor((s.x + H) / TREE_CELL_M)},${Math.floor((s.z + H) / TREE_CELL_M)},${s.variant}`
      let l = buckets.get(key)
      if (!l) buckets.set(key, (l = []))
      l.push(s)
    }
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const p = new THREE.Vector3()
    const sc = new THREE.Vector3()
    for (const [key, list] of buckets) {
      const variant = Number(key.split(",")[2]) % geos.length
      const im = new THREE.InstancedMesh(geos[variant], mat, list.length)
      list.forEach((s, i) => {
        e.set(0, s.rot, 0)
        q.setFromEuler(e)
        m4.compose(
          p.set(s.x, 0, s.z),
          q,
          sc.set(s.scale, s.scale * (0.9 + (i % 5) * 0.06), s.scale),
        )
        im.setMatrixAt(i, m4)
      })
      im.instanceMatrix.needsUpdate = true
      im.name = "tree"
      im.receiveShadow = true
      im.castShadow = this.propShadows
      im.computeBoundingSphere()
      const bs = im.boundingSphere!
      this.group.add(im)
      freezeStatic(im)
      this.chunks.push({
        mesh: im,
        hi: geos[variant],
        far,
        total: list.length,
        cx: bs.center.x,
        cz: bs.center.z,
        radius: bs.radius,
      })
    }
  }

  private buildBuildings(spots: BuildingSpot[]) {
    if (!spots.length) return
    const box = new THREE.BoxGeometry(1, 1, 1)
    box.translate(0, 0.5, 0)
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9 })
    const walls = new THREE.InstancedMesh(box, mat, spots.length)
    const houses = spots.filter((s) => s.kind === "house")
    const roofs = new THREE.InstancedMesh(
      gableRoofGeometry(),
      new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }),
      Math.max(1, houses.length),
    )
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const c = new THREE.Color()
    let ri = 0
    spots.forEach((s, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw)
      m4.compose(
        new THREE.Vector3(s.x, 0, s.z),
        q,
        new THREE.Vector3(s.w, s.h, s.d),
      )
      walls.setMatrixAt(i, m4)
      const pal = s.kind === "house" ? WALL_COLORS : INDUSTRIAL_COLORS
      walls.setColorAt(
        i,
        c.setHex(pal[Math.floor(s.tint * pal.length) % pal.length]),
      )
      if (s.kind === "house") {
        const rh = 2.2 + s.tint * 1.2
        m4.compose(
          new THREE.Vector3(s.x, s.h, s.z),
          q,
          new THREE.Vector3(s.w * 1.12, rh, s.d * 1.08),
        )
        roofs.setMatrixAt(ri, m4)
        roofs.setColorAt(
          ri,
          c.setHex(ROOF_COLORS[Math.floor(s.tint * 97) % ROOF_COLORS.length]),
        )
        ri++
      }
    })
    roofs.count = ri
    for (const im of [walls, roofs]) {
      im.instanceMatrix.needsUpdate = true
      if (im.instanceColor) im.instanceColor.needsUpdate = true
      im.castShadow = true
      im.receiveShadow = true
      im.computeBoundingSphere()
      this.group.add(im)
      freezeStatic(im)
    }
  }

  async init(scene: THREE.Scene, _baseUrl: string) {
    scene.add(this.group)
    this.sky.attach(scene)
    this.buildGround()
    this.buildRoads()
    this.buildings = scatterBuildings(this.data, this.lc)
    this.buildBuildings(this.buildings)
    this.buildTrees(scatterTrees(this.data, this.lc))
    this.setVegetation(this.vegetation * 100)
  }

  createPhysicsGround(R: typeof RAPIER, world: RAPIER.World) {
    const body = world.createRigidBody(R.RigidBodyDesc.fixed())
    const col = R.ColliderDesc.cuboid(3000, 5, 3000)
      .setTranslation(0, -4.98, 0)
      .setFriction(1.0)
      .setRestitution(0)
    registerSurface(world, world.createCollider(col, body), (x, z) =>
      this.surfaceAt(x, z),
    )

    if (this.buildings.length) {
      const bb = world.createRigidBody(R.RigidBodyDesc.fixed())
      for (const b of this.buildings) {
        world.createCollider(
          R.ColliderDesc.cuboid(b.w / 2, b.h / 2, b.d / 2)
            .setTranslation(b.x, b.h / 2, b.z)
            .setRotation({
              x: 0,
              y: Math.sin(b.yaw / 2),
              z: 0,
              w: Math.cos(b.yaw / 2),
            })
            .setFriction(0.5)
            .setRestitution(0.05),
          bb,
        )
      }
    }
    return body
  }

  update(_carS: number, carPos: THREE.Vector3, _grassTarget = 1) {
    this.sky.update(carPos)
    const far = this.sky.cullFar * 1.04
    for (const c of this.chunks) {
      const d = Math.hypot(c.cx - carPos.x, c.cz - carPos.z) - c.radius
      c.mesh.visible = d < far && c.mesh.count > 0
      c.mesh.geometry = d >= FAR_LOD_M ? c.far : c.hi
      c.mesh.castShadow = this.propShadows && d < TREE_SHADOW_M
    }
  }
}
