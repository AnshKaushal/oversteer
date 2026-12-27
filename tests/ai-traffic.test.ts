import { TrafficSim, seeded } from "./lib/trafficSim"
import { createRecorder, registerSuite } from "./lib/harness"

const { check, results } = createRecorder()
const realRandom = Math.random

interface Tally {
  frames: number
  speed: number
  cruise: number
  stopped: number
  offroad: number
  hits: number
  stuck: number
  broken: number
}

function run(sim: TrafficSim, seconds: number): Tally {
  const t: Tally = {
    frames: 0, speed: 0, cruise: 0, stopped: 0, offroad: 0, hits: 0, stuck: 0, broken: 0,
  }
  while (sim.time < seconds) {
    const before = sim.cars.map((c) => ({
      ai: c.ai, stuckT: c.stuckT, v: c.car.forwardSpeed * 3.6,
    }))
    sim.frame()
    sim.cars.forEach((c, i) => {
      const v = c.car.forwardSpeed * 3.6
      if (!Number.isFinite(v)) t.broken++
      if (c.ai !== before[i].ai) {
        if (before[i].stuckT > 11.9) t.stuck++
        return
      }
      t.frames++
      t.speed += v
      t.cruise += c.ai.profile.cruiseKmh
      if (v < 5) t.stopped++
      if (Math.abs(sim.lateral(c)) > 8.5) t.offroad++
      if (before[i].v - v > 12) t.hits++
    })
  }
  return t
}

for (const [count, seed] of [[15, 1], [50, 2], [50, 6]]) {
  const rng = (Math.random = seeded(seed))
  const sim = new TrafficSim(110, 12) // the player drives beside the road
  sim.fill(count, rng)
  const t = run(sim, 40)
  const name = `${count} cars, seed ${seed}`
  check(`${name}: physics stays finite`, t.broken === 0, t)
  check(`${name}: traffic keeps close to its cruising speed`, t.speed > t.cruise * 0.85, t)
  check(`${name}: hardly anyone stands still`, t.stopped < t.frames * 0.03, t)
  check(`${name}: cars stay on the road`, t.offroad < t.frames * 0.02, t)
  check(`${name}: crashes are rare`, t.hits <= count * 0.1, t)
  check(`${name}: nobody gets stuck`, t.stuck === 0, t)
}

{
  // Far cars think every 4th frame. Each of them must still get its turn.
  Math.random = seeded(3)
  const sim = new TrafficSim(0, 12)
  for (let i = 0; i < 8; i++)
    sim.add(300 + i * 60, {
      aggression: 0.4, reaction: 0.1, laneBias: 5.4, seed: i, cruiseKmh: 100, dir: 1,
    })
  for (let f = 0; f < 8; f++) sim.frame()
  check(
    "every far car gets driving orders",
    sim.cars.every((c) => c.stride === 4 && !c.cached.handbrake),
    sim.cars.map((c) => [c.stride, c.cached.handbrake]),
  )
}

for (const lane of [5.4, 1.8]) {
  Math.random = seeded(4)
  const sim = new TrafficSim(0, lane) // the player is parked in a lane
  const c = sim.add(-250, {
    aggression: 0.4, reaction: 0.1, laneBias: lane, seed: 3, cruiseKmh: 100, dir: 1,
  })
  let hit = false
  let last = 100
  for (let f = 0; f < 60 * 40; f++) {
    sim.frame()
    const v = c.car.forwardSpeed * 3.6
    if (last - v > 6) hit = true
    last = v
  }
  const s = -c.car.body.translation().z
  check(`a car does not hit a player parked at ${lane} m`, !hit, { s, last })
  check(`and gets past the player parked at ${lane} m`, s > 20, { s, last })
}

Math.random = realRandom
registerSuite("ai-traffic", results)
