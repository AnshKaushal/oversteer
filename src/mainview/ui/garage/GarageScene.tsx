import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"
import {
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  Settings,
  TriangleAlert,
} from "lucide-react"
import {
  RACE_COUNTS,
  RACE_DISTANCES_KM,
  type TrafficLevel,
} from "../../systems/RaceTypes"
import {
  DAY_PHASE_LABELS,
  phaseOf,
  type TimeOfDayMode,
} from "../../constants/timeOfDay"
import type { CarDefinition } from "../../data/schema"
import { numberToHex } from "../../systems/carTint"
import type { AAMode } from "../../systems/gpuPost"
import { dyno } from "../../systems/dyno"
import { EASE, Screen } from "../anim"
import CRTWarp from "../CRTWrap"
import { PaintPicker } from "../PaintPicker"
import { CarPreview } from "./CarPreview"
import { TuneBoard } from "./TuneBoard"
import { DynoHud } from "./DynoHud"
import { DriveBoard, RaceBoard, SpecsBoard } from "./boards"
import { ACCENT, BoardHeader, MOD, accentFill } from "./kit"
import { useCarStats } from "./useCarStats"
import { useMenuGamepadNav } from "../useMenuGamepadNav"
import { useDynoPad } from "./useGarageNav"

export interface GarageSceneProps {
  open: boolean
  cars: CarDefinition[]
  carId: string
  onPrevCar: () => void
  onNextCar: () => void
  paint: number | null
  onPaint: (color: number | null) => void
  rivals: number
  onRivals: (n: (typeof RACE_COUNTS)[number]) => void
  distanceKm: number
  onDistance: (km: (typeof RACE_DISTANCES_KM)[number]) => void
  lapMode: boolean
  pool: string[]
  onTogglePool: (id: string) => void
  traffic: TrafficLevel
  onTraffic: (level: TrafficLevel) => void
  racesEnabled: boolean
  trafficEnabled: boolean
  mapPicker: ReactNode
  timeOfDay?: TimeOfDayMode
  onTimeOfDay: (tod: TimeOfDayMode) => void
  onFreeDrive: () => void
  onStartRace: () => void
  onOpenMultiplayer: () => void
  onOpenSettings: () => void
  onBack: () => void
  gamepadNav?: boolean
  /** Post FX for the car preview, mirroring Graphics settings. */
  bloom?: number
  ao?: number
  aaMode?: AAMode
}

type PanelId = "paint" | "specs" | "tune" | "race" | "drive" | "dyno"

const PANEL_LABEL: Record<PanelId, string> = {
  paint: "Color",
  specs: "Specs",
  tune: "Tuning",
  race: "Race setup",
  drive: "Drive",
  dyno: "Dyno",
}

const PANEL_SIDE: Record<PanelId, "left" | "right"> = {
  paint: "left",
  specs: "left",
  tune: "left",
  race: "right",
  drive: "right",
  dyno: "right",
}

const PANEL_WIDTH: Record<PanelId, string> = {
  paint: "w-[min(640px,92vw)] md:w-[min(640px,58vw)]",
  specs: "w-[min(680px,92vw)] md:w-[min(680px,60vw)]",
  tune: "w-[min(920px,94vw)] md:w-[min(920px,68vw)]",
  race: "w-[min(820px,94vw)] md:w-[min(820px,64vw)]",
  drive: "w-[min(560px,92vw)] md:w-[min(560px,52vw)]",
  dyno: "",
}

const css = `
[data-pad-focus]{outline:2px solid #51a7d5;outline-offset:3px}
@keyframes garagePanelL{from{opacity:0;transform:translateX(-28px)}to{opacity:1;transform:none}}
@keyframes garagePanelR{from{opacity:0;transform:translateX(28px)}to{opacity:1;transform:none}}
.garage-panel-l{animation:garagePanelL .38s cubic-bezier(.22,.9,.24,1) both}
.garage-panel-r{animation:garagePanelR .38s cubic-bezier(.22,.9,.24,1) both}
`

