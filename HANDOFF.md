# Handoff: Oversteer perf & quality roadmap

Branch: `main`. Source of the original plan: `Oversteer Performance & Quality Report.md` (untracked, repo root).

## Update 2026-12-27 (later): memory, warm-up and hitches

- All road segments share one material and one asphalt texture. The WebGPU
  backend uploads every `texture.clone()` separately, so a clone per segment
  cost 1.1 GB. GPU memory in a storm went from 1.7 GB to 0.56 GB.
- `ShaderVariants` makes warm-ups draw one object per distinct shader. three
  keeps weak maps per drawn object, and WebKit's memory clean-ups pause longer
  the more there are (12,078 objects before, about 2,300 now).
- Never skip a full-screen quad or the first lit object in a warm-up: drawing
  those is what makes three draw the scene and the shadow maps.
- Objects being compiled stay hidden until ready (`GpuPost.pending`). Drawing
  one halfway probably caused a rare "Shader is incompatible with layout"
  error. It was seen in one run and not since, so this is not proven.
- The search for a flight path runs in 2 ms slices (`findCrossing`). It used to
  block single frames for up to 300 ms.
- Aircraft are drawn once while loading. WebGL has no other warm-up.
- `AutoQuality` leaves out the slowest 10% of each second, acts only on 2-3
  slow seconds in a row, and undoes a clear cut that did not help. Counting
  late frames made stray pauses cost resolution and kept it from recovering.
- Do not set `DynamicDrawUsage` on instance matrices or geometry: three's
  WebGPU renderer then uploads the whole buffer every frame, changed or not.
  Use `needsUpdate`. Sprite particles are the exception: three copies their
  attribute into a private buffer that never sees `needsUpdate`.
- Motion blur is our own (`motionBlur.ts`). three's stock one uses clip-space
  motion as texture coordinates, so it smears lines sideways. Wheels turn half
  a circle per frame at speed: `markSpins` limits what the blur sees.
- Anything that follows the player in steps must not look like movement to the
  motion vectors: use `markStandsStill`, and give instances a fixed slot
  (street lights) instead of shifting them all along.
- Road texture repeats must be whole per segment, or dashes break at joints.
- The puddle mirror skips objects smaller than about 15 px.
- Not tested: Windows, sessions over a minute, multiplayer, the packaged app.

## Update 2026-12-27: high resolution, automatic quality, AI traffic

GPU cost at 2560x1440 on an M3, measured by timing batches of frames (a 60 FPS
frame has 16.7 ms):

| | ms |
|---|---|
| Scene, no AA | 6.3 |
| + SMAA / FXAA / MSAA | +1.0 / +0.3 / +0.1 |
| + bloom | +0.5 |
| + motion blur | +4.2 |
| + ambient occlusion (no upscaler) | +4.4 (was +9.7) |
| + ambient occlusion with TAAU | +1 |
| TAAU at 100 / 67 / 50 % | 11.8 / 7.4 / 5.6 total |
| FSR3-style at 100 / 67 / 50 % | 21 / 14 / 11 total |

- Presets and defaults use TAAU: it looks like the FSR3-style upscaler at half
  the cost. That one is still in the menu, marked heavy.
- New players start at native resolution with automatic quality on. Saved
  settings are left alone.
- `AutoQuality` judges only by delivered frames. Do not go back to GPU
  timestamps: on Apple GPUs they read 50 ms at a steady 60 FPS.
- `GpuPost.warmRender`: a second draw in the same tick is skipped by three
  unless the frame number moves on. Use it for every warm-up draw.
- AI traffic: far cars were skipped by a counter that moved two at a time, so
  half never got orders. Covered by `tests/ai-traffic.test.ts`. Traffic loads
  behind the loading screen.
- A fixed weather choice applies from the first frame.
- Run the tests with `bun run test` (`--isolate`); without it they interfere.
- Not tested: Windows, long sessions, multiplayer.

## Update 2026-12-26: loading, menus and tests

- First launch takes about 22 s to load (was 34 s), 40 s with High traffic (was
  63 s); later ones 5-12 s. WebKit compiles one shader at a time and charges
  each distinct fragment shader a fixed fee per kind of texture it reads (2D
  0.2 s, cube 0.2 s, shadow 0.1 s); length hardly matters. So share sources and
  avoid new texture kinds. `SkyEnvironment` (sky light) and `leanMaterials`
  (reflection table) use formulas instead of textures for this reason.
- `leanMaterials` draws all sides from one shader. three reverses the winding
  for `BackSide`, so the GPU reports those as front faces; the `facing` uniform
  corrects the normals. The garage car turns dark if this breaks.
- Puddle reflections use cheap stand-in materials (`mirrorLook.ts`).
- Airports are fully warmed up while loading, shadows included.
- The world is not drawn behind the garage and main menu (`coveredRef`).
- The 787's engine fans are found again and spin.
- `golden-baseline.json` was re-recorded: it predated the 6 Dec car tuning.
- Known: the first garage visit on a new computer can freeze for up to 3 s.
- Known: `run-per-car` reports new failures in smoke, feel, suspension,
  wheel-dynamics, engine-realism and component. Physics was not touched.
- Not tested: long sessions, multiplayer, other computers.

## Update 2026-12-26: WebGPU only

Replaces the notes below on `finalPass`, `depthAO`, `temporalUpscale` and `shadowCache`; those files are gone.
- Everything renders through `WebGPURenderer`; WebGL2 is only three's automatic fallback. Post chain: `systems/gpuPost.ts`.
- Upscalers: `@pmndrs/upscaler` (compute shaders, WebGPU only) and three's `TAAUNode`, which the fallback also uses.
- Shaders are compiled behind the loading screen, including rain mirrors, aircraft and airports. Anything new that appears mid-drive should go through `GpuPost.compileAsync` first.
- `spritePoints` needs `InstancedBufferAttribute`s. With plain ones, smoke, spray and splashes were invisible.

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
