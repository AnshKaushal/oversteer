# WebGPU Migration Plan

WebGPU is the primary renderer and WebGL2 is the fallback. Everything has to work on WebGPU: physics, shaders, UI, bloom, upscaler, AO, AA, shadows, reflections, particles and photo mode. WebGPU becomes the default only after it beats the current WebGL build in a measured, like-for-like benchmark.

How the research was done. Every claim below was checked against one of:
- the installed three.js 0.186.1 source (`node_modules/three`);
- Electrobun's native webview source (`package/src/native/{macos,win,linux}/nativeWrapper.*` on `blackboardsh/electrobun` main);
- the vendored Electrobun 2.0.2 devkit (`.hutch/devkit`);
- official docs, release notes and bug trackers (three.js, WebKit, Microsoft, gpuweb).

Where a claim rests on a third-party benchmark or blog, it says so.

---

## 1. Research findings

### 1.1 Electrobun: which WebGPU the game gets

Electrobun has two unrelated WebGPU paths.

| Path | What it is | Used by Oversteer? |
|---|---|---|
| **Webview `navigator.gpu`** | WebGPU from the OS webview inside a `BrowserWindow`. `bundleCEF: false`, so the engine is WKWebView (macOS), WebView2 (Windows) or WebKitGTK (Linux). | **Yes.** `src/bun/index.ts:464`. |
| **`bundleWGPU`** | Ships Dawn for the **Bun main process** (`GpuWindow`, `WGPUView`, `<electrobun-wgpu>`, three.js canvas shim). Native code only `dlopen`s `libwebgpu_dawn` for those GPU surfaces. | **No.** `src/bun` imports none of these APIs. |

Rendering from Bun via Dawn is rejected:
- The game loop, Rapier, input and three.js would all have to move out of the page.
- The React UI would sit over a native surface and could only cut rectangular masks, and on Windows that needs CEF.
- Every HUD update would cross RPC.
- The Bun-side WebGPU adapter is also still rough: Electrobun issues #542–#544 (Sep 2026) report missing `GPUBufferUsage` globals, a missing `mapState`, and a forced `entryPoint`.

**Secure context in the packaged build** (WebGPU requires one). Dev mode loads `http://localhost:5173`, which is secure. Release loads `views://mainview/index.html`, so each platform was checked:

| Platform | How Electrobun registers `views://` | Secure context? |
|---|---|---|
| macOS | `setURLSchemeHandler:forURLScheme:@"views"` on `WKWebViewConfiguration` | **Yes.** WebKit treats scheme-handler schemes as potentially trustworthy (`isSecureContext === true`), per WebKit PR #81418 (Nov 2026). An independent macOS 14 test (goleo spike) shows the same. |
| Windows | `CoreWebView2CustomSchemeRegistration("views")` with `put_TreatAsSecure(TRUE)` and `HasAuthorityComponent(TRUE)` (`win/nativeWrapper.cpp:7494`) | **Yes** |
| Linux | `webkit_security_manager_register_uri_scheme_as_secure("views")` | Yes, but WebKitGTK has no WebGPU (below) |

