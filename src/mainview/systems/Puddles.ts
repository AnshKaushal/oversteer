import {
  cos,
  exp,
  materialReference,
  mix,
  normalView,
  positionViewDirection,
  positionWorld,
  reflector,
  sin,
  smoothstep,
  step,
  uniform,
  vec2,
} from "three/tsl"
import { NO_MIRROR_LAYER } from "./gpuPost"
import { MirrorLook } from "./mirrorLook"
import * as THREE from "three"

const CELL = 12
const REACH = 7
const MAX = (REACH * 2 + 1) ** 2
const DRY_SECONDS = 75
const DRY_METRES = 1200
const WET_RATE = 0.14
const MAX_CHANCE = 0.52

const ROAD_Y = 0.018
const GRASS_Y = 0.012
const EDGE_Y = 0.028
const MIRROR_Y = 0
// The mirror draws the scene a second time, so only do it for real puddles.
const MIRROR_MIN_WET = 0.15

export type PuddleSurface = "road" | "edge" | "grass" | null

export type PuddleSurfaceFn = (x: number, z: number, r: number) => PuddleSurface

function hash(a: number, b: number, salt: number): number {
  let h =
    (Math.imul(a, 374761393) +
      Math.imul(b, 668265263) +
      Math.imul(salt, 2147483647)) |
    0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function makeSoftDisc(): THREE.DataTexture {
  const size = 128
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size) * 2 - 1
      const dy = ((y + 0.5) / size) * 2 - 1
      const ang = Math.atan2(dy, dx)
      const rim =
        0.8 +
        0.1 * Math.sin(ang * 3 + 1.3) +
        0.06 * Math.sin(ang * 5 + 0.4) +
        0.04 * Math.sin(ang * 9)
      const d = Math.hypot(dx, dy) / rim
      const v = Math.round(Math.max(0, Math.min(1, (1 - d) / 0.22)) * 255)
      const i = (y * size + x) * 4
      data[i] = v
      data[i + 1] = v
      data[i + 2] = v
      data[i + 3] = 255
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  t.colorSpace = THREE.NoColorSpace
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

interface Spot {
  x: number
  z: number
  r: number
  stretch: number
  yaw: number
  y: number
  road: boolean
  rank: number
}

type N = any
const hash21 = (p: N): N => sin(p.dot(vec2(127.1, 311.7))).mul(43758.5453).fract()

const safeDir = (d: N, len: N): N => d.div(len.max(0.0001))

function rainRipples(p: N, t: N, amount: N): N {
  const ring = (scale: number, shift: number): N => {
    const q = p.mul(scale).add(shift)
    const id = q.floor()
    const r = hash21(id)
    const off = vec2(hash21(id.add(3.1)), hash21(id.add(7.7))).sub(0.5)
    const phase = t.mul(r.mul(0.6).add(0.7)).add(r.mul(9)).fract()
    const d = q.fract().sub(0.5).sub(off.mul(0.5))
    const len = d.length()
    const edge = len.sub(phase.mul(0.45))
    const w = exp(edge.mul(22).pow2().negate())
      .mul(phase.oneMinus())
      .mul(step(r, amount))
    return safeDir(d, len).mul(w).mul(sin(edge.mul(60)))
  }
  return ring(1.7, 0).add(ring(2.9, 17))
}

function carWake(p: N, t: N, car: N): N {
  const d = p.sub(car.xy)
  const len = d.length()
  const reach = car.z.mul(0.25).add(3)
  const env = smoothstep(0.3, reach, len)
    .oneMinus()
    .mul(car.z.mul(0.15).clamp(0, 1))
  const wave = sin(len.mul(7).sub(t.mul(14))).add(
    sin(len.mul(13).sub(t.mul(22))).mul(0.5),
  )
  return safeDir(d, len).mul(wave).mul(env)
}

function valueNoise(p: N): N {
  const i = p.floor()
  const f0 = p.fract()
  const f = f0.mul(f0).mul(f0.mul(-2).add(3))
  return mix(
    mix(hash21(i), hash21(i.add(vec2(1, 0))), f.x),
    mix(hash21(i.add(vec2(0, 1))), hash21(i.add(vec2(1, 1))), f.x),
    f.y,
  )
}

function wetPatch(p: N, wet: N): N {
  const n = valueNoise(p.mul(vec2(0.22, 0.07)))
    .mul(0.55)
    .add(valueNoise(p.mul(vec2(0.7, 0.28)).add(9)).mul(0.3))
    .add(valueNoise(p.mul(vec2(2.1, 1.1)).add(21)).mul(0.15))
  const t = wet.mul(-0.55).add(1)
  return smoothstep(t, t.add(0.16), n)
}

export class Puddles {
  private readonly mesh: THREE.InstancedMesh
  private readonly mat: THREE.MeshStandardMaterial
  private readonly alpha = makeSoftDisc()
  private spots: Spot[] = []
  private cellX = Number.NaN
  private cellZ = Number.NaN
  private dirty = true
  private wet = 0
  private target = 0
  private shown = -1
  private haveRain = false
  private baseGlow = 0.45
  private readonly lastPos = new THREE.Vector3()
  private haveLastPos = false
  private lastClock = 0
  private readonly m = new THREE.Matrix4()
  private readonly q = new THREE.Quaternion()
  private readonly pos = new THREE.Vector3()
  private readonly scl = new THREE.Vector3()
  private readonly up = new THREE.Vector3(0, 1, 0)
  private readonly col = new THREE.Color()
  private readonly reflTarget = new THREE.Object3D()
  private mirror: any = null
  private readonly look = new MirrorLook()
  private mirrorMat: THREE.MeshStandardMaterial | null = null
  private readonly u = {
    time: uniform(0) as any,
    rain: uniform(0) as any,
    roadWet: uniform(0) as any,
    /** car x, car z, speed */
    car: uniform(new THREE.Vector3()) as any,
  }
  private clock = 0
  private carSpeed = 0

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly surfaceAt: PuddleSurfaceFn,
  ) {
    const geo = new THREE.PlaneGeometry(2, 2)
    geo.rotateX(-Math.PI / 2)
    this.mat = new THREE.MeshStandardMaterial({
      color: 0x10161b,
      roughness: 0.04,
      metalness: 0,
      emissive: 0x555e66,
      emissiveIntensity: this.baseGlow,
      transparent: true,
      opacity: 0.88,
      alphaMap: this.alpha,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    this.reflTarget.position.y = MIRROR_Y
    this.reflTarget.rotation.x = -Math.PI / 2
    parent.add(this.reflTarget)
    this.mesh = new THREE.InstancedMesh(geo, this.mat, MAX)
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX * 3),
      3,
    )
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.layers.set(NO_MIRROR_LAYER)
    this.mesh.renderOrder = 2
    this.mesh.receiveShadow = false
    this.mesh.visible = false
    parent.add(this.mesh)
  }

  /** Wet patches on the asphalt: smoother there, so the sky shows in them. */
  applyRoadWetness(mat: THREE.MeshStandardMaterial) {
    const patch = wetPatch(positionWorld.xz, this.u.roadWet)
    ;(mat as any).roughnessNode = mix(
      materialReference("roughness", "float") as any,
      0.1,
      patch.mul(this.u.roadWet),
    )
    mat.needsUpdate = true
  }

  /**
   * The mirror's camera and target, or null while there is nothing to reflect.
   * `quality` 1..100 picks its resolution, 0 turns it off.
   */
  mirrorContext(
    camera: THREE.Camera,
    quality: number,
    internalScale: number,
    evenIfDry = false,
  ) {
    const wet = Math.max(this.wet, this.target) >= MIRROR_MIN_WET
    if (quality <= 0 || !(wet || evenIfDry)) return null
    if (!this.mirror) {
      this.mirror = reflector({ target: this.reflTarget, bounces: false })
      const node = this.mirror.reflector
      const draw = node.updateBefore.bind(node)
      node.updateBefore = (frame: any) => {
        const r = frame.renderer
        const previous = r.getRenderObjectFunction()
        r.setRenderObjectFunction(this.look.wrap(r.renderObject.bind(r), true))
        // The main pass has just updated every position.
        const autoUpdate = frame.scene.matrixWorldAutoUpdate
        frame.scene.matrixWorldAutoUpdate = false
        try {
          return draw(frame)
        } finally {
          frame.scene.matrixWorldAutoUpdate = autoUpdate
          r.setRenderObjectFunction(previous)
        }
      }
      this.mirrorMat = this.mat.clone()
      this.mirrorMat.emissive = this.mat.emissive
      ;(this.mirrorMat as any).emissiveNode = this.mirrorEmissive()
    }
    const node = this.mirror.reflector
    node.resolutionScale =
      (0.2 + (0.5 * Math.min(100, quality)) / 100) * internalScale
    const vc = node.getVirtualCamera(camera)
    vc.layers.set(0)
    return { camera: vc, target: node.getRenderTarget(vc), look: this.look }
  }

  /** Stand-in for compiling the mirrored puddle before it is shown. */
  mirrorProbe(): THREE.Object3D {
    const probe = this.mesh.clone()
    probe.material = this.mirrorMat ?? this.mat
    probe.visible = true
    return probe
  }

  showMirror(on: boolean) {
    this.mesh.material = on && this.mirrorMat ? this.mirrorMat : this.mat
  }

  private mirrorEmissive(): any {
    const { time, rain, car } = this.u
    const xz = positionWorld.xz as any
    const drift = vec2(
      sin(xz.x.mul(3).add(time.mul(1.3))),
      cos(xz.y.mul(3.3).sub(time.mul(1.1))),
    ).mul(rain.mul(0.04))
    const dist = rainRipples(xz, time, rain)
      .mul(0.9)
      .add(carWake(xz, time, car).mul(1.4))
      .add(drift)
      .toVar()
    const disturb = dist.length().mul(2).clamp(0, 1)
    this.mirror.uvNode = this.mirror.uvNode.add(dist.mul(0.035))
    const base = (materialReference("emissive", "color") as any).mul(
      materialReference("emissiveIntensity", "float"),
    )
    const ndv = positionViewDirection.dot(normalView).abs().clamp(0, 1)
    const fres = ndv
      .oneMinus()
      .pow(3)
      .mul(0.45)
      .add(0.55)
      .mul(disturb.mul(0.45).oneMinus())
    const refl = this.mirror.rgb as any
    const soft = mix(refl, refl.mul(0.6).add(base.mul(0.4)), disturb.mul(0.3))
    return mix(base.mul(0.3), soft, fres)
  }

  get wetness(): number {
    return this.wet
  }

  setSky(fogColor: number) {
    this.mat.emissive.setHex(fogColor).multiplyScalar(1.6)
  }

  setRain(rain: number) {
    this.target = rain
    if (!this.haveRain) {
      this.haveRain = true
      this.wet = rain
    }
  }

  setFlash(f: number) {
    this.mat.emissiveIntensity = this.baseGlow + f * 2.2
    if (this.mirrorMat)
      this.mirrorMat.emissiveIntensity = this.mat.emissiveIntensity
  }

  update(carPos: THREE.Vector3, dt?: number) {
    if (dt === undefined) {
      const now = performance.now() / 1000
      dt = this.lastClock ? Math.min(0.25, now - this.lastClock) : 0
      this.lastClock = now
    }
    let dist = 0
    if (this.haveLastPos) dist = this.lastPos.distanceTo(carPos)
    this.lastPos.copy(carPos)
    this.haveLastPos = true
    if (dist > 60) dist = 0
    this.clock += dt
    const spd = dt > 0 ? dist / dt : 0
    this.carSpeed += (spd - this.carSpeed) * Math.min(1, dt * 6)
    this.u.time.value = this.clock
    this.u.rain.value = Math.min(1, this.target * this.wet * 1.5)
    this.u.roadWet.value = Math.min(1, this.wet * 1.4)
    this.u.car.value.set(carPos.x, carPos.z, this.carSpeed)

    if (this.wet < this.target)
      this.wet = Math.min(this.target, this.wet + WET_RATE * dt)
    else if (this.wet > this.target) {
      const drain = Math.max(dt / DRY_SECONDS, dist / DRY_METRES)
      this.wet = Math.max(this.target, this.wet - drain)
    }

    if (this.wet <= 0) {
      this.mesh.visible = false
      this.shown = 0
      return
    }
    this.mesh.visible = true

    const cx = Math.floor(carPos.x / CELL)
    const cz = Math.floor(carPos.z / CELL)
    const moved = cx !== this.cellX || cz !== this.cellZ
    if (moved || this.dirty) {
      this.cellX = cx
      this.cellZ = cz
      this.dirty = false
      this.rebuild(cx, cz)
    } else if (this.wet === this.shown) return
    this.place()
  }

  private rebuild(cx: number, cz: number) {
    const spots: Spot[] = []
    for (let i = cx - REACH; i <= cx + REACH; i++) {
      for (let j = cz - REACH; j <= cz + REACH; j++) {
        const rank = hash(i, j, 1)
        if (rank > MAX_CHANCE) continue
        const r = 0.9 + hash(i, j, 2) * 2.4
        const x = (i + 0.15 + hash(i, j, 3) * 0.7) * CELL
        const z = (j + 0.15 + hash(i, j, 4) * 0.7) * CELL
        const stretch = 1 + hash(i, j, 5) * 0.9
        let surf = this.surfaceAt(x, z, r * 1.25 * 1.3)
        if (
          surf === "grass" &&
          this.surfaceAt(x, z, r * stretch * 1.3) !== "grass"
        )
          surf = null
        if (!surf) continue
        const edge = surf === "edge"
        const road = surf === "road" || edge
        spots.push({
          x,
          z,
          r,
          stretch: road ? stretch * 1.5 : stretch,
          yaw: road ? (hash(i, j, 6) - 0.5) * 0.5 : hash(i, j, 6) * Math.PI,
          y: edge ? EDGE_Y : road ? ROAD_Y : GRASS_Y,
          road,
          rank,
        })
      }
    }
    this.spots = spots
  }

  coverageAt(x: number, z: number): number {
    if (this.wet <= 0 || !this.mesh.visible) return 0
    const w = this.wet
    const chance = MAX_CHANCE * Math.sqrt(w)
    const grow = 0.85 + 0.45 * w
    for (const sp of this.spots) {
      const dx = x - sp.x
      if (dx > 12 || dx < -12) continue
      const dz = z - sp.z
      const k = Math.max(0, Math.min(1, (chance - sp.rank) / 0.05))
      if (k <= 0) continue
      const r = sp.r * grow * (0.35 + 0.65 * k)
      const c = Math.cos(sp.yaw)
      const s = Math.sin(sp.yaw)
      const lx = c * dx - s * dz
      const lz = s * dx + c * dz
      const ex = r * 0.85
      const ez = r * sp.stretch * 0.85
      if ((lx * lx) / (ex * ex) + (lz * lz) / (ez * ez) < 1) return 1
    }
    return 0
  }

  private place() {
    const w = this.wet
    this.shown = w
    const chance = MAX_CHANCE * Math.sqrt(w)
    const grow = 0.85 + 0.45 * w
    let n = 0
    for (const sp of this.spots) {
      const k = Math.max(0, Math.min(1, (chance - sp.rank) / 0.05))
      if (k <= 0) continue
      const r = sp.r * grow * (0.35 + 0.65 * k)
      this.q.setFromAxisAngle(this.up, sp.yaw)
      this.pos.set(sp.x, sp.y, sp.z)
      this.scl.set(r, 1, r * sp.stretch)
      this.m.compose(this.pos, this.q, this.scl)
      this.mesh.setMatrixAt(n, this.m)
      this.col.setHex(sp.road ? 0x10161b : 0x3a3a2c)
      this.mesh.setColorAt(n, this.col)
      n++
      if (n >= MAX) break
    }
    this.mesh.count = n
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  dispose() {
    this.parent.remove(this.mesh)
    this.mesh.geometry.dispose()
    this.mat.dispose()
    this.alpha.dispose()
    this.mirrorMat?.dispose()
    this.look.dispose()
    this.mirror?.reflector.dispose()
    this.reflTarget.removeFromParent()
  }
}
