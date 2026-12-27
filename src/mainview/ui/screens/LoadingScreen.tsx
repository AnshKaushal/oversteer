import { useEffect, useState } from "react"
import { Screen } from "../anim"

// Only a launch with no cached shaders takes this long.
const EXPLAIN_AFTER_MS = 6000

export function LoadingScreen({
  open,
  loadPct,
}: {
  open: boolean
  loadPct: number
}) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!open) return
    setSlow(false)
    const t = setTimeout(() => setSlow(true), EXPLAIN_AFTER_MS)
    return () => clearTimeout(t)
  }, [open])
  const pct = Math.round(Math.min(1, Math.max(0, loadPct)) * 100)
  return (
    <Screen
      open={open}
      className="absolute inset-0 z-[300] flex flex-col items-center justify-center gap-6 bg-black"
      from={{ autoAlpha: 0 }}
    >
      <img
        src={`${import.meta.env.BASE_URL || "./"}icon-new.png`}
        alt=""
        draggable={false}
        className="h-[min(48vh,460px)] w-auto mix-blend-screen"
      />
      <div className="flex items-baseline gap-1 text-[26px] font-extrabold uppercase italic tracking-[0.14em] text-white md:text-[38px]">
        Loading
        <span className="os-dot">.</span>
        <span className="os-dot">.</span>
        <span className="os-dot">.</span>
      </div>
      <div
        role="progressbar"
        aria-label="Loading"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1 w-[min(60vw,360px)] overflow-hidden bg-white/15"
      >
        <div
          className="h-full origin-left bg-white transition-transform duration-300"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <p
        className={`h-5 text-sm text-white/70 transition-opacity duration-500 ${slow ? "opacity-100" : "opacity-0"}`}
      >
        Preparing graphics for this computer. Next time takes a few seconds.
      </p>
    </Screen>
  )
}
