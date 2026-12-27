import { Sprite, SpriteNodeMaterial } from "three/webgpu"
import {
  uniform,
  instancedBufferAttribute,
  instancedDynamicBufferAttribute,
  texture,
  vec4,
} from "three/tsl"
import { fadeWithFog } from "./fogFade"
import * as THREE from "three"

const BEZEL = 0x2b2e33
const UNLIT = 0.28

export interface LampSetOptions {
  pos: Float32Array
  col: Float32Array
  radius: (i: number) => number
  stem: (i: number) => boolean
  flat?: (i: number) => boolean
  glow: THREE.Texture
  haloScale: number
}

export class LampSet {
  readonly group = new THREE.Group()
  readonly fadeMats: THREE.Material[] = []
  readonly geoms: THREE.BufferGeometry[] = []
  private readonly count: number
  private readonly base: Float32Array
  private readonly level: Float32Array
  private readonly lens: THREE.InstancedMesh
  private readonly lensColor = new THREE.Color()
  private readonly halo: Sprite
  private readonly haloMat: SpriteNodeMaterial
  private readonly haloColors: THREE.InstancedBufferAttribute
  private readonly pool: THREE.InstancedMesh | null
  private readonly poolMat: THREE.MeshBasicMaterial | null
  private readonly poolIdx: number[] = []

