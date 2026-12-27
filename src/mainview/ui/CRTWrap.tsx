"use client"

import { useEffect, useMemo, useRef, type CSSProperties } from "react"
import { CrtRenderer } from "./crtRenderer"

export interface CRTWarpProps {
  color?: string
  backgroundColor?: string
  lightMode?: boolean
  speed?: number
  variation?: number
  waveAmplitude?: number
  waveFrequency?: number
  levels?: number
  columns?: number
  persistence?: number
  curvature?: number
  corners?: number
  scanlineStrength?: number
  scanlineFrequency?: number
  mask?: "aperture" | "shadow" | "slot" | "none"
  maskStrength?: number
  bloom?: number
  bloomRadius?: number
  rgbShift?: number
  noise?: number
  flicker?: number
  interference?: number
  vignette?: number
  brightness?: number
  intro?: boolean
  mouseReact?: boolean
  mouseStrength?: number
  changeOnClick?: boolean
  dpr?: number
  fps?: number
  paused?: boolean
  className?: string
  style?: CSSProperties
}

type RGB = [number, number, number]

const ROOT = "relative h-full w-full overflow-hidden"
const CANVAS = "absolute inset-0 block h-full w-full"

const MASKS: Record<string, number> = {
  none: 0,
  aperture: 1,
  shadow: 2,
  slot: 3,
}
const CELL_ASPECT = 0.56
const INTRO_SECONDS = 1.6
const FLIP_SECONDS = 0.8
const TAU = Math.PI * 2

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

const smooth = (t: number) => t * t * (3 - 2 * t)

const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

let probe: CanvasRenderingContext2D | null = null

const parseColor = (value: string, fallback: RGB | null): RGB | null => {
  if (value === "transparent") return null
  if (typeof document === "undefined") return fallback
  if (!probe) probe = document.createElement("canvas").getContext("2d")
  if (!probe) return fallback
  probe.fillStyle = "#000000"
  probe.fillStyle = value
  const text = probe.fillStyle
  if (text.startsWith("#")) {
    const hex = parseInt(text.slice(1), 16)
    return [
      ((hex >> 16) & 255) / 255,
      ((hex >> 8) & 255) / 255,
      (hex & 255) / 255,
    ]
  }
  const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(
    text,
  )
  if (!match) return fallback
  if (match[4] !== undefined && Number(match[4]) === 0) return null
  return [
    Number(match[1]) / 255,
    Number(match[2]) / 255,
    Number(match[3]) / 255,
  ]
}

const seedFor = (channel: number) => {
  const a = Math.sin(channel * 12.9898 + 1.7) * 43758.5453
  const b = Math.sin(channel * 78.233 + 4.1) * 24634.6345
  const c = Math.sin(channel * 37.719 + 2.9) * 17431.7731
  const d = Math.sin(channel * 91.113 + 0.3) * 31337.1337
  const f = (v: number) => (v - Math.floor(v)) * TAU
  return channel === 0 ? [0, 0, 0, 0] : [f(a), f(b), f(c), f(d)]
}

const introAt = (t: number) => {
  if (t >= INTRO_SECONDS) return [1, 1, 1]
  const reveal = smooth(clamp(t / INTRO_SECONDS, 0, 1))
  const warm = smooth(clamp(t / 0.6, 0, 1))
  const focus = smooth(clamp((t - 0.15) / (INTRO_SECONDS - 0.15), 0, 1))
  return [reveal, warm, focus]
}

const prefersReduced = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)

