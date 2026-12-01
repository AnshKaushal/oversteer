# Exhaust Flames — Implementation Plan

Status: proposal
Scope: all cars in the game, with the Aston Martin DB12 as the reference implementation
Related docs: `AddingCars.md`, `HANDOFF.md`

---

## 1. Goal

Add short, event-driven exhaust flames (and optionally overrun smoke) at the exhaust
tips of cars, driven by real engine state: upshift pops, lift-off overrun, rev limiter,
and launch. Flames must be cheap, believable, and data-driven per car so future cars do
not require system changes.

---

## 2. What the codebase tells us today

| Area | Finding |
| --- | --- |
| Car rendering | `src/mainview/systems/CarVisual.ts` owns the car group, wheels, lamps, etc. Per-frame pose is applied in `syncFromPose()` (line ~467). |
| Per-car data | `CarSpec` in `src/mainview/data/schema.ts` (line ~537) carries model, pivots, paint, lamp overrides. |
| Lamp authoring | `src/mainview/systems/carVisual/indicatorZones.ts` maps a model file to zones by mesh name. This is the precedent for per-model visual anchors. |
| Particles | `src/mainview/systems/TireSmoke.ts` is a preallocated `THREE.Points` system with a custom material, used from `session.ts` (`const smoke = new TireSmoke()`). Reuse this pattern. |
| Engine state | `CarTelemetry` in `src/mainview/physics/vehicle/Telemetry.ts` exposes `rpm`, `gear`, `throttle`, `brake`, `shifting`, `engineOn`, `ignitionOn`, `cranking`, `launching`. |
| Gear changes | `session.ts` already detects gear changes around line ~1170 (`prevGear`, `gearRumbleUntil`) — the natural pop trigger. |
| Multiplayer | `src/mainview/systems/net/stateProtocol.ts` already transmits `rpm`, `gear`, `throttle`; `RemoteCar` stores `throttleIn`. |
| Settings | `src/mainview/systems/settings.ts` has quality knobs (`qualityPreset`, `bloom`, etc.) and `systems/quality.ts` defines effect toggles. |

**Critical constraint:** the GLB models contain no exhaust nodes. Verified on
`aston_martin_db12.glb`: the meshes are body, lights, tail lamp, front indicator and
four wheels. There is no `Exhaust_*` name to search for, and the body is a single mesh,
so runtime geometry detection of tip locations is unreliable.

Consequence: exhaust tip positions must be authored, either as GLB empty nodes or as a
small body-space table per model.

---

## 3. Design decisions

1. **One global effect system, not one per car.** All flames and puffs across the
   scene live in a single `THREE.Points` pool created once in `session.ts` (same as
   `TireSmoke`). One draw call, fixed memory, no GC churn.
2. **Anchors are data.** Add exhaust tip coordinates to `CarSpec` (or a model-keyed
   table if a spec field is undesirable). Runtime code only reads anchors.
3. **Events, not continuous fire.** Fire on discrete engine events with cooldowns and
   per-car probability. Continuous flames look arcade and cost fill rate.
4. **No per-car branches in systems.** Follow the rule in `AddingCars.md`: add schema
   fields plus validation; the system stays generic.
5. **World-space particles, car-space emission.** Spawn into world space using the
   world matrix of each tip each frame so flames do not stick to the body, but emit
   along the car's rear direction.

---

## 4. Data model

### 4.1 Model authoring (preferred)

Add two empties to each GLB in Blender, exported to both copies:

- `src/mainview/models/<car>.glb`
- `src/mainview/public/models/<car>.glb`

Names: `Exhaust_L`, `Exhaust_R` (or `Exhaust_0..n` for quad/centre exits). The loader
can then collect them like wheel pivots:

```ts
model.traverse((o) => {
  if (/^Exhaust_/i.test(o.name)) this.exhaustTips.push(o)
})
```

This survives model swaps and gets exact positioning for free.

### 4.2 Fallback: authored anchors in the spec

If editing assets is not acceptable, add an optional field:

```ts
export interface ExhaustTip {
  x: number        // body space, metres
  y: number
  z: number        // rear is +Z in CarVisual group space (model is yawed by CAR_MODEL_YAW)
  dx?: number      // half-spread for dual exits, optional
}

export interface ExhaustSpec {
  tips: ExhaustTip[]
  flames?: "turbo" | "na" | "none"   // default "na"
  popChance?: number                 // 0..1, per event
  smoke?: boolean
}
```

Add `exhaust?: ExhaustSpec` to `CarSpec`, validate it in
`src/mainview/data/validate.ts`, and do **not** hardcode values in systems.

For a default when a car has no entry: two tips at roughly
`x = ±0.32 * width`, `y = groundClearance + 0.15`, `z = rearZ - 0.05`, but only for
cars that explicitly opt in. Never guess flames onto an EV or the F1 car.

