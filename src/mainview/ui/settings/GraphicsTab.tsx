import {
  type ResolutionId,
  getResolutionPresets,
  calculateResolution,
} from "../../systems/settings"
import { AA_MODES } from "../../systems/gpuPost"
import {
  QUALITY_PRESETS,
  EFFECT_OPTIONS,
  applyPreset,
} from "../../systems/quality"
import { moveToDisplay } from "../../systems/updater"
import { currentDisplayId, useDisplays } from "../DisplayPicker"
import {
  Choice,
  Dropdown,
  PresetCards,
  Section,
  Slider,
  Toggle,
} from "./controls"
import type { TabProps } from "./types"
import { useViewport } from "./useViewport"

export function GraphicsTab({ settings, onUpdateSettings }: TabProps) {
  const displays = useDisplays()
  const viewport = useViewport()
  const presets = getResolutionPresets()
  const nativeDims = calculateResolution("native", viewport.w, viewport.h, 100)
  const nativePixels = nativeDims.width * nativeDims.height
  const currentDims = calculateResolution(
    settings.resolution,
    viewport.w,
    viewport.h,
    settings.renderScale,
  )
  const reductionPct = Math.round(
    Math.max(
      0,
      (1 - (currentDims.width * currentDims.height) / nativePixels) * 100,
    ),
  )
  const set = (patch: Partial<typeof settings>) =>
    onUpdateSettings({ ...settings, ...patch })
  const aa = settings.antiAliasing ?? "smaa"
  const resolutionIdx = Math.max(
    0,
    presets.findIndex(
      (p) =>
        p.id === settings.resolution ||
        (p.height !== null && settings.resolution === `${p.height}p`),
    ),
  )

  return (
    <>
      <div
        data-set-row
        className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-2 px-4"
      >
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.3em] text-white/40">
            Render target
          </div>
          <div className="font-disp text-[32px] font-extrabold italic leading-tight tabular-nums text-white">
            {currentDims.label}
            {settings.renderScale < 100 && (
              <span className="ml-3 text-[13px] font-bold not-italic text-amber-300">
                {settings.renderScale}% scale
              </span>
            )}
          </div>
        </div>
        <div
          className={`text-md font-semibold ${
            reductionPct > 0 ? "text-emerald-400" : "text-white/40"
          }`}
        >
          {reductionPct > 0
            ? `~${reductionPct}% fewer pixels than native`
            : "Full native load"}
        </div>
      </div>

      <PresetCards
        options={[...QUALITY_PRESETS]}
        value={settings.qualityPreset ?? QUALITY_PRESETS[0]}
        onChange={(p) => onUpdateSettings(applyPreset(settings, p))}
      />

      <Section title="Display">
        {displays.length > 1 && (
          <Choice
            label="Monitor"
            options={displays.map((d, i) => ({
              id: d.id,
              label: `${i + 1}${d.isPrimary ? " · Primary" : ""}`,
            }))}
            value={settings.displayId ?? currentDisplayId(displays) ?? -1}
            onChange={(id) => {
              set({ displayId: id })
              void moveToDisplay(id)
            }}
          />
        )}
        <Dropdown
          label="Resolution"
          hint={`Display ${viewport.w} × ${viewport.h}`}
          options={presets.map((p) => ({
            id: p.id as ResolutionId,
            label: `${p.name} · ${p.badge}`,
          }))}
          value={
            (presets[resolutionIdx]?.id ?? settings.resolution) as ResolutionId
          }
          onChange={(id) => set({ resolution: id })}
        />
        <Choice
          label="Upscaler"
          options={[
            { id: "off", label: "Off" },
            { id: "spatial", label: "FSR1 (Spatial)" },
            { id: "temporal", label: "FSR3-style (heavy)" },
            { id: "taau", label: "TAAU (recommended)" },
          ]}
          value={
            settings.upscaler === false
              ? "off"
              : (settings.upscaleMode ?? "spatial")
          }
          onChange={(id) =>
            set(
              id === "off"
                ? { upscaler: false }
                : { upscaler: true, upscaleMode: id as "spatial" | "temporal" | "taau" },
            )
          }
        />
        <Slider
          label="Render scale"
          value={settings.renderScale}
          min={50}
          max={100}
          step={5}
          onChange={(v) => set({ renderScale: v })}
        />
        <Slider
          label="Sharpness"
          value={settings.sharpness ?? 50}
          min={0}
          max={100}
          step={5}
          disabled={settings.upscaler === false}
          onChange={(v) => set({ sharpness: v })}
        />
      </Section>

      <Section title="Quality">
        <Choice
          label="Anti-aliasing"
          options={AA_MODES.map((m) => ({ id: m.id, label: m.label }))}
          value={aa}
          onChange={(id) => set({ antiAliasing: id })}
        />
        <Toggle
          label="Dynamic shadows"
          checked={settings.shadows}
          onChange={(v) => set({ shadows: v })}
        />
        <Slider
          label="Shadow quality"
          value={settings.shadowQuality ?? 100}
          min={25}
          max={100}
          step={5}
          disabled={!settings.shadows}
          onChange={(v) => set({ shadowQuality: v })}
        />
        <Slider
          label="Motion blur"
          value={settings.motionBlur ?? 0}
          min={0}
          max={100}
          format={(v) => (v === 0 ? "Off" : String(v))}
          onChange={(v) => set({ motionBlur: v })}
        />
        <Choice
          label="Frame rate limit"
          options={[
            { id: 0, label: "Off" },
            { id: 60, label: "60" },
            { id: 45, label: "45" },
            { id: 30, label: "30" },
          ]}
          value={settings.fpsCap ?? 0}
          onChange={(id) => set({ fpsCap: id })}
        />
        <Toggle
          label="Auto-adjust quality"
          hint="Lowers the render scale, then other settings, to hold 60 FPS"
          checked={!!settings.autoQuality}
          onChange={(v) => set({ autoQuality: v })}
        />
      </Section>

      <Section title="Effects">
        {EFFECT_OPTIONS.map((o) => (
          <Slider
            key={o.key}
            label={o.label}
            hint={o.hint}
            value={settings[o.key] ?? o.def}
            min={0}
            max={100}
            step={5}
            format={(v) => (v === 0 ? "Off" : String(v))}
            onChange={(v) => set({ [o.key]: v })}
          />
        ))}
      </Section>
    </>
  )
}