export default function CRTWarp({
  color = "#c755f7",
  backgroundColor = "#120f17",
  lightMode = false,
  speed = 0.5,
  variation = 0,
  waveAmplitude = 0.3,
  waveFrequency = 2.5,
  levels = 3,
  columns = 80,
  persistence = 0.4,
  curvature = 0.25,
  corners = 0,
  scanlineStrength = 0.6,
  scanlineFrequency = 200,
  mask = "aperture",
  maskStrength = 0.3,
  bloom = 1.5,
  bloomRadius = 1,
  rgbShift = 0.003,
  noise = 0.1,
  flicker = 0.15,
  interference = 0.2,
  vignette = 0.3,
  brightness = 1,
  intro = true,
  mouseReact = true,
  mouseStrength = 0.5,
  changeOnClick = true,
  dpr = 2,
  fps = 60,
  paused = false,
  className = "",
  style,
}: CRTWarpProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const ink = useMemo(
    (): RGB => parseColor(color, [0.78, 0.33, 0.97]) ?? [0.78, 0.33, 0.97],
    [color],
  )
  const paper = useMemo(
    () => parseColor(backgroundColor, [0.07, 0.06, 0.09]),
    [backgroundColor],
  )

  const settings = {
    ink,
    paper,
    lightMode,
    speed,
    variation,
    amplitude: Math.max(0, waveAmplitude) / 0.28,
    frequency: Math.max(0.01, waveFrequency) / 2.2,
    levels: clamp(Math.round(levels), 2, 12),
    columns: clamp(Math.round(columns), 8, 400),
    persistence: clamp(persistence, 0, 0.98),
    curve: curvature > 0.001 ? 1.1 + 0.42 / curvature : 0,
    corners: clamp(corners, 0, 1),
    scanline: clamp(scanlineStrength, 0, 1),
    lines: clamp(scanlineFrequency, 20, 1200),
    mask: MASKS[mask] ?? 0,
    maskStrength: clamp(maskStrength, 0, 1),
    bloom: Math.max(0, bloom),
    bloomRadius: Math.max(0.05, bloomRadius),
    rgbShift,
    noise: Math.max(0, noise),
    flicker: Math.max(0, flicker),
    interference: Math.max(0, interference),
    vignette: clamp(vignette, 0, 1),
    brightness: Math.max(0, brightness),
    intro,
    mouseReact,
    mouseStrength: Math.max(0, mouseStrength),
    changeOnClick,
    dpr: Math.max(0.5, dpr),
    fps: Math.max(1, fps),
    paused,
  }
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined
    const canvas = document.createElement("canvas")
    canvas.className = CANVAS
    container.appendChild(canvas)
    let gone = false
    const crt = new CrtRenderer(canvas, () => {
      state.lost = true
    })

    const state = {
      width: 1,
      height: 1,
      pixel: 1,
      time: 0,
      clock: 0,
      last: 0,
      frame: 0,
      raf: 0,
      visible: false,
      introAt: -1,
      flipAt: -1,
      flipped: true,
      channel: 0,
      pointer: [0.5, 0.5],
      magnet: [0.5, 0.5, 0, 0, 0],
      magnetGoal: 0,
      lost: false,
      quiet: 0,
      seen: null as typeof settings | null,
    }

    const updateSizes = () => {
      const { columns } = settingsRef.current
      const rows = Math.round(
        (columns * CELL_ASPECT * state.height) / Math.max(state.width, 1),
      )
      crt.setGrid(columns, clamp(rows, 4, 300))
      crt.setGlowSize(
        Math.max(1, Math.round(state.width / 4)),
        Math.max(1, Math.round(state.height / 4)),
      )
    }

    const resize = () => {
      const s = settingsRef.current
      const ratio = Math.min(window.devicePixelRatio || 1, s.dpr)
      const width = Math.max(1, Math.round(container.clientWidth * ratio))
      const height = Math.max(1, Math.round(container.clientHeight * ratio))
      state.pixel = ratio
      if (width === state.width && height === state.height) return
      state.quiet = 0
      state.width = width
      state.height = height
      crt.setSize(width, height)
    }

    const render = (dt: number, reduced: boolean) => {
      const s = settingsRef.current
      updateSizes()
      const u = crt.u
      const seed = seedFor(s.variation + state.channel)
      const introClock = state.introAt < 0 ? 0 : state.clock - state.introAt
      const [reveal, warm, focus] =
        s.intro && !reduced ? introAt(introClock) : [1, 1, 1]

      u.time.value = state.time
      u.amplitude.value = s.amplitude
      u.frequency.value = s.frequency
      u.levels.value = s.levels
      u.decay.value = reduced ? 0 : s.persistence ** (dt * 60)
      u.reveal.value = reveal
      u.rise.value = reveal < 1 ? dt / 0.22 : 1
      u.seed.value.set(seed[0], seed[1], seed[2], seed[3])
      u.sigma.value = Math.max(
        0.6,
        (u.glowSize.value.y / 48) * s.bloomRadius,
      )

      let roll = 0
      let tear = 0
      let staticNoise = 0
      let gain = 1
      if (state.flipAt >= 0) {
        const t = state.clock - state.flipAt
        if (!state.flipped && t >= 0.22) {
          state.flipped = true
          state.channel += 1
        }
        if (t >= FLIP_SECONDS) {
          state.flipAt = -1
        } else {
          const p = t / FLIP_SECONDS
          roll = easeInOut(p)
          tear = Math.sin(Math.PI * clamp(t / 0.5, 0, 1)) * 0.6
          staticNoise = Math.sin(Math.PI * clamp(t / 0.55, 0, 1)) * 0.75
          gain = 1 - 0.3 * Math.sin(Math.PI * p)
        }
      }

      const paperColor = s.paper ?? [0, 0, 0]
      u.resolution.value.set(state.width, state.height)
      u.pixel.value = state.pixel
      u.clock.value = reduced ? 0 : state.clock
      u.color.value.set(s.ink[0], s.ink[1], s.ink[2])
      u.background.value.set(paperColor[0], paperColor[1], paperColor[2])
      u.opaque.value = s.paper ? 1 : 0
      u.light.value = s.lightMode ? 1 : 0
      u.lines.value = s.lines
      u.scanline.value = s.scanline
      u.curve.value = s.curve
      u.corners.value = s.corners
      u.maskType.value = s.mask
      u.mask.value = s.maskStrength
      u.bloom.value = s.bloom
      u.brightness.value = s.brightness
      u.noise.value = s.noise
      u.flicker.value = reduced ? 0 : s.flicker
      u.interference.value = s.interference
      u.vignette.value = s.vignette
      u.shift.value = s.rgbShift
      u.warm.value = warm
      u.focus.value = focus
      u.static.value = staticNoise
      u.roll.value = roll
      u.tear.value = tear
      u.gain.value = gain
      u.magnet.value.set(
        state.magnet[0],
        1 - state.magnet[1],
        state.magnet[4] * s.mouseStrength * 2,
        0.24,
      )
      u.purity.value = s.mask > 0 ? 1 : 0
      crt.render()
    }

    const tick = (now: number) => {
      state.raf = requestAnimationFrame(tick)
      if (!state.visible || document.hidden || state.lost) {
        state.last = now
        return
      }
      const s = settingsRef.current
      const interval = 1000 / s.fps
      if (state.last && now - state.last < interval - 1) return
      const dt = state.last ? Math.min((now - state.last) / 1000, 0.1) : 1 / 60
      state.last = now
      const reduced = prefersReduced()
      state.clock += dt
      if (state.introAt < 0) state.introAt = state.clock
      if (!s.paused && !reduced) state.time += dt * s.speed

      const m = state.magnet
      const omega = TAU / 0.3
      for (let i = 0; i < 2; i++) {
        const accel =
          -omega * omega * (m[i] - state.pointer[i]) - 2 * omega * m[2 + i]
        m[2 + i] += accel * dt
        m[i] += m[2 + i] * dt
      }
      const goal = s.mouseReact && !reduced ? state.magnetGoal : 0
      m[4] += (goal - m[4]) * (1 - Math.exp(-dt / 0.18))

      const still = s.paused || reduced
      const settling =
        Math.abs(m[4] - goal) > 0.002 ||
        (m[4] > 0.002 &&
          (Math.abs(m[2]) + Math.abs(m[3]) > 0.0005 ||
            Math.abs(m[0] - state.pointer[0]) > 0.0005))
      const transient =
        state.flipAt >= 0 ||
        (s.intro && !reduced && state.clock - state.introAt < INTRO_SECONDS) ||
        settling
      if (state.seen !== s || transient || !still) state.quiet = 0
      else state.quiet += 1
      state.seen = s
      if (state.quiet > 90) return

      resize()
      render(dt, reduced)
    }

    const local = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect()
      return {
        x: (event.clientX - rect.left) / Math.max(rect.width, 1),
        y: (event.clientY - rect.top) / Math.max(rect.height, 1),
        inside:
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom,
      }
    }

    const onMove = (event: PointerEvent) => {
      const point = local(event)
      if (point.inside) {
        if (state.magnetGoal === 0 && state.magnet[4] < 0.02) {
          state.magnet[0] = point.x
          state.magnet[1] = point.y
          state.magnet[2] = 0
          state.magnet[3] = 0
        }
        state.pointer = [point.x, point.y]
      }
      state.magnetGoal = point.inside ? 1 : 0
    }

    const onLeave = () => {
      state.magnetGoal = 0
    }

    const onDown = (event: PointerEvent) => {
      const s = settingsRef.current
      if (!s.changeOnClick || event.button !== 0) return
      if (
        event.target instanceof Element &&
        event.target.closest(
          'a, button, input, textarea, select, label, [role="button"]',
        )
      )
        return
      const point = local(event)
      if (!point.inside) return
      if (prefersReduced()) {
        state.channel += 1
        return
      }
      if (state.flipAt >= 0) return
      state.flipAt = state.clock
      state.flipped = false
    }

    const visibility = new IntersectionObserver((entries) => {
      state.visible = entries.some((entry) => entry.isIntersecting)
    })
    visibility.observe(container)
    const sizes = new ResizeObserver(() => {
      state.quiet = 0
    })
    sizes.observe(container)
    window.addEventListener("pointermove", onMove, { passive: true })
    window.addEventListener("pointerdown", onDown)
    document.documentElement.addEventListener("pointerleave", onLeave)
    crt.init().then(
      () => {
        if (gone) crt.dispose()
        else state.raf = requestAnimationFrame(tick)
      },
      (e) => {
        console.warn("CRT effect unavailable", e)
        canvas.remove()
      },
    )

    return () => {
      const running = state.raf !== 0
      gone = true
      cancelAnimationFrame(state.raf)
      visibility.disconnect()
      sizes.disconnect()
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerdown", onDown)
      document.documentElement.removeEventListener("pointerleave", onLeave)
      if (running) crt.dispose()
      canvas.remove()
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className={[ROOT, className].filter(Boolean).join(" ")}
      style={style}
    />
  )
}
