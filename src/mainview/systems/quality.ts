import type { AppSettings } from "./settings"

export type QualityPreset = "low" | "medium" | "high" | "ultra"
export const QUALITY_PRESETS: QualityPreset[] = [
  "low",
  "medium",
  "high",
  "ultra",
]

export type EffectKey = "bloom" | "ambientOcclusion" | "wetReflections"

export interface EffectOption {
  key: EffectKey
  label: string
  hint: string
  def: number
}

export const EFFECT_OPTIONS: EffectOption[] = [
  {
    key: "bloom",
    label: "Bloom & light glow",
    hint: "Glow around headlights, tail lights and bright highlights",
    def: 0,
  },
  {
    key: "ambientOcclusion",
    label: "Ambient occlusion",
    hint: "Soft contact shading in corners and under objects",
    def: 30,
  },
  {
    key: "wetReflections",
    label: "Wet road reflections",
    hint: "Reflection detail in puddles when it rains",
    def: 40,
  },
]

type Bundle = Pick<
  AppSettings,
  | "renderScale"
  | "upscaler"
  | "upscaleMode"
  | "shadows"
  | "shadowQuality"
  | "vegetation"
  | "drawDistance"
  | "fog"
  | "streetLights"
  | EffectKey
>

const BUNDLES: Record<QualityPreset, Bundle> = {
  low: {
    renderScale: 60,
    upscaler: true,
    upscaleMode: "taau",
    shadows: false,
    shadowQuality: 25,
    vegetation: 25,
    drawDistance: 40,
    fog: "heavy",
    streetLights: false,
    bloom: 0,
    ambientOcclusion: 0,
    wetReflections: 0,
  },
  medium: {
    renderScale: 75,
    upscaler: true,
    upscaleMode: "taau",
    shadows: true,
    shadowQuality: 50,
    vegetation: 60,
    drawDistance: 70,
    fog: "normal",
    streetLights: true,
    bloom: 25,
    ambientOcclusion: 0,
    wetReflections: 25,
  },
  high: {
    renderScale: 100,
    upscaler: true,
    upscaleMode: "taau",
    shadows: true,
    shadowQuality: 75,
    vegetation: 100,
    drawDistance: 100,
    fog: "normal",
    streetLights: true,
    bloom: 35,
    ambientOcclusion: 30,
    wetReflections: 40,
  },
  ultra: {
    renderScale: 100,
    upscaler: true,
    upscaleMode: "taau",
    shadows: true,
    shadowQuality: 100,
    vegetation: 100,
    drawDistance: 100,
    fog: "light",
    streetLights: true,
    bloom: 45,
    ambientOcclusion: 55,
    wetReflections: 70,
  },
}

export function autoCeiling(p: QualityPreset | undefined): number {
  return p === "low" ? 60 : 100
}

export function applyPreset(s: AppSettings, p: QualityPreset): AppSettings {
  return { ...s, ...BUNDLES[p], qualityPreset: p }
}

type StepKey = "shadowQuality" | "vegetation"

export type AutoState = Pick<
  AppSettings,
  "renderScale" | "resolution" | StepKey
>

const STEPS: { key: StepKey; low: number; def: number }[] = [
  { key: "shadowQuality", low: 50, def: 100 },
  { key: "vegetation", low: 60, def: 100 },
]

export interface AutoSample {
  cpuMs: number
  frameMs: number
  now: number
}

const WINDOW_MS = 1000
const FRAME_60 = 1000 / 60
/**
 * The slowest frames of a second are left out: memory clean-ups and other
 * programs make a few late on any computer, and fewer pixels cannot fix those.
 */
const STRAY = 0.1
/** Typical frame over budget by this much: too slow. */
const OVER = 1.06
/** Typical frame within this much of the budget: as smooth as it gets. */
const SMOOTH = 1.03
const CPU_BOUND = 0.85
/** Where a drop aims to land, as a share of the frame budget. */
const TARGET_FRAC = 0.85
const SCALE_STEP = 5
const UP_HOLD_MS = 8000
/** One rough second can be a burst of hitches; several are a pattern. */
const SLOW_SECONDS = 3
/** Frames this much over budget need help sooner. */
const SEVERE = 1.4
const SEVERE_SECONDS = 2
/** A lower scale must make frames at least this much shorter to be worth it. */
const HELPED = 0.95
/** Smaller cuts than this are too slight to judge by their effect. */
const CLEAR_CUT = 0.9
const RETRY_MS = 60_000

/**
 * Trades image quality for frame rate: render scale first, then the output
 * resolution, then shadows and vegetation. Gives it back when there is room.
 *
 * Judges only by the frames that reach the screen. GPU timestamps are no use
 * here: Apple GPUs overlap their passes, so the sum can read 50 ms while the
 * game runs at 60 FPS, and compute work (the FSR upscalers) is left out.
 */
export class AutoQuality {
  private frames: number[] = []
  private cpu: number[] = []
  private windowStart = 0
  private changed = false
  private raised = false
  /** A scale that proved too slow, not tried again before `retryAt`. */
  private limit = 100
  private retryAt = 0
  private retryMs = RETRY_MS
  private headroom = 0
  private slowSeconds = 0
  /** What the last cut in scale started from, until its effect is known. */
  private trial: { scale: number; mean: number } | null = null
  /** Until then the scale is known not to be what makes frames late. */
  private pixelsFineUntil = 0
  private overAtFloor = 0
  private stage = 0
  private base: Partial<Record<StepKey, number>> = {}
  static readonly MIN_SCALE = 50

