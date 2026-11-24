# Oversteer: Performance & Quality Report

Nov 22, 2026 · @Ansh Kaushal

## Summary

The biggest wins are two bugs, not missing features. The sky environment map is re-baked almost every frame while driving, and every post pass ends with a GPU-stalling `gl.getError()`. Fix those first, make AO half-res and cache static shadows, then spend the freed time on a car velocity buffer and cascaded shadows.

At 60 fps the frame budget is 16.7 ms. Aim for 14 ms of real work, which leaves margin for streaming and garbage-collection spikes.

| # | Change | Impact | Effort |
| --- | --- | --- | --- |
| 1 | Stop per-frame PMREM re-bakes in `SkyEnvironment` | High (hitches, 1% lows) | 1 hour |
| 2 | Remove per-pass `gl.getError()` | High on Chrome | 15 min |
| 3 | Half-resolution AO | Medium-high GPU | Half a day |
| 4 | Static shadow caching | Medium-high GPU | 1–2 days |
| 5 | Auto-quality on GPU timers, with dynamic resolution | Holds 60 fps steadily | 1–2 days |
| 6 | Cheaper puddle reflections | Medium in rain | Half a day |
| 7 | Car velocity buffer for TAAU | Quality: sharper moving cars | 1–2 days |
| 8 | Cascaded shadows plus contact shadows | Quality: distance and grounding | 2–3 days |

This report comes from reading the code only. No benchmarks or tests were run, so impact ratings are estimates. Check each change with the perf overlay.

## Current frame pipeline

Each frame runs one `requestAnimationFrame` loop (`game/session.ts:860`). Everything below is serial on the main thread, and the GPU work is queued in the order shown.

1. **Sky environment check** — `SkyEnvironment.refresh()` walks the whole scene graph to find the sun, builds a cache key string, and re-bakes a PMREM cubemap when the key changes (`systems/SkyEnvironment.ts:52`).
2. **Input, race and AI logic** — AI drivers run with a distance stride (1, 2 or 4 frames).
3. **Fixed-step physics** — Rapier plus the custom vehicle model, capped by `WORLD.stepBudgetMs`.
4. **World update** — road segment streaming, hills, far LOD, props, and the sun light and shadow camera following the car (`systems/world/update.ts`).
5. **Effects update** — tyre smoke, rain, puddles, flyby, garage board placement.
6. **Puddle reflections** — an extra scene render into a reflection target when wet (`wm.renderReflections`).
7. **Shadow maps** — the sun (512 to 2048 px, PCF), plus 2 street-light spot shadows at 512 px at night. Each is a full re-render of casters, every frame.
8. **Composer chain** (`systems/antialias.ts`), at internal resolution (`renderScale`):
   1. RenderPass into a HalfFloat target with a depth texture.
   2. DepthAOPass: 12-tap AO plus a 5×5 depth-aware blur, at full internal resolution.
   3. MotionBlurPass: a second scene render for the car mask, then a 10-tap blur.
   4. UnrealBloomPass: 5 mip levels, custom lamp prefilter.
   5. FinalPass: tone mapping and sharpening.
   6. TAAU (or FXAA / SMAA, then the spatial upscaler). TAAU resolves at output resolution, then RCAS sharpens.
9. **Perf HUD and React state** pushed from the loop.

| Preset | Render scale | Upscaler | Shadows | AO | Bloom | Wet refl. |
| --- | --- | --- | --- | --- | --- | --- |
| Low | 60% | Spatial | Off | 0 | 0 | 0 |
| Medium | 80% | Spatial | 50 | 0 | 25 | 25 |
| High | 85% | Temporal | 75 | 30 | 35 | 40 |
| Ultra | 75% | Temporal | 100 | 55 | 45 | 70 |

The one measured result so far is Low at 108 fps (9.3 ms) on an Apple M3. The other presets have not been measured yet.

## CPU-side opportunities

The two largest CPU costs are likely self-inflicted: an environment-map re-bake keyed on the sun's world position, and a `gl.getError()` call after every post pass. Both are cheap to fix.

### 1. Stop re-baking the environment map while driving (highest priority)

`SkyEnvironment.refresh()` (`systems/SkyEnvironment.ts:52`) builds its cache key from the sun light's position, rounded to 1 m. But the sun light follows the car so the shadow camera stays centred on it (`systems/world/update.ts:71`, `maps/circuit/SkyRig.ts:295`). At 100 km/h the car covers about 28 m per second, so the key changes almost every frame.