### 4.3 Calibration helper

Extend `scripts/car-visual-check.ts` (or add `scripts/exhaust-check.ts`) to:

1. load the car's GLB through the same scale/rotation pipeline as `CarVisual.load()`,
2. place crosshair helpers at every configured tip,
3. print the resulting body-space coordinates.

This is the fastest way to tune the DB12's two tips against the rear bumper.

---

## 5. Effect system: `src/mainview/systems/ExhaustFlames.ts`

Modelled on `TireSmoke.ts`.

### 5.1 Structure

```ts
export interface FlameEvent {
  worldPos: THREE.Vector3
  dir: THREE.Vector3       // rearward, local +Z transformed to world
  strength: number         // 0..1 from rpm/throttle
  big: boolean             // true for limiter/upshift pops
}

export class ExhaustFlames {
  points = new THREE.Group()   // add to scene once

  spawn(event: FlameEvent): void
  update(dt: number, camera: THREE.Camera): void
  setEnabled(on: boolean): void
}
```

### 5.2 Pools

- `MAX_FLAME = 64` quads/points (core + fireball share the pool).
- `MAX_SMOKE = 48` puffs for overrun.
- Preallocated `Float32Array`s for position, velocity, age, life, size, alpha,
  rotation and variant. Cursor-based recycling, no allocation in `update()`.

### 5.3 Appearance

Two-layer pop:

1. **Core** — 30–60 ms, size ~0.04–0.08 m, white-blue (`#eaf6ff` → `#9fd0ff`),
   additive.
2. **Fireball** — 180–350 ms, grows from ~0.1 m to ~0.35 m, colour ramp
   white → yellow → orange → red, additive.
3. **Puff** (optional) — 400–700 ms, grey smoke, normal blending, low alpha.

Billboard toward the camera; stretch along the emission direction by ~1.6–2.2× at
speed so it reads as a jet rather than a blob. Use a generated radial-gradient
canvas texture (same approach as `getSmokeTexture()` in `TireSmoke.ts`).

Material requirements:

- `blending: THREE.AdditiveBlending`
- `depthWrite: false`, `depthTest: true`
- `transparent: true`
- `renderOrder` above the car body
- `frustumCulled = false` on the geometry, or update the bounding sphere manually

### 5.4 Light

One pooled `THREE.PointLight` (colour `0xff7a20`, distance ~4 m, decay 2). On a big
pop, snap intensity to ~2–4 and decay over 80–120 ms. The existing `bloom` setting
(`settings.ts`) makes this read well. Skip the light on `qualityPreset === "low"`.

---

## 6. Trigger logic

Add to `CarVisual`:

```ts
exhaustTips: THREE.Object3D[] = []
updateExhaust(dt: number, s: ExhaustState): void
```

with

```ts
interface ExhaustState {
  rpm: number
  redline: number
  throttle: number
  gear: number
  shifting: boolean
  engineOn: boolean
  launching: boolean
  speedKmh: number
}
```

Rules (tunable per car via `ExhaustSpec`):

| Event | Condition | Result |
| --- | --- | --- |
| Upshift pop | gear increased, throttle > 0.4, rpm > 0.65 × redline | one pop per tip |
| Lift-off overrun | throttle fell from > 0.5 to < 0.1, rpm > 4000, speed > 30 km/h | 1–2 pops with 60–120 ms spacing |
| Rev limiter | rpm within 100 of redline and throttle > 0.5 | repeated small pops, 90 ms cooldown |
| Launch | `launching` transitions true, throttle > 0.7 | single large pop |

Global guards:

- `engineOn && power > 0.2` — no flames while cranking/off (reuse `CarVisual.power`).
- Minimum 120 ms between pops per car.
- `popChance` per car (e.g. 0.5 for a turbo V8, 1.0 for a race car) so it is not
  metronomic.

Emission direction: rearward in car space (+Z after `CAR_MODEL_YAW = π`), with ±8°
horizontal spread and a slight downward bias (~5°) so flames do not clip the bumper.

---

## 7. Wiring

### 7.1 Player

In `src/mainview/game/session.ts`, near the existing gear-change detection
(around line ~1170):

```ts
if (t) {
  if (prevGear !== null && t.gear !== prevGear && ...) { /* existing rumble */ }
  visual.updateExhaust(dt, {
    rpm: t.rpm,
    redline: car.spec.engine.redlineRPM, // or dash redline
    throttle: t.throttle,
    gear: t.gear,
    shifting: t.shifting,
    engineOn: t.engineOn,
    launching: t.launching,
    speedKmh: t.speedKmh,
  })
}
```

Call it exactly once per rendered frame, not per physics substep, so the pool is not
starved by a 4× substep loop.

### 7.2 Garage / dyno