  tick(
    m: AutoSample,
    s: AutoState,
    ceiling: number,
    capMs = 0,
  ): Partial<AutoState> | null {
    // Longer gaps are loading or a hidden window, not slow drawing.
    if (m.frameMs > 0 && m.frameMs <= 250) {
      this.frames.push(m.frameMs)
      this.cpu.push(m.cpuMs)
    }
    if (!this.windowStart) this.windowStart = m.now
    if (m.now - this.windowStart < WINDOW_MS) return null
    this.windowStart = m.now
    const { frames, cpu } = this
    this.frames = []
    this.cpu = []
    // The window right after a change still holds frames from before it.
    if (this.changed) {
      this.changed = false
      return null
    }
    if (frames.length < 8) return null

    // A frame rate limit below 60 leaves more time per frame, not less.
    const budget = Math.max(capMs, FRAME_60)
    frames.sort((a, b) => a - b)
    const typical = frames.slice(0, Math.ceil(frames.length * (1 - STRAY)))
    const mean = typical.reduce((a, b) => a + b, 0) / typical.length

    if (mean > budget * OVER) {
      this.headroom = 0
      const wait = mean < budget * SEVERE ? SLOW_SECONDS : SEVERE_SECONDS
      if (++this.slowSeconds < wait) return null
      this.slowSeconds = 0
      if (this.raised) {
        this.raised = false
        this.limit = Math.max(
          AutoQuality.MIN_SCALE,
          s.renderScale - SCALE_STEP,
        )
        this.retryAt = m.now + this.retryMs
        this.retryMs *= 2
        // Straight back to what worked.
        if (this.limit < s.renderScale)
          return this.change({ renderScale: this.limit })
      }
      // Fewer pixels cannot help when the CPU is what is late.
      const busy = cpu.sort((a, b) => a - b)[cpu.length >> 1]
      const { trial } = this
      this.trial = null
      if (busy > budget * CPU_BOUND) return this.lowerDetail(s)
      if (trial && mean > trial.mean * HELPED) {
        // Fewer pixels did not help, so something else is late. Give the
        // sharpness back instead of cutting further.
        this.pixelsFineUntil = m.now + RETRY_MS
        return this.change({ renderScale: trial.scale })
      }
      if (m.now < this.pixelsFineUntil) return this.lowerDetail(s)
      const patch = this.lower(s, mean / budget)
      if ((patch?.renderScale ?? 100) <= s.renderScale * CLEAR_CUT && !patch?.resolution)
        this.trial = { scale: s.renderScale, mean }
      return patch
    }
    this.overAtFloor = 0
    this.slowSeconds = 0
    this.trial = null
    // Not smooth, but not slow either: leave the picture alone.
    if (mean > budget * SMOOTH) return null
    this.headroom += WINDOW_MS
    if (this.headroom < UP_HOLD_MS) return null
    this.headroom = 0
    // Smooth for the whole hold, so the last raise was fine.
    this.raised = false
    const limit = m.now < this.retryAt ? this.limit : 100
    return this.raise(s, Math.min(ceiling, limit))
  }

  private change(patch: Partial<AutoState>, raised = false) {
    this.changed = true
    this.raised = raised
    return patch
  }

  private lower(s: AutoState, load: number): Partial<AutoState> | null {
    const { MIN_SCALE } = AutoQuality
    if (s.renderScale > MIN_SCALE) {
      // Cost follows the pixel count, the square of the scale. Jump straight
      // to the estimate: many small steps mean seconds of stutter.
      const fit = Math.floor(s.renderScale * Math.sqrt(TARGET_FRAC / load))
      return this.change({
        renderScale: Math.max(
          MIN_SCALE,
          Math.min(s.renderScale - SCALE_STEP, fit),
        ),
      })
    }
    if (++this.overAtFloor < 2) return null
    this.overAtFloor = 0
    // The upscaler's own cost follows the output size, which the scale leaves
    // alone. Not undone later: switching back and forth would be visible.
    if (s.resolution === "native")
      return this.change({ resolution: "1080p", renderScale: 75 })
    return this.lowerDetail(s)
  }

  private lowerDetail(s: AutoState): Partial<AutoState> | null {
    while (this.stage < STEPS.length) {
      const st = STEPS[this.stage++]
      const cur = s[st.key] ?? st.def
      if (cur > st.low) {
        this.base[st.key] = cur
        return this.change({ [st.key]: st.low })
      }
    }
    return null
  }

  private raise(s: AutoState, ceiling: number): Partial<AutoState> | null {
    while (this.stage > 0) {
      const st = STEPS[--this.stage]
      const b = this.base[st.key]
      if (b !== undefined) {
        delete this.base[st.key]
        return this.change({ [st.key]: b }, true)
      }
    }
    if (s.renderScale >= ceiling) return null
    return this.change(
      { renderScale: Math.min(ceiling, s.renderScale + SCALE_STEP) },
      true,
    )
  }
}
