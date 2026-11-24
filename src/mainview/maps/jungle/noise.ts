import { mulberry32 } from "../../systems/rng"

export class Noise2 {
  private readonly perm = new Uint8Array(512)
  private readonly gx = new Float32Array(256)
  private readonly gz = new Float32Array(256)

  constructor(seed: number) {
    const r = mulberry32(seed)
    const p = new Uint8Array(256)
    for (let i = 0; i < 256; i++) p[i] = i
    for (let i = 255; i > 0; i--) {
      const j = (r() * (i + 1)) | 0
      const t = p[i]
      p[i] = p[j]
      p[j] = t
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]
    for (let i = 0; i < 256; i++) {
      const a = r() * Math.PI * 2
      this.gx[i] = Math.cos(a)
      this.gz[i] = Math.sin(a)
    }
  }

  value(x: number, z: number): number {
    const xi = Math.floor(x)
    const zi = Math.floor(z)
    const xf = x - xi
    const zf = z - zi
    const X = xi & 255
    const Z = zi & 255
    const perm = this.perm
    const g = (ix: number, iz: number, dx: number, dz: number) => {
      const h = perm[perm[ix & 255] + (iz & 255)]
      return this.gx[h] * dx + this.gz[h] * dz
    }
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10)
    const v = zf * zf * zf * (zf * (zf * 6 - 15) + 10)
    const a = g(X, Z, xf, zf)
    const b = g(X + 1, Z, xf - 1, zf)
    const c = g(X, Z + 1, xf, zf - 1)
    const d = g(X + 1, Z + 1, xf - 1, zf - 1)
    const n = a + u * (b - a) + v * (c - a) + u * v * (a - b - c + d)
    return n * 1.4142
  }

  fbm(x: number, z: number, octaves: number, lac = 2, gain = 0.5): number {
    let amp = 1
    let sum = 0
    let norm = 0
    let fx = x
    let fz = z
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.value(fx, fz)
      norm += amp
      amp *= gain
      fx = fx * lac + 17.3
      fz = fz * lac - 9.1
    }
    return sum / norm
  }

  ridged(x: number, z: number, octaves: number, lac = 2, gain = 0.5): number {
    let amp = 1
    let sum = 0
    let norm = 0
    let weight = 1
    let fx = x
    let fz = z
    for (let i = 0; i < octaves; i++) {
      let n = 1 - Math.abs(this.value(fx, fz))
      n *= n
      n *= weight
      weight = Math.min(1, Math.max(0, n * 1.6))
      sum += amp * n
      norm += amp
      amp *= gain
      fx = fx * lac + 31.7
      fz = fz * lac + 4.9
    }
    return sum / norm
  }
}

export const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