`Garage.updateDyno(visual, dyno.visual(), dt)` already has the rev state. Pass it
through the same `updateExhaust` call so the car pops on the dyno. This is the best
manual test bed.

### 7.3 Rivals and traffic

- Rivals (`spawnField.ts`) have AI throttle/gear. Either expose their telemetry or use
  a simplified upshift-only trigger.
- Traffic does not need flames; skip it (and anything beyond ~150 m) to save budget.

### 7.4 Remote multiplayer cars

`RemoteCar` receives `rpm`, `gear`, `throttle` via `stateProtocol.ts`, so feed those
into the same logic. Use the interpolated `visual` tips for world positions, and keep
the pool global so all cars share the budget.

### 7.5 Power / ignition

Reuse `visual.power` and `visual.headlightsOn`-style gating already present. The
`setPower()` path runs every frame in `session.ts`, so no extra plumbing is needed.

---

## 8. Performance budget

| Item | Budget |
| --- | --- |
| Draw calls added | 2 (flames, smoke) |
| Max flame particles | 64 |
| Max smoke particles | 48 |
| Point lights | 1 pooled |
| CPU per frame | < 0.1 ms at 60 cars |
| Distance cutoff | 150–200 m for spawning |
| Quality gate | disable light + smoke on `low`; halve pool on `medium` |

Implementation rules:

- No `new` inside `update()`.
- Reuse `TireSmoke`'s attribute-upload pattern (`needsUpdate` only when dirty).
- Keep the effect group out of shadow casting.
- Do not add flames to imposter/LOD meshes; if `hiDetail === false`, skip emission.

---

## 9. Failure modes to check

1. **Bumper clipping** — flames spawning inside the body. Fix with a small rearward
   offset (+2–4 cm) and `depthTest: true`.
2. **Ground clipping** — downward bias too large. Clamp the vertical velocity.
3. **Flames sticking to the car** — spawn into world space using the tip's
   `getWorldPosition()` every frame, never parent the particle group to the car.
4. **Pop spam** — missing cooldown or firing per physics substep.
5. **Flames on EVs / F1** — default `flames: "none"` and require opt-in.
6. **Multiplayer desync visuals** — trigger from the interpolated `RemoteCar` state,
   not the raw last packet.
7. **Transparent sorting** — additive material with `depthWrite: false` and a high
   `renderOrder`; verify against glass and the contact shadow.

---

## 10. Testing plan

1. **Anchor check** — `bun scripts/car-visual-check.ts aston-martin-db12` with the new
   crosshair helpers; tips sit symmetrically at the rear valance.
2. **Dyno** — hold the throttle to the limiter in the garage: pops appear at the tips,
   no clipping, light pulse visible.
3. **Race** — upshift pops, lift-off burbles, nothing while coasting or idling.
4. **Ignition** — flames stop immediately when the engine is switched off or cranking.
5. **Multiplayer** — a remote car's pops align with its shifts; no flame budget
   starvation with 8 cars.
6. **Perf** — `perfOverlay` frame time before/after at a full grid, with bloom on and
   off; confirm no GC spikes over 60 s.
7. **Quality presets** — low/medium/high behave per the budget table.
8. **Regression** — indicators, headlights, brake lights and paint tint unaffected.
9. Run `graphify update .` after code changes (per `AGENTS.md`).

---

## 11. Delivery phases

| Phase | Work | Outcome |
| --- | --- | --- |
| 0 | Anchor table + `ExhaustSpec` + DB12 coordinates + debug helpers | Tips land correctly |
| 1 | `ExhaustFlames.ts` with flame pool and light pulse | Visual effect exists |
| 2 | Player trigger + dyno wiring | Player car pops |
| 3 | Rivals + remote cars | Full-scene behaviour |
| 4 | Tuning, LOD, quality gates | Ships within budget |
| 5 | Optional GLB `Exhaust_*` empties, remove fallback table | Cleaner long-term authoring |

Phase 0–2 is enough for a convincing demo on the DB12; phases 3–4 make it a general
feature.

---

## 12. Fast path (if time is short)

Skip particles. Pool four additive cones per car (`ConeGeometry`, ~8 segments) with a
shared flame material, scale/fade over ~120 ms, plus one shared `PointLight`. Reuse the
exact same trigger code from section 6. It looks roughly 70% as good for ~20% of the
work, and the trigger layer is unchanged if the particle system replaces the cones
later.

---

## 13. Open questions

- Are GLB edits acceptable for all cars, or should anchors stay in `CarSpec`?
- Should traffic pop at all, or only player/rivals/remote cars?
- Do we want overrun smoke as well as flames, or flames only for v1?
- Which cars opt in? Proposed: DB12, Mustang, Challenger, Audi R8, W124, 350Z, Porsche,
  Ferrari F12, Lamborghini Aventador. F1 and any EV: off by default.
