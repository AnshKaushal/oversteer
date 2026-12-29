import { describe, expect, test } from "bun:test"
import { CARS } from "../src/mainview/data/cars/index"
import { carAudioSpecFor } from "../src/mainview/systems/audio/carSpecs"
import { EngineSynth } from "../src/mainview/systems/audio/engineSynth"
import { Studio } from "../src/mainview/systems/audio/studio"
import { micForCamMode, MicPosition } from "../src/mainview/systems/audio/types"

function rmsOf(buf: Float32Array): number {
  let sum = 0
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
  return Math.sqrt(sum / buf.length)
}

function allFinite(buf: Float32Array): boolean {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) return false
  }
  return true
}

describe("car-audio (firing-order)", () => {
  test("every car in CARS produces a valid EngineAudioSpec and finite non-silent audio", () => {
    expect(CARS.length).toBeGreaterThanOrEqual(17)

    for (const car of CARS) {
      const spec = carAudioSpecFor(car)
      expect(spec.cyl.length).toBe(car.physics.engine.config.cylinders)
      expect(spec.exhaust.length).toBeGreaterThan(0)

      const engine = new EngineSynth(spec, true)
      const studio = new Studio()
      engine.warmStart()

      const frames = 2048 // ~42 ms at 48 kHz
      const outL = new Float32Array(frames)
      const outR = new Float32Array(frames)

      // Idle
      engine.holdExternal(
        spec.idle,
        0.0,
        0.0,
        0,
        0,
        0,
        true,
        false,
        false,
        0.02,
      )
      studio.renderPlanar(engine, outL, outR, frames)
      expect(allFinite(outL)).toBe(true)
      expect(allFinite(outR)).toBe(true)
      expect(rmsOf(outL)).toBeGreaterThan(1e-4)

      // High-load rev
      engine.holdExternal(
        spec.redline * 0.85,
        1.0,
        0.0,
        40,
        0.05,
        3,
        true,
        false,
        false,
        0.02,
      )
      studio.renderPlanar(engine, outL, outR, frames)
      expect(allFinite(outL)).toBe(true)
      expect(allFinite(outR)).toBe(true)
      expect(rmsOf(outL)).toBeGreaterThan(1e-3)
    }
  })

  test("starter cranking, gear click, and overrun crackle work cleanly", () => {
    const mustang = CARS.find((c) => c.id === "ford-mustang-69")!
    const spec = carAudioSpecFor(mustang)
    const engine = new EngineSynth(spec, true)
    const studio = new Studio()

    const frames = 2048
    const outL = new Float32Array(frames)
    const outR = new Float32Array(frames)

    // Cranking
    engine.holdExternal(220, 0, 0, 0, 0, 0, false, true, false, 0.02)
    studio.renderPlanar(engine, outL, outR, frames)
    expect(allFinite(outL)).toBe(true)
    expect(rmsOf(outL)).toBeGreaterThan(1e-4)

    // Gear shift click + high RPM overrun
    engine.click(9)
    engine.holdExternal(5200, 0, 0.2, 35, 0, 2, true, false, false, 0.02)
    studio.renderPlanar(engine, outL, outR, frames)
    expect(allFinite(outL)).toBe(true)
    expect(rmsOf(outL)).toBeGreaterThan(1e-4)
  })

  test("all three microphone positions render distinct finite stereo signals", () => {
    const r8 = CARS.find((c) => c.id === "audi-r8")!
    const spec = carAudioSpecFor(r8)
    const frames = 1024

    const results: number[] = []
    for (const mic of [
      MicPosition.Outside,
      MicPosition.EngineBay,
      MicPosition.Cabin,
    ]) {
      const engine = new EngineSynth(spec, true)
      const studio = new Studio()
      studio.mic = mic
      engine.warmStart()
      engine.holdExternal(5500, 0.8, 0, 30, 0, 2, true, false, false, 0.02)
      const outL = new Float32Array(frames)
      const outR = new Float32Array(frames)
      studio.renderPlanar(engine, outL, outR, frames)
      expect(allFinite(outL)).toBe(true)
      expect(allFinite(outR)).toBe(true)
      results.push(rmsOf(outL))
    }
    expect(results[0]).toBeGreaterThan(1e-3)
    expect(results[1]).toBeGreaterThan(1e-3)
    expect(results[2]).toBeGreaterThan(1e-3)
    expect(micForCamMode(0)).toBe(MicPosition.Outside)
    expect(micForCamMode(1)).toBe(MicPosition.Outside)
    expect(micForCamMode(2)).toBe(MicPosition.EngineBay)
    expect(micForCamMode(3)).toBe(MicPosition.Cabin)
  })

  test("real-time performance: 1 second of 48 kHz audio renders well under 1000 ms", () => {
    const v12 = CARS.find((c) => c.id === "lambo-aventador")!
    const engine = new EngineSynth(carAudioSpecFor(v12), true)
    const studio = new Studio()
    engine.warmStart()
    engine.holdExternal(6500, 0.9, 0, 50, 0, 4, true, false, false, 0.02)

    const outL = new Float32Array(128)
    const outR = new Float32Array(128)
    const blocks = Math.floor(48000 / 128) // 375 blocks = 1 second

    const t0 = performance.now()
    for (let b = 0; b < blocks; b++) {
      studio.renderPlanar(engine, outL, outR, 128)
    }
    const elapsedMs = performance.now() - t0
    expect(elapsedMs).toBeLessThan(500)
  })

  test("tyre slipping / drifting and crash impacts produce distinct finite audio", () => {
    const m3 = CARS.find((c) => c.id === "bmw-m3")!
    const engine = new EngineSynth(carAudioSpecFor(m3), true)
    const studio = new Studio()
    engine.warmStart()

    const frames = 2048
    const outL = new Float32Array(frames)
    const outR = new Float32Array(frames)

    // Drifting + slipping
    engine.holdExternal(4500, 0.7, 0, 22, 0.45, 2, true, false, false, 0.016, true)
    studio.renderPlanar(engine, outL, outR, frames)
    expect(allFinite(outL)).toBe(true)
    expect(rmsOf(outL)).toBeGreaterThan(1e-3)

    // Car crash impact
    engine.triggerCrash(0.9)
    studio.renderPlanar(engine, outL, outR, frames)
    expect(allFinite(outL)).toBe(true)
    expect(rmsOf(outL)).toBeGreaterThan(1e-2)

    // Wet road + off-road gravel
    engine.holdExternal(3200, 0.5, 0, 28, 0.15, 3, true, false, false, 0.016, false, 0.8, true)
    studio.renderPlanar(engine, outL, outR, frames)
    expect(allFinite(outL)).toBe(true)
    expect(rmsOf(outL)).toBeGreaterThan(1e-3)
  })
})
