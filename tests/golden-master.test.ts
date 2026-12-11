import {
  initPhysics,
  moveGroundBody,
  FIXED_DT,
  stepVehicleOnce,
} from "../src/mainview/physics/core/PhysicsSystem"
import type { DriveInput } from "../src/mainview/systems/InputManager"
import { CARS, makeRig } from "../scripts/lib/cars"
import { createRecorder, registerSuite } from "./lib/harness"

const METRIC_TOL = 0.02
const TRAJ_TOL_M = 0.3
const BASELINE = new URL("./golden-baseline.json", import.meta.url).pathname
const RAPIER = await initPhysics()

const idle = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  upshiftPressed: false,
  downshiftPressed: false,
  toggleModePressed: false,
  toggleLaunchPressed: false,
  toggleParkPressed: false,
  resetPressed: false,
  toggleCameraPressed: false,
  startPressed: false,
  escapePressed: false,
} as DriveInput

type Rig = ReturnType<typeof makeRig>
const HZ = Math.round(1 / FIXED_DT)

function advance(
  r: Rig,
  inp: DriveInput,
  steps: number,
  each?: (i: number) => boolean | void,
) {
  for (let i = 0; i < steps; i++) {
    stepVehicleOnce(r.world, () => r.car.update(FIXED_DT, inp))
    if (i % 60 === 0) {
      const p = r.body.translation()
      moveGroundBody(r.gb, p.x, p.z)
    }
    if (each && each(i) === true) return i + 1
  }
  return steps
}
const speedKmh = (r: Rig) => Math.abs(r.car.forwardSpeed) * 3.6
const fresh = (def: (typeof CARS)[number]) => {
  const r = makeRig(RAPIER, def)
  advance(r, idle, HZ)
  r.car.parkingBrake = false
  return r
}
function launchAt(r: Rig, v: number) {
  r.body.setLinvel({ x: 0, y: 0, z: -v }, true)
  advance(r, idle, HZ / 2)
}

function measure(def: (typeof CARS)[number]) {
  const out: Record<string, number> = {}

  {
    const r = fresh(def)
    const W = { ...idle, throttle: 1 }
    let t100 = -1,
      top = 0,
      elapsed = 0
    for (let chunk = 0; chunk < 30; chunk++) {
      const before = top
      advance(r, W, 3 * HZ, (i) => {
        const v = speedKmh(r)
        if (v > top) top = v
        if (t100 < 0 && v >= 100) t100 = chunk * 3 + i / HZ
      })
      elapsed += 3
      if (top - before < 1.5 && top > 36) break
    }
    out.t0to100 = t100
    out.topKmh = top
  }

  {
    const r = fresh(def)
    r.car.gear = 3 as any
    launchAt(r, 100 / 3.6)
    const z0 = r.body.translation().z
    advance(r, { ...idle, brake: 1 }, 20 * HZ, () => speedKmh(r) < 0.5)
    out.brake100to0m = Math.abs(r.body.translation().z - z0)
  }

  {
    const r = fresh(def)
    r.car.gear = 3 as any
    launchAt(r, 60 / 3.6)
    let gMax = 0
    const target = 60
    advance(r, { ...idle, steer: 1, throttle: 0.4 }, 6 * HZ, (i) => {
      if (i > 3 * HZ) {
        const g =
          (Math.abs(r.car.forwardSpeed) * Math.abs(r.body.angvel().y)) / 9.81
        if (g > gMax) gMax = g
      }
    })
    out.skidpadG = gMax
    void target
  }

  {
    const r = fresh(def)
    r.car.gear = 3 as any
    launchAt(r, 50 / 3.6)
    advance(r, { ...idle, steer: 0.2, throttle: 0.25 }, 4 * HZ)
    out.yawGain50 = Math.abs(r.body.angvel().y) / 0.2
  }

  const traj: [number, number][] = []
  {
    const r = fresh(def)
    const inp = { ...idle, throttle: 0.5, steer: 0.3 }
    for (let k = 0; k < 10; k++) {
      advance(r, inp, HZ / 2)
      const p = r.body.translation()
      traj.push([+p.x.toFixed(3), +p.z.toFixed(3)])
    }
  }
  return { metrics: out, traj }
}

const results: Record<
  string,
  { metrics: Record<string, number>; traj: [number, number][] }
> = {}
for (const def of CARS) {
  results[def.id] = measure(def)
  console.log(def.id, JSON.stringify(results[def.id].metrics))
}

const recorder = createRecorder()
const record =
  process.argv.includes("--record") || process.env.GOLDEN_RECORD === "1"
if (record) {
  await Bun.write(
    BASELINE,
    JSON.stringify({ hz: HZ, cars: results }, null, 2) + "\n",
  )
  console.log("baseline written: " + BASELINE)
  recorder.check("baseline recorded", true, BASELINE)
} else if (!(await Bun.file(BASELINE).exists())) {
  recorder.check(
    "baseline exists",
    false,
    "no baseline; run with GOLDEN_RECORD=1 bun test tests/golden-master.test.ts",
  )
} else {
  const base = await Bun.file(BASELINE).json()
  for (const [id, cur] of Object.entries(results)) {
    const b = base.cars[id]
    if (!b) {
      recorder.check(`${id} in baseline`, false, "not in baseline")
      continue
    }
    for (const [k, v] of Object.entries(cur.metrics)) {
      const ref = b.metrics[k]
      const rel = Math.abs(v - ref) / Math.max(Math.abs(ref), 1e-9)
      recorder.check(
        `${id} ${k} within tolerance`,
        rel <= METRIC_TOL,
        `${ref.toFixed(3)} -> ${v.toFixed(3)} (${(rel * 100).toFixed(1)}%)`,
      )
    }
    cur.traj.forEach(([x, z], i) => {
      const d = Math.hypot(x - b.traj[i][0], z - b.traj[i][1])
      recorder.check(
        `${id} traj[${i}] within tolerance`,
        d <= TRAJ_TOL_M,
        `${d.toFixed(3)} m`,
      )
    })
  }
}
registerSuite("golden-master", recorder.results)
