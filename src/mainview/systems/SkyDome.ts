import * as THREE from "three"
import { MeshBasicNodeMaterial } from "three/webgpu"
import { clamp, mix, normalize, positionLocal, smoothstep, uniform } from "three/tsl"

export class SkyDome {
  readonly mesh: THREE.Mesh
  private readonly top = uniform(new THREE.Color())
  private readonly horizon = uniform(new THREE.Color())

  constructor(parent: THREE.Object3D) {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1000, 32, 16),
      (() => {
        const m = new MeshBasicNodeMaterial({
          side: THREE.BackSide,
          depthTest: false,
          depthWrite: false,
          fog: false,
        })
        const t = smoothstep(0, 0.55, clamp(normalize(positionLocal).y, 0, 1))
        m.colorNode = mix(this.horizon, this.top, t)
        return m
      })(),
    )
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1000
    parent.add(this.mesh)
  }

  setColors(top: THREE.Color, horizon: THREE.Color) {
    this.top.value.copy(top)
    this.horizon.value.copy(horizon)
  }

  follow(x: number, z: number) {
    this.mesh.position.set(x, 0, z)
  }
}
