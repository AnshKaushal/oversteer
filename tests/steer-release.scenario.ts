import {
  initPhysics,
  moveGroundBody,
} from "../src/mainview/physics/core/PhysicsSystem"
import type { DriveInput } from "../src/mainview/systems/InputManager"
import { activeCar, makeRig } from "../scripts/lib/cars"
import { createRecorder } from "./lib/harness"

const RAPIER = await initPhysics()
const idle = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
} as DriveInput
const DEG = 180 / Math.PI
const HZ = 120
const MAX_END_BETA = 30

function betaOf(body: any): number {
  const v = body.linvel()
  const q = body.rotation()
  const fx = 2 * (q.x * q.z + q.w * q.y)
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y)
  const rx = 1 - 2 * (q.y * q.y + q.z * q.z)
  const rz = 2 * (q.x * q.z - q.w * q.y)
  return (
    Math.atan2(
      v.x * rx + v.z * rz,
      Math.max(1, Math.abs(v.x * fx + v.z * fz)),
    ) * DEG
  )
}

export const recorder = createRecorder()
export const results = recorder.results
for (const gear of [2, 3, 4, 5]) {
  for (const kmh of [50, 80, 110, 150]) {
    const s = makeRig(RAPIER, activeCar())
    s.body.setLinvel({ x: 0, y: 0, z: -kmh / 3.6 }, true)
    s.car.gear = gear
    s.car.rpm = 5000
    s.car.autoMode = false
    s.car.update(1 / HZ, idle)
    s.world.step()
    for (let i = 0; i < 6 * HZ; i++) {
      const t = i / HZ
      s.car.update(1 / HZ, { ...idle, throttle: 1, steer: t < 2 ? 0.5 : 0 })
      s.world.step()
      if (i % 60 === 0) {
        const p = s.body.translation()
        moveGroundBody(s.gb, p.x, p.z)
      }
    }
    const end = Math.abs(betaOf(s.body))
    recorder.check(
      `gear ${gear} @ ${kmh} km/h straightens 4 s after centring`,
      end < MAX_END_BETA,
      `beta=${end.toFixed(1)}°`,
    )
  }
}