const hudBtn =
  "relative z-[90] flex items-center gap-2 rounded-lg border border-white/20 bg-black/45 px-4 py-1.5 text-[16px] font-semibold uppercase tracking-[0.04em] text-white backdrop-blur-md transition hover:border-[#51a7d5] hover:text-[#51a7d5] active:scale-95"

function Card({
  title,
  summary,
  onOpen,
}: {
  title: string
  summary: ReactNode
  onOpen: () => void
}) {
  return (
    <button
      data-garage-card
      onClick={onOpen}
      aria-expanded={false}
      className="group w-full rounded-2xl border border-white/15 bg-black/45 px-4 py-3.5 text-left backdrop-blur-md transition-all duration-200 outline-none hover:-translate-y-0.5 hover:border-[#51a7d5] focus-visible:border-[#51a7d5] active:scale-[0.98]"
    >
      <span className="flex items-center justify-between">
        <span className="text-[19px] font-extrabold uppercase italic leading-none tracking-[0.04em] text-white">
          {title}
        </span>
        <ChevronRight
          size={18}
          className="shrink-0 text-white/40 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-[#51a7d5]"
        />
      </span>
      <span className="mt-1.5 block truncate text-[14px] font-medium text-white/55">
        {summary}
      </span>
    </button>
  )
}

