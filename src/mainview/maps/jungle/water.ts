import * as THREE from "three"
import type { IslandData } from "./generate"
import { LAKE } from "./terrain"

function waterTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas")
  c.width = c.height = 256
  const g = c.getContext("2d")!
  g.fillStyle = "#808080"
  g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 1400; i++) {
    const x = Math.random() * 256
    const y = Math.random() * 256
    const r = 2 + Math.random() * 7
    const a = Math.random() * 0.12
    g.fillStyle =
      Math.random() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`
    g.beginPath()
    g.ellipse(x, y, r * 1.8, r * 0.6, Math.random() * Math.PI, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 4
  return t
}

export class Water {
  readonly group = new THREE.Group()
  private readonly sea: THREE.Mesh
  private readonly tex: THREE.CanvasTexture
  readonly material: THREE.MeshStandardMaterial
  private t = 0

  constructor(data: IslandData) {
    this.tex = waterTexture()
    this.tex.repeat.set(60, 60)
    this.material = new THREE.MeshStandardMaterial({
      color: 0x1f7f95,
      roughness: 0.16,
      metalness: 0.15,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      bumpMap: this.tex,
      bumpScale: 0.35,
    })
    this.sea = new THREE.Mesh(
      new THREE.PlaneGeometry(14000, 14000, 1, 1),
      this.material,
    )
    this.sea.rotation.x = -Math.PI / 2
    this.sea.position.y = data.cfg.terrain.seaLevel - 0.12
    this.sea.renderOrder = 2
    this.group.add(this.sea)

    const lake = new THREE.Mesh(
      new THREE.CircleGeometry(LAKE.r + 3, 48),
      this.material,
    )
    lake.rotation.x = -Math.PI / 2
    lake.position.set(LAKE.x, LAKE.level - 0.2, LAKE.z)
    lake.renderOrder = 2
    this.group.add(lake)

    const r = data.hydro.river
    const pos: number[] = []
    const uv: number[] = []
    const idx: number[] = []
    let s = 0
    for (let i = 0; i < r.n; i++) {
      const a = Math.max(0, i - 1)
      const b = Math.min(r.n - 1, i + 1)
      const dx = r.x[b] - r.x[a]
      const dz = r.z[b] - r.z[a]
      const l = Math.hypot(dx, dz) || 1
      const nx = -dz / l
      const nz = dx / l
      if (i > 0) s += Math.hypot(r.x[i] - r.x[i - 1], r.z[i] - r.z[i - 1])
      const w = r.halfW[i] * 1.05
      const y = r.level[i] - 0.15
      pos.push(
        r.x[i] + nx * w,
        y,
        r.z[i] + nz * w,
        r.x[i] - nx * w,
        y,
        r.z[i] - nz * w,
      )
      uv.push(0, s / 16, 1, s / 16)
    }
    for (let i = 0; i + 1 < r.n; i++) {
      const a = i * 2
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    g.computeVertexNormals()
    const flip = g.getAttribute("normal").getY(0) < 0
    if (flip) {
      const ia = g.getIndex()!.array as unknown as number[]
      for (let i = 0; i < ia.length; i += 3) {
        const t = ia[i + 1]
        ia[i + 1] = ia[i + 2]
        ia[i + 2] = t
      }
      g.computeVertexNormals()
    }
    const riverMat = this.material.clone()
    riverMat.bumpMap = this.tex.clone()
    riverMat.bumpMap.repeat.set(1, 1)
    riverMat.bumpMap.needsUpdate = true
    riverMat.side = THREE.DoubleSide
    const riverMesh = new THREE.Mesh(g, riverMat)
    riverMesh.renderOrder = 2
    this.group.add(riverMesh)
    this.river = riverMat
  }

  private river: THREE.MeshStandardMaterial

  update(px: number, pz: number, dt: number) {
    this.t += dt
    const step = 14000 / 60
    this.sea.position.x = Math.round(px / step) * step
    this.sea.position.z = Math.round(pz / step) * step
    const tex = this.material.bumpMap!
    tex.offset.set(this.t * 0.004, this.t * 0.0026)
    const rt = this.river.bumpMap!
    rt.offset.y = -this.t * 0.5
  }

  setColor(hex: number) {
    this.material.color.setHex(hex)
    this.river.color.setHex(hex)
  }

  dispose() {
    this.material.dispose()
    this.river.dispose()
    this.tex.dispose()
  }
}
