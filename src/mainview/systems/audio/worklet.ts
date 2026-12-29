import { EngineSynth } from "./engineSynth"
import { Studio } from "./studio"
import { MicPosition, type EngineAudioSpec } from "./types"

// AudioWorkletGlobalScope declarations for TypeScript
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void

type WorkletMessage =
  | {
      type: "setSpec"
      spec: EngineAudioSpec
      warmStart?: boolean
      calibration?: { gEx: number; gIn: number; gMech: number; dragK: number }
    }
  | {
      type: "state"
      rpm: number
      throttle: number
      brake: number
      speedMs: number
      slipRatio: number
      drifting: boolean
      wetness: number
      offRoad: boolean
      gear: number
      ignitionOn: boolean
      cranking: boolean
      sparkCut: boolean
      mic: MicPosition
      volume: number
      paused: boolean
      glide: number
    }
  | {
      type: "click"
      strength: number
    }
  | {
      type: "crash"
      intensity: number
    }
  | {
      type: "forget"
    }

class FiringOrderProcessor extends AudioWorkletProcessor {
  private engine: EngineSynth | null = null
  private readonly studio = new Studio()
  private paused = false
  private fade = 0

  constructor() {
    super()
    this.port.onmessage = (ev: MessageEvent<WorkletMessage>) => {
      const msg = ev.data
      if (msg.type === "setSpec") {
        this.engine = new EngineSynth(
          msg.spec,
          !msg.calibration,
          0,
          msg.calibration,
        )
        if (msg.warmStart !== false) {
          this.engine.warmStart()
        }
        this.studio.forget()
      } else if (msg.type === "state") {
        if (!this.engine) return
        this.studio.mic = msg.mic
        this.studio.volume = msg.volume
        this.paused = msg.paused
        this.engine.holdExternal(
          msg.rpm,
          msg.throttle,
          msg.brake,
          msg.speedMs,
          msg.slipRatio,
          msg.gear,
          msg.ignitionOn,
          msg.cranking,
          msg.sparkCut,
          msg.glide,
          msg.drifting,
          msg.wetness,
          msg.offRoad,
        )
      } else if (msg.type === "click") {
        this.engine?.click(msg.strength)
      } else if (msg.type === "crash") {
        this.engine?.triggerCrash(msg.intensity)
      } else if (msg.type === "forget") {
        this.studio.forget()
      }
    }
  }

  process(
    _inputs: Float32Array[][],
    outputs: Float32Array[][],
    _parameters: Record<string, Float32Array>,
  ): boolean {
    const out = outputs[0]
    if (!out || out.length === 0) return true

    const outL = out[0]
    const outR = out[1] ?? out[0]
    const frames = outL.length

    if (!this.engine || (this.paused && this.fade <= 0.0005)) {
      outL.fill(0)
      if (outR !== outL) outR.fill(0)
      return true
    }

    const fade0 = this.fade
    const targetFade = this.paused ? 0 : 1
    this.fade += (targetFade - this.fade) * Math.min(1, frames / 480)
    const fade1 = this.fade

    this.studio.renderPlanar(this.engine, outL, outR, frames, fade0, fade1)
    return true
  }
}

registerProcessor("firing-order-processor", FiringOrderProcessor)