Each miss calls `pmrem.fromScene()`, which renders 6 cube faces plus a chain of blur passes and allocates a new render target. The 8-entry LRU then disposes an old one. That is GPU work, texture allocation and frees on most frames: a likely cause of hitches and the poor 1% lows.

- **Fix:** key on the sun *direction* (`position - target.position`, normalised, rounded to about 0.01) plus colour and intensity, never the absolute position.
- **Also:** stop walking the scene graph each frame to find the sun. Pass the light in once. Build the key only when time of day or weather changes, not every frame with `toFixed` and `getHexString` strings.

### 2. Remove the per-pass `gl.getError()`

`AntiAlias.build()` wraps every composer pass so it calls `gl.getError()` after rendering (`systems/antialias.ts:180`). In Chrome, `getError` is a synchronous round trip to the GPU process and can stall the pipeline. With 6 passes that is 6 or more stalls per frame.

- **Fix:** run the check only in dev builds, or only for the first few frames after `build()`, then unwrap.

### 3. Cut per-frame allocations (GC hitches)

- `MotionBlurPass.renderMask()` creates a `new Set` and `new THREE.Color()` every frame, and re-traverses the car to toggle layers. Cache these and only re-traverse when `maskRoots` changes.
- `Puddles.renderReflection()` assigns a new `[this.reflPlane]` array each frame. Keep one array.
- The telemetry store gets `{ ...t }` 20 times a second. Write into one reused object and bump a version counter.
- Free-camera toggle and other branches create `new THREE.Vector3()` inline. Fine as one-offs, but worth sweeping the hot loop in `game/session.ts:860-1730` for `new` and closures.

### 4. Static scene matrices

Only one place in the code sets `matrixAutoUpdate = false`. Three.js recomputes `matrixWorld` for every object on every render (main pass, shadows, reflections, mask). Mark static scenery, track pieces, garage geometry, airport structures and lamp posts as `matrixAutoUpdate = false` and call `updateMatrix()` once on placement.

### 5. Fewer full-scene traversals per frame

Each `renderer.render(scene, ...)` call projects and culls the whole graph. Today a frame can do this 4 to 6 times: main pass, sun shadow, up to 2 spot shadows, puddle reflection, and the motion-blur mask. Two easy cuts:

- Render the motion-blur car mask from a small dedicated scene, or from the car's own object list, instead of the full scene with a layer filter.
- Put small props and vegetation on a layer the reflection camera skips.

### 6. One rAF loop, not several

The dashboards (`ui/dashboard/SingleDialDashboard.tsx:181`, `TwinDialDashboard.tsx`, `DashboardLegacy.tsx`) and `ControlsGuide` run their own `requestAnimationFrame` loops beside the game loop. Drive them from the game loop's tick (a subscriber list) so all UI work happens in one place, after the render is submitted.

### 7. Physics and AI headroom

AI already strides by distance (every 1, 2 or 4 frames), and physics has a step budget. Two further options:

- Put far traffic cars to sleep in Rapier, and move them kinematically along the road spline until they are within about 150 m.
- Move Rapier and the vehicle model into a Web Worker with a `SharedArrayBuffer` pose buffer. This is a bigger change, but it frees the main thread for rendering on lower-end CPUs.

## GPU-side opportunities

Most GPU time goes to scene re-renders (shadows, reflections, the blur mask) and full-resolution post passes. Halving the resolution of AO and caching static shadows are the biggest wins.

### 1. Run AO at half resolution

`DepthAOPass` (`systems/depthAO.ts`) does about 17 depth fetches per pixel for AO, then 50 fetches for its 5×5 blur, all at full internal resolution. Render the AO term into a half-size target, then upsample it with a depth-aware 2×2 filter inside the blur. That cuts cost by about 4× with little visible change, since AO is low-frequency. With TAAU on, the existing per-frame `phase` rotation can drop the sample count from 12 to 6 or 8, and history will average the noise.

### 2. Cache static shadows

The sun shadow map is 4096 px at Ultra and is re-rendered every frame with every caster. Most casters (hills, structures, posts, props) never move.

