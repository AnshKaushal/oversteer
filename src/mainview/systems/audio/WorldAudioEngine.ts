import * as THREE from "three"
import type { FlybyMode } from "../airplane/types"

export interface NeighborCarAudioSample {
  x: number
  y: number
  z: number
  vx: number
  vz: number
  rpm: number
  cylinders: number
  distSq: number
}

export interface FlightAudioInfo {
  pos: THREE.Vector3
  velX: number
  velZ: number
  speed: number
  prop: "separate" | "merged" | "fan" | "none"
  mode: FlybyMode
}

const SPEED_OF_SOUND = 343
const MAX_NEIGHBORS = 3
const MAX_NEIGHBOR_DIST_SQ = 140 * 140

function setPannerPos(
  panner: PannerNode,
  x: number,
  y: number,
  z: number,
  t: number,
): void {
  if (panner.positionX) {
    panner.positionX.setTargetAtTime(x, t, 0.025)
    panner.positionY.setTargetAtTime(y, t, 0.025)
    panner.positionZ.setTargetAtTime(z, t, 0.025)
  } else {
    panner.setPosition(x, y, z)
  }
}

class NeighborVoice {
  readonly osc1: OscillatorNode
  readonly osc2: OscillatorNode
  readonly filter: BiquadFilterNode
  readonly gain: GainNode
  readonly panner: PannerNode

  constructor(ctx: AudioContext, dest: AudioNode) {
    this.osc1 = ctx.createOscillator()
    this.osc1.type = "sawtooth"
    this.osc2 = ctx.createOscillator()
    this.osc2.type = "triangle"

    this.filter = ctx.createBiquadFilter()
    this.filter.type = "lowpass"
    this.filter.frequency.value = 320
    this.filter.Q.value = 1.6

    this.gain = ctx.createGain()
    this.gain.gain.value = 0

    this.panner = ctx.createPanner()
    this.panner.panningModel = "HRTF"
    this.panner.distanceModel = "inverse"
    this.panner.refDistance = 5
    this.panner.maxDistance = 140
    this.panner.rolloffFactor = 1.25

    this.osc1.connect(this.filter)
    this.osc2.connect(this.filter)
    this.filter.connect(this.gain)
    this.gain.connect(this.panner)
    this.panner.connect(dest)

    this.osc1.start()
    this.osc2.start()
  }

  update(
    s: NeighborCarAudioSample | null,
    camPos: THREE.Vector3,
    camVx: number,
    camVz: number,
    volume: number,
    t: number,
  ): void {
    if (!s || volume <= 0.001) {
      this.gain.gain.setTargetAtTime(0, t, 0.04)
      return
    }
    setPannerPos(this.panner, s.x, s.y, s.z, t)

    // Firing fundamental: (rpm / 60) * (cylinders / 2)
    const baseHz = Math.max(
      24,
      Math.min(340, (s.rpm / 60) * Math.max(2, s.cylinders * 0.5)),
    )

    // Subtle Doppler shift from radial velocity relative to camera
    const dx = s.x - camPos.x
    const dy = s.y - camPos.y
    const dz = s.z - camPos.z
    const dist = Math.hypot(dx, dy, dz) + 1e-4
    const relV = ((s.vx - camVx) * dx + (s.vz - camVz) * dz) / dist
    const doppler = Math.max(
      0.75,
      Math.min(1.3, SPEED_OF_SOUND / (SPEED_OF_SOUND + relV)),
    )

    const f = baseHz * doppler
    this.osc1.frequency.setTargetAtTime(f, t, 0.03)
    this.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.03)
    this.filter.frequency.setTargetAtTime(
      Math.min(1800, 180 + f * 3.8),
      t,
      0.04,
    )

    // Keep neighbouring cars noticeably quieter than the player's car
    const distFade = 1 - Math.min(1, Math.sqrt(s.distSq) / 140)
    const targetGain = 0.065 * volume * distFade
    this.gain.gain.setTargetAtTime(targetGain, t, 0.04)
  }

  dispose(): void {
    try {
      this.osc1.stop()
      this.osc2.stop()
      this.osc1.disconnect()
      this.osc2.disconnect()
      this.filter.disconnect()
      this.gain.disconnect()
      this.panner.disconnect()
    } catch {}
  }
}

