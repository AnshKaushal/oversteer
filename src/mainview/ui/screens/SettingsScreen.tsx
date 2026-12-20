import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { RotateCcw } from "lucide-react"
import { EASE, Screen, wipeIn } from "../anim"
import { type AppSettings, DEFAULT_SETTINGS } from "../../systems/settings"
import { GraphicsTab } from "../settings/GraphicsTab"
import { WorldTab } from "../settings/WorldTab"
import { InterfaceTab } from "../settings/InterfaceTab"
import { UpdatesTab } from "../settings/UpdatesTab"
import { ControlsGuide } from "../ControlsGuide"
import { useMenuGamepadNav } from "../useMenuGamepadNav"
import CRTWarp from "../CRTWrap"

export interface SettingsScreenProps {
  open: boolean
  settings: AppSettings
  onUpdateSettings: (next: AppSettings) => void
  onClose: () => void
}

const TABS = [
  { id: "graphics", label: "Graphics" },
  { id: "world", label: "World" },
  { id: "interface", label: "Interface" },
  { id: "controls", label: "Controls" },
  { id: "updates", label: "Updates" },
] as const
type TabId = (typeof TABS)[number]["id"]

export function SettingsScreen({
  open,
  settings,
  onUpdateSettings,
  onClose,
}: SettingsScreenProps) {
  const [tab, setTab] = useState<TabId>("graphics")
  const [confirmReset, setConfirmReset] = useState(false)
  useEffect(() => {
    if (!confirmReset) return
    const t = setTimeout(() => setConfirmReset(false), 4000)
    return () => clearTimeout(t)
  }, [confirmReset])
  const rootRef = useRef<HTMLDivElement>(null)

  const stepTab = useCallback((d: -1 | 1) => {
    setTab((t) => {
      const i = TABS.findIndex((x) => x.id === t)
      return TABS[(i + d + TABS.length) % TABS.length].id
    })
  }, [])
  useMenuGamepadNav(open, rootRef, onClose, stepTab)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [open, onClose])

  const bodyRef = useRef<HTMLDivElement>(null)
  const firstTab = useRef(true)
  useLayoutEffect(() => {
    if (firstTab.current) {
      firstTab.current = false
      return
    }
    const body = bodyRef.current
    if (!body) return
    const rows = body.querySelectorAll(`[data-panel="${tab}"] [data-set-row]`)
    if (!rows.length) return
    body.scrollTop = 0
    const tween = wipeIn(rows, { duration: 0.45, stagger: 0.03 })
    return () => {
      tween.kill()
    }
  }, [tab])

  const panel = (id: TabId) => (tab === id ? "" : "hidden")

  return (
    <Screen
      open={open}
      className="absolute inset-0 z-[120] text-white"
      from={{ autoAlpha: 0 }}
      to={{ duration: 0.5 }}
      exit={{ duration: 0.4, ease: EASE.in }}
      slash
      stagger={[
        {
          selector: "[data-set-head]",
          from: { autoAlpha: 0, x: -30 },
          to: { duration: 0.6, ease: EASE.soft, force3D: true },
        },
        {
          selector: "[data-set-tab]",
          from: { autoAlpha: 0, x: -18 },
          each: 0.06,
          delay: 0.12,
        },
        {
          selector: "[data-panel=graphics] [data-set-row]",
          from: { autoAlpha: 0, y: 14 },
          to: { duration: 0.4, ease: EASE.soft, force3D: true },
          each: 0.025,
          delay: 0.15,
        },
      ]}
    >
      <div className="relative w-full h-full" data-screen-bg>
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
      <div className="absolute inset-0 mx-auto flex h-full w-full max-w-[1600px] flex-col px-8 pb-6 pt-10 md:px-16 md:pb-8 md:pt-14">
        <div
          data-set-head
          className="flex items-end justify-between gap-4 border-b border-white/10 pb-4"
        >
          <div>
            <h1
              className="font-bold uppercase leading-none tracking-[0.04em] text-white"
              style={{ fontSize: "clamp(36px, 4vw, 48px)" }}
            >
              Settings
            </h1>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-white/20 px-4 py-1.5 font-mono text-lg font-medium text-white outline-none transition-colors hover:border-[#51a7d5] hover:text-[#51a7d5] focus-visible:border-[#51a7d5]"
          >
            Back
          </button>
        </div>

        <div className="mt-5 flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:gap-8">
          <div className="flex shrink-0 flex-col gap-4 md:w-[200px]">
            <div
              role="tablist"
              aria-label="Settings sections"
              className="no-scrollbar flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
            >
              {TABS.map(({ id, label }) => (
                <button
                  key={id}
                  data-set-tab
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`whitespace-nowrap border-b-[3px] px-3 py-2.5 text-left font-bold text-lg uppercase tracking-[0.06em] outline-none transition-colors md:border-b-0 md:border-l-[3px] ${
                    tab === id
                      ? "border-[#51a7d5] bg-white/[0.06] text-white"
                      : "border-transparent text-white/45 hover:text-white focus-visible:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                if (!confirmReset) return setConfirmReset(true)
                setConfirmReset(false)
                onUpdateSettings(DEFAULT_SETTINGS)
              }}
              className="flex items-center gap-2 px-3 py-2 text-left font-mono text-md font-medium text-white/45 outline-none transition-colors hover:text-white focus-visible:text-white"
            >
              <RotateCcw size={13} className="shrink-0" />
              {confirmReset ? "Press again to reset" : "Reset defaults"}
            </button>
          </div>

          <div
            ref={bodyRef}
            className="no-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto pr-1"
          >
            <div data-panel="graphics" className={panel("graphics")}>
              <GraphicsTab
                settings={settings}
                onUpdateSettings={onUpdateSettings}
              />
            </div>
            <div data-panel="world" className={panel("world")}>
              <WorldTab
                settings={settings}
                onUpdateSettings={onUpdateSettings}
              />
            </div>
            <div data-panel="interface" className={panel("interface")}>
              <InterfaceTab
                settings={settings}
                onUpdateSettings={onUpdateSettings}
              />
            </div>
            <div data-panel="controls" className={panel("controls")}>
              <div data-set-row className="px-4 pb-6">
                <ControlsGuide />
              </div>
            </div>
            <div data-panel="updates" className={panel("updates")}>
              <UpdatesTab />
            </div>
          </div>
        </div>
      </div>
    </Screen>
  )
}
