# Handoff: Oversteer perf & quality roadmap

Branch: `main`. Source of the original plan: `Oversteer Performance & Quality Report.md` (untracked, repo root).

## Done

**Phase 1:** quick fixes from the report.

**Phase 2**
- AO at half res, blur pass removed, depth-aware upsample inside `finalPass.ts`, 8 taps under TAAU. A full-res depth copy in `depthAO.ts` fixed the blue flicker (feedback loop).
- Two-map shadows (`systems/shadowCache.ts`): static casters cached, cars (registered via `registerDynamicCaster`) drawn dynamically. The sun only updates on a coarse 8 m cell or a 0.2° angle change. `ShadowCache` ignores sun-less passes (it used to re-bake almost every frame).
- `GpuTimer` + `AutoQuality` (max(cpu, gpu) p90). Auto changes are runtime-only.
- Motion blur: cached mask list, skipped when the camera is still, flat footprint mask under cars.
- Sky env cache, reflection plane reuse and internal-scale rendering, `freezeStatic` on static meshes, dev-only `getError`.
- Street-light shadows refresh every frame (throttling them made car shadows lag visibly). Car materials use `shadowSide = DoubleSide`, per-tree shadow fade, airport connector joins the main road.

**Temporal upscaler (TAAU, `systems/temporalUpscale.ts`)**
- Lanczos-2 reconstruction over a 3x3 window (polynomial weights, computed once per axis), full jitter range, jitter length `ceil(8 n^2)` (16..64), YCoCg clip-to-centre history rectification, thin-feature box widening, luma shading-change term, depth-clip disocclusion (previous-depth RT, 5-tap match), confidence-scaled RCAS.
- Measured vs a native-resolution temporal reference: sharpness 0.91 -> ~0.97 (85%), 0.88 -> ~0.96 (75%), 0.82 -> ~1.0 (60%); stability about the same.
- Fixed a WebGL feedback loop in `Puddles.renderReflection` (reflection texture was bound while rendering into it); now swapped for a dummy texture during the pass.
- Tried a scale-aware texture mip bias (-0.9 / -1.4 vs the fixed -0.4): no measurable gain, more car flicker, reverted. `MIP_BIAS` stays -0.4.
- NPC taillights no longer flicker at cruising speed: the AI only brakes past cruise +6 km/h (it coasts below that), and `setBrake` has lamp hysteresis (on 0.08, off 0.02).

**Rolling race (new, `game/rollingRace.ts`)**
- Line up with a same-direction AI car (within 12 m longitudinally, neighbouring lane, both above ~55-60 km/h, within 35 km/h). A hint appears; press **B** for a 3-2-1 countdown and GO, B again to end. B stays the ABS toggle except while the hint or a race is active.
- The opponent's pace is `player speed + 8 km/h` nudged by the gap (`cruiseKmh` is set each frame; the original cruise and aggression are restored at the end). Live gap is shown on screen; ends on B, on opponent lost (>300 m) or off-road.
- While a race is on, same-direction traffic is not respawned (`TrafficUpkeep.suppressDir`); existing cars stay.
- Disabled during official races and while paused. UI is a small imperative DOM overlay, no React wiring.

## Not verified (needs eyes in the game)
- **Rolling race:** never played end to end. Check hint reliability, whether +8 km/h feels fair, opponent behaviour around other traffic and bends, and that the overlay text looks right.
- **Temporal fps vs spatial:** user reported temporal slower than spatial everywhere. I cut resolve-shader cost (25 -> 9 taps, no `sin`, fewer depth reads) but could not measure GPU time: headless WebKit is vsync-locked. Re-check at 75% in daylight. If still slow, suspects are the velocity-render pass and temporal AO; add toggles to find which.
- **Night fps (headlights on):** about 190 extra draw calls per frame come from the two shadow-casting street lamps, plus ~270 from sun shadows. Resolution scale does not help there; lowering shadow quality does.
- Car shadow lag at night after reverting the lamp-shadow throttle.
- Ghost car shadow left behind while driving (older report; likely the shadow-cache re-bake bug, not confirmed).
- Airport junction after the fillet rebuild: look for grass gaps, wedge shapes, z-fighting with the main road.
- AO edges at 8 taps, puddles without grass, auto-quality settling, shadow popping at cell edges, photo-mode shadows, bloom darker (AO applied after bloom).
- GPU HUD showed ~43 ms in the menu scene (garage); check whether it is real.

## Remaining
1. Resize without reallocating render targets (allocate max once, change viewport/UVs). Biggest leftover Phase 2 item.
2. Telemetry object reuse.
3. Preset render-scale retune (high/ultra are 90%, medium 75%, low 60%). Needs an uncapped fps benchmark on real hardware; the old Chrome CDP bench no longer works (Chrome for Testing missing).
4. Temporal upscaler, not done: reactive-mask render for rain/particles/lamp glow, velocity for skinned/instanced meshes (vegetation), persistent thin-feature locks plus a true per-pixel accumulation count.
5. Blur mask from a small scene: skipped, because cars are in the main scene and `overrideMaterial` is ignored for non-Scene roots.
6. Phase 3: cascaded + contact shadows, AgX vs ACES A/B, benchmark matrix.
7. Rolling race polish ideas: rubber-band tuning, finish/result stats, a settings toggle, gamepad button hint.

## Notes
- Prettier: run `node scripts/format.mjs` (uses the VS Code Prettier bundle if the project has none; `--dry-run`, `--check`, `--ext=` supported; JSON is excluded by default). Without a `.prettierrc` it falls back to `semi: false`; adding `{ "semi": false }` keeps the script and the editor in sync. `scripts/strip-comments.mjs` removes comments.
- Test harness used this session: headless Playwright WebKit (playwright-core + cached `ms-playwright/webkit-*`), settings via `localStorage.oversteer_settings`, scene pinned with `timeOfDay`, `weatherLive:false`, `timeLive:false`, `clockSpeed:0`. Good for visual metrics and draw-call counts, not for GPU timing.
- Do not run a second Vite dev server against the same `node_modules/.vite` cache while the user's server is up: it invalidates the optimized-deps hashes and the game hangs at "vite connected" (504 Outdated Optimize Dep). Use a separate `cacheDir`.
- `graphify update .` should be run after code changes.
