import * as THREE from "three"
import { FrameStats } from "../diagnostics/FrameStats"
import { createPerfPanel, drawFrameGraph } from "../diagnostics/PerfPanel"
import { AutoQuality, autoCeiling } from "../systems/quality"
import { WORLD } from "../data/world"
import type { SessionCtx } from "./sessionCtx"

const SETTLE_MS = 2000

export function createPerfHud(scene: THREE.Scene, ctx: SessionCtx) {
  const { settingsRef, rendererRef, handleUpdateSettingsRef, startedRef } = ctx
  const stats = new FrameStats(WORLD.statsWindowMs)
  const panel = createPerfPanel()
  const autoQ = new AutoQuality()
  let drivingSince = 0
  let f3Flip = false
  let basicMat = false
  let shadowsOff = false
  let objCountAt = 0
  let overlayAt = 0
  let graphAt = 0
  let objCount = 0
  let meshCount = 0
  let instCount = 0
  let casterCount = 0
  let lightCount = 0
  let heaviest: { label: string; tris: number }[] = []
  let cpuMax = 0
  let renderMax = 0
  let gpuMax = 0

  const onStatsKey = (e: KeyboardEvent) => {
    if (e.code === "F3") f3Flip = !f3Flip
    if (e.code === "F6") panel.toggleDetail()
    if (e.code === "F4") {
      basicMat = !basicMat
      scene.overrideMaterial = basicMat
        ? new THREE.MeshBasicMaterial({ color: 0x888888 })
        : null
    }
    if (e.code === "F5") {
      shadowsOff = !shadowsOff
      rendererRef.current!.shadowMap.enabled =
        !shadowsOff && settingsRef.current.shadows
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material
        if (m)
          for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true
      })
    }
  }
  window.addEventListener("keydown", onStatsKey)

  const shown = () => !!settingsRef.current.perfOverlay !== f3Flip

  const spikeExtra = (steps: number, speedKmh: number): string => {
    const renderer = rendererRef.current!
    const ri = renderer.info.render
    let litLights = 0
    let litSpots = 0
    scene.traverse((o) => {
      const l = o as THREE.Light
      if (l.isLight && l.visible && l.intensity > 0) {
        let p: THREE.Object3D | null = o.parent
        let vis = true
        while (p) {
          if (!p.visible) {
            vis = false
            break
          }
          p = p.parent
        }
        if (vis) {
          litLights++
          if ((o as THREE.SpotLight).isSpotLight) litSpots++
        }
      }
    })
    const top: string[] = []
    for (const c of scene.children) {
      let n = 0
      let shadowCasters = 0
      c.traverse((o) => {
        n++
        if ((o as THREE.Mesh).castShadow) shadowCasters++
      })
      if (n > 50) top.push(`${c.name || c.type}:${n}/${shadowCasters}sh`)
    }
    top.sort((a, b) => parseInt(b.split(":")[1]) - parseInt(a.split(":")[1]))
    return `groups=[${top.slice(0, 5).join(" ")}] lights=${litLights}(${litSpots} spot) basic=${basicMat} shadowsOff=${shadowsOff} ${(ri as any).drawCalls} draws ${(ri.triangles / 1000).toFixed(0)}k tris, ${objCount} objs, steps=${steps}, scale=${settingsRef.current.renderScale}, buf=${renderer.domElement.width}x${renderer.domElement.height}, aa=${settingsRef.current.antiAliasing ?? "smaa"}, shadows=${renderer.shadowMap.enabled}, preset=${settingsRef.current.qualityPreset}, speed=${Math.round(speedKmh)}kmh, started=${startedRef.current}, hasFocus=${document.hasFocus()}`
  }

  const frame = (
    now: number,
    dtMs: number,
    steps: number,
    stepMs: number,
    loopT0: number,
    renderT0: number,
    renderT1: number,
    gpuMs: number | null = null,
  ) => {
    gpuMax = gpuMs === null ? 0 : Math.max(gpuMax * 0.985, gpuMs)
    cpuMax = Math.max(cpuMax * 0.985, renderT0 - loopT0)
    renderMax = Math.max(renderMax * 0.985, renderT1 - renderT0)
    stats.frame(now, dtMs, steps, stepMs)
    const showStats = shown()
    panel.show(showStats)
    if (!startedRef.current) drivingSince = 0
    else if (!drivingSince) drivingSince = now
    // The first moments after loading say nothing about the drive itself.
    const settled = drivingSince > 0 && now - drivingSince > SETTLE_MS
    if (settingsRef.current.autoQuality && settled) {
      const cur = settingsRef.current
      const patch = autoQ.tick(
        { cpuMs: renderT1 - loopT0, frameMs: dtMs, now },
        cur,
        autoCeiling(cur.qualityPreset),
        cur.fpsCap ? 1000 / cur.fpsCap : 0,
      )
      if (patch) handleUpdateSettingsRef.current({ ...cur, ...patch }, true)
    }
    if (showStats) {
      if (now - graphAt > 100) {
        graphAt = now
        drawFrameGraph(panel.canvas, stats)
      }
      if (now - objCountAt > 1000) {
        objCountAt = now
        let n = 0,
          meshes = 0,
          inst = 0,
          shadowCasters = 0,
          lights = 0,
          tris = 0
        const geos = new Set<THREE.BufferGeometry>()
        const top: { label: string; t: number }[] = []
        const cat = new Map<string, { n: number; t: number }>()
        const mats = new Set<THREE.Material>()
        scene.traverse((o) => {
          n++
          const m = o as THREE.Mesh
          if ((o as THREE.Light).isLight) lights++
          if (m.isMesh) {
            meshes++
            if ((o as THREE.InstancedMesh).isInstancedMesh) inst++
            if (m.castShadow) shadowCasters++
            geos.add(m.geometry)
            for (const mm of Array.isArray(m.material)
              ? m.material
              : [m.material])
              mats.add(mm)
            const g = m.geometry
            const mt =
              ((g.index ? g.index.count : g.attributes.position.count) / 3) *
              ((o as THREE.InstancedMesh).count ?? 1)
            tris += mt
            let owner: THREE.Object3D | null = o
            let label = ""
            while (owner && !label) {
              label = owner.name
              owner = owner.parent
            }
            {
              let o2: THREE.Object3D | null = o
              let nm = ""
              while (o2 && !nm) {
                nm = o2.name
                o2 = o2.parent
              }
              nm = nm || "other"
              const e = cat.get(nm) ?? { n: 0, t: 0 }
              e.n++
              e.t += mt
              cat.set(nm, e)
            }
            top.push({
              label: `${label || "?"}${m.castShadow ? "*" : ""}${(o as THREE.InstancedMesh).isInstancedMesh ? " x" + (o as THREE.InstancedMesh).count : ""}`,
              t: mt,
            })
          }
        })
        objCount = n
        top.sort((a, b) => b.t - a.t)
        heaviest = top.slice(0, 4).map((x) => ({ label: x.label, tris: x.t }))
        meshCount = meshes
        instCount = inst
        casterCount = shadowCasters
        lightCount = lights
      }
      const ri = rendererRef.current!.info.render
      if (now - overlayAt > 250) {
        overlayAt = now
        panel.set({
          fps: stats.fps,
          frameMs: stats.frameMs,
          low1: stats.low1,
          calls: (ri as any).drawCalls,
          tris: ri.triangles,
          objects: objCount,
          meshes: meshCount,
          instanced: instCount,
          shadowCasters: casterCount,
          lights: lightCount,
          logicMs: cpuMax,
          submitMs: renderMax,
          gpuMs,
          heaviest,
          flags:
            `${basicMat ? "[F4 basic materials] " : ""}${shadowsOff ? "[F5 shadows off]" : ""}`.trim(),
        })
      }
    }
  }

  const dispose = () => {
    window.removeEventListener("keydown", onStatsKey)
    panel.el.remove()
  }

  return {
    stats,
    frame,
    shown,
    spikeExtra,
    dispose,
    get objCount() {
      return objCount
    },
  }
}