- **Option A, cheap:** set `renderer.shadowMap.autoUpdate = false` and set `needsUpdate` only when the shadow camera snaps to a new grid cell, the sun moves, or a dynamic caster is in range. Then draw dynamic casters (cars, flyby plane) on top with a small per-car contact shadow or blob.
- **Option B, better:** two shadow maps. One static map, refreshed every N frames or on snap. One small dynamic map (1024 px, ±15 m) for cars only, sampled with `max()` in a patched `shadowmap_fragment`.

Street-light spot shadows (2 × 512 px) can update every second or third frame. Their casters are mostly static.

### 3. Cheaper puddle reflections

`Puddles.renderReflection()` renders the full scene with all lights into a 20–70% target sized from the *native* buffer, not the internal one.

- Size it from the internal render scale, so it shrinks with auto-quality.
- Skip small props and vegetation with a layer mask, and drop shadows and fog in the reflection pass. The material override already exists via `around`.
- At low wetness or high speed, update every other frame and reuse the last result. Reflections tolerate a frame of lag.
- A screen-space reflection on the depth buffer could replace the planar pass at Medium, at a fraction of the cost.

### 4. Merge the post passes

The chain writes and reads a full HalfFloat target 5 to 6 times. Each round trip costs bandwidth, which matters most on integrated and Apple GPUs. Merge where possible:

