import type { SessionCtx } from "./sessionCtx"
import * as THREE from "three"
import { spike } from "../diagnostics/SpikeLog"
import { Vehicle } from "../physics/vehicle/Vehicle"
import { type LinearRoad } from "../maps"
import { CarVisual } from "../systems/CarVisual"
import {
  AIDriver,
  makeTrafficProfile,
  releaseCrossing,
  type TrafficEntry,
} from "../systems/AIDriver"
import { shadowRange2 } from "../app/helpers"
import type { Rival } from "./spawnField"

/** Distance along the road to the nearest traffic car going the same way. */
export function gapToTraffic(
  cars: Rival[],
  s: number,
  dir: 1 | -1,
  ignore: Rival | null = null,
): number {
  let gap = Infinity
  for (const o of cars) {
    if (o === ignore || (o.ai.profile.dir ?? 1) !== dir) continue
    gap = Math.min(gap, Math.abs(-o.car.body.translation().z - s))
  }
  return gap
}

/** The first spot `pick` finds with room around it, else the roomiest. */
export function findSpawn(
  cars: Rival[],
  dir: 1 | -1,
  wantGap: number,
  pick: () => number,
  ignore: Rival | null = null,
): number {
  let best = 0
  let bestGap = -1
  for (let i = 0; i < 30; i++) {
    const s = pick()
    const gap = gapToTraffic(cars, s, dir, ignore)
    if (gap > bestGap) {
      best = s
      bestGap = gap
    }
    if (gap >= wantGap) break
  }
  return best
}

/**
 * Let every traffic car decide its pedals and steering for this frame. Far cars
 * think less often. `frame` must go up by one per rendered frame: a physics
 * step counter goes up by 2 at 60 fps, so half of the far cars never got a turn.
 */
export function driveTraffic(
  cars: Rival[],
  entries: TrafficEntry[],
  player: { x: number; z: number },
  frame: number,
  dt: number,
  only: Rival | null = null,
) {
  for (let i = 0; i < cars.length; i++) {
    const tc = cars[i]
    if (only && tc !== only) continue
    tc.car.autoShiftEnabled = true
    if (tc.ai.recovering) {
      tc.stride = 1
    } else {
      const p = tc.car.body.translation()
      const dx = p.x - player.x
      const dz = p.z - player.z
      const d2 = dx * dx + dz * dz
      tc.stride = d2 < 6400 ? 1 : d2 < 40000 ? 2 : 4
    }
    if ((frame + i) % tc.stride !== 0) continue
    tc.cached = tc.ai.drive(tc.car, entries, dt * tc.stride)
    tc.edgeArmed = true
  }
}

export interface TrafficEnv {
  trafficCars: Rival[]
  wm: any
  lin: LinearRoad
  settingsRef: SessionCtx["settingsRef"]
  syncVisual: (vis: CarVisual, c: Vehicle, dt: number) => void
  behind: number
  ahead: number
}

export class TrafficUpkeep {
  private shadowAcc = 0
  suppressDir: 0 | 1 | -1 = 0
  holdAll = false
  /** Rolling-race opponent: every other car stays cleared (parked far
   * below, hidden, never respawned) until the race locks off. */
  lockedOpp: Rival | null = null
  constructor(private env: TrafficEnv) {}

  update(dt: number, bp: { x: number; y: number; z: number }) {
    const { trafficCars, wm, lin, settingsRef, syncVisual } = this.env
    const TRAFFIC_BEHIND = this.env.behind
    const TRAFFIC_AHEAD = this.env.ahead
    const playerS = -bp.z
    for (const tc of trafficCars) {
      if (this.lockedOpp && tc !== this.lockedOpp) {
        if (tc.visual.group.visible) tc.visual.group.visible = false
        continue
      }
      const tp = tc.car.body.translation()
      const tS = -tp.z
      const tdir = tc.ai.profile.dir ?? 1
      const trsp = tc.car.forwardSpeed
      if (Math.abs(trsp) < 1.0) tc.stuckT += dt
      else tc.stuckT = Math.max(0, tc.stuckT - dt * 3)
      const hold =
        this.holdAll ||
        (this.suppressDir !== 0 && tdir === this.suppressDir && tp.y >= -3)
      if (
        !hold &&
        (tp.y < -3 ||
          tc.stuckT > 12 ||
          tS < playerS - TRAFFIC_BEHIND ||
          tS > playerS + TRAFFIC_AHEAD)
      ) {
        tc.stuckT = 0
        releaseCrossing(tc.car.body)
        spike.event("traffic respawn")
        const travelDir = wm.travelDir
        const base = tdir === 1 ? 900 : 500
        const aheadS = findSpawn(
          trafficCars,
          tdir,
          35,
          () => playerS + travelDir * (base + Math.random() * 400),
          tc,
        )
        const ntprof = makeTrafficProfile(Math.random, tdir)
        const nyaw = lin.dirYaw(aheadS) + (tdir === 1 ? 0 : Math.PI)
        const nnx = Math.cos(lin.yaw(aheadS))
        const nnz = Math.sin(lin.yaw(aheadS))
        tc.car.reset(
          new THREE.Vector3(
            lin.centerX(aheadS) + nnx * ntprof.laneBias,
            0.72,
            -aheadS + nnz * ntprof.laneBias,
          ),
          nyaw,
        )
        tc.car.parkingBrake = false
        const nv0 =
          ((ntprof.cruiseKmh ?? 100) / 3.6) * (0.9 + Math.random() * 0.15)
        const nslope = (lin.centerX(aheadS + 4) - lin.centerX(aheadS - 4)) / 8
        const ninv = 1 / Math.hypot(nslope, 1)
        tc.car.body.setLinvel(
          {
            x: nslope * ninv * nv0 * tdir,
            y: 0,
            z: -ninv * nv0 * tdir,
          },
          true,
        )
        tc.ai = new AIDriver(ntprof, lin)
        tc.visual.group.visible = true
      }
      if (tc.visual.group.visible) {
        syncVisual(tc.visual, tc.car, dt)
        tc.visual.setBrake(tc.brake)
      }
    }
    this.shadowAcc += dt
    if (this.shadowAcc > 0.25) {
      this.shadowAcc = 0
      const tranked = trafficCars
        .map((r, i) => {
          const rp = r.car.body.translation()
          const dx = rp.x - bp.x
          const dz = rp.z - bp.z
          return { i, d: dx * dx + dz * dz }
        })
        .sort((a, b) => a.d - b.d)
      for (const { i, d } of tranked) {
        const tc = trafficCars[i]
        if (this.lockedOpp && tc !== this.lockedOpp) {
          if (tc.visual.group.visible) tc.visual.group.visible = false
          continue
        }
        tc.visual.setCastShadow(d < shadowRange2(settingsRef.current))

        if (d > 193600) {
          tc.visual.group.visible = false
        } else {
          tc.visual.group.visible = true
          const shouldBeHi = d < 36100
          if (tc.hi !== shouldBeHi) {
            tc.hi = shouldBeHi
            tc.visual.setDetail(shouldBeHi)
          }
          tc.visual.setGloss(tc.visual.glossy ? d < 6400 : d < 3600)
        }
      }
    }
  }
}
