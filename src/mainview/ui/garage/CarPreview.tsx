import { useEffect, useRef } from "react"
import * as THREE from "three"
import { PMREMGenerator, WebGPURenderer } from "three/webgpu"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { CarVisual } from "../../systems/CarVisual"
import { useLeanMaterials } from "../../systems/leanMaterials"
import { GpuPost, type AAMode, type PostOptions } from "../../systems/gpuPost"
import { dyno } from "../../systems/dyno"
import type { CarDefinition } from "../../data/schema"

const BASE_URL = (() => {
  const base = import.meta.env.BASE_URL || "./"
  return base.endsWith("/") ? base : `${base}/`
})()

/** A fullscreen Retina garage is 7+ million pixels, too many to hold 60 fps. */
const MAX_PIXELS = 4_000_000
const FOV = 38
const MIN_PITCH = -0.05
const MAX_PITCH = 0.9
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export interface CarPreviewProps {
  car: CarDefinition
  /** Resolved paint (incl. car default), null = stock GLB paint. */
  paint: number | null
  /** Dyno engaged: tick the dyno sim and spin the driven wheels. */
  spinning: boolean
  /** False while a card is expanded, so panel drags don't rotate the car. */
  interactive: boolean
  /** Headlights on/off (default off; load() already applies the off state). */
  lightsOn: boolean
  /** Hazard indicators blinking (default off). */
  hazardsOn: boolean
  /** Post FX, mirroring Graphics settings (game defaults: 0 / 30 / smaa). */
  bloom?: number
  ao?: number
  aaMode?: AAMode
}

/**
 * Turntable preview: a small transparent canvas rendering one
 * CarVisual over whatever sits behind it in the DOM (the CRT layer).
 * Rotation state lives in refs and is driven by the RAF loop, never React.
 */
