import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import gsap from "gsap"
import { EASE, Screen } from "../anim"
import { quitApp } from "../../systems/updater"
import { useMenuGamepadNav } from "../useMenuGamepadNav"
import {
  BTN_DANGER,
  BTN_GHOST,
  BTN_PRIMARY,
  DIALOG_CARD,
  DIALOG_TEXT,
  DIALOG_TITLE,
} from "../dialogStyle"

const ACCENT = "#51a7d5"
const INK = "#080a0f"

type CardDef = { label: string; note: string; onClick: () => void }

function MenuCards({ defs }: { defs: CardDef[] }) {
  const cards = useRef<(HTMLButtonElement | null)[]>([])
  const sel = useRef(-1)

  const apply = useCallback((i: number, hov: boolean, instant = false) => {
    sel.current = i
    const duration = instant ? 0 : 0.4
    cards.current.forEach((el, n) => {
      if (!el) return
      const on = n === i
      const dim = hov && !on
      gsap.to(el, {
        y: on ? -28 : 0,
        scale: on ? 1.04 : dim ? 0.96 : 1,
        opacity: dim ? 0.4 : 1,
        filter: dim ? "blur(5px)" : "blur(0px)",
        backgroundColor: on ? ACCENT : "rgba(255,255,255,0.05)",
        borderColor: on ? ACCENT : "rgba(255,255,255,0.14)",
        color: on ? INK : "#ffffff",
        duration,
        ease: EASE.soft,
        overwrite: "auto",
      })
    })
  }, [])

  useLayoutEffect(() => {
    apply(-1, false, true)
    const list = cards.current
    return () => gsap.killTweensOf(list)
  }, [apply])

  const press = (i: number, down: boolean) => {
    const el = cards.current[i]
    if (!el) return
    gsap.to(el, {
      scale: down ? 0.97 : i === sel.current ? 1.04 : 1,
      duration: down ? 0.12 : 0.35,
      ease: down ? "power2.out" : "back.out(2.2)",
      overwrite: "auto",
    })
  }

  return (
    <nav
      aria-label="Main menu"
      className="grid w-full grid-cols-2 gap-3 md:grid-cols-4 md:gap-6"
      onPointerLeave={() => apply(-1, false)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          apply(-1, false)
      }}
    >
      {defs.map((d, i) => (
        <div key={d.label} data-intro-cta>
          <button
            ref={(el) => {
              cards.current[i] = el
            }}
            onClick={d.onClick}
            onPointerEnter={() => apply(i, true)}
            onFocus={() => apply(i, true)}
            onPointerDown={() => press(i, true)}
            onPointerUp={() => press(i, false)}
            onPointerCancel={() => press(i, false)}
            className="flex w-full h-36! flex-col items-start justify-end border-2 p-5 text-left rounded-2xl outline-none will-change-transform focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white md:p-8"
            style={{ height: "clamp(150px, 26vh, 280px)" }}
          >
            <span className="origin-bottom-left text-[clamp(22px,2.3vw,44px)] font-extrabold uppercase italic leading-none">
              {d.label}
            </span>
            <span className="mt-3 text-[clamp(13px,1vw,20px)] font-medium">
              {d.note}
            </span>
          </button>
        </div>
      ))}
    </nav>
  )
}

