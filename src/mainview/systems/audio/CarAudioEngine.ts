import * as THREE from "three"
import type { CarSpec } from "../../data/schema"
import type { CarTelemetry } from "../../physics/vehicle/types"
import { carAudioSpecFor } from "./carSpecs"
import { EngineSynth } from "./engineSynth"
import { micForCamMode, MicPosition, type EngineAudioSpec } from "./types"
import workletUrl from "./worklet.ts?worker&url"

export { micForCamMode }

export interface SpatialAudioInput {
  carPos: THREE.Vector3
  carQuat: THREE.Quaternion
  camPos: THREE.Vector3
  camQuat: THREE.Quaternion
}

const _fwd = new THREE.Vector3()
const _up = new THREE.Vector3()
const _exhaustDir = new THREE.Vector3()
const _srcPos = new THREE.Vector3()

type Calibration = { gEx: number; gIn: number; gMech: number; dragK: number }
const calibrationCache = new Map<string, Calibration>()

function getCalibrationFor(spec: EngineAudioSpec): Calibration {
  const key = `${spec.name}|${spec.litres}|${spec.redline}|${spec.cyl.length}`
  let cal = calibrationCache.get(key)
  if (!cal) {
    const tmp = new EngineSynth(spec, true)
    cal = tmp.getCalibration()
    calibrationCache.set(key, cal)
  }
  return cal
}

export class CarAudioEngine {
  private ctx: AudioContext | null = null
  private node: AudioWorkletNode | null = null
  private panner: PannerNode | null = null
  private masterGain: GainNode | null = null
  private initializing = false
  private disposed = false

  private currentSpec: EngineAudioSpec | null = null
  private currentCal: Calibration | null = null
  private pendingSpec = false
  private prevGear: number | null = null

  private readonly stateMsg = {
    type: "state" as const,
    rpm: 800,
    throttle: 0,
    brake: 0,
    speedMs: 0,
    slipRatio: 0,
    drifting: false,
    wetness: 0,
    offRoad: false,
    gear: 0,
    ignitionOn: true,
    cranking: false,
    sparkCut: false,
    mic: MicPosition.Outside,
    volume: 0.8,
    paused: false,
    glide: 0.03,
  }

  private readonly onUserGesture = () => {
    if (this.windowFocused) void this.ensureStarted()
  }

  private windowFocused =
    typeof document === "undefined"
      ? true
      : document.hasFocus() && !document.hidden

  private readonly onFocusChange = () => {
    const focused =
      typeof document === "undefined"
        ? true
        : document.hasFocus() && !document.hidden
    this.setWindowFocused(focused)
  }