export function CarPreview({
  car,
  paint,
  spinning,
  interactive,
  lightsOn,
  hazardsOn,
  bloom = 0,
  ao = 30,
  aaMode = "smaa",
}: CarPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const carRef = useRef(car)
  carRef.current = car
  const paintRef = useRef(paint)
  paintRef.current = paint
  const spinningRef = useRef(spinning)
  spinningRef.current = spinning
  const interactiveRef = useRef(interactive)
  interactiveRef.current = interactive
  const lightsRef = useRef(lightsOn)
  lightsRef.current = lightsOn
  const hazardsRef = useRef(hazardsOn)
  hazardsRef.current = hazardsOn
  const bloomRef = useRef(bloom)
  bloomRef.current = bloom
  const aoRef = useRef(ao)
  aoRef.current = ao
  const aaRef = useRef(aaMode)
  aaRef.current = aaMode

  const sceneRef = useRef<THREE.Scene | null>(null)
  const visualRef = useRef<CarVisual | null>(null)
  const appliedRef = useRef<{ id: string; tint: number | undefined } | null>(null)
  const tokenRef = useRef(0)
  const disposedRef = useRef(false)
  const distRef = useRef(8)
  const aspectRef = useRef(1)
  const targetRef = useRef(new THREE.Vector3(0, 0.6, 0))
  const orbitRef = useRef({
    yaw: Math.PI - 0.65,
    pitch: 0.22,
    velYaw: 0,
    velPitch: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    lastT: 0,
  })

  const postRef = useRef<GpuPost | null>(null)
  const startedRef = useRef<Promise<void>>(Promise.resolve())
  const postOptions = (): PostOptions => ({
    aa: aaRef.current,
    upscale: null,
    scale: 1,
    sharpness: 0,
    bloom: bloomRef.current / 100,
    ao: aoRef.current / 100,
    motionBlur: 0,
  })

  const fitDistance = (c: CarDefinition, aspect: number) => {
    const d = c.physics.dimensions
    const radius = 0.5 * Math.hypot(d.length, d.width)
    const halfV = THREE.MathUtils.degToRad(FOV / 2)
    const halfH = Math.atan(Math.tan(halfV) * Math.max(aspect, 0.1))
    return (radius / Math.tan(Math.min(halfV, halfH))) * 1.02
  }

  const frameCar = (c: CarDefinition, aspect: number) => {
    distRef.current = fitDistance(c, aspect)
    targetRef.current.set(0, c.physics.dimensions.height * 0.42, 0)
  }

  const loadCar = (def: CarDefinition, tint: number | undefined) => {
    const scene = sceneRef.current
    if (!scene) return
    frameCar(def, aspectRef.current)
    const my = ++tokenRef.current
    const next = new CarVisual()
    next
      .load(BASE_URL, tint, {
        modelFile: def.modelFile,
        targetLength: def.physics.dimensions.length,
        pivots: def.pivots,
        wheelSpots: def.wheels,
        wheelRadius: def.physics.wheels.radius,
        paintMatch: def.paintMatch,
        tailLampMeshes: def.tailLampMeshes,
        paintTexture: def.paintTexture,
        isPlayer: true,
      })
      .then(async () => {
        // Build the shaders first, so swapping cars does not freeze the menu.
        await startedRef.current
        if (my !== tokenRef.current || disposedRef.current) return
        await postRef.current?.compileAsync(next.group as any, postOptions())
        if (my !== tokenRef.current || disposedRef.current) return
        const prev = visualRef.current
        // No dispose: clones share geometry with the loadSharedModel cache.
        if (prev) scene.remove(prev.group)
        visualRef.current = next
        appliedRef.current = { id: def.id, tint }
        scene.add(next.group)
        // Apply the current lamp toggles (defaults off; load() already
        // applied the off state, this covers toggles flipped mid-load).
        next.setHeadlights(lightsRef.current)
        next.setIndicator(hazardsRef.current ? "hazard" : "off")
      })
      .catch((e) => {
        if (my === tokenRef.current) console.warn("car preview load failed", e)
      })
  }

  // Renderer/scene/lights/loop: created once, torn down on unmount.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    disposedRef.current = false

    const renderer = new WebGPURenderer({
      antialias: false,
      alpha: true,
      powerPreference: "high-performance",
    })
    renderer.setClearColor(0x000000, 0)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.0
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    useLeanMaterials(renderer)
    renderer.domElement.style.display = "block"
    renderer.domElement.style.width = "100%"
    renderer.domElement.style.height = "100%"
    renderer.domElement.style.touchAction = "none"
    renderer.domElement.style.cursor = "grab"
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    sceneRef.current = scene
    scene.environmentIntensity = 0.6

    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1c20, 0.5))
    const key = new THREE.DirectionalLight(0xffffff, 1.5)
    key.position.set(5, 8, 4)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.left = -5
    key.shadow.camera.right = 5
    key.shadow.camera.top = 5
    key.shadow.camera.bottom = -5
    key.shadow.camera.near = 2
    key.shadow.camera.far = 25
    key.shadow.bias = -0.0002
    key.shadow.normalBias = 0.02
    scene.add(key)
    const rim = new THREE.DirectionalLight(0x9fd4ff, 1.1)
    rim.position.set(-6, 3, -5)
    scene.add(rim)

    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100)
    frameCar(carRef.current, 1)

    // Same post chain as the game, driven by the Graphics settings.
    const post = new GpuPost(renderer, scene as any, camera)
    postRef.current = post
    let ready = false

    const resize = () => {
      const w = host.clientWidth
      const h = host.clientHeight
      if (!w || !h) return
      const dpr = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.max(1, Math.sqrt(MAX_PIXELS / (w * h))),
      )
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      aspectRef.current = w / h
      camera.updateProjectionMatrix()
      frameCar(carRef.current, w / h)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(host)

    let visible = true
    const io = new IntersectionObserver((es) => {
      visible = es.some((e) => e.isIntersecting)
    })
    io.observe(host)

    const el = renderer.domElement
    const onDown = (e: PointerEvent) => {
      if (!interactiveRef.current || e.button !== 0) return
      el.setPointerCapture(e.pointerId)
      const o = orbitRef.current
      o.dragging = true
      o.velYaw = 0
      o.velPitch = 0
      o.lastX = e.clientX
      o.lastY = e.clientY
      o.lastT = e.timeStamp
      el.style.cursor = "grabbing"
    }
    const onMove = (e: PointerEvent) => {
      const o = orbitRef.current
      if (!o.dragging || !interactiveRef.current) return
      const dx = e.clientX - o.lastX
      const dy = e.clientY - o.lastY
      const dt = Math.max((e.timeStamp - o.lastT) / 1000, 0.001)
      o.lastX = e.clientX
      o.lastY = e.clientY
      o.lastT = e.timeStamp
      o.yaw -= dx * 0.0055
      o.pitch = clamp(o.pitch + dy * 0.0032, MIN_PITCH, MAX_PITCH)
      o.velYaw = o.velYaw * 0.7 + (-(dx * 0.0055) / dt) * 0.3
      o.velPitch = o.velPitch * 0.7 + ((dy * 0.0032) / dt) * 0.3
    }
    const onUp = () => {
      orbitRef.current.dragging = false
      el.style.cursor = "grab"
    }
    el.addEventListener("pointerdown", onDown)
    el.addEventListener("pointermove", onMove)
    el.addEventListener("pointerup", onUp)
    el.addEventListener("pointercancel", onUp)

    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      if (!ready || !visible || document.hidden) return
      const o = orbitRef.current
      if (!o.dragging) {
        const decay = Math.exp(-dt * 3)
        o.yaw += o.velYaw * dt
        o.pitch = clamp(o.pitch + o.velPitch * dt, MIN_PITCH, MAX_PITCH)
        o.velYaw *= decay
        o.velPitch *= decay
      }
      const visual = visualRef.current
      // Indicators blink off this clock (session does the same per frame).
      // Brake flare follows the dyno's brake pedal while a dyno run is
      // open, running lights otherwise.
      if (visual) {
        visual.updateIndicators(dt)
        visual.setBrake(
          spinningRef.current ? dyno.getState().brake : 0,
        )
      }
      if (spinningRef.current && visual) {
        dyno.tick(dt)
        const v = dyno.visual()
        const w = v.omega
        visual.spinWheels([v.front ? w : 0, v.front ? w : 0, v.rear ? w : 0, v.rear ? w : 0], dt)
      }
      const t = targetRef.current
      const dist = distRef.current
      const cp = Math.cos(o.pitch)
      camera.position.set(
        t.x + Math.sin(o.yaw) * cp * dist,
        t.y + Math.sin(o.pitch) * dist,
        t.z + Math.cos(o.yaw) * cp * dist,
      )
      camera.lookAt(t)
      post.render(postOptions())
    }
    raf = requestAnimationFrame(loop)

    let pmrem: PMREMGenerator | null = null
    let env: { texture: THREE.Texture; dispose(): void } | null = null
    const start = async () => {
      await renderer.init()
      if (stopped) return renderer.dispose()
      pmrem = new PMREMGenerator(renderer)
      env = pmrem.fromScene(new RoomEnvironment() as any, 0.04)
      scene.environment = env.texture
      ready = true
    }
    let stopped = false
    const started = start().catch((e) =>
      console.warn("car preview renderer failed", e),
    )
    startedRef.current = started

    return () => {
      stopped = true
      disposedRef.current = true
      tokenRef.current++
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      el.removeEventListener("pointerdown", onDown)
      el.removeEventListener("pointermove", onMove)
      el.removeEventListener("pointerup", onUp)
      el.removeEventListener("pointercancel", onUp)
      env?.dispose()
      pmrem?.dispose()
      postRef.current = null
      sceneRef.current = null
      visualRef.current = null
      appliedRef.current = null
      post.dispose()
      // Mid-init the renderer cannot be disposed yet; start() does it then.
      if (ready) renderer.dispose()
      el.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Car switch (also the initial load: runs after the setup effect above).
  useEffect(() => {
    loadCar(car, paint ?? undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [car.id])

  useEffect(() => {
    visualRef.current?.setHeadlights(lightsOn)
  }, [lightsOn])

  useEffect(() => {
    visualRef.current?.setIndicator(hazardsOn ? "hazard" : "off")
  }, [hazardsOn])

  // Paint change: tint in place when possible, reload for stock/no-tint cars.
  useEffect(() => {
    const applied = appliedRef.current
    if (!applied || applied.id !== car.id) return
    const tint = paint ?? undefined
    if (tint === applied.tint) return
    const visual = visualRef.current
    if (tint !== undefined && visual?.hasTint()) {
      visual.setTint(tint)
      appliedRef.current = { id: car.id, tint }
    } else {
      loadCar(car, tint)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paint])

  return <div ref={hostRef} className="h-full w-full overflow-hidden" />
}