- Fold the AO apply (the blur's final multiply) into `FinalPass`, so AO writes only its small target.
- Fold motion blur into the TAAU resolve. Both already reproject with `invVP` and `prevVP`.
- Run bloom's first mip from the half-res downsample, not the full target.

### 5. Draw calls and materials

- Car paint is `MeshPhysicalMaterial` with clearcoat (`systems/carTint.ts:35`). Use it for the player car only, and switch traffic and AI to `MeshStandardMaterial` past about 30 m. `carVisual/lod.ts` already has an imposter path to extend.
- Merge static track pieces (posts, beams, barriers) per material with `mergeGeometries`, or move them to `BatchedMesh`.
- Check `renderer.info.render.calls` in the perf HUD. A budget of about 300 to 500 calls per frame (including shadow passes) is a reasonable target on M-series and mid-range PC GPUs.

### 6. Shadow filtering

The renderer uses `PCFShadowMap` with a variable radius. A 2048 map with `PCFSoftShadowMap`, or a cascaded setup (below), usually looks better than one 4096 map stretched over ±50 m, at under half the fill cost.

## Quality upgrades that fit in the budget

The CPU and GPU fixes above should free roughly 2 to 5 ms per frame (an estimate, not measured). Spend that time on the upgrades below, roughly in order of visual return per millisecond.

| Upgrade | Visual gain | Est. cost | Where |
| --- | --- | --- | --- |
| Car velocity buffer for TAAU | Removes ghosting and shimmer on cars, the most-watched object | \~0.3 ms | `temporalUpscale.ts`, car materials |
| Cascaded sun shadows (2 cascades) | Sharp near shadows plus distant shadows instead of none past \~50 m | \~1–1.5 ms | `world/init.ts`, `SkyRig.ts`, `shadowTuning.ts` |
| AgX or tuned ACES tone mapping | Less hue shift on tail lamps and sunsets, better highlight rolloff | \~0 ms | `finalPass.ts` |
| Contact shadows under cars | Grounds cars, hides shadow-map softness at the tyres | \~0.2 ms | `CarVisual.ts` (blob decal) |
| Better sky environment at dusk and dawn | Correct reflections on paint as time passes (after fix CPU-1) | \~0 ms per frame | `SkyEnvironment.ts` |
| Specular anti-aliasing on paint | Less sparkle on clearcoat at a distance | \~0 ms | car material `onBeforeCompile` |
| Lens dirt and anamorphic streak on bloom | Night-driving look on headlights | \~0.2 ms | `antialias.ts` bloom composite |
| Rain on screen and road spray | Stronger wet-weather feel | \~0.3 ms | `RainEffect.ts` |

### Notes on the top items

- **Velocity buffer.** TAAU reprojects with camera matrices only, so moving cars smear or get rejected by the colour clamp and flicker. Writing per-object motion (current minus previous model-view-projection) into a small RG16F target for cars only fixes both. It also gives motion blur real per-object vectors. This is already on your pending list.
- **Tone mapping.** Three.js 0.186 ships `AgXToneMapping` and `NeutralToneMapping`. Both handle saturated red lamps better than ACES, which pushes bright reds toward orange. It is a one-line A/B in `FinalPass`.
- **TAAU sharpness.** RCAS runs after the resolve. Exposing its strength per preset (stronger at 75% scale, lighter at 85%) is free, and it helps the softness people notice first with upscaling.
- **Mip bias.** `MIP_BIAS = -0.4` is applied to every diffuse map, whatever the render scale. Tie it to the scale (`log2(renderScale)`, clamped at -1). That gives sharper textures at 60–75% without shimmer at native.

## Adaptive quality and presets

`AutoQuality` (`systems/quality.ts:134`) is the right idea, but it reads the wrong signal and reacts too fast. Holding a steady 60+ fps depends on fixing both.

### Problems in the current controller

- **It measures frame time, which vsync quantises.** On a 60 Hz display every frame reads about 16.7 ms, whatever the real GPU load. `UP_MS` is 11.1 ms (90 fps), which can never be reached, so quality drops but never comes back. It only works as intended on 120 Hz screens or with the cap off.
- **The target is 55 fps, not 60.** `TARGET_MS = 1000 / 55` lets the game sit at 55–59 fps before it reacts. For a 60+ goal, trigger at about 15.5 ms of real work.
- **4 slow frames trigger a step.** One shader compile, garbage-collection pause or prop-streaming spike drops a quality level. Each render-scale step also resizes every composer target, which is its own hitch.

### Recommended controller

1. Measure **GPU time** with `EXT_disjoint_timer_query_webgl2` around the scene and post passes, and **CPU time** with `performance.now()` around the loop body. Use `max(cpu, gpu)` as the cost, which ignores vsync.
2. Decide on a rolling 1-second window using the 90th percentile, not consecutive frames. Ignore frames flagged as known spikes (streaming, first use of a shader).
3. Change render scale continuously (2–3% steps, within 50–100%). Allocate targets once at the maximum size and render into a viewport, so scale changes never reallocate. This is how console dynamic resolution works.
4. Keep the discrete ladder (AO, shadows, vegetation) for sustained overload only. Restore each step only after 5 or more seconds of headroom.

### Preset adjustments to try once the fixes land

- **Ultra** renders at 75% while High renders at 85%, so High is sharper than Ultra on a capable GPU. After AO goes half-res and shadows are cached, try Ultra at 85–100% with dynamic resolution as the safety net.
- **Medium** could switch from spatial to temporal upscaling once the velocity buffer exists. TAAU at 70% usually beats spatial at 80%.
- **Low** could gain cheap AO (half-res, 6 samples) and blob shadows under cars. Measured at 108 fps, it has headroom.
- Add an **"Auto" preset** that picks Low to Ultra from a 3-second GPU timing at load, using the same timer query.

## Roadmap

Do the work in three phases. Phase 1 fixes bugs that waste frame time, so it should come before any preset tuning or benchmarking.

### Phase 1: quick fixes (about a day)

- [ ] Key `SkyEnvironment` on sun direction, not position, and pass the sun in instead of traversing (`systems/SkyEnvironment.ts:52`)
- [ ] Gate the per-pass `gl.getError()` behind a dev flag (`systems/antialias.ts:180`)
- [ ] Remove per-frame allocations in `motionBlur.ts`, `Puddles.ts` and the telemetry push (`game/session.ts:1720`)
- [ ] Set `matrixAutoUpdate = false` on static scenery
- [ ] Size puddle reflections from internal resolution, not native
- [ ] Tie `MIP_BIAS` to render scale

### Phase 2: GPU savings (2 to 4 days)

- [ ] Half-resolution AO with a depth-aware upsample (`systems/depthAO.ts`)
- [ ] Static shadow caching with on-snap updates; spot shadows every 2–3 frames
- [ ] Layer-filter the reflection pass and render the blur mask from a small scene
- [ ] Fold the AO apply into `FinalPass`
- [ ] GPU timer queries in the perf HUD
- [ ] Rebuild `AutoQuality` on GPU time, with p90 windows and no-realloc dynamic resolution

### Phase 3: spend the headroom on quality (1 to 2 weeks)

- [ ] Car velocity buffer for TAAU and motion blur
- [ ] 2-cascade sun shadows plus car contact shadows
- [ ] A/B AgX vs ACES tone mapping
- [ ] Re-tune presets (Ultra at 85–100%, Medium on TAAU, AO on Low), then run the benchmark matrix in your memory notes
- [ ] Optional: move physics to a worker