  constructor(o: LampSetOptions) {
    const n = (this.count = o.pos.length / 3)
    this.base = o.col.slice()
    this.level = new Float32Array(n).fill(1)
    const flat = o.flat ?? (() => false)
    const pos = o.pos.slice()
    for (let i = 0; i < n; i++) if (flat(i)) pos[i * 3 + 1] = 0.03

    const bezelGeo = new THREE.CylinderGeometry(1.0, 1.25, 0.5, 16)
    const lensGeo = new THREE.SphereGeometry(
      1,
      16,
      8,
      0,
      Math.PI * 2,
      0,
      Math.PI / 2,
    )
    lensGeo.scale(1, 0.7, 1)
    const stemGeo = new THREE.CylinderGeometry(1, 1, 1, 6)
    this.geoms.push(bezelGeo, lensGeo, stemGeo)

    const bezelMat = new THREE.MeshStandardMaterial({
      color: BEZEL,
      roughness: 0.55,
      metalness: 0.5,
      transparent: true,
    })
    const lensMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      transparent: true,
    })
    this.fadeMats.push(bezelMat, lensMat)

    const stems: number[] = []
    for (let i = 0; i < n; i++) if (o.stem(i)) stems.push(i)

    const bezel = new THREE.InstancedMesh(bezelGeo, bezelMat, n)
    this.lens = new THREE.InstancedMesh(lensGeo, lensMat, n)
    const stem = new THREE.InstancedMesh(
      stemGeo,
      bezelMat,
      Math.max(1, stems.length),
    )
    stem.count = stems.length

    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    const p = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      const r = o.radius(i)
      const x = pos[i * 3]
      const y = pos[i * 3 + 1]
      const z = pos[i * 3 + 2]
      p.set(x, y, z)
      if (flat(i)) {
        s.set(r * 1.05, 0.02, r * 1.05)
        bezel.setMatrixAt(i, m.compose(p, q, s))
        p.set(x, y + 0.008, z)
        s.set(r * 0.9, 0.06, r * 0.9)
      } else {
        s.set(r, r * 0.5, r)
        bezel.setMatrixAt(i, m.compose(p, q, s))
        p.set(x, y + r * 0.12, z)
        s.set(r * 0.88, r * 0.88, r * 0.88)
      }
      this.lens.setMatrixAt(i, m.compose(p, q, s))
    }
    stems.forEach((i, k) => {
      const r = o.radius(i)
      const y = pos[i * 3 + 1] - r * 0.25
      p.set(pos[i * 3], y / 2, pos[i * 3 + 2])
      s.set(0.05, y, 0.05)
      stem.setMatrixAt(k, m.compose(p, q, s))
    })
    for (const im of [bezel, this.lens, stem]) {
      im.frustumCulled = false
      this.group.add(im)
    }
    const hpos = pos.slice()
    for (let i = 0; i < n; i++)
      hpos[i * 3 + 1] = Math.max(hpos[i * 3 + 1], o.radius(i) * 0.7 + 0.05)
    const hg = new THREE.BufferGeometry()
    hg.setAttribute("position", new THREE.InstancedBufferAttribute(hpos, 3))
    this.haloColors = new THREE.InstancedBufferAttribute(o.col.slice(), 3)
    hg.setAttribute("color", this.haloColors)
    this.geoms.push(hg)
    let rs = 0
    for (let i = 0; i < n; i++) rs += o.radius(i)
    // WebGPU draws every Points primitive 1 px wide, so halos are sprites.
    this.haloMat = new SpriteNodeMaterial({
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    const px = Math.max(0.5, (rs / Math.max(1, n)) * o.haloScale)
    this.haloMat.positionNode = instancedBufferAttribute(
      hg.getAttribute("position") as THREE.BufferAttribute,
    ) as any
    // Points sizes are relative to the view height, sprites are world-sized.
    // A uniform, not a constant: a number baked into the shader would compile a
    // new one for every airport.
    this.haloMat.scaleNode = uniform(px * 0.675) as any
    this.haloMat.colorNode = (texture(o.glow) as any).mul(
      vec4(instancedDynamicBufferAttribute(this.haloColors) as any, 1),
    )
    fadeWithFog(this.haloMat)
    this.halo = new Sprite(this.haloMat)
    this.halo.count = n
    this.halo.frustumCulled = false
    this.halo.visible = false
    this.group.add(this.halo)

    for (let i = 0; i < n; i++) if (flat(i)) this.poolIdx.push(i)
    if (this.poolIdx.length) {
      const poolGeo = new THREE.PlaneGeometry(1, 1)
      poolGeo.rotateX(-Math.PI / 2)
      this.geoms.push(poolGeo)
      this.poolMat = fadeWithFog(
        new THREE.MeshBasicMaterial({
          map: o.glow,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      )
      this.fadeMats.push(this.poolMat)
      this.pool = new THREE.InstancedMesh(
        poolGeo,
        this.poolMat,
        this.poolIdx.length,
      )
      this.poolIdx.forEach((i, k) => {
        const r = o.radius(i) * 7
        p.set(pos[i * 3], 0.045, pos[i * 3 + 2])
        s.set(r, 1, r)
        this.pool!.setMatrixAt(k, m.compose(p, q, s))
      })
      this.pool.frustumCulled = false
      this.pool.visible = false
      this.group.add(this.pool)
    } else {
      this.pool = null
      this.poolMat = null
    }
    this.paint(false)
  }

  setLevel(i: number, k: number) {
    this.level[i] = k
  }

  update(lit: boolean, alpha: number) {
    this.haloMat.opacity = 0.8 * alpha
    this.halo.visible = lit
    if (this.pool && this.poolMat) {
      this.poolMat.opacity = 0.6 * alpha
      this.pool.visible = lit
    }
    this.paint(lit)
  }

  private paint(lit: boolean) {
    const hc = this.haloColors.array as Float32Array
    for (let i = 0; i < this.count; i++) {
      const k = lit ? this.level[i] : 0
      const v = UNLIT + (1 - UNLIT) * k
      this.lensColor.setRGB(
        this.base[i * 3] * v,
        this.base[i * 3 + 1] * v,
        this.base[i * 3 + 2] * v,
      )
      this.lens.setColorAt(i, this.lensColor)
      for (let j = 0; j < 3; j++) hc[i * 3 + j] = this.base[i * 3 + j] * k
    }
    if (this.pool) {
      const c = this.lensColor
      this.poolIdx.forEach((i, k) => {
        const lv = lit ? this.level[i] : 0
        c.setRGB(
          this.base[i * 3] * lv * 0.8,
          this.base[i * 3 + 1] * lv * 0.8,
          this.base[i * 3 + 2] * lv * 0.8,
        )
        this.pool!.setColorAt(k, c)
      })
      if (this.pool.instanceColor) this.pool.instanceColor.needsUpdate = true
    }
    if (this.lens.instanceColor) this.lens.instanceColor.needsUpdate = true
    this.haloColors.needsUpdate = true
  }

  dispose() {
    this.group.removeFromParent()
    this.haloMat.dispose()
    this.lens.dispose()
    this.pool?.dispose()
    for (const g of this.geoms) g.dispose()
    for (const m of this.fadeMats) m.dispose()
  }
}
