import { useEffect, useRef } from "react"
import { ArrowLeft, Minus, Plus, RotateCcw } from "lucide-react"
import type { MinimapSource } from "../maps/types"
import { minimapState } from "../systems/minimapState"

const SRC_PX = 4096
const SEA = "#2b5b7c"
const BG = "#0a0a0a"
const RIM = "#efefef"
const ACCENT = "#51a7d5"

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

export function ExpandedMap({ onClose }: { onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Escape closes the map (capture phase, so the session pause toggle
  // underneath doesn't also fire and resume the game behind the map).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.preventDefault()
      e.stopPropagation()
      onCloseRef.current()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [])
  const viewRef = useRef(0)
  const focusRef = useRef({ x: 0, z: 0 })
  const headingRef = useRef(0)
  const dragging = useRef(false)
  const dragStart = useRef({ x: 0, y: 0 })

  useEffect(() => {
    const canvas = canvasRef.current!
    const g = canvas.getContext("2d")!
    let raf = 0
    let bitmap: HTMLCanvasElement | null = null
    let bitmapSrc: MinimapSource | null = null
    let last = performance.now()

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const src = minimapState.source
      if (!src) return
      if (src !== bitmapSrc) {
        bitmapSrc = src
        // Endless sources paint per-frame; no bitmap to bake.
        bitmap = src.paintWorld ? null : bake(src)
        if (viewRef.current === 0) {
          viewRef.current = src.halfM
          focusRef.current = { x: minimapState.x, z: minimapState.z }
        }
      }
      if (!bitmap && !src.paintWorld) return

      const dt = Math.min(0.1, (now - last) / 1000)
      last = now

      const dpr = window.devicePixelRatio || 1
      const w = Math.max(2, Math.round(canvas.clientWidth * dpr))
      const h = Math.max(2, Math.round(canvas.clientHeight * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }

      const d = angleDelta(minimapState.heading, headingRef.current)
      headingRef.current += d * (1 - Math.exp(-dt * 14))

      if (!dragging.current) {
        focusRef.current = { x: minimapState.x, z: minimapState.z }
      }

      const view = viewRef.current
      if (view <= 0) return

      const c = w / 2
      const cy = h / 2
      const s = Math.min(w, h) / 2
      const rim = Math.max(2, s * 0.022)
      const R = s - rim
      const scale = R / view

      g.clearRect(0, 0, w, h)
      g.save()
      g.beginPath()
      g.arc(c, cy, R, 0, Math.PI * 2)
      g.clip()
      g.fillStyle = SEA
      g.fillRect(0, 0, w, h)

      g.translate(c, cy)
      g.rotate(-headingRef.current)
      g.scale(scale, scale)
      if (src.paintWorld) {
        // Endless world: paint in metre space around the focus — a
        // baked bitmap only covers ±halfM and goes blank past it.
        src.paintWorld(g, focusRef.current.x, focusRef.current.z, view)
      } else if (bitmap) {
        const H = src.halfM
        const k = SRC_PX / (2 * H)

        const sx0 = (focusRef.current.x - view + H) * k
        const sy0 = (focusRef.current.z - view + H) * k
        const sw = view * 2 * k
        const sh = view * 2 * k

        g.drawImage(bitmap, sx0, sy0, sw, sh, -view, -view, view * 2, view * 2)
      }

      g.setTransform(1, 0, 0, 1, 0, 0)
      g.restore()

      const arrowSize = R * 0.04
      g.save()
      g.translate(c, cy)
      g.beginPath()
      g.moveTo(0, -arrowSize * 1.15)
      g.lineTo(arrowSize * 0.8, arrowSize * 0.85)
      g.lineTo(0, arrowSize * 0.42)
      g.lineTo(-arrowSize * 0.8, arrowSize * 0.85)
      g.closePath()
      g.fillStyle = ACCENT
      g.strokeStyle = "#ffffff"
      g.lineWidth = Math.max(1.5, arrowSize * 0.16)
      g.lineJoin = "round"
      g.shadowColor = "rgba(0,0,0,0.6)"
      g.shadowBlur = arrowSize * 0.6
      g.fill()
      g.shadowBlur = 0
      g.stroke()
      g.restore()

      g.beginPath()
      g.arc(c, cy, R + rim / 2, 0, Math.PI * 2)
      g.strokeStyle = BG
      g.lineWidth = rim
      g.stroke()
      g.beginPath()
      g.arc(c, cy, R, 0, Math.PI * 2)
      g.strokeStyle = RIM
      g.lineWidth = Math.max(1.5, rim * 0.55)
      g.stroke()

      const nr = R - s * 0.045
      const nx = c - Math.sin(headingRef.current) * nr
      const ny = cy - Math.cos(headingRef.current) * nr
      const nrad = s * 0.045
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
      bitmap = null
      bitmapSrc = null
    }
  }, [minimapState.source])

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragging.current = true
    dragStart.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging.current) return
    const canvas = e.currentTarget
    const dpr = window.devicePixelRatio || 1
    const s = Math.min(canvas.clientWidth, canvas.clientHeight) / 2
    const scale = s / viewRef.current
    const dx = (e.clientX - dragStart.current.x) / (scale * dpr)
    const dy = (e.clientY - dragStart.current.y) / (scale * dpr)
    const hr = headingRef.current
    const ddx = dx / scale
    const ddy = dy / scale
    const cosm = Math.cos(-hr)
    const sinm = Math.sin(-hr)
    const dxw = cosm * ddx + sinm * ddy
    const dzw = -sinm * ddx + cosm * ddy
    focusRef.current = {
      x: focusRef.current.x + dxw,
      z: focusRef.current.z + dzw,
    }
    dragStart.current = { x: e.clientX, y: e.clientY }
  }
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragging.current = false
    e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const factor = Math.exp(-e.deltaY * 0.001)
    viewRef.current = Math.max(
      200,
      Math.min(5000, (viewRef.current || 2500) * factor),
    )
  }
  const zoomIn = () => {
    viewRef.current = Math.max(200, (viewRef.current || 2500) * 0.8)
  }
  const zoomOut = () => {
    viewRef.current = Math.min(5000, (viewRef.current || 2500) * 1.25)
  }
  const resetZoom = () => {
    const src = minimapState.source
    if (src) viewRef.current = src.halfM
  }

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/90 flex items-center justify-center select-none"
      onClick={onClose}
    >
      <div
        className="relative w-full h-full flex flex-col items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
          className="absolute left-4 top-4 z-10 flex items-center gap-2 px-3 py-2 bg-[#0a0a0a]/80 border border-white/20 text-white/80 hover:bg-white/10 hover:text-white rounded-lg backdrop-blur transition-colors"
        >
          <ArrowLeft size={20} strokeWidth={2.5} />
          <span className="font-bold uppercase tracking-wide text-sm">
            Back
          </span>
        </button>

        <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation()
              zoomOut()
            }}
            className="p-2 bg-[#0a0a0a]/80 border border-white/20 text-white/80 hover:bg-white/10 hover:text-white rounded-lg backdrop-blur transition-colors"
            aria-label="Zoom out"
          >
            <Minus size={20} strokeWidth={2.5} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              zoomIn()
            }}
            className="p-2 bg-[#0a0a0a]/80 border border-white/20 text-white/80 hover:bg-white/10 hover:text-white rounded-lg backdrop-blur transition-colors"
            aria-label="Zoom in"
          >
            <Plus size={20} strokeWidth={2.5} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              resetZoom()
            }}
            className="p-2 bg-[#0a0a0a]/80 border border-white/20 text-white/80 hover:bg-white/10 hover:text-white rounded-lg backdrop-blur transition-colors"
            aria-label="Reset zoom"
          >
            <RotateCcw size={20} strokeWidth={2.5} />
          </button>
        </div>

        <canvas
          ref={canvasRef}
          className="block h-full w-full"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          onWheel={onWheel}
        />
      </div>
    </div>
  )
}