  constructor(initialCar?: CarSpec) {
    if (initialCar) {
      this.currentSpec = carAudioSpecFor(initialCar)
      this.currentCal = getCalibrationFor(this.currentSpec)
      this.pendingSpec = true
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pointerdown", this.onUserGesture, {
        passive: true,
      })
      window.addEventListener("keydown", this.onUserGesture, { passive: true })
      window.addEventListener("touchstart", this.onUserGesture, {
        passive: true,
      })
      window.addEventListener("blur", this.onFocusChange)
      window.addEventListener("focus", this.onFocusChange)
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onFocusChange)
    }
  }

  setWindowFocused(focused: boolean): void {
    this.windowFocused = focused
    if (!this.ctx) return
    if (!focused) {
      if (this.ctx.state === "running") {
        void this.ctx.suspend().catch(() => {})
      }
    } else if (!this.disposed && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {})
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.disposed) return
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        try {
          await this.ctx.resume()
        } catch {}
      }
      return
    }
    if (this.initializing) return
    if (
      typeof window === "undefined" ||
      typeof AudioContext === "undefined" ||
      typeof AudioWorkletNode === "undefined"
    ) {
      return
    }

    this.initializing = true
    try {
      const ctx = new AudioContext({
        sampleRate: 48000,
        latencyHint: "interactive",
      })
      if (this.disposed) {
        await ctx.close().catch(() => {})
        return
      }
      await ctx.audioWorklet.addModule(workletUrl)
      if (this.disposed) {
        await ctx.close().catch(() => {})
        return
      }

      const node = new AudioWorkletNode(ctx, "firing-order-processor", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      })
      const panner = ctx.createPanner()
      panner.panningModel = "HRTF"
      panner.distanceModel = "inverse"
      panner.refDistance = 4
      panner.maxDistance = 250
      panner.rolloffFactor = 0.85
      panner.coneInnerAngle = 140
      panner.coneOuterAngle = 300
      panner.coneOuterGain = 0.65

      const masterGain = ctx.createGain()
      masterGain.gain.value = 1
      node.connect(panner)
      panner.connect(masterGain)
      masterGain.connect(ctx.destination)

      this.ctx = ctx
      this.node = node
      this.panner = panner
      this.masterGain = masterGain

      if (this.currentSpec && this.pendingSpec) {
        this.pendingSpec = false
        node.port.postMessage({
          type: "setSpec",
          spec: this.currentSpec,
          warmStart: true,
          calibration: this.currentCal ?? undefined,
        })
      }

      if (this.windowFocused && ctx.state === "suspended") {
        await ctx.resume().catch(() => {})
      } else if (!this.windowFocused && ctx.state === "running") {
        await ctx.suspend().catch(() => {})
      }
    } catch (err) {
      console.warn("[CarAudioEngine] Failed to initialize AudioWorklet:", err)
    } finally {
      this.initializing = false
    }
  }

  getAudioContext(): AudioContext | null {
    return this.ctx
  }

  setCar(car: CarSpec, warmStart = true): void {
    this.currentSpec = carAudioSpecFor(car)
    this.currentCal = getCalibrationFor(this.currentSpec)
    this.prevGear = null
    if (this.node) {
      this.pendingSpec = false
      this.node.port.postMessage({
        type: "setSpec",
        spec: this.currentSpec,
        warmStart,
        calibration: this.currentCal,
      })
    } else {
      this.pendingSpec = true
    }
  }

  private updateSpatial(spatial: SpatialAudioInput, camMode: number): void {
    const ctx = this.ctx
    const panner = this.panner
    if (!ctx || !panner) return

    const t = ctx.currentTime
    const tau = 0.015
    const listener = ctx.listener

    // Listener orientation from camera
    _fwd.set(0, 0, -1).applyQuaternion(spatial.camQuat).normalize()
    _up.set(0, 1, 0).applyQuaternion(spatial.camQuat).normalize()

    if (listener.positionX) {
      listener.positionX.setTargetAtTime(spatial.camPos.x, t, tau)
      listener.positionY.setTargetAtTime(spatial.camPos.y, t, tau)
      listener.positionZ.setTargetAtTime(spatial.camPos.z, t, tau)
      listener.forwardX.setTargetAtTime(_fwd.x, t, tau)
      listener.forwardY.setTargetAtTime(_fwd.y, t, tau)
      listener.forwardZ.setTargetAtTime(_fwd.z, t, tau)
      listener.upX.setTargetAtTime(_up.x, t, tau)
      listener.upY.setTargetAtTime(_up.y, t, tau)
      listener.upZ.setTargetAtTime(_up.z, t, tau)
    } else {
      listener.setPosition(spatial.camPos.x, spatial.camPos.y, spatial.camPos.z)
      listener.setOrientation(_fwd.x, _fwd.y, _fwd.z, _up.x, _up.y, _up.z)
    }

    // Source position & orientation:
    // Outside cam: tailpipe behind car center, exhaust cone facing rearward (+Z local).
    // Hood / Cabin cam: centered on car so interior/bay stays balanced while head-look pans.
    _exhaustDir.set(0, 0, 1).applyQuaternion(spatial.carQuat).normalize()
    if (camMode >= 2) {
      _srcPos.copy(spatial.carPos)
      panner.coneOuterGain = 0.95
    } else {
      _srcPos.copy(spatial.carPos).addScaledVector(_exhaustDir, 1.4)
      panner.coneOuterGain = 0.65
    }

    if (panner.positionX) {
      panner.positionX.setTargetAtTime(_srcPos.x, t, tau)
      panner.positionY.setTargetAtTime(_srcPos.y, t, tau)
      panner.positionZ.setTargetAtTime(_srcPos.z, t, tau)
      panner.orientationX.setTargetAtTime(_exhaustDir.x, t, tau)
      panner.orientationY.setTargetAtTime(_exhaustDir.y, t, tau)
      panner.orientationZ.setTargetAtTime(_exhaustDir.z, t, tau)
    } else {
      panner.setPosition(_srcPos.x, _srcPos.y, _srcPos.z)
      panner.setOrientation(_exhaustDir.x, _exhaustDir.y, _exhaustDir.z)
    }
  }

  update(
    tel: CarTelemetry | null,
    opts: {
      camMode: number
      paused: boolean
      enabled: boolean
      volume: number
      sparkCut?: boolean
      dt: number
      spatial?: SpatialAudioInput
      wetness?: number
      offRoad?: boolean
    },
  ): void {
    if (this.disposed) return

    // If user is driving with gamepad before keyboard/mouse, unlock audio on throttle/brake
    if (
      !this.ctx &&
      !this.initializing &&
      tel &&
      (tel.throttle > 0.02 || tel.cranking)
    ) {
      void this.ensureStarted()
    }

    if (!this.node) return

    if (tel && this.prevGear !== null && tel.gear !== this.prevGear) {
      this.node.port.postMessage({
        type: "click",
        strength: tel.gear === 0 ? 5 : 9,
      })
    }
    if (tel) this.prevGear = tel.gear

    const msg = this.stateMsg
    msg.rpm = tel ? tel.rpm : 0
    msg.throttle = tel ? tel.throttle : 0
    msg.brake = tel ? tel.brake : 0
    msg.speedMs = tel ? Math.abs(tel.speedKmh) / 3.6 : 0
    msg.slipRatio = tel ? tel.slipRatio : 0
    msg.drifting = tel ? !!tel.drift : false
    msg.wetness = opts.wetness ?? 0
    msg.offRoad = !!opts.offRoad
    msg.gear = tel ? tel.gear : 0
    msg.ignitionOn = tel ? tel.ignitionOn !== false : false
    msg.cranking = tel ? !!tel.cranking : false
    msg.sparkCut = !!opts.sparkCut
    msg.mic = micForCamMode(opts.camMode)
    msg.volume = opts.enabled ? Math.max(0, Math.min(1, opts.volume)) : 0
    msg.paused = opts.paused || !opts.enabled || !tel
    msg.glide = Math.max(0.008, Math.min(0.022, opts.dt))

    if (opts.spatial) {
      this.updateSpatial(opts.spatial, opts.camMode)
    }

    this.node.port.postMessage(msg)
  }

  triggerCrash(intensity: number): void {
    if (this.disposed || !this.node) return
    this.node.port.postMessage({
      type: "crash",
      intensity: Math.max(0.1, Math.min(1, intensity)),
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", this.onUserGesture)
      window.removeEventListener("keydown", this.onUserGesture)
      window.removeEventListener("touchstart", this.onUserGesture)
      window.removeEventListener("blur", this.onFocusChange)
      window.removeEventListener("focus", this.onFocusChange)
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onFocusChange)
    }
    try {
      this.node?.disconnect()
      this.panner?.disconnect()
      this.masterGain?.disconnect()
    } catch {}
    this.node = null
    this.panner = null
    this.masterGain = null
    const ctx = this.ctx
    this.ctx = null
    if (ctx) {
      void ctx.close().catch(() => {})
    }
  }
}