class AirplaneVoice {
  readonly noise: AudioBufferSourceNode
  readonly jetFilter: BiquadFilterNode
  readonly jetGain: GainNode
  readonly turbineOsc: OscillatorNode
  readonly turbineGain: GainNode
  readonly propOsc: OscillatorNode
  readonly propGain: GainNode
  readonly panner: PannerNode

  constructor(ctx: AudioContext, dest: AudioNode) {
    // 2-second seamless noise buffer for jet roar / prop air swish
    const len = ctx.sampleRate * 2
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buf.getChannelData(0)
    let b0 = 0
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1
      b0 = b0 * 0.96 + white * 0.04
      data[i] = Math.max(-1, Math.min(1, b0 * 4.5 + white * 0.15))
    }

    this.noise = ctx.createBufferSource()
    this.noise.buffer = buf
    this.noise.loop = true

    this.jetFilter = ctx.createBiquadFilter()
    this.jetFilter.type = "bandpass"
    this.jetFilter.frequency.value = 220
    this.jetFilter.Q.value = 0.7

    this.jetGain = ctx.createGain()
    this.jetGain.gain.value = 0

    this.turbineOsc = ctx.createOscillator()
    this.turbineOsc.type = "sine"
    this.turbineOsc.frequency.value = 1350

    this.turbineGain = ctx.createGain()
    this.turbineGain.gain.value = 0

    this.propOsc = ctx.createOscillator()
    this.propOsc.type = "sawtooth"
    this.propOsc.frequency.value = 64

    this.propGain = ctx.createGain()
    this.propGain.gain.value = 0

    this.panner = ctx.createPanner()
    this.panner.panningModel = "HRTF"
    this.panner.distanceModel = "inverse"
    this.panner.refDistance = 55
    this.panner.maxDistance = 1200
    this.panner.rolloffFactor = 0.85

    this.noise.connect(this.jetFilter)
    this.jetFilter.connect(this.jetGain)
    this.jetGain.connect(this.panner)

    this.turbineOsc.connect(this.turbineGain)
    this.turbineGain.connect(this.panner)

    this.propOsc.connect(this.propGain)
    this.propGain.connect(this.panner)

    this.panner.connect(dest)

    this.noise.start()
    this.turbineOsc.start()
    this.propOsc.start()
  }

  update(
    info: FlightAudioInfo | null,
    camPos: THREE.Vector3,
    volume: number,
    t: number,
  ): void {
    if (!info || volume <= 0.001) {
      this.jetGain.gain.setTargetAtTime(0, t, 0.12)
      this.turbineGain.gain.setTargetAtTime(0, t, 0.12)
      this.propGain.gain.setTargetAtTime(0, t, 0.12)
      return
    }

    setPannerPos(this.panner, info.pos.x, info.pos.y, info.pos.z, t)

    const dx = info.pos.x - camPos.x
    const dy = info.pos.y - camPos.y
    const dz = info.pos.z - camPos.z
    const dist = Math.hypot(dx, dy, dz) + 1e-4
    const relV = (info.velX * dx + info.velZ * dz) / dist
    const doppler = Math.max(
      0.72,
      Math.min(1.35, SPEED_OF_SOUND / (SPEED_OF_SOUND + relV)),
    )

    const spNorm = Math.min(1.2, info.speed / 70)
    const isProp = info.prop === "merged" || info.prop === "separate"
    const thrust = info.mode === "takeoff" ? 1.15 : info.mode === "cruise" ? 0.9 : 0.7

    const master = 0.28 * volume * thrust * (0.35 + 0.65 * spNorm)

    this.jetFilter.frequency.setTargetAtTime(
      (isProp ? 160 : 240) * doppler * (0.8 + 0.35 * spNorm),
      t,
      0.06,
    )
    this.jetGain.gain.setTargetAtTime(master * (isProp ? 0.65 : 1.0), t, 0.08)

    if (isProp) {
      const propHz = (info.prop === "merged" ? 56 : 44) * doppler * (0.7 + 0.5 * spNorm)
      this.propOsc.frequency.setTargetAtTime(propHz, t, 0.05)
      this.propGain.gain.setTargetAtTime(master * 0.18, t, 0.08)
      this.turbineGain.gain.setTargetAtTime(0, t, 0.08)
    } else {
      const fanHz = 1150 * doppler * (0.75 + 0.4 * spNorm)
      this.turbineOsc.frequency.setTargetAtTime(fanHz, t, 0.05)
      this.turbineGain.gain.setTargetAtTime(master * 0.045, t, 0.08)
      this.propGain.gain.setTargetAtTime(0, t, 0.08)
    }
  }

  dispose(): void {
    try {
      this.noise.stop()
      this.turbineOsc.stop()
      this.propOsc.stop()
      this.noise.disconnect()
      this.jetFilter.disconnect()
      this.jetGain.disconnect()
      this.turbineOsc.disconnect()
      this.turbineGain.disconnect()
      this.propOsc.disconnect()
      this.propGain.disconnect()
      this.panner.disconnect()
    } catch {}
  }
}

