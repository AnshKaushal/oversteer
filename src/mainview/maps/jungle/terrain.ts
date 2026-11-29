import { Noise2, clamp, lerp, smoothstep } from "./noise"
import type { TerrainConfig } from "./config"

export interface Feature {
  x: number
  z: number
  amp: number
  rx: number
  rz: number
  rot: number
}

export const CALDER: Feature = {
  x: -420,
  z: -380,
  amp: 340,
  rx: 800,
  rz: 680,
  rot: 0.5,
}

export const FEATURES: readonly Feature[] = [
  CALDER,
  { x: -1050, z: -900, amp: 260, rx: 760, rz: 300, rot: 0.65 },
  { x: 120, z: -820, amp: 200, rx: 480, rz: 300, rot: -0.3 },
  { x: -900, z: 420, amp: 190, rx: 520, rz: 340, rot: 0.2 },
  { x: 1500, z: -1000, amp: 150, rx: 420, rz: 360, rot: 0 },
]

export const ISLAND_CENTER = { x: 0, z: 0 }
export const PLATEAU = { x: 1000, z: 260, r: 560, h: 150 }
export const LAKE = { x: 1090, z: 330, r: 150, level: 140, depth: 5.5 }

const BAY_ANGLE = -0.95
const PENINSULA_ANGLE = 0.78

