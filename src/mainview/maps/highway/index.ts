import type { GameMap } from "../types"
import { WorldManager } from "../../systems/WorldManager"
import { highwayRoad } from "./road"
import {
  paintHighwayMinimap,
  paintHighwayMinimapWorld,
} from "./minimapPaint"

export const highwayMap: GameMap = {
  id: "highway",
  name: "Endless Highway",
  description:
    "A winding highway with trees, hills, clouds and the odd airport.",
  features: {
    airport: true,
    traffic: true,
    races: true,
    multiplayer: true,
    minimap: true,
  },
  create() {
    const world = new WorldManager()
    world.minimap = {
      halfM: 5000,
      paint: (g: CanvasRenderingContext2D, px: number) =>
        paintHighwayMinimap(g, px, 5000),
      // Endless road: paint procedurally around the player instead of
      // baking a finite ±5000m bitmap the crop eventually leaves behind.
      paintWorld: (
        g: CanvasRenderingContext2D,
        cx: number,
        cz: number,
        halfM: number,
      ) => paintHighwayMinimapWorld(g, cx, cz, halfM),
    }
    return {
      map: highwayMap,
      road: highwayRoad,
      linear: highwayRoad,
      circuit: null,
      world,
    }
  },
}
