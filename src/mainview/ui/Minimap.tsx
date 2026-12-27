import { useEffect, useRef } from "react"
import { isPaused } from "../app/pauseState"
import type { MinimapSource } from "../maps/types"
import { minimapState } from "../systems/minimapState"

const SRC_PX = 4096
const VIEW_MIN_M = 190
const VIEW_MAX_M = 400
const SPEED_FULL_KMH = 180

const ACCENT = "#51a7d5"
const RIM = "#efefef"
const BG = "#0a0a0a"
const SEA = "#2b5b7c"

function bake(src: MinimapSource): HTMLCanvasElement {
  const c = document.createElement("canvas")
  c.width = c.height = SRC_PX
  src.paint(c.getContext("2d")!, SRC_PX)
  return c
}

function angleDelta(to: number, from: number) {
  let d = (to - from) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  else if (d <= -Math.PI) d += Math.PI * 2
  return d
}

export function Minimap() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current!
    const g = canvas.getContext("2d")!
    let raf = 0
    let bitmap: HTMLCanvasElement | null = null
    let bitmapSrc: MinimapSource | null = null
    let heading: number | null = null
    let view = VIEW_MIN_M
    let last = performance.now()
    let size = 0
    // Reading the size in the frame loop would force a page layout every frame.
    let cssSize = canvas.clientWidth
    const resized = new ResizeObserver(() => {
      cssSize = canvas.clientWidth
    })
    resized.observe(canvas)

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const src = minimapState.source
      if (!src || isPaused()) return
      if (src !== bitmapSrc) {
        bitmapSrc = src
        heading = null
        // Endless sources paint per-frame; no bitmap to bake (it would
        // be finite and the crop eventually leaves it behind).
        bitmap = src.paintWorld ? null : bake(src)
      }
      if (!bitmap && !src.paintWorld) return

      const dt = Math.min(0.1, (now - last) / 1000)
      last = now

      const dpr = window.devicePixelRatio || 1
      const want = Math.max(2, Math.round(cssSize * dpr))
      if (want !== size) {
        size = want
        canvas.width = canvas.height = want
      }

      const h = minimapState.heading
      heading =
        heading === null
          ? h
          : heading + angleDelta(h, heading) * (1 - Math.exp(-dt * 14))
      const targetView =
        VIEW_MIN_M +
        (VIEW_MAX_M - VIEW_MIN_M) *
          Math.min(1, minimapState.speedKmh / SPEED_FULL_KMH)
      view += (targetView - view) * (1 - Math.exp(-dt * 1.6))

      const c = size / 2
      const rim = Math.max(2, size * 0.022)
      const R = c - rim
      const pxPerM = R / view

      g.clearRect(0, 0, size, size)
      g.save()
      g.beginPath()
      g.arc(c, c, R, 0, Math.PI * 2)
      g.clip()
      g.fillStyle = SEA
      g.fillRect(0, 0, size, size)

      g.translate(c, c)
      g.rotate(-heading)
      g.scale(pxPerM, pxPerM)
      if (src.paintWorld) {
        // Endless world: paint in metre space around the player — a
        // baked bitmap only covers ±halfM and goes blank past it.
        src.paintWorld(g, minimapState.x, minimapState.z, view)
      } else if (bitmap) {
        // Draw only the visible source window: drawing the whole 4096px
        // bitmap as a ~10000m-wide destination silently no-ops in WebKit
        // (blank SEA disc on highway). Same crop pattern as ExpandedMap.
        const H = src.halfM
        const k = SRC_PX / (2 * H)
        const sx0 = (minimapState.x - view + H) * k
        const sy0 = (minimapState.z - view + H) * k
        const sw = view * 2 * k
        g.imageSmoothingQuality = "high"
        g.drawImage(bitmap, sx0, sy0, sw, sw, -view, -view, view * 2, view * 2)
      }
      g.setTransform(1, 0, 0, 1, 0, 0)

      const vg = g.createRadialGradient(c, c, R * 0.62, c, c, R)
      vg.addColorStop(0, "rgba(0,0,0,0)")
      vg.addColorStop(1, "rgba(0,0,0,0.45)")
      g.fillStyle = vg
      g.fillRect(0, 0, size, size)
      g.restore()

      const s = R * 0.085
      g.save()
      g.translate(c, c)
      g.beginPath()
      g.moveTo(0, -s * 1.15)
      g.lineTo(s * 0.8, s * 0.85)
      g.lineTo(0, s * 0.42)
      g.lineTo(-s * 0.8, s * 0.85)
      g.closePath()
      g.fillStyle = ACCENT
      g.strokeStyle = "#ffffff"
      g.lineWidth = Math.max(1.5, s * 0.16)
      g.lineJoin = "round"
      g.shadowColor = "rgba(0,0,0,0.6)"
      g.shadowBlur = s * 0.6
      g.fill()
      g.shadowBlur = 0
      g.stroke()
      g.restore()

      g.beginPath()
      g.arc(c, c, R + rim / 2, 0, Math.PI * 2)
      g.strokeStyle = BG
      g.lineWidth = rim
      g.stroke()
      g.beginPath()
      g.arc(c, c, R, 0, Math.PI * 2)
      g.strokeStyle = RIM
      g.lineWidth = Math.max(1.5, rim * 0.55)
      g.stroke()

      const nr = R - size * 0.045
      const nx = c - Math.sin(heading) * nr
      const ny = c - Math.cos(heading) * nr
      const nrad = size * 0.045
      g.beginPath()
      g.arc(nx, ny, nrad, 0, Math.PI * 2)
      g.fillStyle = "#e30613"
      g.fill()
      g.fillStyle = "#fff"
      g.font = `700 ${Math.round(nrad * 1.35)}px sans-serif`
      g.textAlign = "center"
      g.textBaseline = "middle"
      g.fillText("N", nx, ny + nrad * 0.06)
    }

    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      resized.disconnect()
      bitmap = null
      bitmapSrc = null
    }
  }, [])

  return (
    <div className="pointer-events-none absolute bottom-0 left-0 px-4 pb-4 select-none sm:px-6 sm:pb-5">
      <canvas
        ref={canvasRef}
        className="block aspect-square w-[clamp(150px,17vw,240px)]"
      />
    </div>
  )
}