function angDiff(a: number, b: number): number {
  let d = a - b
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

export class TerrainGen {
  readonly n1: Noise2
  readonly n2: Noise2
  readonly n3: Noise2

  constructor(seed: number) {
    this.n1 = new Noise2(seed)
    this.n2 = new Noise2(seed ^ 0x9e3779b9)
    this.n3 = new Noise2(seed ^ 0x51ed270b)
  }

  coast(x: number, z: number): number {
    const dx = x - ISLAND_CENTER.x
    const dz = z - ISLAND_CENTER.z
    const c = Math.cos(0.62)
    const s = Math.sin(0.62)
    const u = dx * c + dz * s
    const v = -dx * s + dz * c
    const r = Math.hypot(u / 1.22, v / 0.96)
    const th = Math.atan2(dz, dx)
    let R =
      1560 +
      190 * Math.cos(2 * th + 0.6) +
      130 * Math.cos(3 * th + 2.1) +
      85 * Math.cos(5 * th + 0.3) +
      42 * Math.cos(8 * th + 1.0)
    const dp = angDiff(th, PENINSULA_ANGLE)
    R += 780 * Math.exp(-((dp / 0.26) ** 2))
    const db = angDiff(th, BAY_ANGLE)
    R -= 620 * Math.exp(-((db / 0.24) ** 2))
    const wob =
      this.n1.fbm(x / 420 + 11, z / 420 - 3, 3) * 120 +
      this.n2.fbm(x / 110, z / 110, 3) * 20
    let f = R - r * 1.0 + wob
    const ix = x - 2250
    const iz = z + 1750
    const islet = 170 + this.n3.fbm(x / 90, z / 90, 2) * 40 - Math.hypot(ix, iz)
    const ix2 = x + 2300
    const iz2 = z - 1450
    const islet2 =
      120 + this.n3.fbm(x / 80 + 9, z / 80, 2) * 30 - Math.hypot(ix2, iz2)
    if (islet > f) f = islet
    if (islet2 > f) f = islet2
    return f
  }

  cliffiness(x: number, z: number): number {
    const t = this.n2.fbm(x / 900 + 4.2, z / 900 + 1.7, 3)
    const th = Math.atan2(z, x)
    const north = Math.exp(-((angDiff(th, -2.3) / 0.55) ** 2))
    const east = Math.exp(-((angDiff(th, 0.1) / 0.35) ** 2))
    return smoothstep(0.12, 0.5, t * 0.9 + north * 0.55 + east * 0.35)
  }

  private feature(f: Feature, x: number, z: number): number {
    const dx = x - f.x
    const dz = z - f.z
    const c = Math.cos(f.rot)
    const s = Math.sin(f.rot)
    const u = (dx * c + dz * s) / f.rx
    const v = (-dx * s + dz * c) / f.rz
    const d2 = u * u + v * v
    return f.amp * Math.exp(-d2 * 1.15)
  }

  height(x: number, z: number): number {
    const f = this.coast(x, z)
    if (f < -40) {
      const d = -f
      return -Math.min(58, d * 0.12 + d * d * 0.00016)
    }
    const cliff = this.cliffiness(x, z)
    let h: number
    if (f < 0) {
      const d = -f
      h = -Math.min(58, d * 0.12 + d * d * 0.00016)
    } else {
      const W = lerp(280, 46, cliff)
      const H0 = lerp(5.2, 62, cliff)
      const t = clamp(f / W, 0, 1)
      h = H0 * (t * t * (3 - 2 * t))
      const beach = 1 - smoothstep(0, 55, f)
      h = lerp(h, Math.min(h, 1.9 + f * 0.016), beach * (1 - cliff))
    }
    const inland = smoothstep(30, 560, f)
    const region = clamp(
      0.5 + this.n1.fbm(x / 1500 + 7, z / 1500 - 5, 2) * 1.4,
      0.15,
      1,
    )
    let mount = 0
    for (const ft of FEATURES) mount += this.feature(ft, x, z)
    const warpX = x + this.n2.fbm(x / 500, z / 500, 3) * 260
    const warpZ = z + this.n2.fbm(x / 500 + 40, z / 500, 3) * 260
    const ridge = this.n1.ridged(warpX / 820, warpZ / 820, 4) * 105 * region
    const rolling = this.n3.fbm(x / 560 + 3, z / 560 + 8, 3) * 24
    mount += (ridge + rolling) * inland
    const pd = Math.hypot(x - PLATEAU.x, z - PLATEAU.z)
    const plateauW = 1 - smoothstep(PLATEAU.r * 0.55, PLATEAU.r, pd)
    const meadow = PLATEAU.h + this.n3.fbm(x / 380, z / 380, 3) * 5
    const base = h + mount * inland
    const out = lerp(base, meadow, plateauW * smoothstep(60, 300, f))
    const detail =
      this.n2.fbm(x / 120 + 21, z / 120 - 4, 3) * 2.4 * (0.35 + inland)
    return out + detail * smoothstep(-10, 25, f)
  }
}

export class Heightmap {
  readonly stride: number
  readonly half: number
  readonly data: Float32Array

  constructor(
    readonly cfg: TerrainConfig,
    data?: Float32Array,
  ) {
    this.stride = cfg.cells + 1
    this.half = (cfg.cells * cfg.cellM) / 2
    this.data = data ?? new Float32Array(this.stride * this.stride)
  }

  worldX(i: number) {
    return i * this.cfg.cellM - this.half
  }
  worldZ(j: number) {
    return j * this.cfg.cellM - this.half
  }

  at(i: number, j: number): number {
    const s = this.stride
    i = i < 0 ? 0 : i >= s ? s - 1 : i
    j = j < 0 ? 0 : j >= s ? s - 1 : j
    return this.data[j * s + i]
  }

  sample(x: number, z: number): number {
    const c = this.cfg.cellM
    const gx = (x + this.half) / c
    const gz = (z + this.half) / c
    const max = this.stride - 1
    const fx = clamp(gx, 0, max - 1e-4)
    const fz = clamp(gz, 0, max - 1e-4)
    const i = Math.floor(fx)
    const j = Math.floor(fz)
    const tx = fx - i
    const tz = fz - j
    const s = this.stride
    const d = this.data
    const a = d[j * s + i]
    const b = d[j * s + i + 1]
    const cc = d[(j + 1) * s + i]
    const e = d[(j + 1) * s + i + 1]
    return a + (b - a) * tx + (cc - a) * tz + (a - b - cc + e) * tx * tz
  }

  normal(x: number, z: number, out: { x: number; y: number; z: number }) {
    const e = this.cfg.cellM
    const hx = this.sample(x + e, z) - this.sample(x - e, z)
    const hz = this.sample(x, z + e) - this.sample(x, z - e)
    const inv = 1 / Math.hypot(hx, 2 * e, hz)
    out.x = -hx * inv
    out.y = 2 * e * inv
    out.z = -hz * inv
    return out
  }

  slope(x: number, z: number): number {
    const e = this.cfg.cellM
    const hx = this.sample(x + e, z) - this.sample(x - e, z)
    const hz = this.sample(x, z + e) - this.sample(x, z - e)
    return Math.hypot(hx, hz) / (2 * e)
  }
}

export function generateBase(gen: TerrainGen, cfg: TerrainConfig): Heightmap {
  const hm = new Heightmap(cfg)
  const s = hm.stride
  for (let j = 0; j < s; j++) {
    const z = hm.worldZ(j)
    for (let i = 0; i < s; i++) {
      hm.data[j * s + i] = gen.height(hm.worldX(i), z)
    }
  }
  return hm
}

export function thermalErode(
  hm: Heightmap,
  passes: number,
  cliff: (x: number, z: number) => number,
) {
  const s = hm.stride
  const cell = hm.cfg.cellM
  const d = hm.data
  const delta = new Float32Array(d.length)
  const cl = new Float32Array(d.length)
  for (let j = 0; j < s; j += 1)
    for (let i = 0; i < s; i += 1)
      cl[j * s + i] = cliff(hm.worldX(i), hm.worldZ(j))
  for (let p = 0; p < passes; p++) {
    delta.fill(0)
    for (let j = 1; j < s - 1; j++) {
      for (let i = 1; i < s - 1; i++) {
        const k = j * s + i
        const talus = (0.62 + cl[k] * 1.1) * cell
        const h = d[k]
        const nb = [k - 1, k + 1, k - s, k + s]
        for (let q = 0; q < 4; q++) {
          const diff = h - d[nb[q]]
          if (diff > talus) {
            const m = (diff - talus) * 0.25
            delta[k] -= m
            delta[nb[q]] += m
          }
        }
      }
    }
    for (let k = 0; k < d.length; k++) d[k] += delta[k]
  }
}

export function smoothGrid(hm: Heightmap, passes: number, minH = -Infinity) {
  const s = hm.stride
  const d = hm.data
  const tmp = new Float32Array(d.length)
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < s; j++) {
      for (let i = 0; i < s; i++) {
        const k = j * s + i
        if (d[k] < minH) {
          tmp[k] = d[k]
          continue
        }
        const l = d[j * s + Math.max(0, i - 1)]
        const r = d[j * s + Math.min(s - 1, i + 1)]
        const u = d[Math.max(0, j - 1) * s + i]
        const w = d[Math.min(s - 1, j + 1) * s + i]
        tmp[k] = d[k] * 0.5 + (l + r + u + w) * 0.125
      }
    }
    d.set(tmp)
  }
}
