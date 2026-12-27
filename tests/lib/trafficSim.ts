import "./fakeDom"
import "./fakeWindow"
import * as THREE from "three"
import {
  FIXED_DT,
  createChassisBody,
  initPhysics,
  moveGroundBody,
} from "../../src/mainview/physics/core/PhysicsSystem"
import { Vehicle } from "../../src/mainview/physics/vehicle/Vehicle"
import { CARS } from "../../src/mainview/data/cars"
import { highwayRoad as road } from "../../src/mainview/maps/highway/road"
import {
  AIDriver,
  holdInput,
  makeTrafficProfile,
  stripEdges,
  type AIProfile,
} from "../../src/mainview/systems/AIDriver"
import { TrafficUpkeep, driveTraffic, findSpawn } from "../../src/mainview/game/trafficUpkeep"

const RAPIER = await initPhysics()
const FRAME_STEPS = Math.round(1 / 60 / FIXED_DT)
const DEFS = CARS.filter((c) => c.id !== "f1-car")

export function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
}

const fakeVisual = () => ({
  group: { visible: true },
  setBrake() {},
  setCastShadow() {},
  setDetail() {},
  setGloss() {},
})

/** The game's traffic loop (session.ts) without graphics. */
export class TrafficSim {
  readonly world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  readonly cars: any[] = []
  readonly player
  readonly upkeep: TrafficUpkeep
  respawns = 0
  time = 0
  private tick = 0
  private frames = 0
  private readonly ground

  constructor(private readonly playerKmh: number, playerLane = 5.4) {
    this.world.timestep = FIXED_DT
    this.ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000)
        .setTranslation(0, -0.55, 0)
        .setFriction(1),
      this.ground,
    )
    this.player = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased(),
    )
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.95, 0.6, 2.3),
      this.player,
    )
    this.playerLane = playerLane
    this.placePlayer(true)
    this.upkeep = new TrafficUpkeep({
      trafficCars: this.cars,
      wm: { travelDir: 1 },
      lin: road,
      settingsRef: { current: {} } as any,
      syncVisual: () => {},
      behind: 700,
      ahead: 1500,
    })
  }
  private readonly playerLane: number
  playerS = 0

  private placePlayer(snap = false) {
    const s = this.playerS
    const yaw = road.yaw(s)
    const at = {
      x: road.centerX(s) + Math.cos(yaw) * this.playerLane,
      y: 0.7,
      z: -s + Math.sin(yaw) * this.playerLane,
    }
    if (snap) this.player.setTranslation(at, true)
    else this.player.setNextKinematicTranslation(at)
  }

  add(s: number, profile: AIProfile, def = DEFS[0], speedKmh?: number) {
    const dir = profile.dir ?? 1
    const yaw = road.yaw(s)
    const body = createChassisBody(
      this.world,
      road.centerX(s) + Math.cos(yaw) * profile.laneBias,
      0.72,
      -s + Math.sin(yaw) * profile.laneBias,
      def.physics,
    )
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0, road.dirYaw(s) + (dir === 1 ? 0 : Math.PI), 0),
    )
    body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true)
    const v = (speedKmh ?? profile.cruiseKmh ?? 100) / 3.6
    const slope = (road.centerX(s + 4) - road.centerX(s - 4)) / 8
    const inv = 1 / Math.hypot(slope, 1)
    body.setLinvel({ x: slope * inv * v * dir, y: 0, z: -inv * v * dir }, true)
    const car = new Vehicle(
      this.world, body, RAPIER, def.physics, def.wheels, def.dash,
    )
    car.tractionControlOn = car.stabilityControlOn = car.abs.enabled = true
    car.parkingBrake = false
    const entry = {
      car, visual: fakeVisual(), ai: new AIDriver(profile, road), name: def.id,
      stuckT: 0, cached: holdInput(), stride: 1, edgeArmed: false, brake: 0, hi: true,
    }
    this.cars.push(entry)
    return entry
  }

  /** Same placement rules as spawnField.ts. */
  fill(count: number, rng: () => number) {
    for (let i = 0; i < count; i++) {
      const dir = rng() < 0.55 ? 1 : -1
      const s = findSpawn(this.cars, dir, 18, () =>
        (rng() < 0.5 ? -1 : 1) * (250 + rng() * 600))
      this.add(s, makeTrafficProfile(rng, dir), DEFS[(rng() * DEFS.length) | 0])
    }
  }

  lateral(c: any) {
    const p = c.car.body.translation()
    return (p.x - road.centerX(-p.z)) * Math.cos(road.yaw(-p.z))
  }

  frame() {
    const dt = FRAME_STEPS * FIXED_DT
    const pp = this.player.translation()
    const entries = [this.player, ...this.cars.map((c) => c.car.body)].map(
      (body) => ({ body, x: body.translation().x, z: body.translation().z }),
    )
    driveTraffic(this.cars, entries, pp, ++this.frames, dt)
    for (let k = 0; k < FRAME_STEPS; k++) {
      this.tick++
      this.cars.forEach((tc, i) => {
        if ((this.tick + i) % tc.stride !== 0) return
        const input = tc.edgeArmed ? tc.cached : stripEdges(tc.cached)
        tc.edgeArmed = false
        tc.car.update(FIXED_DT, input)
      })
      this.playerS += (this.playerKmh / 3.6) * FIXED_DT
      this.placePlayer()
      this.world.step()
    }
    this.time += dt
    const g = this.player.translation()
    if (Math.round(this.time * 60) % 30 === 0) moveGroundBody(this.ground, g.x, g.z)
    const before = this.cars.map((c) => c.ai)
    this.upkeep.update(dt, this.player.translation())
    this.cars.forEach((c, i) => { if (c.ai !== before[i]) this.respawns++ })
  }
}