function ToggleChip({
  on,
  onClick,
  icon,
  label,
  title,
}: {
  on: boolean
  onClick: () => void
  icon: ReactNode
  label: string
  title?: string
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-bold uppercase tracking-[0.06em] backdrop-blur-md transition active:scale-95 ${
        on
          ? "border-transparent text-[#080a0f]"
          : "border-white/20 bg-black/45 text-white/60 hover:text-white"
      }`}
      style={on ? { background: accentFill } : undefined}
    >
      {icon}
      {label}
    </button>
  )
}

export function GarageScene(p: GarageSceneProps) {
  const [open, setOpen] = useState<PanelId | null>(null)
  const [lightsOn, setLightsOn] = useState(false)
  const [hazardsOn, setHazardsOn] = useState(false)
  const idx = Math.max(
    0,
    p.cars.findIndex((c) => c.id === p.carId),
  )
  const car = p.cars[idx] ?? p.cars[0]
  const carId = p.carId
  const { fx, peaks, modified } = useCarStats(carId)

  useEffect(() => {
    if (open !== "dyno" || !carId) return
    dyno.enter(carId)
    return () => dyno.leave()
  }, [open, carId])

  const rootRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const navOn = p.open && (p.gamepadNav ?? true)
  useMenuGamepadNav(
    navOn && !open,
    rootRef as RefObject<HTMLElement | null>,
    p.onBack,
    (d) =>
    d < 0 ? p.onPrevCar() : p.onNextCar(),
  )
  useMenuGamepadNav(
    navOn && !!open,
    panelRef,
    () => (open === "dyno" ? setOpen("tune") : setOpen(null)),
    open === "dyno" ? (d) => dyno.shift(d) : undefined,
  )
  useDynoPad(open === "dyno")

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) setOpen(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  // H / "/" mirror the in-game headlight and hazard toggles.
  useEffect(() => {
    if (!p.open || !(p.gamepadNav ?? true)) return undefined
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (
        t &&
        (t.isContentEditable ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          (t.tagName === "INPUT" &&
            (t as HTMLInputElement).type === "text"))
      )
        return
      if (e.code === "KeyH") setLightsOn((v) => !v)
      else if (e.code === "Slash") setHazardsOn((v) => !v)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [p.open, p.gamepadNav])

  const side = open ? PANEL_SIDE[open] : null
  const panelContent: ReactNode =
    open === "paint" ? (
      <>
        <BoardHeader title="Color" />
        <div className="mt-5 [&_button]:cursor-pointer">
          <PaintPicker value={p.paint} showStock onPick={p.onPaint} />
        </div>
      </>
    ) : open === "specs" && car ? (
      <SpecsBoard car={car} />
    ) : open === "tune" && car ? (
      <TuneBoard car={car} onDyno={() => setOpen("dyno")} />
    ) : open === "race" ? (
      <RaceBoard {...p} />
    ) : open === "drive" ? (
      <DriveBoard {...p} />
    ) : null

  return (
    <Screen
      open={p.open}
      className="absolute inset-0 overflow-hidden text-white"
      from={{ autoAlpha: 0 }}
      exit={{ duration: 0.26, ease: EASE.in }}
    >
      <style>{css}</style>
      <div ref={rootRef} className="absolute inset-0 bg-[#120f17]">
      <div className="absolute inset-0">
        <CRTWarp
          color="#e8ecff"
          backgroundColor="#120f17"
          mask="shadow"
          curvature={0.5}
          persistence={0.25}
          lightMode={false}
          speed={0.6}
          variation={0}
          waveAmplitude={0.3}
          waveFrequency={2.5}
          levels={5}
          columns={96}
          corners={0}
          scanlineStrength={0.55}
          scanlineFrequency={240}
          maskStrength={0.55}
          bloom={1.3}
          bloomRadius={1}
          rgbShift={0.004}
          noise={0.1}
          flicker={0.15}
          interference={0.2}
          vignette={0.5}
          brightness={1}
          intro
          mouseReact={false}
          changeOnClick={false}
          dpr={2}
          paused={false}
        />
      </div>

      <div className="pointer-events-auto absolute inset-0">
        {car && (
          <CarPreview
            car={car}
            paint={p.paint}
            spinning={open === "dyno"}
            interactive={!open}
            lightsOn={lightsOn}
            hazardsOn={hazardsOn}
            bloom={p.bloom}
            ao={p.ao}
            aaMode={p.aaMode}
          />
        )}
      </div>

      <span className="pointer-events-none absolute top-5 left-5 z-[90] h-5 w-5 border-t-2 border-l-2 border-white/30 md:top-8 md:left-8" />
      <span className="pointer-events-none absolute top-5 right-5 z-[90] h-5 w-5 border-t-2 border-r-2 border-white/30 md:top-8 md:right-8" />
      <span className="pointer-events-none absolute bottom-5 left-5 z-[90] h-5 w-5 border-b-2 border-l-2 border-white/30 md:bottom-8 md:left-8" />
      <span className="pointer-events-none absolute right-5 bottom-5 z-[90] h-5 w-5 border-r-2 border-b-2 border-white/30 md:right-8 md:bottom-8" />

      <div className="absolute top-4 left-4 z-[90] flex gap-2 md:top-6 md:left-6">
        <button
          onClick={p.onOpenSettings}
          title="Graphics & Resolution Settings"
          className={hudBtn}
        >
          <Settings size={14} />
        </button>
        <button
          onClick={p.onBack}
          title="Back to main screen"
          className={hudBtn}
        >
          <ChevronLeft size={14} />
          Menu
        </button>
      </div>

      <div className="absolute top-1/2 left-4 z-[70] flex w-[228px] -translate-y-1/2 flex-col gap-3 md:left-8 xl:w-[288px]">
        <Card
          title="Color"
          summary={
            p.paint === null ? (
              "Stock paint"
            ) : (
              <span className="flex items-center gap-2">
                <span
                  className="inline-block h-3.5 w-3.5 rounded border border-white/40"
                  style={{ background: numberToHex(p.paint) }}
                />
                {numberToHex(p.paint).toUpperCase()}
              </span>
            )
          }
          onOpen={() => setOpen("paint")}
        />
        <Card
          title="Specs"
          summary={`${Math.round(peaks.powerHP)} hp · 0–100 ${fx.zeroTo100.toFixed(1)}s`}
          onOpen={() => setOpen("specs")}
        />
        <Card
          title="Tuning"
          summary={
            modified ? (
              <span style={{ color: MOD }}>Modified</span>
            ) : (
              "Stock tuning"
            )
          }
          onOpen={() => setOpen("tune")}
        />
      </div>

      <div className="absolute top-1/2 right-4 z-[70] flex w-[228px] -translate-y-1/2 flex-col gap-3 md:right-8 xl:w-[288px]">
        <Card
          title="Race setup"
          summary={
            p.racesEnabled
              ? `${p.rivals} rivals · ${p.lapMode ? `${p.distanceKm} laps` : `${p.distanceKm} km`} · ${DAY_PHASE_LABELS[phaseOf(p.timeOfDay ?? "day")]}`
              : "Free-roam setup"
          }
          onOpen={() => setOpen("race")}
        />
        <Card
          title="Drive"
          summary={
            p.racesEnabled ? "Race · Multiplayer · Free roam" : "Free roam"
          }
          onOpen={() => setOpen("drive")}
        />
      </div>

      {open && open !== "dyno" && (
        <>
          <div
            className="absolute inset-0 z-[80]"
            onClick={() => setOpen(null)}
          />
          <div
            className={`pointer-events-none absolute inset-0 z-[85] flex items-center ${
              side === "left"
                ? "justify-start pl-3 md:pl-8"
                : "justify-end pr-3 md:pr-8"
            }`}
          >
            <section
              ref={(el) => {
                panelRef.current = el
              }}
              aria-label={PANEL_LABEL[open]}
              className={`pointer-events-auto max-h-[calc(100dvh-170px)] overflow-y-auto no-scrollbar rounded-2xl border border-white/15 bg-[#0a0a0f]/90 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.65)] backdrop-blur-xl md:p-6 ${PANEL_WIDTH[open]} ${
                side === "left" ? "garage-panel-l" : "garage-panel-r"
              }`}
            >
              {panelContent}
            </section>
          </div>
        </>
      )}

      {open === "dyno" && car && (
        <div
          ref={(el) => {
            panelRef.current = el
          }}
        >
          <DynoHud carName={car.name} onOpenTune={() => setOpen("tune")} />
        </div>
      )}

      {open && (
        <button
          onClick={() => setOpen(null)}
          className={`${hudBtn} absolute top-4 left-1/2 z-[96] -translate-x-1/2 md:top-6`}
        >
          <ChevronLeft size={14} />
          Garage
          <span className="text-white/35">/</span>
          <span style={{ color: ACCENT }}>{PANEL_LABEL[open]}</span>
        </button>
      )}

      {!open && (
        <>
          <div className="absolute bottom-24 left-1/2 z-[90] flex -translate-x-1/2 gap-2">
            <ToggleChip
              on={lightsOn}
              onClick={() => setLightsOn((v) => !v)}
              icon={<Lightbulb size={14} />}
              label="Lights"
              title="Headlights (H)"
            />
            <ToggleChip
              on={hazardsOn}
              onClick={() => setHazardsOn((v) => !v)}
              icon={<TriangleAlert size={14} />}
              label="Hazards"
              title="Hazard indicators (/)"
            />
          </div>
          <div className="absolute bottom-5 left-1/2 z-[90] flex -translate-x-1/2 items-center gap-1.5 rounded-xl border border-white/20 bg-black/45 py-1.5 pr-1.5 pl-1.5 backdrop-blur-md">
            <button
              onClick={p.onPrevCar}
              aria-label="Previous car"
              data-car-arrow
              className="rounded-lg p-2 text-white transition hover:bg-white/10 active:scale-95"
            >
              <ChevronLeft size={18} />
            </button>
            <span
              className="rounded-lg px-3 py-0.5 text-[18px] font-extrabold text-[#080a0f] tabular-nums"
              style={{ background: accentFill }}
            >
              {idx + 1} / {p.cars.length}
            </span>
            <span className="px-2 text-[24px] font-extrabold tracking-[0.04em] text-white uppercase italic">
              {car?.name}
            </span>
            <button
              onClick={p.onNextCar}
              aria-label="Next car"
              data-car-arrow
              className="rounded-lg p-2 text-white transition hover:bg-white/10 active:scale-95"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </>
      )}
      </div>
    </Screen>
  )
}
