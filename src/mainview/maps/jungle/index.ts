import type { GameMap, MapInstance, RoadModel } from "../types"
import { createJungleConfig, type JungleConfig } from "./config"
import { generateIsland, type IslandData } from "./generate"
import { JungleWorld } from "./JungleWorld"

export { DEFAULT_JUNGLE_CONFIG, createJungleConfig } from "./config"
export type { JungleConfig } from "./config"

const cache = new Map<number, IslandData>()

export function getIsland(cfg: JungleConfig): IslandData {
  let d = cache.get(cfg.seed)
  if (!d) {
    d = generateIsland(cfg)
    cache.set(cfg.seed, d)
  }
  return d
}

export function createJungleRoad(data: IslandData): RoadModel {
  const net = data.net
  const start = net.edges.find((e) => e.id === "valley")!
  const pose = (x: number, z: number, y: number, tx: number, tz: number) => ({
    x,
    z,
    y,
    yaw: Math.atan2(-tx, -tz),
  })
  return {
    spawnPose(s, lateral) {
      const i = Math.min(start.n - 2, Math.max(0, Math.round(s / 3) + 24))
      const nx = -start.tz[i]
      const nz = start.tx[i]
      return pose(
        start.x[i] + nx * lateral,
        start.z[i] + nz * lateral,
        start.y[i] - start.bank[i] * lateral,
        start.tx[i],
        start.tz[i],
      )
    },
    nearestPose(x, z) {
      const h = net.project(x, z, 900)
      if (!h)
        return pose(
          start.x[24],
          start.z[24],
          start.y[24],
          start.tx[24],
          start.tz[24],
        )
      return pose(h.x, h.z, h.y, h.tx, h.tz)
    },
  }
}

export const jungleMap: GameMap = {
  id: "jungle",
  name: "Jungle Rock Island",
  description:
    "A large tropical island: coastal highway, mountain pass with hairpins and a tunnel, jungle, cliffs, river gorge bridges, harbor towns and an abandoned quarry.",
  features: { airport: false, traffic: false, races: false, multiplayer: true },
  create(options?: unknown): MapInstance {
    const cfg = createJungleConfig((options ?? {}) as Partial<{ seed: number }>)
    const data = getIsland(cfg)
    return {
      map: jungleMap,
      road: createJungleRoad(data),
      linear: null,
      circuit: null,
      world: new JungleWorld(data),
    }
  },
}
