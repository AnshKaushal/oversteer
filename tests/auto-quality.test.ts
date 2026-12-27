import { expect, test } from "bun:test"
import {
  AutoQuality,
  type AutoState,
  QUALITY_PRESETS,
  applyPreset,
} from "../src/mainview/systems/quality"
import { DEFAULT_SETTINGS } from "../src/mainview/systems/settings"
import { SkyClock } from "../src/mainview/systems/sky/SkyClock"

interface Machine {
  /** GPU ms for the scene at 100% native, and the part the scale cannot help */
  scene: number
  fixed: number
  cpu?: number
  cap?: number
}

/** Plays `seconds` on a pretend machine whose display runs at 60 Hz. */
function play(m: Machine, seconds: number, start: Partial<AutoState> = {}) {
  const auto = new AutoQuality()
  let s: AutoState = {
    renderScale: 100,
    resolution: "native",
    shadowQuality: 100,
    vegetation: 100,
    ...start,
  }
  const cpu = m.cpu ?? 4
  const scales: number[] = [s.renderScale]
  let now = 1
  let slowMs = 0
  let frame = 0
  while (now < seconds * 1000) {
    const size = s.resolution === "native" ? 1 : 0.5
    const fixed = m.fixed * size
    const gpu = m.scene * size * (s.renderScale / 100) ** 2 + fixed
    frame = Math.max(gpu, cpu, m.cap ?? 0, 1000 / 60)
    if (frame > 18 && !m.cap) slowMs += frame
    now += frame
    const patch = auto.tick(
      { cpuMs: cpu, frameMs: frame, now },
      s,
      100,
      m.cap ?? 0,
    )
    if (patch) {
      s = { ...s, ...patch }
      scales.push(s.renderScale)
    }
  }
  return { s, scales, slowMs, frame }
}

test("a fast computer keeps full quality", () => {
  const r = play({ scene: 6, fixed: 4 }, 60)
  expect(r.s.renderScale).toBe(100)
  expect(r.scales).toHaveLength(1)
})

test("an overloaded computer is smooth again within seconds", () => {
  expect(play({ scene: 22, fixed: 4 }, 10).slowMs).toBeLessThan(2500)
  // Over a minute, one short try at a higher scale is allowed.
  const r = play({ scene: 22, fixed: 4 }, 60)
  expect(r.slowMs).toBeLessThan(5000)
  expect(r.s.resolution).toBe("native")
})

test("it settles instead of hunting up and down", () => {
  for (const scene of [14, 18, 22, 28]) {
    const late = play({ scene, fixed: 4 }, 120).scales
    expect(late.length).toBeLessThan(10)
  }
})

test("a very weak GPU drops the output resolution before shadows", () => {
  const r = play({ scene: 40, fixed: 14 }, 20)
  expect(r.s.resolution).toBe("1080p")
  expect(r.frame).toBeLessThan(18)
  expect(r.s.shadowQuality).toBe(100)
})

test("a 30 FPS limit does not count as being slow", () => {
  const r = play({ scene: 12, fixed: 6, cap: 1000 / 30 }, 30)
  expect(r.s.renderScale).toBe(100)
})

test("quality comes back when there is room", () => {
  const r = play({ scene: 6, fixed: 4 }, 120, { renderScale: 60 })
  expect(r.s.renderScale).toBeGreaterThan(90)
})

test("a slow CPU lowers detail, not resolution", () => {
  const r = play({ scene: 6, fixed: 4, cpu: 22 }, 20)
  expect(r.s.renderScale).toBe(100)
  expect(r.s.resolution).toBe("native")
  expect(r.s.vegetation).toBe(60)
})

test("an occasional hitch changes nothing", () => {
  const auto = new AutoQuality()
  const s = {
    renderScale: 100,
    resolution: "native",
    shadowQuality: 100,
    vegetation: 100,
  }
  let now = 1
  for (let i = 0; i < 600; i++) {
    const frameMs = i % 60 === 7 ? 90 : 1000 / 60
    now += frameMs
    expect(auto.tick({ cpuMs: 4, frameMs, now }, s, 100)).toBeNull()
  }
})

test("one rough second does not cost resolution", () => {
  const auto = new AutoQuality()
  const s = {
    renderScale: 100,
    resolution: "native",
    shadowQuality: 100,
    vegetation: 100,
  }
  let now = 1
  for (let i = 0; i < 600; i++) {
    const rough = i > 200 && i < 250 && i % 5 === 0
    const frameMs = rough ? 30 : 1000 / 60
    now += frameMs
    expect(auto.tick({ cpuMs: 4, frameMs, now }, s, 100)).toBeNull()
  }
})

/** Pauses of the kind real drives have: scattered, sometimes in bursts. */
const pause = (i: number) => {
  if (i % 900 > 870 && i % 4 === 0) return 70
  return i % 13 === 5 ? 34 : 0
}

test("scattered pauses do not cost quality", () => {
  const auto = new AutoQuality()
  const s = {
    renderScale: 100,
    resolution: "native",
    shadowQuality: 100,
    vegetation: 100,
  }
  let now = 1
  for (let i = 0; i < 6000; i++) {
    const frameMs = Math.max(pause(i), 1000 / 60)
    now += frameMs
    expect(auto.tick({ cpuMs: 4, frameMs, now }, s, 100)).toBeNull()
  }
})

test("quality recovers in spite of scattered pauses", () => {
  const auto = new AutoQuality()
  let s: AutoState = {
    renderScale: 60,
    resolution: "native",
    shadowQuality: 100,
    vegetation: 100,
  }
  let now = 1
  for (let i = 0; i < 7200; i++) {
    const frameMs = Math.max(pause(i), 1000 / 60)
    now += frameMs
    s = { ...s, ...auto.tick({ cpuMs: 4, frameMs, now }, s, 100) }
  }
  expect(s.renderScale).toBe(100)
})

test("resolution comes back when lowering it does not help", () => {
  const auto = new AutoQuality()
  let s: AutoState = {
    renderScale: 100,
    resolution: "native",
    shadowQuality: 100,
    vegetation: 100,
  }
  const scales: number[] = []
  let now = 1
  // Late for a reason that is neither pixels nor the game's own code.
  for (let i = 0; i < 1500; i++) {
    now += 24
    const patch = auto.tick({ cpuMs: 4, frameMs: 24, now }, s, 100)
    if (patch) s = { ...s, ...patch }
    if (patch?.renderScale) scales.push(patch.renderScale)
  }
  expect(scales).toHaveLength(2)
  expect(s.renderScale).toBe(100)
  expect(s.resolution).toBe("native")
})

test("defaults and presets avoid the heavy upscaler", () => {
  expect(DEFAULT_SETTINGS.upscaleMode).toBe("taau")
  expect(DEFAULT_SETTINGS.resolution).toBe("native")
  expect(DEFAULT_SETTINGS.autoQuality).toBe(true)
  for (const p of QUALITY_PRESETS)
    expect(applyPreset(DEFAULT_SETTINGS, p).upscaleMode).toBe("taau")
})

test("a chosen weather is there from the first frame", () => {
  for (let seed = 0; seed < 40; seed++) {
    const clear = new SkyClock(seed)
    clear.configure({ weatherLive: false, timeLive: false, fixed: "day" })
    expect(clear.state.rain).toBe(0)
    expect(clear.state.wetness).toBe(0)
    expect(clear.state.cloud).toBe(0)
    const rain = new SkyClock(seed)
    rain.configure({ weatherLive: false, timeLive: true, fixed: "day-rain" })
    expect(rain.state.rain).toBeGreaterThan(0.4)
  }
})