export function IntroScreen({
  open,
  onEnter,
  onOptions,
  gamepadNav = true,
}: {
  open: boolean
  onEnter: () => void
  onOptions: () => void
  gamepadNav?: boolean
}) {
  const [credits, setCredits] = useState(false)
  const [confirmQuit, setConfirmQuit] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useMenuGamepadNav(open && gamepadNav, rootRef)
  return (
    <Screen
      open={open}
      className="absolute inset-0 z-[70] bg-[#0a0a0a]/20 p-6 md:p-10 w-full"
      from={{ autoAlpha: 0 }}
      to={{ duration: 0.5 }}
      exit={{ duration: 0.45, ease: EASE.in }}
      slash
      stagger={[
        {
          selector: "[data-intro-title]",
          from: { autoAlpha: 0, x: -30 },
          to: { duration: 0.6, ease: EASE.soft, force3D: true },
        },
        { selector: "[data-intro-sub]", from: { autoAlpha: 0, x: -20 } },
        {
          selector: "[data-intro-cta]",
          from: { autoAlpha: 0, x: -20 },
          each: 0.08,
          delay: 0.2,
        },
      ]}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(0deg, rgba(8,10,15,0.8) 0%, rgba(8,10,15,0.35) 45%, rgba(8,10,15,0) 100%)",
        }}
      />
      <div ref={rootRef} className="absolute inset-0">
        <span className="pointer-events-none absolute left-5 top-5 h-5 w-5 border-l-2 border-t-2 border-white/30 md:left-8 md:top-8" />
        <span className="pointer-events-none absolute right-5 top-5 h-5 w-5 border-r-2 border-t-2 border-white/30 md:right-8 md:top-8" />
        <span className="pointer-events-none absolute bottom-5 left-5 h-5 w-5 border-b-2 border-l-2 border-white/30 md:bottom-8 md:left-8" />
        <span className="pointer-events-none absolute bottom-5 right-5 h-5 w-5 border-b-2 border-r-2 border-white/30 md:bottom-8 md:right-8" />

        <div className="relative flex h-full w-full flex-col justify-between px-8 pb-16 pt-[16vh] md:px-28 md:pb-20">
          <div data-intro-title className="relative text-center">
            <h1
              className="m-0 text-[clamp(56px,10.4vw,200px)] font-black uppercase italic leading-[0.9] tracking-[-0.05em] text-transparent"
              style={{ WebkitTextStroke: `3px ${ACCENT}` }}
            >
              OverSteer
            </h1>
            <div
              aria-hidden
              className="absolute inset-0 text-[clamp(56px,10.4vw,200px)] font-black uppercase italic leading-[0.9] tracking-[-0.05em] text-white"
              style={{ clipPath: "inset(0 0 52% 0)" }}
            >
              OverSteer
            </div>
          </div>

          <MenuCards
            defs={[
              { label: "Start game", note: "Hit the track", onClick: onEnter },
              {
                label: "Options",
                note: "Controls, graphics, audio",
                onClick: onOptions,
              },
              {
                label: "Credits",
                note: "Who made it",
                onClick: () => setCredits(true),
              },
              {
                label: "Quit game",
                note: "Exit to desktop",
                onClick: () => setConfirmQuit(true),
              },
            ]}
          />
        </div>
        <Dialog open={confirmQuit} onClose={() => setConfirmQuit(false)}>
          <h2 className={DIALOG_TITLE}>Quit game?</h2>
          <p className={DIALOG_TEXT}>Are you sure you want to exit?</p>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button
              autoFocus
              onClick={() => setConfirmQuit(false)}
              className={BTN_GHOST}
            >
              Cancel
            </button>
            <button onClick={() => void quitApp()} className={BTN_DANGER}>
              Quit
            </button>
          </div>
        </Dialog>
        <Dialog open={credits} onClose={() => setCredits(false)}>
          <h2 className={DIALOG_TITLE}>Credits</h2>
          <p className={DIALOG_TEXT}>OverSteer</p>
          <button
            autoFocus
            onClick={() => setCredits(false)}
            className={`mt-6 w-full ${BTN_PRIMARY}`}
          >
            Close
          </button>
        </Dialog>
      </div>
    </Screen>
  )
}

function Dialog({
  open,
  onClose,
  children,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const [mounted, setMounted] = useState(open)
  const backdrop = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (open) setMounted(true)
  }, [open])

  useLayoutEffect(() => {
    const b = backdrop.current
    const c = card.current
    if (!mounted || !b || !c) return
    gsap.killTweensOf([b, c])
    if (open) {
      gsap.fromTo(b, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.25 })
      gsap.fromTo(
        c,
        { autoAlpha: 0, y: 24, scale: 0.94 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.45, ease: EASE.out },
      )
    } else {
      gsap.to(c, {
        autoAlpha: 0,
        y: 12,
        scale: 0.96,
        duration: 0.22,
        ease: EASE.in,
      })
      gsap.to(b, {
        autoAlpha: 0,
        duration: 0.25,
        delay: 0.05,
        onComplete: () => setMounted(false),
      })
    }
  }, [open, mounted])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  if (!mounted) return null
  return (
    <div
      ref={backdrop}
      className="absolute inset-0 z-10 flex items-center justify-center bg-black/60 p-6"
      style={{ visibility: "hidden" }}
      onClick={onClose}
    >
      <div
        ref={card}
        className={`w-full max-w-sm ${DIALOG_CARD}`}
        style={{ visibility: "hidden" }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