export class WorldAudioEngine {
  private ctx: AudioContext | null = null
  private neighbors: NeighborVoice[] = []
  private airplane: AirplaneVoice | null = null
  private rainNoise: AudioBufferSourceNode | null = null
  private rainFilter: BiquadFilterNode | null = null
  private rainGain: GainNode | null = null
  private readonly topPool: NeighborCarAudioSample[] = Array.from(
    { length: MAX_NEIGHBORS },
    () => ({
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 0,
      rpm: 0,
      cylinders: 6,
      distSq: Infinity,
    }),
  )
  private topCount = 0

  attach(ctx: AudioContext | null): void {
    if (!ctx || this.ctx === ctx) return
    this.dispose()
    this.ctx = ctx
    for (let i = 0; i < MAX_NEIGHBORS; i++) {
      this.neighbors.push(new NeighborVoice(ctx, ctx.destination))
    }
    this.airplane = new AirplaneVoice(ctx, ctx.destination)

    // Rain ambience (shared filtered white/pink noise)
    const len = ctx.sampleRate * 2
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buf.getChannelData(0)
    let p = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      p = p * 0.85 + w * 0.15
      data[i] = Math.max(-1, Math.min(1, p * 2.2 + w * 0.25))
    }
    const rn = ctx.createBufferSource()
    rn.buffer = buf
    rn.loop = true
    const rf = ctx.createBiquadFilter()
    rf.type = "bandpass"
    rf.frequency.value = 1800
    rf.Q.value = 0.55
    const rg = ctx.createGain()
    rg.gain.value = 0
    rn.connect(rf)
    rf.connect(rg)
    rg.connect(ctx.destination)
    rn.start()
    this.rainNoise = rn
    this.rainFilter = rf
    this.rainGain = rg
  }

  beginNeighbors(): void {
    this.topCount = 0
    for (let i = 0; i < MAX_NEIGHBORS; i++) {
      this.topPool[i].distSq = Infinity
    }
  }

  pushNeighbor(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    rpm: number,
    cylinders: number,
    camPos: THREE.Vector3,
  ): void {
    const dx = x - camPos.x
    const dy = y - camPos.y
    const dz = z - camPos.z
    const distSq = dx * dx + dy * dy + dz * dz
    if (distSq > MAX_NEIGHBOR_DIST_SQ) return

    // Insert into top-N nearest slots (zero allocation)
    let slot = -1
    if (this.topCount < MAX_NEIGHBORS) {
      slot = this.topCount++
    } else {
      let maxD = distSq
      for (let i = 0; i < MAX_NEIGHBORS; i++) {
        if (this.topPool[i].distSq > maxD) {
          maxD = this.topPool[i].distSq
          slot = i
        }
      }
    }
    if (slot < 0) return
    const dst = this.topPool[slot]
    dst.x = x
    dst.y = y
    dst.z = z
    dst.vx = vx
    dst.vz = vz
    dst.rpm = rpm
    dst.cylinders = cylinders
    dst.distSq = distSq
  }

  update(opts: {
    ctx: AudioContext | null
    paused: boolean
    enabled: boolean
    volume: number
    camPos: THREE.Vector3
    camVx: number
    camVz: number
    flight: FlightAudioInfo | null
    rainIntensity?: number
    inCabin?: boolean
  }): void {
    if (opts.ctx && this.ctx !== opts.ctx) {
      this.attach(opts.ctx)
    }
    const ctx = this.ctx
    if (!ctx) return

    const t = ctx.currentTime
    const vol = opts.paused || !opts.enabled ? 0 : Math.max(0, Math.min(1, opts.volume))

    for (let i = 0; i < this.neighbors.length; i++) {
      const sample = i < this.topCount ? this.topPool[i] : null
      this.neighbors[i].update(
        sample,
        opts.camPos,
        opts.camVx,
        opts.camVz,
        vol,
        t,
      )
    }

    this.airplane?.update(opts.flight, opts.camPos, vol, t)

    if (this.rainGain && this.rainFilter) {
      const rain = Math.max(0, Math.min(1, opts.rainIntensity ?? 0))
      const targetRain = rain * vol * (opts.inCabin ? 0.11 : 0.08)
      this.rainGain.gain.setTargetAtTime(targetRain, t, 0.15)
      this.rainFilter.frequency.setTargetAtTime(
        opts.inCabin ? 750 : 2100,
        t,
        0.1,
      )
    }
  }

  triggerThunder(volume = 0.8): void {
    const ctx = this.ctx
    if (!ctx || ctx.state !== "running") return
    const t = ctx.currentTime
    const dur = 2.6
    const len = Math.floor(ctx.sampleRate * dur)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buf.getChannelData(0)
    let lp = 0
    for (let i = 0; i < len; i++) {
      const env = Math.exp((-i / len) * 3.4) * (1 - Math.exp((-i / ctx.sampleRate) * 18))
      const w = Math.random() * 2 - 1
      lp = lp * 0.985 + w * 0.015
      data[i] = lp * 6.0 * env
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    const filt = ctx.createBiquadFilter()
    filt.type = "lowpass"
    filt.frequency.value = 130
    const g = ctx.createGain()
    g.gain.value = Math.max(0, Math.min(1, volume)) * 0.55
    src.connect(filt)
    filt.connect(g)
    g.connect(ctx.destination)
    src.start(t)
    src.onended = () => {
      src.disconnect()
      filt.disconnect()
      g.disconnect()
    }
  }

  playBeep(freq: number, duration = 0.15, volume = 0.8): void {
    const ctx = this.ctx
    if (!ctx || ctx.state !== "running") return
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = "sine"
    osc.frequency.setValueAtTime(freq, t)
    const g = ctx.createGain()
    const peak = Math.max(0, Math.min(1, volume)) * 0.16
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    osc.connect(g)
    g.connect(ctx.destination)
    osc.start(t)
    osc.stop(t + duration + 0.02)
    osc.onended = () => {
      osc.disconnect()
      g.disconnect()
    }
  }

  playFinishChime(volume = 0.8): void {
    this.playBeep(587.33, 0.14, volume)
    setTimeout(() => this.playBeep(880, 0.32, volume), 110)
  }

  dispose(): void {
    for (const v of this.neighbors) v.dispose()
    this.neighbors.length = 0
    this.airplane?.dispose()
    this.airplane = null
    try {
      this.rainNoise?.stop()
      this.rainNoise?.disconnect()
      this.rainFilter?.disconnect()
      this.rainGain?.disconnect()
    } catch {}
    this.rainNoise = null
    this.rainFilter = null
    this.rainGain = null
    this.ctx = null
  }
}