Other Electrobun facts that matter:
- **macOS:** the WKWebView config sets only `developerExtrasEnabled`, `elementFullscreenEnabled` and PiP. Nothing disables or enables WebGPU, so it is WebKit's default: on in macOS 26+.
- **Windows:** WebView2 always starts with `--disable-web-security --allow-insecure-localhost` (Electrobun issue #611). This doesn't affect WebGPU.
- The `chromiumFlags` in `electrobun.config.ts` only apply to CEF, so they do nothing here.

### 1.2 Where webview WebGPU exists

| Platform | WebGPU | Game result |
|---|---|---|
| macOS 26 Tahoe+ (WKWebView, Metal) | On by default. On Apple silicon the adapter exposes `timestamp-query`, `float32-filterable`, `float32-blendable`, `shader-f16`, `float16-renderable` and `rg11b10ufloat-renderable` (WebKit `HardwareCapabilities.mm`). | WebGPU |
| macOS ≤ 15 | `navigator.gpu` undefined | Fallback |
| Windows x64 (WebView2, Chromium/D3D12) | On by default | WebGPU |
| Windows ARM64 | Behind a flag | Fallback |
| Linux (WebKitGTK 2.52–2.54) | **API absent** | Fallback. CEF on Linux is optional, but Chromium-Linux WebGPU is default only on Intel Gen12+ and NVIDIA. |

### 1.3 Performance facts that shape the plan

1. **WKWebView caps `requestAnimationFrame` at 60 Hz on ProMotion displays.** WebKit's `PreferPageRenderingUpdatesNear60FPSEnabled` defaults to true on macOS with no public API to change it (WebKit bug 294338; confirmed by the Wails maintainers against WebKit trunk, Aug 2026). Electrobun doesn't touch it. So:
   - In the macOS app, a faster renderer shows up as lower frame time and more headroom (higher presets, render scale, AutoQuality ceiling), not as FPS above 60. The benchmark must measure CPU and GPU ms per frame.
   - Optional: lift the cap by disabling that preference through WebKit's private `WKPreferences _features` SPI (verified 60 → 120 fps by Wails and vercel-labs/native). It is a private API, fine for a GitHub-distributed app but not the Mac App Store, and it needs an Electrobun native hook or Bun FFI into the window's `WKWebView`.
   - Windows WebView2 is not capped.
2. **`WebGPURenderer` costs more CPU per object than `WebGLRenderer`.** The cause is one UBO and bind group per object plus per-object change detection. three.js issue #30560 is still open as "High priority".

   | Source | Scene | WebGLRenderer | WebGPURenderer | WebGPURenderer, WebGL2 backend |
   |---|---|---|---|---|
   | 3d-asset.com benchmark, Nov 2026, r187 | 7.6k draws, CPU per frame | 28 ms | 48 ms | 62 ms |
   | three.js #30560, Jan 2026 (Mugen87) | 20k non-instanced cubes | 60 fps | 15 fps | 12 fps (Chrome) |

   The same benchmark shows the fixes, which apply to this game:
   - `BundleGroup` (pre-recorded render bundles): 48 → 8 ms.
   - Instancing: 48 → 13 ms, or **3 ms** combined with bundles.
   - `Object3D.static = true` (present in 0.186) skips per-object checks and UBO uploads while keeping frustum culling.
   - GPU time was far lower on WebGPU: about 6 ms of timestamped pass time vs about 21 ms elapsed on WebGL.

   **Conclusion:** draw-count reduction is part of the migration, not polish.
3. **Shader compile.** r187's new `compileAsync` scheduler (three.js PR #34816) cut WebGPU precompile from about 1.4 s to 0.23 s in an independent test. The PR author reports 12.8 s → 1.5 s. The earlier WebGPU spike in this repo hit a 14 s first-render stall, so upgrading to r187 comes first.

### 1.4 three.js API facts (verified in 0.186.1 source and the migration guide)

**Not supported on either `WebGPURenderer` backend:** `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, `ShaderChunk` patches and `EffectComposer`. Each must be ported to node materials, TSL or `RenderPipeline`.

**Available and used by this plan:**

| Area | APIs |
|---|---|
| Node material hooks | `NodeMaterial.maskNode`, `maskShadowNode`, `castShadowPositionNode`, `lightsNode`, `fogNode`, `colorNode`, `emissiveNode`, `outputNode` |
| Renderer | `BundleGroup`, `readRenderTargetPixelsAsync`, `trackTimestamp` + `resolveTimestampsAsync`, `onDeviceLost`, `PassNode.setResolutionScale` |
| Post nodes (`examples/jsm/tsl/display/`) | `BloomNode`, `GTAONode`, `SSAONode`, `TAAUNode`, `TRAANode`, `FSR1Node`, `SharpenNode`, `SMAANode`, `FXAANode`, `MotionBlur` (`motionBlur(input, velocity, samples)`), `DenoiseNode`, `SSRNode` |
| Reflections | `ReflectorNode` (`reflector({ resolutionScale, samples, bounces, generateMipmaps })`, `uvNode` for distortion) |
| Shadows | `CSMShadowNode`; new in r186: `SunLight` / `SunLightShadow`, a 2-cascade CSM sun that also works with `WebGLRenderer` |

**Velocity MRT covers more than cars.** `VelocityNode` uses `positionPrevious`, which `Instance.js`, `Skinning.js` and `Batch.js` provide. So per-object velocity works for instanced and batched meshes too, not only cars.

**Points.** WebGPU draws `Points` at 1 px only. Bigger particles use `Sprite` + `PointsNodeMaterial` + `instancedBufferAttribute` (+ `sizeNode`), ideally driven by `compute()`.

**API changes to plan around:**
- **r187:** custom lights register with `CustomLight.registerNode(CustomLightNode)`. The old `renderer.library.addLight()` is gone.
- **r187:** PMREM switched to cube render targets, so materials look slightly different.
- **r186:** `PCFSoftShadowMap` is removed on `WebGPURenderer`; `PCFShadowMap` is soft now.
- **r186:** GTAO `distanceExponent` and `distanceFallOff` do nothing.
- **r188** (in the migration guide, not on npm yet) changes the look again: multi-bounce AO weakens AO on bright and metal surfaces; Ambient and Hemisphere lights add specular; `LightProbe` is deprecated. Pin **r187** for the migration and treat r188 as a separate, look-reviewed upgrade.

**`WebGLRenderer` can render TSL node materials.** Since r186, `WebGLRenderer.setNodesHandler(new WebGLNodesHandler())` (from `three/addons/tsl/WebGLNodesHandler.js`) does this. Limitations listed in its source: no MRT, no VSM, no node post-processing, no storage textures, no transmission; fog and environment don't auto-update; instanced geometry can't be shared. This opens a third fallback design (§2.2).

**The temporal upscaler is the weakest built-in piece.** `TAAUNode` landed in April 2026 (three.js PR #33368). The maintainers' own thread (#33359) describes it as basic: variance clipping flickers on thin features, and they only partly fixed this with "locks". Alternatives:
- Port the game's own tuned TAAU (`temporalUpscale.ts`) to TSL; this runs on both backends.
- `@pmndrs/upscaler`: an FSR 2/3-derived WGSL compute upscaler for `WebGPURenderer` r186+. WebGPU only, about 20 open issues, Safari not mentioned in its compatibility notes.

### 1.5 WebKit and WebGPU risks found

- **GPU-process memory growth while rendering.** WebKit bug 331130 → 329399, fixed in trunk in Nov 2026 but not shipped yet. It is reported on iOS; the same leak may exist on macOS with more headroom. Two consequences:
  - After the GPU process is killed, `requestAdapter()` returns null until the page reloads.
  - A WebGL2 fallback on **the same canvas** fails, because the canvas already holds a `webgpu` context.

  So device-loss recovery must use a fresh canvas, and the plan includes a 30+ minute soak test in the Electrobun build.
- VSM shadows had Safari-specific artifacts (three.js #32708, fixed in three). Avoid VSM anyway.
- Earlier spike in this repo (code is gone, lessons kept):
  - Swapping the `scene.environment` texture, changing light count, or replacing the fog object at runtime recompiled every material (2 fps).
  - GTAO reading the normal MRT under transparent quads made a dark rectangle; use depth-derived normals.
  - `info.autoReset = false` needs a manual per-frame reset.

### 1.6 What could not be measured yet

The dev server wasn't running and the Chrome-for-Testing build used by the benchmark harness is no longer installed. There are no current draw-call, triangle or pass counts for the game. Phase 0 measures them first, because the CPU-per-draw finding makes them the deciding number.

---

## 2. Architecture decisions

1. **Primary renderer:** `WebGPURenderer` (`three/webgpu`), WebGPU backend. All materials and effects are written in TSL.
2. **Fallback renderer (decision made by measurement).** Three candidates, benchmarked on the fallback platforms (Linux WebKitGTK, macOS ≤ 15) in Phase 6:

   | Option | Fallback renderer | Shader code | Expected fallback CPU cost |
   |---|---|---|---|
   | A | `WebGPURenderer` with its WebGL2 backend | One TSL codebase, materials and post | Highest (2.2× `WebGLRenderer` in the r187 test) |
   | B | `WebGLRenderer` + `WebGLNodesHandler` | Shared TSL **materials**; legacy GLSL **post chain** (no MRT or node post) | About today's |
   | C | Current `WebGLRenderer` + GLSL pipeline, frozen | Two codebases | Today's |

   - The legacy pipeline (C) stays untouched during the migration as the visual and performance reference.
   - Preferred outcome is A, if the WebGL2 backend is within tolerance after the Phase 5 draw-call work (fewer draws helps it too).
   - Otherwise B: material ports are written once, and only the post chain is duplicated.
   - C is the last resort.
3. **Backend selection.** `auto` → WebGPU if `navigator.gpu` exists and `requestAdapter()` returns a non-fallback adapter; otherwise the fallback. Never choose WebGL by user agent or engine (standing rule: fix WebGPU on WKWebView, don't bypass it). WebGL is used only when WebGPU is unavailable, init throws, or the device is lost twice. A user override in Settings offers Auto / WebGPU / Compatibility (WebGL).
4. **One `three` instance.** A Vite alias maps `three` to `three/webgpu` so app code and every addon (`GLTFLoader`, `mergeGeometries`, …) share one copy of the core classes. Checked with a bundle analysis.
5. **Physics and UI stay as they are.** Rapier only uses THREE math types (Vector3, Quaternion, Euler), and the UI is React DOM over a transparent canvas. Section 5 lists what still needs checking.

---

## 3. Phases (dependency order)

### Phase 0: Groundwork and baseline

- Reinstall the benchmark browser (Chrome for Testing) and record the **baseline on the current WebGL build**:
  - Draw calls, triangles, passes, CPU ms, GPU ms (`EXT_disjoint_timer_query`), p50, p90, 1% low, load time.
  - Per preset, on highway, airport, circuit and jungle, rainy and dry.
  - In Chrome **and** the Electrobun WKWebView build. Note the 60 Hz rAF cap there and compare ms, not fps.
- Upgrade `three` and `@types/three` to **0.187.x**. Apply the 186→187 notes:
  - TSL implicit type coercion.
  - PMREM look change.
  - Light registration API.
  - Removal of code deprecated in r177.

  Re-verify the current WebGL path (tsc, smoke, golden-master, screenshots).
- Vite alias `three` → `three/webgpu`; update `manualChunks` for `three.webgpu.js` and `three.tsl.js`.
- `electrobun.config.ts`: `bundleWGPU: false` everywhere (drops an unused Dawn library, plus `libElectrobunUI.dylib` on macOS) and remove the dead `chromiumFlags`. Linux CEF is optional, and only if Linux WebGPU becomes a goal.
- Capability probe plus an async renderer factory with the fallback ladder.
- Device-lost handling (`renderer.onDeviceLost`):
  1. Dispose.
  2. **Replace the canvas element.**
  3. Re-init once.
  4. If it fails again, use the fallback renderer on a new canvas.
- Shared `Renderer` type to replace the `THREE.WebGLRenderer` type references.
- Headless Chrome WebGPU harness (CDP console and validation capture, per-backend screenshots), plus the same probes run inside the Electrobun dev build.

### Phase 1: Materials and shaders → TSL

A port is done when it matches the legacy screenshot on the WebGPU and WebGL2 backends (and under `WebGLNodesHandler` if option B is still open).

| Current GLSL | TSL replacement |
|---|---|
| Global `map_fragment` mip bias −0.4 (`antialias.ts:25`) | Material-conversion pass: `texture(map, uv()).bias(-0.4)` on GLTF and world materials. A/B against no bias with TAAU + sharpen. |
| `lights_pars_begin` headlight elevation cutoff (`headlightCutoff.ts`) | `HeadlightSpotLight` + `HeadlightSpotLightNode` (extends `SpotLightNode`, overrides spot attenuation), registered with `HeadlightSpotLight.registerNode(...)` (r187 API) |
| Garage `blockSun` (`Garage.ts`, `garageSurfaces.ts`) | `material.lightsNode = lights([...lights without the sun])` |
| `fadeWithFog` (`fogFade.ts`: AirportLamps, airplane sprites) | `fogNode` / `outputNode` darkening by `rangeFogFactor`. **One persistent fog node**, uniforms only. |
| Prop and hill dither-dissolve (`lowPolyProps.ts`, `world/init.ts`) | Shared `dissolveMaskNode`: Bayer from `screenCoordinate`, distance from `positionWorld`, output to `maskNode` |
| Shadow-caster fade custom depth material (`world/environment.ts`) | `maskShadowNode` using vertex world position vs. a car-position uniform |
| Street lamp head fade (`StreetLights.ts`) | `emissiveNode` × view-distance factor |
| Car lamp channels (`carVisual/lampChannels.ts`) | `emissiveNode` splitting head/tail/reverse with `uniform()`s. Rebuild when a tint changes (fixes the earlier stale-tint copy). |
| Puddle and road planar reflection (`Puddles.ts`) | `reflector({ resolutionScale })` + `uvNode` ripple and wake distortion. Every-other-frame reuse by gating the reflector's update. Grass and rocks excluded by layers. Rain splats rendered into it. |
| Sky dome (`SkyDome.ts`) | `MeshBasicNodeMaterial`, `colorNode = mix(horizon, top, f(positionWorld.y))` |
| Sky environment (`SkyEnvironment.ts`) | WebGPU `PMREMGenerator.fromScene` **into one persistent target**. Remove the 8-entry LRU of swapped textures, which caused the 2 fps recompiles. |
| Tire smoke, spray, turf (`TireSmoke.ts`); rain splats (`RainEffect.ts`) | Instanced `Sprite` + `PointsNodeMaterial` (`sizeNode`, rotation, lighting uniforms, `aColor`), then a `compute()` simulation in storage buffers: no per-frame CPU attribute uploads. |
| Stars (`SkyRig.ts`, `world/init.ts`); airport lamp halos (`AirportLamps.ts`) | Same instanced-sprite helper |
| Rain streaks (`LineSegments`); `CanvasTexture` sprites; contact shadow | Auto-converted node materials; verify only, with an explicit `colorSpace` on every `CanvasTexture` |

### Phase 2: Post-processing → `RenderPipeline`

A pure **chain planner** (unit tested: one upscaler, TAAU before tonemap, FSR1 after) and a **pipeline builder**. The graph is rebuilt only when its structure changes. Strengths and scale are uniforms.

```
pass(scene, camera) + mrt({ output, emissive, velocity })     (depth comes free)
  → AO      GTAONode at half res, depth-derived normals, temporal denoise
            (or a TSL port of depthAO.ts if GTAO looks or costs worse)
  → Motion blur   motionBlur(color, velocity)
                  (replaces the car-mask + footprint workaround)
  → Bloom   BloomNode on the emissive MRT
            (lamp-only bloom without the high-pass hack)
  → Upscale / AA, exactly one:
      Temporal  TSL port of the current TAAU resolve + RCAS (default),
                A/B vs TAAUNode and @pmndrs/upscaler
      Spatial   FSR1Node (EASU + RCAS) after tonemap
      Native    TRAANode | SMAANode | FXAANode | MSAA (pass samples; never with TAAU)
  → renderOutput()   ACES + sRGB (outputColorTransform = false)
  → SharpenNode      RCAS sharpness uniform
```

- The velocity MRT replaces the separate car velocity pass (layer 6 `overrideMaterial`) and the motion-blur mask pass. That removes draws, and every object (traffic, airplanes, instanced props) gets velocity.
- Dynamic resolution via `scenePass.setResolutionScale()`, with no render-target reallocation. This also closes the open `HANDOFF.md` item.
- A camera cut over 8 m resets TAAU and AO history. While paused, the pipeline renders every 3rd frame.

### Phase 3: Shadows

- `PCFShadowMap` (soft by default since r186). Retune bias and normalBias for WebGPU: the spike showed acne stripes on grass.
- Port `ShadowCache`, which hooks `WebGLShadowMap` internals, to **`CachedShadowNode extends ShadowNode`**, attached via `light.shadow.shadowNode`. Override `renderShadow(frame)` to:
  1. Re-render static casters into a cache depth target only when the 8 m cell or 0.2° sun angle changes (or `MAX_AGE_MS` passes).
  2. Run `renderer.copyTextureToTexture(cacheDepth, shadowDepth)`.
  3. Render the registered dynamic casters on top.
- Evaluate `SunLight` / `SunLightShadow` (2-cascade CSM, works on both renderers) for the roadmap's cascaded-shadow item before writing custom cascades.
- Street-light and headlight spots: fixed light count. Toggle intensity and shadow budgets, never add or remove lights.

### Phase 4: Game-loop integration

- **Boot:**
  1. `await createRenderer()`.
  2. Build the world.
  3. `await renderer.compileAsync(...)` for every prewarm state (garage on/off, flyby, spawn field, reflections, each pipeline variant enabled by the preset), **behind the loading screen**.
  4. One warm-up pipeline frame.
- **Per frame:** order unchanged (sky refresh → physics → reflections → pipeline → photo → timers).
- **GPU timer:** `trackTimestamp: true` + `resolveTimestampsAsync()` every frame; read `info.render.timestamp`. Feed AutoQuality `max(cpu, gpu)` p90. Without `timestamp-query`, use CPU only.
- **Photo mode:**
  - Cap = `device.limits.maxTextureDimension2D` (Apple silicon 16384).
  - Render into a `RenderTarget`, read it with `readRenderTargetPixelsAsync`, encode with `OffscreenCanvas.convertToBlob()`, then send over the existing `savePhoto` RPC.
  - This replaces the synchronous `canvas.toDataURL`, which is unreliable on a WebGPU canvas.
- **Error capture:** dev `gl.getError()` → `device` `uncapturederror` listener + `pushErrorScope("validation")` around pipeline rebuilds.
- **HUD:** backend, adapter, GPU ms, per-frame `info` reset.
- **Optional (macOS):** lift the WKWebView 60 Hz cap (§1.3) through an Electrobun native option or Bun FFI. It is a private API, so ship it behind a setting.

### Phase 5: Performance work so WebGPU beats WebGL

1. Start from the Phase 0 numbers (draws, passes, CPU/GPU ms) and use the r187 Inspector for per-pass GPU timing.
2. `Object3D.static = true` on everything that never moves (extend `freezeStatic`). This is the cheapest win and keeps culling.
3. `BundleGroup` per streaming cell for static world chunks:
   - Baked props, buildings, terrain, airport structures, street-light poles, circuit scenery.
   - `needsUpdate` only on stream in/out.
   - Cars, particles and reflections stay outside bundles.
   - Size cells so the loss of per-object culling stays cheap.
4. More `InstancedMesh`; `BatchedMesh` for mixed props sharing a material; further merging in `carVisual/lod.ts`.
5. Fewer passes: velocity and emissive MRT, half-res AO, a single output node, reflection reuse, a tight shadow camera, and `castShadow` off on small props.
6. Compute particles (Phase 1). Vegetation wind and LOD in compute are optional.
7. Pipeline stability: no runtime material, light, env or fog object swaps. A dev counter for pipeline creations must stay flat after load.
8. Re-tune `quality.ts` presets and the AutoQuality ladder from WebGPU numbers, with a separate bundle for the fallback.

### Phase 6: Benchmark gate, default flip, fallback decision

- **Matrix:** 4 presets × {legacy WebGL, WebGPU, WebGPU-WebGL2 backend, WebGLRenderer + NodesHandler}, plus Ultra ablations (AO, bloom, shadows, upscaler, native) and Ultra rainy with wet reflections. Run in headless Chrome (Metal) **and** the Electrobun WKWebView build.
- **Metrics:** CPU ms, GPU ms, p50, p90, 1% low, draws, time to first frame, longest main-thread block during load, and GPU-process memory over a 30-minute soak.
- **Flip WebGPU to default when** every preset meets all of these:
  - WebGPU CPU+GPU ms (p50 and 1% low) better than legacy WebGL in WKWebView and Chrome/WebView2.
  - No validation errors.
  - Load no slower.
  - Screenshot parity per effect.
  - Soak memory flat.
- Pick fallback A, B or C (§2.2) from the fallback-platform rows, then delete or freeze legacy code accordingly.

---

## 4. Files

Paths are relative to `src/mainview/` unless they start with `/` (repo root).

### 4.1 New

| File | Purpose |
|---|---|
| `render/capabilities.ts` | `navigator.gpu`, adapter, features (`timestamp-query`, `float32-filterable`, `shader-f16`) and limits; `selectBackend()` |
| `render/createRenderer.ts` | Async creation, fallback ladder, device loss with canvas replacement |
| `render/backend.ts` | Shared `Renderer` type, `isWebGPU()`, backend label |
| `render/materials/convert.ts` | After-load material pass (mip bias, anisotropy, node conversion) |
| `render/materials/dissolve.ts` | Bayer dither-dissolve `maskNode` |
| `render/materials/shadowFade.ts` | `maskShadowNode` caster fade |
| `render/materials/fogFade.ts` | Fog darkening node |
| `render/materials/noSun.ts` | Garage `lightsNode` without the sun |
| `render/materials/lampChannels.ts` | Car head/tail/reverse emissive split |
| `render/materials/streetHead.ts` | Lamp-head distance fade |
| `render/materials/skyDome.ts` | Gradient sky |
| `render/materials/wetReflection.ts` | `reflector()` + ripple and wake for puddles and road |
| `render/lights/HeadlightSpotLight.ts` | Spot light + `SpotLightNode` subclass, `registerNode` |
| `render/particles/instancedSprites.ts` | Wide-points helper (instanced `Sprite` + `PointsNodeMaterial`) |
| `render/particles/particleCompute.ts` | Compute particle simulation (smoke, spray, turf, rain splats) |
| `render/post/chainPlan.ts` | Pure stage planner |
| `render/post/pipeline.ts` | `RenderPipeline` builder, live scale, history resets |
| `render/post/temporalUpscale.ts` | TSL port of the current TAAU resolve + RCAS (A/B vs `TAAUNode`) |
| `render/post/lampBloom.ts` | Emissive-MRT bloom |
| `render/post/ao.ts` | GTAO wrapper, or a TSL port of `depthAO.ts` |
| `render/shadows/CachedShadowNode.ts` | Static/dynamic two-map sun shadow |
| `render/gpuTimer.ts` | Timestamp-query timer |
| `render/photoCapture.ts` | Render-target capture + async readback + PNG encode |
| `render/prewarm.ts` | `compileAsync` of all states and variants |
| `render/bundles.ts` | `BundleGroup` per streaming cell + `static` flagging |
| `render/errors.ts` | Validation and uncaptured-error capture, device-lost reporting |
| `/scripts/renderer-select-test.ts` | Backend selection and fallback-ladder tests |
| `/scripts/chain-plan-test.ts` | Planner tests |
| `/scripts/webgpu-check/run.ts` | Headless Chrome WebGPU harness |
| `/scripts/webgpu-check/parity.ts` | Per-effect screenshot diffs across backends |
| `/scripts/webgpu-bench.ts` | Benchmark matrix + soak (CPU/GPU ms, memory) |

Optional (WKWebView 120 Hz lift): `/src/bun/webviewPrefs.ts` (Bun FFI into the window's `WKWebView`), or an Electrobun config option if upstream adds one.

### 4.2 Modified

**Build and app shell**
- `/package.json`: `three` and `@types/three` 0.187.x.
- `/vite.config.ts`: alias `three` → `three/webgpu`; webgpu/tsl chunks.
- `/electrobun.config.ts`: `bundleWGPU: false`; remove dead `chromiumFlags`.
- `/tsconfig.json`: only if `three/webgpu` and `three/tsl` typings need paths.

**Renderer, loop and settings**
- `game/session.ts`: async renderer, prewarm, pipeline, GPU timer, photo, shadow cache, cleanup, device-lost.
- `game/sessionCtx.ts`, `App.tsx`: renderer type.
- `game/perfHud.ts`, `diagnostics/PerfPanel.ts`: backend label, GPU ms, info reset, ms-first readout.
- `systems/settings.ts`: `rendererBackend: "auto" | "webgpu" | "webgl"`; `applyRendererResolution` for the pipeline.
- `systems/quality.ts`: per-backend preset bundles; AutoQuality input; dynamic resolution without reallocation.
- `ui/settings/GraphicsTab.tsx`: Renderer selector (restart notice); upscaler choices (Temporal / FSR1 / TRAA / SMAA / FXAA / MSAA).
- `app/helpers.ts`: shadow-quality mapping.
- `maps/types.ts`, `systems/WorldManager.ts`: renderer type, reflector nodes, bundle registration.

**Shaders and materials** (ported in place, or switched to `render/` factories)
- Sky: `systems/SkyDome.ts`, `systems/SkyEnvironment.ts`, `systems/SkyRig.ts`
- Particles: `systems/RainEffect.ts`, `systems/TireSmoke.ts`
- Reflections: `systems/Puddles.ts`
- Lights and fog: `systems/StreetLights.ts`, `systems/Garage.ts`, `systems/garageSurfaces.ts`, `systems/fogFade.ts`, `systems/headlightCutoff.ts`
- World: `systems/lowPolyProps.ts`, `systems/world/init.ts`, `systems/world/environment.ts`, `systems/world/timeOfDay.ts`, `systems/world/bake.ts`, `systems/world/propStreaming.ts`, `systems/world/shadowCasters.ts`
- Car: `systems/CarVisual.ts`, `systems/carVisual/lampChannels.ts`, `systems/carVisual/headlights.ts`, `systems/carVisual/lod.ts`, `systems/carTint.ts`
- Airport and airplane: `systems/AirportLamps.ts`, `systems/AirportStructures.ts`, `systems/airplane/effects.ts`
- Maps: `maps/circuit/Scenery.ts`, `maps/circuit/CircuitWorld.ts`, `maps/jungle/vegetation.ts`

**Legacy post-processing and shadows**
- Replaced on the WebGPU path and frozen for the legacy fallback until Phase 6: `systems/antialias.ts`, `systems/temporalUpscale.ts`, `systems/upscalePass.ts`, `systems/depthAO.ts`, `systems/finalPass.ts`, `systems/motionBlur.ts`, `systems/shadowCache.ts`, `systems/gpuTimer.ts`.
- Under option B these stay as the fallback post chain.

**Tests and harness**
- `/scripts/perf-bench.ts`, `/scripts/smoke-test.ts`: backend parameter.

### 4.3 Deleted (only under fallback option A)

`systems/antialias.ts`, `systems/temporalUpscale.ts`, `systems/upscalePass.ts`, `systems/depthAO.ts`, `systems/finalPass.ts`, `systems/motionBlur.ts`, `systems/shadowCache.ts`, `systems/gpuTimer.ts`, `systems/headlightCutoff.ts`, `systems/fogFade.ts`, and the GLSL halves of the files above.

---

## 5. Physics and UI checklist

**Physics (Rapier, CPU/WASM).** No GPU code to port.
- Renderer init completes before the fixed-step loop starts.
- Clamp the accumulator so compile or device-loss hitches can't spiral into catch-up steps.
- Golden-master, drift and handling scripts must pass unchanged on every backend.

**UI (React DOM over the canvas).**
- WebGPU canvas `alpha: true` (premultiplied) composites correctly under DOM in WKWebView and WebView2.
- Garage DOM boards stay aligned (projection math unchanged); canvas `pointerEvents` toggling works.
- Avoid CSS `backdrop-filter` over the WebGPU canvas: in Chromium (WebView2) it can cause device loss (three.js #32726).
- All `CanvasTexture`s upload correctly with an explicit `colorSpace`.

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| Per-draw CPU cost makes WebGPU slower than the tuned WebGL build | `static`, bundles, instancing and pass reduction (Phase 5); gate on measured ms |
| The 60 Hz WKWebView cap hides gains on macOS | Measure ms; optional private-API lift |
| Compile stalls (14 s seen before) | r187 scheduler, full prewarm behind the loading screen, no runtime cache-key churn |
| WebKit GPU-process memory growth → device loss; fallback on the same canvas fails | Fresh-canvas recovery, 30-minute soak test, re-test when the WebKit 329399 fix ships |
| `TAAUNode` flicker on thin features | Port the tuned in-house TAAU to TSL; A/B the built-in and pmndrs upscalers |
| Fallback platforms get slower | Options A/B/C decided by measurement |
| r188 look changes (AO, ambient specular) | Pin r187; upgrade separately with a look review |
| Duplicate `three` core | Vite alias + bundle check |
