import type { JungleConfig } from "./config"
import {
  Heightmap,
  LAKE,
  TerrainGen,
  generateBase,
  smoothGrid,
  thermalErode,
} from "./terrain"
import {
  buildRiver,
  carveLake,
  carveRiver,
  makeHydrology,
  type Hydrology,
} from "./hydrology"
import {
  NetworkBuilder,
  addPullouts,
  carveNetwork,
  type PlacedPullout,
  type RoadNetwork,
} from "./network"
import { EDGES, PULLOUTS, RING, SITES, type Site } from "./layout"
import { clamp, lerp, smoothstep } from "./noise"

export const SURF_GRASS = 0
export const SURF_DIRT = 1
export const SURF_GRAVEL = 2
export const SURF_SAND = 3
export const SURF_ROCK = 4
export const SURF_JUNGLE = 5

export interface PlacedSite extends Site {
  y: number
}

export interface IslandData {
  cfg: JungleConfig
  gen: TerrainGen
  hm: Heightmap
  hydro: Hydrology
  net: RoadNetwork
  sites: PlacedSite[]
  pullouts: PlacedPullout[]
  wet: Uint8Array
  surf: Uint8Array
  roadDist: Float32Array
  stats: { genMs: number }
}

function stampPad(hm: Heightmap, s: Site): number {
  const c = hm.cfg.cellM
  let sum = 0
  let cnt = 0
  for (let z = -s.r; z <= s.r; z += c)
    for (let x = -s.r; x <= s.r; x += c)
      if (Math.hypot(x, z) <= s.r) {
        sum += hm.sample(s.x + x, s.z + z)
        cnt++
      }
  const y = Math.max(4.2, sum / cnt)
  const reach = s.r + 46
  const i0 = Math.max(0, Math.floor((s.x - reach + hm.half) / c))
  const i1 = Math.min(hm.stride - 1, Math.ceil((s.x + reach + hm.half) / c))
  const j0 = Math.max(0, Math.floor((s.z - reach + hm.half) / c))
  const j1 = Math.min(hm.stride - 1, Math.ceil((s.z + reach + hm.half) / c))
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(hm.worldX(i) - s.x, hm.worldZ(j) - s.z)
      const w = 1 - smoothstep(s.r, reach, d)
      if (w <= 0) continue
      const k = j * hm.stride + i
      hm.data[k] = lerp(hm.data[k], y, w)
    }
  return y
}

export function generateIsland(cfg: JungleConfig): IslandData {
  const t0 = performance.now()
  const gen = new TerrainGen(cfg.seed)
  const hm = generateBase(gen, cfg.terrain)
  thermalErode(hm, cfg.terrain.erosionPasses, (x, z) => gen.cliffiness(x, z))
  smoothGrid(hm, cfg.terrain.smoothPasses, 3)

  const sites: PlacedSite[] = SITES.map((s) => ({ ...s, y: stampPad(hm, s) }))
  carveLake(hm)
  const river = buildRiver(hm, { x: LAKE.x + LAKE.r, z: LAKE.z })
  let rc = carveRiver(hm, river)
  const hydro = makeHydrology(hm, river)

  const builder = new NetworkBuilder({ hm, gen, hydro, cfg: cfg.roads, seed: cfg.seed })
  builder.ring(RING)
  for (const e of EDGES) builder.edge(e)
  const net = builder.net
  const pullouts = addPullouts(net, PULLOUTS)
  carveNetwork(hm, net)

  // Roads were carved after the river. Wherever a road cut lowered the ground
  // beside the channel, bring the water down with it (downstream-monotone) and
  // re-cut the bed, so the water surface always sits in a channel instead of
  // hanging over a road cut.
  {
    let run = Infinity
    for (let i = 0; i < river.n; i++) {
      let lo = Infinity
      for (const [dx, dz] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) lo = Math.min(lo, hm.sample(river.x[i] + dx, river.z[i] + dz))
      run = Math.min(run, river.level[i], lo + 1.5)
      river.level[i] = Math.max(run, -0.4)
    }
    rc = carveRiver(hm, river)
  }

  const stride = hm.stride
  const wet = new Uint8Array(stride * stride)
  for (let j = 0; j < stride; j++)
    for (let i = 0; i < stride; i++) {
      const k = j * stride + i
      if (rc.dist[k] < rc.hw[k] + 5) wet[k] = 1
      else if (Math.hypot(hm.worldX(i) - LAKE.x, hm.worldZ(j) - LAKE.z) < LAKE.r + 6) wet[k] = 1
    }
  const surf = new Uint8Array(stride * stride)
  const roadDist = new Float32Array(stride * stride).fill(999)
  for (const e of net.edges) {
    const reach = e.half + 10
    for (let i = 0; i < e.n; i++) {
      const i0 = Math.max(0, Math.floor((e.x[i] - reach + hm.half) / hm.cfg.cellM))
      const i1 = Math.min(stride - 1, Math.ceil((e.x[i] + reach + hm.half) / hm.cfg.cellM))
      const j0 = Math.max(0, Math.floor((e.z[i] - reach + hm.half) / hm.cfg.cellM))
      const j1 = Math.min(stride - 1, Math.ceil((e.z[i] + reach + hm.half) / hm.cfg.cellM))
      for (let j = j0; j <= j1; j++)
        for (let ii = i0; ii <= i1; ii++) {
          const d = Math.hypot(hm.worldX(ii) - e.x[i], hm.worldZ(j) - e.z[i]) - e.half
          const k = j * stride + ii
          if (d < roadDist[k]) {
            roadDist[k] = d
            if (!e.paved && d < 4) surf[k] = SURF_DIRT
          }
        }
    }
  }
  for (let j = 0; j < stride; j++)
    for (let i = 0; i < stride; i++) {
      const k = j * stride + i
      if (surf[k] === SURF_DIRT && roadDist[k] < 4) continue
      const x = hm.worldX(i)
      const z = hm.worldZ(j)
      const h = hm.data[k]
      const slope = hm.slope(x, z)
      let s = SURF_GRASS
      if (h < 3.4) s = SURF_SAND
      else if (slope > 0.62 || h > 400) s = SURF_ROCK
      else if (h > 12 && h < 330 && slope < 0.7) s = SURF_JUNGLE
      if (roadDist[k] < 2.6 && s !== SURF_SAND) s = SURF_GRAVEL
      surf[k] = s
    }
  return {
    cfg,
    gen,
    hm,
    hydro,
    net,
    sites,
    pullouts,
    wet,
    surf,
    roadDist,
    stats: { genMs: performance.now() - t0 },
  }
}

void clamp
